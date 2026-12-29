import { parseServedInput } from "@shared/servedFrame";
import { describe, expect, it, vi } from "vitest";
import { heldTools } from "../../../tests/helpers/fakeSession";
import {
  type FakeSession,
  fakeClockEachTest,
  fakeSession,
  notifyProse,
  setup,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import { BoundsWatcher } from "../session/bounds";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { INTERRUPTED_CALL_REFUSAL } from "./firstmateInterrupt";

fakeClockEachTest();

/*
 * The captain's ask of 2026-12-27 and INF-19806's approved piece "end-turn":
 * an interrupt always ends the first mate's turn, and "No command runs twice,
 * no message is lost".
 *
 * Rules, from those words:
 *  1. Every command the interrupted turn asked for runs once and answers once,
 *     and one its old session asks for after the press runs never.
 *  2. The message the turn was on, and each it had read, is served again only
 *     by its Try again, and then once; every message it had not read and every
 *     background update it was reading is served again by itself, once.
 *
 * Bounded check, on the real agent, watcher, lane and command code over a
 * scripted session: every order of
 *   what the turn was on (a message, or a background update)
 *   x a second message sent into it (none, read, or not read)
 *   x a command it waits on (none, or one that answers with the stop, before
 *     the next turn, during it, or after Try again)
 *   x what its session does with the stop (ends in time, or its prompt returns
 *     late: never, before the next turn, or during it)
 *   x Try again (never, at once, during the next turn, or twice).
 */

type Case = {
  on: "message" | "update";
  second: "none" | "read" | "unread";
  command: "none" | "with-stop" | "before-next" | "during-next" | "after-retry";
  returns: "in-time" | "never" | "before-next" | "during-next";
  retry: "never" | "at-once" | "during-next" | "twice";
};

const MESSAGE = "start the next batch now";
const SECOND = "and count the lanterns";
const REPORT = "[fm-op] the rigging report is in";
const NEXT = "are you there?";
const BATCH = {
  action: "project-batch-control" as const,
  value: { repoId: "infinitary", control: "start-now" },
  // A part of the message, so the command's own answer never quotes the whole of it.
  evidence: "start the next batch",
};
const LATE_BATCH = { ...BATCH, value: { repoId: "infinitary", control: "hold" } };

const CASES: Case[] = (["message", "update"] as const).flatMap((on) =>
  (["none", "read", "unread"] as const).flatMap((second) =>
    (["none", "with-stop", "before-next", "during-next", "after-retry"] as const)
      // The command is the captain's ask, so a background update asks for none.
      .filter((command) => on === "message" || command === "none")
      .flatMap((command) =>
        (["in-time", "never", "before-next", "during-next"] as const).flatMap((returns) =>
          (["never", "at-once", "during-next", "twice"] as const)
            // Nothing waits for Try again after a turn that read no message.
            .filter((retry) => on === "message" || second === "read" || retry === "never")
            .map((retry): Case => ({ on, second, command, returns, retry })),
        ),
      ),
  ),
);

const delivers = (input: string, words: string): boolean =>
  (parseServedInput(input) ?? []).some(
    (segment) => segment.kind !== "context" && segment.body.includes(words),
  );

async function run(c: Case) {
  const sessions: FakeSession[] = [];
  const watcher = new BoundsWatcher({ now: () => Date.now(), register: () => () => {} });
  const f = setup({
    now: () => Date.now(),
    piSeat: async (spec) => {
      const session = fakeSession();
      let close = () => {};
      const closed = new Promise<void>((resolve) => {
        close = resolve;
      });
      session.closed = () => closed;
      session.abort = async () => {
        if (sessions[0] === session && c.returns !== "in-time") return;
        session.emitTurnFailed("Request was aborted.");
        session.resolveNextPrompt();
      };
      session.dispose = () => {
        if (!session.isStreaming()) close();
      };
      session.letGoNow = close;
      sessions.push(session);
      return watcher
        .factory({
          backend: "pi",
          controlProfile: session.controlProfile,
          open: async () => session,
        })
        .open(spec);
    },
  });
  const commands: { value: unknown; answer: () => void }[] = [];
  f.agent.bindAppDispatch(async (channel, value) => {
    if (channel !== "inf:repos:batch-control") return [] as never;
    await new Promise<void>((answer) => commands.push({ value, answer }));
    f.agent.appActionRecorded(`op-${commands.length}`, BATCH.action, BATCH.value);
    return { outcome: "started" } as never;
  });
  const call = (params: unknown) => {
    const tool = heldTools(f.specs[0]).find(({ name }) => name === "app_change");
    if (!tool) throw new Error("the first mate holds no app_change");
    return tool.run(params, undefined);
  };
  const settle = async () => {
    await tick();
    await tick();
  };
  const old = () => sessions[0] as FakeSession;
  const comesBack = async (when: Case["returns"]) => {
    if (c.returns !== when) return;
    old().emitDelta("The late words of a turn that is over.");
    old().emitTurnEnd("Late.");
    old().resolveNextPrompt();
    await settle();
  };
  const answers = async (when: Case["command"]) => {
    if (c.command !== when) return;
    commands[0]?.answer();
    await settle();
  };
  const finish = async () => {
    for (let turn = 0; turn < 8; turn += 1) {
      const session = sessions.at(-1);
      if (!session || session === old() || !f.agent.isBusy()) return;
      session.emitTurnEnd("Noted.");
      session.resolveNextPrompt();
      await settle();
    }
    throw new Error("the first mate was still served turns after 8 rounds");
  };

  if (c.on === "message") await f.agent.converse(MESSAGE);
  else notifyProse(f.db, f.agent, REPORT, "crewmate-report");
  await tick();
  if (c.second === "unread") old().holdSteers();
  if (c.second !== "none") await f.agent.converse(SECOND);
  const called = c.command === "none" ? undefined : call(BATCH);
  await vi.advanceTimersByTimeAsync(0);
  const asks = f.tasks.capture.listOpenAsks();
  const askOf = (text: string) => asks.find((ask) => ask.text === text)?.id;

  const pressed = f.agent.stop.interrupt(f.agent.stop.interruptible()?.id ?? "nothing runs");
  if (c.command === "with-stop") commands[0]?.answer();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await pressed).toBe("interrupted");
  await settle();
  await called;
  // Its old session goes on asking, as a client that ignored its stop may.
  await expect(call(LATE_BATCH)).rejects.toThrow(INTERRUPTED_CALL_REFUSAL);

  const held = [...(c.on === "message" ? [MESSAGE] : []), ...(c.second === "read" ? [SECOND] : [])];
  const again = () => held.map((words) => f.agent.stop.tryAgain(askOf(words) ?? "no such message"));
  const nowServed = (words: string) =>
    sessions
      .slice(1)
      .flatMap((session) => session.prompts.concat(session.steers))
      .filter((input) => delivers(input, words)).length;
  for (const words of held) expect(nowServed(words)).toBe(0);

  await comesBack("before-next");
  await answers("before-next");
  if (c.retry === "at-once" || c.retry === "twice") expect(again()).toEqual(held.map(() => true));
  if (c.retry === "twice") expect(again()).toEqual(held.map(() => false));
  await tick();
  await f.agent.converse(NEXT);
  await tick();
  await comesBack("during-next");
  await answers("during-next");
  if (c.retry === "during-next") expect(again()).toEqual(held.map(() => true));
  await answers("after-retry");
  await settle();
  await finish();

  const lane = new InboxStore(f.db);
  const left = [...lane.allFor(FIRSTMATE_RECIPIENT), ...lane.inFlight(FIRSTMATE_RECIPIENT)];
  const outcome = {
    commandsRun: commands.length,
    answersServed: nowServed("The answer you were told to wait for"),
    message: nowServed(MESSAGE),
    second: nowServed(SECOND),
    report: nowServed("the rigging report is in"),
    next: nowServed(NEXT),
    left: left.length,
    busy: f.agent.isBusy(),
  };
  f.agent.dispose();
  return outcome;
}

describe("every order of a turn's interrupt, its late return, its command and Try again", () => {
  it("runs no command twice and loses no message", async () => {
    const wrong: unknown[] = [];
    for (const c of CASES) {
      const retried = c.retry === "never" ? 0 : 1;
      const held = (c.on === "message" ? 1 : 0) + (c.second === "read" ? 1 : 0);
      const expected = {
        commandsRun: c.command === "none" ? 0 : 1,
        answersServed: c.command === "none" ? 0 : 1,
        message: c.on === "message" ? retried : 0,
        second: c.second === "unread" ? 1 : c.second === "read" ? retried : 0,
        report: c.on === "update" ? 1 : 0,
        next: 1,
        left: retried ? 0 : held,
        busy: false,
      };
      const got = await run(c).catch((caught: unknown) => ({ threw: String(caught) }));
      if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push({ c, got, expected });
    }
    expect(CASES).toHaveLength(264);
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 180_000);
});
