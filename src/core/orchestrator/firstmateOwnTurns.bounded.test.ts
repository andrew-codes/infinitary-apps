import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseServedInput } from "@shared/servedFrame";
import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyProse, setup } from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type SDKUserMessage,
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";
import type { ModelRuntime } from "../pi/types";
import { turnTimeoutErrorMessage } from "../session/bounds";
import type { ModelSession, SessionSpec } from "../session/session";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";
import { FIRSTMATE_TURN_TIMEOUT_MS } from "./seat";

/*
 * The captain's ask (INF-17886): "why you stayed idle after my last message?
 * why you weren't taking a turn?" - a message that reached the Claude client
 * as a turn closed was answered in a turn the client started by itself,
 * which the app neither showed nor counted, and delivered a second time.
 *
 * Rules, from the approved part (count-client-turns):
 *  1. A message the client took is delivered once, and one it never took is
 *     delivered again: none is ever lost.
 *  2. From the moment a message is sent into a turn until the work on it
 *     ends, the windows hear the first mate working, and rest after it.
 *
 * Bounded check, on the real agent, Claude session and record over a
 * scripted client that says the lines the real one was measured saying:
 * every order of
 *   when the message is sent (while the turn works, between its last words
 *   and the client's idle, after it closed)
 *   x what the client does with it (folds it into the turn, folds it with
 *     its receipt after idle, answers it in a turn of its own, or exits
 *     before idle, after idle, after running, or after taking it)
 *   x whether the client's lines reach the session together or apart
 *   x a second message (none, right after the first turn closed, or in the
 *     client's own turn)
 *   x a crewmate's report waiting on the lane or none.
 */

type Sent = "working" | "closing" | "closed";
type Then =
  | "folds"
  | "folds-late-receipt"
  | "own-turn"
  | "exit-before-idle"
  | "exit-after-idle"
  | "exit-after-running"
  | "exit-after-taking";
type Second = "none" | "gap" | "own-turn";
type Case = { sent: Sent; then: Then; lines: "together" | "apart"; second: Second; wake: boolean };

const FIRST = "is the anchor chain sound?";
const LATER = "and count the lanterns too";
const REPORT = "the rigging report is in";

const THENS: Record<Sent, Then[]> = {
  working: [
    "folds",
    "folds-late-receipt",
    "own-turn",
    "exit-before-idle",
    "exit-after-idle",
    "exit-after-running",
    "exit-after-taking",
  ],
  closing: [
    "folds-late-receipt",
    "own-turn",
    "exit-before-idle",
    "exit-after-idle",
    "exit-after-running",
    "exit-after-taking",
  ],
  // The message starts a turn of the app's own, which the client answers.
  closed: ["folds"],
};

const CASES: Case[] = (["working", "closing", "closed"] as const).flatMap((sent) =>
  THENS[sent].flatMap((then) =>
    (["together", "apart"] as const).flatMap((lines) =>
      (["none", "gap", "own-turn"] as const).flatMap((second) =>
        [false, true].flatMap((wake) =>
          // A second message needs its moment: a gap the lines leave, or a turn of the client's.
          (second === "gap" && lines === "together") ||
          (second === "own-turn" && then !== "own-turn")
            ? []
            : [{ sent, then, lines, second, wake }],
        ),
      ),
    ),
  ),
);

const running = { type: "system", subtype: "session_state_changed", state: "running" };
const idle = { type: "system", subtype: "session_state_changed", state: "idle" };
const words = {
  type: "stream_event",
  parent_tool_use_id: null,
  event: { type: "message_start", message: { model: "claude-opus-5-5" } },
};
const result = (text: string) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  result: text,
  total_cost_usd: 0,
  modelUsage: {},
});

const textOf = (input: SDKUserMessage) =>
  typeof input.message.content === "string"
    ? input.message.content
    : input.message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
/**
 * Whether the input delivers these words: the captain's own, or a report's.
 * The app's question after a message nothing answered quotes the captain's
 * words, and is no second delivery of them (docs/task-capture.md).
 */
