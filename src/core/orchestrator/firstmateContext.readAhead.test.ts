import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { decodeContext, fakeClockEachTest, setup } from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { outsideCensus } from "../../../tests/helpers/statementCheck";
import { statementsDuring } from "../../../tests/helpers/statementRuns";
import { initOverflowDir, MESSAGE_EXCERPT_LIMIT } from "../overflow";
import { CardStore } from "../storage/cardStore";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { KeptTaskRecords } from "../storage/keptTaskRecords";
import { ProjectStore } from "../storage/projectStore";
import { TaskLinkStore } from "../storage/taskLinkStore";
import { type TaskRecord, TaskStore } from "../storage/taskRecords";
import { TaskReferenceStore } from "../storage/taskReferenceStore";
import { seedTask } from "../tasks/seedTask";
import type { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { ContextReadAhead } from "./contextReadAhead";
import { type FirstmateContext, OPEN_ASKS_LISTED } from "./firstmateContext";
import { IN_TURN } from "./openWork";

/**
 * The first mate's context text, built with each block's per-task facts read
 * ahead and status lists kept between builds, equals the text built with each
 * task read alone and every list read afresh (`aloneAndAfresh`), on a record
 * shaped like a real one and after each kind of write (INF-15626).
 */

fakeClockEachTest();

const HOUR = 3_600_000;

function card(id: string, taskId: string | undefined, title: string): Card {
  return {
    id,
    ...(taskId ? { taskId } : {}),
    author: taskId ? "crewmate" : "firstmate",
    priority: 30,
    title,
    meta: "crewmate",
    body: `<p>${title}. The change is finished and its checks passed; it needs your choice.</p>`,
    actions: [
      { id: "merge", label: "Merge", variant: "primary", default: true },
      { id: "later", label: "Later", variant: "secondary" },
    ],
    status: "ready",
    createdAt: Date.now(),
  } as Card;
}

/**
 * A record with a captain's record's live shape at a tenth of its size:
 * projects, closed history each with a resolved card, started crew, a
 * backlog with waits, parts, work built on others, follow-ups and card
 * choices, open messages attached across them, open cards with threads and
 * the captain's recent choices.
 */
function realShaped(
  options: Pick<NonNullable<Parameters<typeof setup>[0]>, "mainThreadTurn"> = {},
) {
  const at = Date.now();
  const open: Card[] = [];
  for (let c = 0; c < 8; c += 1) {
    const taskId = c % 4 === 0 ? undefined : `active-${c}`;
    open.push(card(taskId ? `card-${taskId}-${c}` : `card-fm-${c}`, taskId, `Work ${c} waits`));
  }
  const f = setup({
    ...options,
    seedCards: open,
    beforeBoot: ({ db, tasks }) =>
      outsideCensus(() => {
        const cards = new CardStore(db);
        const repoIds = Array.from({ length: 6 }, (_, p) => `repo-${p}`);
        for (const [p, id] of repoIds.entries())
          seedProject(db, { id, name: `project-${p}`, path: join("/projects", `p${p}`) });
        for (let i = 0; i < 120; i += 1) {
          vi.setSystemTime(at - 20 * 24 * HOUR + i * 60_000);
          const id = `closed-${i}`;
          seedTask(tasks, {
            id,
            title: `Closed work ${i}`,
            status: "idle",
            repoId: repoIds[i % 6],
            outcome: `Finished closed work ${i}.`,
            ...(i > 0 && i % 2 === 0
              ? { shape: { kind: "implement", basis: `closed-${i - 1}` } }
              : {}),
          });
          cards.upsert(card(`card-${id}`, id, `Closed work ${i} is done`));
          cards.resolve(`card-${id}`, "merge");
          tasks.close(id, { status: "done", reason: "merged", actor: "host" });
        }
        for (let i = 0; i < 16; i += 1) {
          vi.setSystemTime(at - 2 * 24 * HOUR + i * 60_000);
          seedTask(tasks, {
            id: `active-${i}`,
            title: `Running work ${i}`,
            status: i % 4 === 0 ? "running" : "idle",
            repoId: repoIds[i % 3],
            ...(i % 3 === 0 ? { shape: { kind: "implement", basis: `closed-${i * 7}` } } : {}),
          });
          if (i % 2 === 0) tasks.turns.recordReport(`active-${i}`, { text: `Report ${i}.` });
          // Two restart notes, so the newest has to be the one the line shows.
          if (i % 5 === 0)
            for (const outcome of ["waiting", "stopped"])
              tasks.note(`active-${i}`, `After the app reopened: ${outcome}.`, {
                news: false,
                data: { restartOutcome: { reopenedAt: Date.now(), outcome } },
              });
        }
        for (let i = 0; i < 140; i += 1) {
          vi.setSystemTime(at - 24 * HOUR + i * 1000);
          seedTask(tasks, {
            id: `open-${i}`,
            title: `Queued work ${i}`,
            status: "queued",
            repoId: repoIds[i % 6],
            startPolicy: i % 3 === 0 ? "on-request" : "when-ready",
            ...(i % 5 === 0 && i > 0 ? { blockedBy: [`open-${i - 1}`] } : {}),
            ...(i % 10 === 3 ? { parentId: `active-${i % 16}` } : {}),
            ...(i % 4 === 0
              ? {
                  shape: {
                    kind: "implement",
                    basis: i % 8 === 0 ? `active-${i % 16}` : `closed-${i % 120}`,
                  },
                }
              : {}),
          });
          if (i % 8 === 0)
            tasks.capture.saveOrigin(`open-${i}`, {
              kind: "chose",
              cardId: `card-resolved-${i % 8}`,
              card: `Work ${i % 8} chose`,
              choice: "Build it",
            });
          if (i % 6 === 1)
            tasks.graph.insertLink(
              `open-${i}`,
              `active-${i % 16}`,
              "discovered-from",
              "crewmate",
              Date.now(),
            );
        }
        vi.setSystemTime(at - 3 * HOUR);
        for (let a = 0; a < 8; a += 1) {
          vi.setSystemTime(Date.now() + 60_000);
          tasks.capture.openAsk({ id: `ask-${a}`, text: `Please handle item ${a}.` });
          tasks.capture.attachAsk(`ask-${a}`, `active-${a}`, "tool:spawn_task");
          if (a % 2 === 0) tasks.capture.attachAsk(`ask-${a}`, `open-${a * 3}`, "tool:spawn_task");
          if (a % 3 === 0)
            tasks.capture.attachAsk(`ask-${a}`, `closed-${119 - a}`, "tool:steer_crewmate");
        }
        for (let r = 0; r < 8; r += 1) {
          cards.upsert(card(`card-resolved-${r}`, `active-${(r * 3) % 16}`, `Work ${r} chose`));
          cards.resolve(`card-resolved-${r}`, "merge");
        }
        vi.setSystemTime(at);
      }),
  });
  const cards = new CardStore(f.db);
  outsideCensus(() =>
    open.forEach((shown, c) => {
      cards.appendMessage({ cardId: shown.id, who: "captain", text: `What about item ${c}?` });
      if (c % 2 === 0)
        cards.appendMessage({ cardId: shown.id, who: "crewmate", text: `It is in item ${c}.` });
    }),
  );
  return f;
}

/** Builds the context as it was read before: each task alone, every list afresh. */
function aloneAndAfresh(tasks: TaskService, build: () => string): string {
  const spies = [
    vi.spyOn(tasks, "readAheadTaskFacts").mockImplementation(() => {}),
    vi.spyOn(TaskLinkStore.prototype, "prime").mockImplementation(() => {}),
    vi.spyOn(TaskReferenceStore.prototype, "prime").mockImplementation(() => {}),
    vi.spyOn(TaskStore.prototype, "primeHostRaised").mockImplementation(() => {}),
    vi.spyOn(TaskStore.prototype, "primeLiveChildren").mockImplementation(() => {}),
    // A stamp no kept list was taken at: every list is read again.
    vi.spyOn(KeptTaskRecords.prototype, "stamp").mockImplementation(() => Number.NaN),
    vi.spyOn(CardStore.prototype, "resolutionsOf").mockImplementation(function (
      this: CardStore,
      ids,
    ) {
      return new Map(
        ids.flatMap((id) => {
          const resolution = this.resolutionOf(id);
          return resolution ? [[id, resolution] as const] : [];
        }),
      );
    }),
    vi.spyOn(ProjectStore.prototype, "forRepos").mockImplementation(function (
      this: ProjectStore,
      ids,
    ) {
      return new Map(ids.map((id) => [id, this.forRepo(id)] as const));
    }),
  ];
  try {
    return build();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe("the first mate's context, read a statement per kind", () => {
  it("builds the text reading each task alone builds, on a record shaped like a real one", () => {
    const f = realShaped();
    const build = () => outsideCensus(() => f.agent.buildContextBlock());
    const batched = build();
    expect(batched).toContain("Running work 4");
    expect(batched).toBe(aloneAndAfresh(f.tasks, build));
    // A second build, with the lists kept from the first, still reads the same.
    expect(build()).toBe(batched);
  });

  it("drops a kept list as each kind of write moves it", () => {
    const f = realShaped();
    const cards = new CardStore(f.db);
    const build = () => outsideCensus(() => f.agent.buildContextBlock());
    const writes: [string, () => void][] = [
      [
        "a task filed",
        () => seedTask(f.tasks, { id: "new-1", title: "New work", status: "queued" }),
      ],
      ["a task started", () => f.tasks.starts.claimForDispatch("open-2")],
      [
        "a task closed",
        () => f.tasks.close("open-4", { status: "dropped", reason: "cancelled", actor: "captain" }),
      ],
      ["a report recorded", () => f.tasks.turns.recordReport("active-1", { text: "Halfway." })],
      [
        "a message opened",
        () => {
          f.tasks.capture.openAsk({ id: "ask-new", text: "And the docs?" });
          f.tasks.capture.attachAsk("ask-new", "active-3", "tool:spawn_task");
        },
      ],
      [
        "a choice made",
        () => {
          cards.upsert(card("card-late", "active-5", "Late choice"));
          cards.resolve("card-late", "merge");
        },
      ],
    ];
    build();
    for (const [what, write] of writes) {
      const before = build();
      outsideCensus(write);
      const kept = build();
      expect(kept, what).toBe(aloneAndAfresh(f.tasks, build));
      expect(kept, `${what} moves the text`).not.toBe(before);
    }
  });
});

const contextOf = (f: ReturnType<typeof setup>) =>
  (f.agent as unknown as { context: FirstmateContext }).context;

/** Lets every promise already on its way settle, on the real loop. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Main-thread turns a test hands out one at a time, so it can act between two. */
function heldTurns() {
  const waiting: (() => void)[] = [];
  return {
    mainThreadTurn: () => new Promise<void>((resolve) => waiting.push(resolve)),
    waiting,
    /** Hands out turns until `work` settles, with `between` run before each. */
    async until(work: Promise<void>, between: () => void = () => {}): Promise<void> {
      let done = false;
      const ending = work.finally(() => {
        done = true;
      });
      for (await settled(); !done; await settled()) {
        between();
        waiting.shift()?.();
      }
      await ending;
    },
  };
}

/** Counts whole readings of the crew: its rows are read a few at a time, and one group holds the first. */
function readingsOf(f: ReturnType<typeof setup>) {
  const rows = vi.spyOn(f.supervisor.facts, "startedCrew");
  return {
    count: () =>
      rows.mock.calls.filter(([records]) => records.some(({ id }) => id === "active-0")).length,
    forget: () => rows.mockClear(),
  };
}

/**
 * Holds the clock a reading is sliced and aged by: on a busy computer a real
 * one spreads a reading over more turns, or ages its rows out before the turn.
 */
function holdReadingClock() {
  const at = performance.now();
  const clock = vi.spyOn(performance, "now").mockReturnValue(at);
  onTestFinished(() => clock.mockRestore());
}

describe("the crew rows, read before the turn that serves them (INF-17270)", () => {
  it.each([
    ["a message", (f: ReturnType<typeof setup>) => f.agent.converse("What is running?")],
    [
      "a queued wake",
      (f: ReturnType<typeof setup>) => {
        new InboxStore(f.db).enqueueWake(FIRSTMATE_RECIPIENT, "The checks passed.", "agent");
        return (f.agent as unknown as { drainInbox(): Promise<void> }).drainInbox();
      },
    ],
  ])("serves %s the same text, with no crew row read in its own turn", async (_what, send) => {
    holdReadingClock();
    let turn = 0;
    const f = realShaped({
      mainThreadTurn: async () => {
        await settled();
        turn += 1;
      },
    });
    const context = contextOf(f);
    const facts = f.supervisor.facts;
    const startedCrew = facts.startedCrew.bind(facts);
    const readOn: number[] = [];
    vi.spyOn(facts, "startedCrew").mockImplementation((records) => {
      readOn.push(turn);
      return startedCrew(records);
    });
    const forTurn = context.forTurn.bind(context);
    const served: { on: number; text: string; readWhole: string }[] = [];
    vi.spyOn(context, "forTurn").mockImplementation((...args) => {
      const on = turn;
      const text = forTurn(...args);
      const reads = readOn.length;
      served.push({ on, text, readWhole: context.buildContextBlock() });
      readOn.length = reads;
      return text;
    });
    await send(f);
    expect(f.session.prompts).toHaveLength(1);
    expect(served).toHaveLength(1);
    expect(served[0]?.text).toContain("Running work 4");
    expect(served[0]?.text).toBe(served[0]?.readWhole);
    expect(new Set(readOn)).toEqual(new Set([Number(served[0]?.on) - 1]));
  });

  it("reads them again when something is written before they are served", async () => {
    holdReadingClock();
    const turns = heldTurns();
    const f = realShaped(turns);
    const context = contextOf(f);
    const readings = readingsOf(f);
    let reported = 0;
    const report = () => {
      f.tasks.turns.recordReport(`active-${reported * 2 + 1}`, { text: "Halfway." });
      reported += 1;
    };
    /** Readings made before the turn, with a write after each of the first `writes`. */
    const ahead = async (writes: number) => {
      readings.forget();
      let written = 0;
      await turns.until(
        context.ahead.read(() => false),
        () => {
          if (readings.count() <= written || written >= writes) return;
          written += 1;
          report();
        },
      );
      return readings.count();
    };
    /** Readings made in the turn that builds the context, which says what the record says now. */
    const inTurn = () => {
      readings.forget();
      const text = context.forTurn();
      const read = readings.count();
      expect(text).toBe(context.buildContextBlock());
      return read;
    };

    expect([await ahead(1), inTurn()]).toEqual([2, 0]);
    // Work that never stops writing: the turn reads its own rows in the end.
    expect([await ahead(Number.POSITIVE_INFINITY), inTurn()]).toEqual([3, 1]);
    const undisturbed = await ahead(0);
    report();
    expect([undisturbed, inTurn()]).toEqual([1, 1]);
  });

  // INF-16820's plan, "one line per unclosed task" after a fold: the rows read ahead of that
  // context carry their lines, and rows read before the fold are not served after it.
  it("reads the lines of the context after a fold ahead too, and never serves it rows read before the fold", async () => {
    holdReadingClock();
    const turns = heldTurns();
    const f = realShaped(turns);
    const context = contextOf(f);
    const readings = readingsOf(f);
    const inTurn = () => {
      readings.forget();
      const text = context.forTurn();
      return { text, read: readings.count() };
    };
    await turns.until(context.ahead.read(() => false));
    context.noteFold();
    const own = inTurn();
    expect(own.read).toBe(1);
    expect(own.text).toMatch(/^crew_lines\[/m);
    await turns.until(context.ahead.read(() => false));
    expect(inTurn()).toEqual({ text: own.text, read: 0 });
  });

  // INF-16820 lists every open message after a fold, and INF-17270 keeps the walk of their
  // threads out of the stretch that starts a turn.
  it("walks no message's thread in the turn of any context after a fold, and serves the same text", async () => {
    holdReadingClock();
    const turns = heldTurns();
    const f = realShaped(turns);
    const context = contextOf(f);
    const walks = vi.spyOn(f.supervisor.askEnding, "threadsFor");
    /** The messages whose threads were walked ahead of a turn and in it, one entry per walk. */
    const served = async () => {
      walks.mockClear();
      await turns.until(context.ahead.read(() => false));
      const ahead = walks.mock.calls.map(([asks]) => asks.length);
      walks.mockClear();
      const text = context.forTurn();
      const inTurn = walks.mock.calls.length;
      // What was read ahead serves once, so this one reads for itself.
      expect(text).toBe(context.forTurn());
      expect(walks.mock.calls.length).toBe(inTurn + 1);
      return { ahead, inTurn, text };
    };
    await served();
    context.noteFold();
    const recovery = await served();
    expect([recovery.ahead, recovery.inTurn]).toEqual([[8], 0]);
    expect(recovery.text).toMatch(/^open_ask_lines\[8/m);
    context.delivery.expect(recovery.text);
    context.delivery.read(createHash("sha256").update(recovery.text).digest("hex"));
    const later = await served();
    expect(later.text).not.toMatch(/^crew_lines\[/m);
    expect([later.ahead, later.inTurn]).toEqual([[8], 0]);

    // A whole context follows a compact one with nothing written between: it reads its own list.
    await turns.until(context.ahead.read(() => false));
    context.delivery.reset();
    expect(context.forTurn()).toBe(context.forTurn());
  });

  it("reads them again once they are over a second old", async () => {
    const turns = heldTurns();
    const f = realShaped(turns);
    const context = contextOf(f);
    const readings = readingsOf(f);
    // Whole: from a fraction, adding a second and taking it off again can round to over a second.
    let at = 60_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => at);
    try {
      const inTurnAfter = async (ms: number) => {
        await turns.until(context.ahead.read(() => false));
        at += ms;
        readings.forget();
        context.forTurn();
        return readings.count();
      };
      expect(await inTurnAfter(1_000)).toBe(0);
      expect(await inTurnAfter(1_001)).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps two messages in the order they were sent", async () => {
    const f = realShaped({ mainThreadTurn: settled });
    await Promise.all([f.agent.converse("The first one"), f.agent.converse("The second one")]);
    expect(f.session.prompts).toHaveLength(1);
    expect(f.session.prompts[0]).toContain("The first one");
    expect(f.session.prompts[0]).not.toContain("The second one");
    expect(f.session.steers.filter((text) => text.includes("The second one"))).toHaveLength(1);
  });

  it("reads nothing from a database the app closed while a turn waited", async () => {
    const turns = heldTurns();
    const f = realShaped(turns);
    const sending = f.agent.converse("What is running?");
    await vi.waitFor(() => expect(turns.waiting).not.toHaveLength(0));
    f.agent.dispose();
    f.db.close();
    await turns.until(sending);
    expect(f.session.prompts).toEqual([]);
  });

  it("reads a long crew over several turns, and one context at a time", async () => {
    let clock = 0;
    let turn = 0;
    let reading = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const read = new Map<string, number>();
      const records = Array.from({ length: 100 }, (_, i) => ({ id: `t${i}` }) as TaskRecord);
      const ahead = new ContextReadAhead({
        mainThreadTurn: async () => {
          await settled();
          turn += 1;
        },
        stamp: () => "still",
        together: (part) => part(),
        roster: () => {
          reading += 1;
          return records;
        },
        rows: (some) => {
          clock += 10;
          const at = `reading ${reading}, turn ${turn}`;
          read.set(at, (read.get(at) ?? 0) + some.length);
          return some.map(({ id }) => ({ id, value: {} }));
        },
        asks: () => undefined,
        others: [],
      });
      await Promise.all([ahead.read(() => false), ahead.read(() => false)]);
      const turns = (which: number, first: number) =>
        [16, 16, 16, 16, 16, 16, 4].map((rows, i) => [`reading ${which}, turn ${first + i}`, rows]);
      expect([...read]).toEqual([...turns(1, 1), ...turns(2, 9)]);
      expect(ahead.take()?.rows.map((row) => row.id)).toEqual(records.map(({ id }) => id));
      expect(ahead.take()).toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });

  it("writes no file for a long report, which the context never shows", () => {
    const f = realShaped();
    f.tasks.turns.recordReport("active-1", { text: "r".repeat(MESSAGE_EXCERPT_LIMIT + 1) });
    const files = scratchDir("infinitary-context-overflow-");
    initOverflowDir(files);
    expect(f.agent.buildContextBlock()).toContain("Running work 1");
    expect(readdirSync(files)).toEqual([]);
    expect(f.supervisor.facts.crewStatus("active-1")[0]?.lastReport).toContain(files);
    expect(readdirSync(files)).toHaveLength(1);
  });
});

describe("the open messages a context lists (INF-17270)", () => {
  it("lists the newest of every kind and walks the threads of those alone", () => {
    const f = realShaped();
    const capture = f.tasks.capture;
    const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);
    outsideCensus(() => {
      later(1);
      capture.openAsk({ id: "in-turn-old", text: "Still being read." });
      for (let m = 0; m < 14; m += 1) {
        later(1);
        seedTask(f.tasks, { id: `late-work-${m}`, title: `Late work ${m}`, status: "running" });
        capture.openAsk({ id: `late-${m}`, text: `Please also do ${m}.` });
        capture.attachAsk(`late-${m}`, `late-work-${m}`, "tool:spawn_task");
        capture.closeAsk(`late-${m}`, "closed");
      }
      later(1);
      capture.openAsk({ id: "in-turn-new", text: "And this one." });
    });
    const { result, runs } = statementsDuring(f.db, () => f.agent.buildContextBlock());
    const context = decodeContext(result);
    const listed = Array.from({ length: OPEN_ASKS_LISTED - 1 }, (_, i) => 13 - i);
    expect(context.open_asks).toEqual([
      expect.objectContaining({ ask_id: "in-turn-new", state: IN_TURN }),
      ...listed.map((m) =>
        expect.objectContaining({
          ask_id: `late-${m}`,
          state: "working",
          running: [expect.stringContaining(`Late work ${m}`)],
        }),
      ),
    ]);
    // Three late ones, the older one in a turn and the fixture's own eight.
    expect(context.open_asks_unlisted).toBe("12 more, older, are not listed.");
    const asked = new Set(JSON.stringify(runs.map((run) => run.args)).match(/late-\d+/g));
    expect([...asked].sort()).toEqual(listed.map((m) => `late-${m}`).sort());
  });
});