const delivers = (input: SDKUserMessage, said: string) =>
  (parseServedInput(textOf(input)) ?? []).some(
    (segment) =>
      segment.kind === (said === REPORT ? "wake" : "user") && segment.body.includes(said),
  );

type Sheet = { input: SDKUserMessage; emit: (message: unknown) => void; end: () => void };

type Opening = (spec: SessionSpec, open: () => Promise<ModelSession>) => Promise<ModelSession>;

/** What the real client says when it is interrupted: the turn cut short, then idle. */
const cutShort = (emit: (message: unknown) => void) => {
  emit({
    ...result(""),
    subtype: "error_during_execution",
    is_error: true,
    terminal_reason: "aborted_streaming",
  });
  emit(idle);
};

/** The two reads a message waits on before the client is asked to open, and once it has. */
type Read = "source" | "ahead";

function world(opening?: Opening, reading?: (read: Read) => Promise<void>) {
  const handed: Sheet[] = [];
  const read = new Set<SDKUserMessage>();
  const script = scriptedClaudeQuery({
    onInput: (input, emit) => handed.push({ input, emit, end: script.harness().end }),
    ...(opening ? { onInterrupt: cutShort } : {}),
  });
  const claude = scriptedClaudeFactory({
    configDir: scratchDir("own-turns-claude-"),
    query: script.factory,
  });
  let later = 0;
  const opened: ModelSession[] = [];
  const f = setup({
    now: () => Date.now() + later,
    ...(reading
      ? {
          selfSourceFactsAsync: async () => {
            await reading("source");
            return {
              computer: "Harbor Mac",
              version: "0.8.21",
              commit: null,
              mutable: false,
              root: "",
              index: "",
              availability: "unavailable",
            };
          },
          mainThreadTurn: () => reading("ahead"),
        }
      : {}),
    piSeat: (spec) => {
      const open = async () => {
        const session = await claude.open({
          ...spec,
          binding: { backend: "claude", accountId: "claude" } as never,
        });
        opened.push(session);
        return session;
      };
      return opening ? opening(spec, open) : open();
    },
  });
  const heard = () =>
    f.events.flatMap((event) => (event.type === "firstmate_state" ? [event.busy] : []));
  const lane = new InboxStore(f.db);
  const until = (fact: () => void) => vi.waitFor(fact, { timeout: 5_000, interval: 1 });
  /** What the client has said is heard, and what it caused has run. */
  const settle = async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise((next) => setImmediate(next));
  };
  const take = (at: number) => {
    const sheet = handed[at];
    if (!sheet) throw new Error(`no input ${at}`);
    read.add(sheet.input);
    return {
      type: "user",
      isReplay: true,
      uuid: sheet.input.uuid,
      message: sheet.input.message,
      parent_tool_use_id: null,
    };
  };
  const reads = (said: string) => [...read].filter((input) => delivers(input, said)).length;
  /** Where these words are left to be read once a purge is done, `handedBefore` inputs into the case. */
  const kept = (handedBefore: number, said: string) => {
    const places = {
      "an input": handed.slice(handedBefore).map(({ input }) => textOf(input)),
      "a saved message": f.tasks.capture.listAsks().map((ask) => ask.text),
      "the lane": lane.allFor(FIRSTMATE_RECIPIENT).map((row) => JSON.stringify(row)),
    };
    return Object.entries(places).flatMap(([place, texts]) =>
      texts.some((text) => text.includes(said)) ? [place] : [],
    );
  };
  /** A client that reads and answers whatever it was handed, until nothing is left to do. */
  const finish = async () => {
    for (let round = 0; round < 12; round += 1) {
      await settle();
      // A conversation's client attaches on its first input, some steps after that is accepted.
      const live = script.attachments.at(-1);
      const open = handed.flatMap((sheet, at) =>
        !read.has(sheet.input) && sheet.end === live?.end && !live.closed() ? [at] : [],
      );
      if (live && open.length > 0) {
        live.emit(running);
        for (const at of open) live.emit(take(at));
        live.emit(words);
        live.emit(result("Answered."));
        live.emit(idle);
        continue;
      }
      // A row held back for a retry waits for `waitOut`; a due one is owed to a client now.
      const owed = () =>
        f.agent.isBusy() || lane.pending(FIRSTMATE_RECIPIENT, Date.now() + later).length > 0;
      if (!owed()) return;
      const before = handed.length;
      // A client that exited or was purged is attached again over real files,
      // and the agent is not busy until that is done.
      await until(() => {
        expect(handed.length > before || !owed()).toBe(true);
      });
    }
    throw new Error("the client was still handed work after 12 rounds");
  };
  /** Every wait a cut turn left its rows, at the provider or before a retry, runs out. */
  const waitOut = () => {
    later += 60 * 60_000;
  };
  return {
    f,
    script,
    opened,
    handed,
    heard,
    lane,
    until,
    settle,
    take,
    reads,
    kept,
    finish,
    waitOut,
  };
}

async function run(c: Case) {
  const w = world();
  const { f, handed, until, settle, take } = w;
  await f.agent.converse("report on the crew");
  await until(() => expect(handed).toHaveLength(1));
  const client = w.script.harness();
  const say = async (...lines: unknown[]) => {
    for (const line of lines) {
      client.emit(line);
      if (c.lines === "apart") await settle();
    }
    if (c.lines === "together") await settle();
  };
  await say(running, take(0), words);
  if (c.wake) notifyProse(f.db, f.agent, REPORT, "crewmate-report");

  const send = async (text: string, at: number) => {
    await f.agent.converse(text);
    await until(() => expect(handed.length).toBeGreaterThan(at));
    await settle();
  };
  let sentAt = 0;
  const first = async () => {
    sentAt = w.heard().length;
    await send(FIRST, 1);
  };
  if (c.sent === "working") await first();
  const folds = c.then === "folds" && c.sent === "working" ? [take(1)] : [];
  await say(...folds, result("The crew is idle."));
  if (c.sent === "closing") await first();

  const busyWhile: (boolean | undefined)[] = [];
  const noteBusy = () => busyWhile.push(w.heard().at(-1));
  if (c.then === "exit-before-idle") client.end();
  else if (c.sent === "closed" || c.then === "folds") {
    await say(idle);
    if (c.sent === "closed") {
      await until(() => expect(w.heard()).toContain(false));
      await first();
    }
  } else if (c.then === "folds-late-receipt") await say(idle, take(1));
  else {
    const own: unknown[] =
      c.then === "exit-after-idle"
        ? []
        : c.then === "exit-after-running"
          ? [running]
          : [running, take(1), words];
    if (c.second === "gap") {
      await say(idle);
      noteBusy();
      await send(LATER, 2);
      await say(...own);
    } else await say(idle, ...own);
    noteBusy();
    if (c.second === "own-turn") {
      await send(LATER, 2);
      noteBusy();
      await say(take(2), result("The chain is sound and there are nine lanterns."), idle);
    } else if (c.then === "own-turn") {
      // The real client says idle once, after every message it was handed.
      await say(...(c.second === "gap" ? [take(2)] : []), result("The chain is sound."), idle);
    } else client.end();
  }
  // Its lines left no gap: the message goes in now, or waits on the lane while
  // the app asks after the one before it.
  if (c.second === "gap" && handed.every(({ input }) => !delivers(input, LATER)))
    await f.agent.converse(LATER);
  await w.finish();
  // A second copy would leave with the next drain of the lane, and a cut
  // turn's rows with the first one after their wait.
  w.waitOut();
  f.agent.pokeInbox();
  await w.finish();
  return { ...w, busyWhile, sentAt };
}

afterEach(async () => {
  vi.restoreAllMocks();
  await scriptedRecordsFlushed();
});

describe("a message the Claude client may answer in a turn of its own", () => {
  it("covers every order the rules name", () => {
    expect(CASES).toHaveLength(92);
  });

  it.each(CASES)(
    "sent $sent, client $then, lines $lines, second $second, report $wake",
    async (c) => {
      const w = await run(c);
      // A turn cut after the message was read serves it again, as any cut turn's.
      expect(w.reads(FIRST)).toBe(c.then === "exit-after-taking" ? 2 : 1);
      if (c.second !== "none") expect(w.reads(LATER)).toBe(1);
      if (c.wake) expect(w.reads(REPORT)).toBe(1);
      const saved = w.f.db.prepare("SELECT text, turn_state FROM captain_asks").all() as {
        text: string;
        turn_state: string;
      }[];
      expect(saved.filter((ask) => ask.turn_state === "open")).toEqual([]);
      expect([
        ...w.lane.allFor(FIRSTMATE_RECIPIENT),
        ...w.lane.inFlight(FIRSTMATE_RECIPIENT),
      ]).toEqual([]);

      expect(w.busyWhile).toEqual(w.busyWhile.map(() => true));
      expect(w.heard().at(-1)).toBe(false);
      expect(w.f.agent.isBusy()).toBe(false);
      if (c.then === "own-turn" && c.second !== "gap" && !c.wake)
        expect(w.heard().slice(w.sentAt)).toEqual([true, true, false]);
    },
  );

  // The purge in Settings lets the conversation go whatever its client is doing.
  it.each(
    (["together", "apart"] as const).flatMap((lines) =>
      (["before", "after"] as const).map((read) => ({ lines, read })),
    ),
  )(
    "goes on serving when purged $read the client's own turn reads the message, lines $lines",
    async (c) => {
      const w = world();
      const { f, handed, until, settle, take } = w;
      await f.agent.converse("report on the crew");
      await until(() => expect(handed).toHaveLength(1));
      const client = w.script.harness();
      const say = async (...lines: unknown[]) => {
        for (const line of lines) {
          client.emit(line);
          if (c.lines === "apart") await settle();
        }
        await settle();
      };
      await say(running, take(0), words, result("The crew is idle."));
      await f.agent.converse(FIRST);
      await until(() => expect(handed).toHaveLength(2));
      await say(idle, running, ...(c.read === "after" ? [take(1)] : []));
      expect(w.heard().at(-1)).toBe(true);

      const [conversation] = w.opened;
      if (!conversation) throw new Error("no conversation was opened");
      let letGo = () => {};
      const held = new Promise<void>((resolve) => {
        letGo = resolve;
      });
      const closed = conversation.closed.bind(conversation);
      vi.spyOn(conversation, "closed").mockImplementation(async () => {
        await closed();
        await held;
      });
      const purged = f.agent.reset();
      // A purge during a prompt's turn puts up no failure card either.
      expect(f.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID)).toBeUndefined();
      await say(...(c.read === "before" ? [take(1)] : []), words, result("Sound."), idle);
      // An attach makes its folders over real files, each of these after one of its own.
      for (let look = 0; look < 20; look += 1) await stat(tmpdir());
      await settle();
      // One opened now would write into the folders the purge removes.
      expect(w.opened).toHaveLength(1);
      letGo();
      await purged;

      notifyProse(f.db, f.agent, REPORT, "crewmate-report");
      f.agent.pokeInbox();
      await w.finish();
      expect(w.reads(REPORT)).toBe(1);
      expect(f.agent.isBusy()).toBe(false);
      expect(w.heard().at(-1)).toBe(false);
    },
  );
});

/*
 * The Settings purge, begun while a first mate's client is still opening
 * (INF-18513, from the review of the change above): the client went on
 * opening, wrote into the folders being removed, and could take up the
 * conversation the purge was to forget.
 *
 * Rules:
 *  1. Once a purge is done, no conversation opened before it goes on: its
 *     client is let go of, nothing it wrote is left, and none is resumed.
 *  2. The purge finishes, what waited on the lane is deleted, and the first
 *     mate reads what comes after it.
 *
 * Bounded check, on the same real agent and Claude session: every order of
 *   what asked for the client (a message, a report on the lane, or both)
 *   x how far its opening was as the purge began (waiting on its model,
 *     making its folders, opening, or up to seven promise steps after it
 *     opened, by which its first words have gone in)
 *   x whether a client let go of closes at once or writes its last copy later.
 */
type Moment = { at: "model" | "folders" | "opening" | "opened"; step: number };
const MOMENTS: Moment[] = [
  ...(["model", "folders", "opening"] as const).map((at) => ({ at, step: 0 })),
  ...Array.from({ length: 8 }, (_, step) => ({ at: "opened" as const, step })),
];
const OPENING_CASES = (["message", "report", "both"] as const).flatMap((asked) =>
  MOMENTS.flatMap(({ at, step }) =>
    (["at once", "late"] as const).map((closes) => ({ asked, at, step, closes })),
  ),
);

describe("a purge begun while the first mate's client is still opening", () => {
  it.each(OPENING_CASES)(
    "asked for by $asked, at $at step $step, closing $closes",
    async ({ asked, at, step, closes }) => {
      const gate = (passed: boolean) => {
        let open = () => {};
        const wait = new Promise<void>((resolve) => {
          open = resolve;
        });
        if (passed) open();
        return { open, wait };
      };
      const model = gate(at === "opening" || at === "opened");
      const opening = gate(at !== "opening");
      const lastCopy = gate(closes === "at once");
      const steps = async (count: number) => {
        for (let taken = 0; taken < count; taken += 1) await Promise.resolve();
      };
      const lookAtFiles = async () => {
        for (let look = 0; look < 20; look += 1) await stat(tmpdir());
      };

      let purged: Promise<void> | undefined;
      let done = false;
      let handedBefore = 0;
      let openings = 0;
      const old: string[] = [];
      const w = world(async (spec, open) => {
        openings += 1;
        if (done) return open();
        await opening.wait;
        const session = await open();
        old.push(session.sessionId);
        const { shape } = spec;
        if (shape.turns !== "rolling") throw new Error("the first mate's conversation is rolling");
        // As each client does: its record as it opens, and its last copy as it closes.
        const write = async () => {
          await mkdir(shape.record.dir, { recursive: true });
          await writeFile(join(shape.record.dir, `${session.sessionId}.jsonl`), "{}\n");
        };
        await write();
        const closed = session.closed.bind(session);
        let copied: Promise<void> | undefined;
        vi.spyOn(session, "closed").mockImplementation(async () => {
          await closed();
          copied ??= lastCopy.wait.then(write);
          await copied;
        });
        if (at === "opened") void steps(step).then(purge);
        return session;
      });
      const { f, lane, until, settle } = w;
      const purge = () => {
        purged = f.agent.reset().then(() => {
          done = true;
          handedBefore = w.handed.length;
        });
      };
      const prepare = vi.fn(() => model.wait);
      await f.agent.setLocalOrchestrator({
        model: { provider: "local", id: "fixture" },
        runtime: { kind: "local" } as unknown as ModelRuntime,
        host: "localhost",
        source: "setting",
        prepare,
      });

      if (asked !== "report") void f.agent.converse(FIRST);
      if (asked !== "message") notifyProse(f.db, f.agent, REPORT, "crewmate-report");
      await until(() => expect(prepare).toHaveBeenCalled());
      if (at === "folders") {
        model.open();
        // The attach asks for its folders within these steps, and no file is made during them.
        await steps(10);
      }
      if (at === "opening") await until(() => expect(openings).toBe(1));
      if (at !== "opened") purge();
      await until(() => expect(purged).toBeDefined());
      await lookAtFiles();
      await settle();
      // While that client can still write there, no folder is removed.
      if (at === "opening" || (closes === "late" && old.length > 0)) expect(done).toBe(false);
      model.open();
      opening.open();
      await lookAtFiles();
      lastCopy.open();
      await purged;
      expect(lane.allFor(FIRSTMATE_RECIPIENT)).toEqual([]);

      await f.agent.converse(LATER);
      await until(() => expect(w.handed.some(({ input }) => delivers(input, LATER))).toBe(true));
      await w.finish();
      await lookAtFiles();
      expect(w.reads(LATER)).toBe(1);
      expect(w.reads(REPORT)).toBe(0);
      expect(w.kept(handedBefore, FIRST)).toEqual([]);
      const kept = await readdir(f.paths.firstmateSessionsDir).catch(() => []);
      expect(kept.filter((file) => old.some((id) => file.startsWith(id)))).toEqual([]);
      // One conversation serves from here on, and it is none of those the purge met.
      expect(w.opened.filter(({ sessionId }) => !old.includes(sessionId))).toHaveLength(1);
      expect(old).not.toContain(f.settings.getFirstmateClaudeSession());
      expect(f.agent.isBusy()).toBe(false);
      expect(f.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID)).toBeUndefined();
    },
  );
});

/*
 * A message sent before the captain pressed Purge task data, wherever it was
 * on its way to the first mate as the purge began (INF-18578, found while
 * fixing the case above): the hand-off kept it in memory, past the lane the
 * purge empties, and served it to the conversation opened after the purge.
 *
 * Rule: every message sent until the purge is done is deleted with the rest.
 *   Nothing the next conversation is handed holds it, no record of it is
 *   left, and the first message sent after the purge is delivered once.
 * Rule (INF-18694): no line about a turn the purge or its time limit cut
 *   reaches the next conversation. The digest of recent turns is empty once
 *   the purge is done, and the first message after it comes alone.
 *
 * Bounded check, on the same real agent, Claude session and record, with the
 * purge as the app runs it (every task, then the first mate): every order of
 *   where the message was as the purge began: at each read it waits on before
 *     its turn, in its turn (handed to the client, read, or being answered),
 *     sent into a running turn (handed over or read), left with the client
 *     after that turn closed, or on the lane for its retry, its client gone
 *     or its turn cut by its time limit; or sent while the purge deletes the
 *     tasks, or while it lets the conversation go
 *   x whether a read it waits on ends while the purge runs or after it
 *   x whether the client let go of closes at once or writes its last copy later.
 * A message waiting on a client that opens is the check above.
 */
type Closes = "at once" | "late";
type Way =
  | { at: "read"; read: Read; turn: number; goesOn: "during" | "after" }
  | { at: "turn" | "steer"; told: "handed" | "read" | "answering" }
  | { at: "left with the client" }
  | { at: "its retry"; after: "its client exits" | "its time limit" }
  | { at: "tasks go" }
  | { at: "conversation goes" };
const WAYS: Way[] = [
  ...(["handed", "read", "answering"] as const).map((told) => ({ at: "turn" as const, told })),
  ...(["handed", "read"] as const).map((told) => ({ at: "steer" as const, told })),
  ...(["its client exits", "its time limit"] as const).map((after) => ({
    at: "its retry" as const,
    after,
  })),
  ...(["left with the client", "tasks go", "conversation goes"] as const).map((at) => ({ at })),
];
const CLOSES: Closes[] = ["at once", "late"];

/** What is left once a message sent around a purge, and one sent after it, have run their course. */
const DELETED = {
  leftIn: [],
  digest: [],
  besideLater: [],
  saved: [LATER],
  laterReads: 1,
  lane: [],
  busy: false,
  failureCard: undefined,
};

/** Answers undefined for a read the message was served before. */
async function purgedAround(way: Way, closes: Closes) {
  let letGo = () => {};
  const lastCopy = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  if (closes === "at once") letGo();
  let reached = false;
  let goOn = () => {};
  const goesOn = new Promise<void>((resolve) => {
    goOn = resolve;
  });
  const reads = { source: 0, ahead: 0 };
  let done = false;
  const w = world(
    async (_, open) => {
      const session = await open();
      if (done) return session;
      const closed = session.closed.bind(session);
      vi.spyOn(session, "closed").mockImplementation(async () => {
        await closed();
        await lastCopy;
      });
      return session;
    },
    async (read) => {
      reads[read] += 1;
      if (way.at !== "read" || way.read !== read || way.turn !== reads[read]) return;
      reached = true;
      await goesOn;
    },
  );
  const { f, handed, lane, until, settle, take } = w;
  const say = async (...lines: unknown[]) => {
    for (const line of lines) w.script.harness().emit(line);
    await settle();
  };
  const send = () => void f.agent.converse(FIRST);

  if (way.at === "tasks go" || way.at === "conversation goes") {
    await f.agent.converse("report on the crew");
    await w.finish();
  } else if (way.at === "steer" || way.at === "left with the client") {
    await f.agent.converse("report on the crew");
    await until(() => expect(handed).toHaveLength(1));
    await say(running, take(0), words);
    if (way.at === "left with the client") await say(result("The crew is idle."));
    send();
    await until(() => expect(handed).toHaveLength(2));
    if (way.at === "left with the client") await say(idle);
    else if (way.told === "read") await say(take(1));
  } else {
    send();
    await until(() => expect(reached || handed.length > 0).toBe(true));
    if (way.at === "read") {
      if (!reached) return undefined;
    } else if (way.at === "its retry") {
      if (way.after === "its client exits") w.script.harness().end();
      else {
        await say(running, take(0), words);
        await w.opened[0]?.abort(turnTimeoutErrorMessage(FIRSTMATE_TURN_TIMEOUT_MS));
      }
      await until(() => expect(lane.allFor(FIRSTMATE_RECIPIENT)).toHaveLength(1));
    } else if (way.told !== "handed")
      await say(running, take(0), ...(way.told === "answering" ? [words] : []));
  }

  let handedBefore = 0;
  let digest: unknown[] = [];
  const tasksGone = f.supervisor.purgeAllTasks();
  if (way.at === "tasks go") send();
  const purged = tasksGone
    .then(() => {
      const conversationGone = f.agent.reset();
      if (way.at === "conversation goes") send();
      return conversationGone;
    })
    .then(() => {
      done = true;
      handedBefore = handed.length;
      digest = f.settings.getFirstmateSeatDigest();
    });
  await settle();
  if (way.at === "read" && way.goesOn === "during") goOn();
  // The purge removes real folders, each of these after one of its own.
  for (let look = 0; look < 20; look += 1) await stat(tmpdir());
  await settle();
  letGo();
  await purged;
  goOn();

  await f.agent.converse(LATER);
  await w.finish();
  w.waitOut();
  f.agent.pokeInbox();
  await w.finish();
  const later = handed.slice(handedBefore).find(({ input }) => delivers(input, LATER));
  return {
    leftIn: w.kept(handedBefore, FIRST),
    digest,
    besideLater: (parseServedInput(later ? textOf(later.input) : "") ?? []).filter(
      (segment) => segment.kind === "wake",
    ),
    saved: f.tasks.capture.listAsks().map((ask) => ask.text),
    laterReads: w.reads(LATER),
    lane: lane.allFor(FIRSTMATE_RECIPIENT),
    busy: f.agent.isBusy(),
    failureCard: f.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID),
  };
}

describe("a message sent before a purge", () => {
  it.each(
    WAYS.flatMap((way) =>
      CLOSES.map((closes) => ({ name: Object.values(way).join(", "), way, closes })),
    ),
  )("$name, closing $closes", async ({ way, closes }) => {
    expect(await purgedAround(way, closes)).toEqual(DELETED);
  });

  it.each(
    (["source", "ahead"] as const).flatMap((read) =>
      (["during", "after"] as const).flatMap((goesOn) =>
        CLOSES.map((closes) => ({ read, goesOn, closes })),
      ),
    ),
  )(
    "at each $read read it waits on, which ends $goesOn the purge, closing $closes",
    async ({ read, goesOn, closes }) => {
      let turn = 1;
      for (; ; turn += 1) {
        const left = await purgedAround({ at: "read", read, turn, goesOn }, closes);
        if (!left) break;
        expect(left, `at turn ${turn} of the ${read} read`).toEqual(DELETED);
      }
      expect(turn).toBeGreaterThan(1);
    },
    30_000,
  );
});
