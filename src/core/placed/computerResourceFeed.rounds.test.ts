import { randomUUID } from "node:crypto";
import type { LoadEndedRun } from "@shared/load";
import {
  RESOURCE_DEMAND_LEASE_MS,
  RESOURCE_REFRESH_MS,
  RESOURCE_TASK_USE_REFRESH_MS,
} from "@shared/resources";
import { afterAll, describe, expect, it, vi } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { keptLoadRunInEvent, keptLoadRunOf } from "../tasks/keptLoadRuns";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ComputerLoads } from "./computerLoads";
import { ComputerResourceFeed, crewAtWork } from "./computerResourceFeed";

// INF-13791's diagnosis of alpha.193's stalls: a heavy run that ended was kept
// on its task inside the resource feed's two-second round, the task record's
// change listener reached the feed before that round set its next timer and
// started a round of its own, and the first round then set a second timer over
// it. Each such note added a loop for good: on a Mac mini running crew work all
// day the feed grew from 8 loops a round to about 2,600.
//
// The fixture is the home's own wiring (`homeDevices.ts`): the real task
// record, whose change listeners run inside its write, and the real
// `ComputerLoads`, which keeps this computer's ended runs on their tasks when
// the feed refreshes it. This computer's line is stood in by its ended runs
// and no waiting run, since no step here queues one. The ended run is one this
// computer's line measured: a unit test run declaring 1 processor and 2 GiB
// that peaked at 4,476 MiB over 8 readings.
//
// The rounds counted are the timers the feed sets, never the fake clock's
// count: the unit cohort shares a worker across files, so that count also
// holds any timer other files' leftover work sets while this file's fake clock
// is installed, and in one branch check it read two after a round in an order
// whose feed holds one.
//
// The clocks are Node's: the feed reads `performance.now()`, to fractions of a
// millisecond, while a timer counts whole milliseconds from when it was set,
// and a push to the windows takes part of a millisecond (PUSH_MS).
const PUSH_MS = 0.4;

const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
let seeded = 0;

const crewWork = () =>
  seedTask(tasks, {
    id: `task-${++seeded}`,
    title: "Fix the ledger totals",
    intent: { goal: "Fix the ledger totals.", userWords: "The ledger totals are off by a cent." },
    status: "running",
  });

/** A task that only waits on the captain, keeping nothing going. */
const waitingOnCaptain = () =>
  seedTask(tasks, {
    id: `task-${++seeded}`,
    title: "Fix the ledger totals",
    intent: { goal: "Fix the ledger totals.", userWords: "The ledger totals are off by a cent." },
    status: "completed",
    outcome: "Fixed the rounding in the ledger totals; the merge card is up.",
  });

/** The home with crew work at its start, or at rest with one task waiting on the captain. */
function home(atWork = true) {
  const work = atWork ? [crewWork()] : [];
  const first = work[0] ?? waitingOnCaptain();
  if (!first) throw new Error("No crew work was seeded");
  let ended: LoadEndedRun[] = [];
  const loads = new ComputerLoads({
    local: {
      snapshot: () => ({ runs: [] }),
      reconsider: () => {},
      taskIds: () => [],
      endedRuns: () => ended,
      endedKept: (ids) => {
        ended = ended.filter((run) => !ids.includes(run.id));
      },
    },
    work: {
      ask: async () => undefined,
      inReach: () => false,
      takesCurrentWork: () => false,
      onWorkDevice: () => () => {},
    },
    overrides: () => [],
    moving: () => [],
    ended: (computerId, runs, at) =>
      tasks.keepLoadRuns(
        runs.map((run) => ({ taskId: run.taskId, run: keptLoadRunOf(run, computerId, at) })),
      ),
  });
  let windowsPc = true;
  let computersChanged = () => {};
  let contact: (contact: { deviceId: string }) => void = () => {};
  let writeInPush = false;
  let sends = 0;
  const rounds: number[] = [];
  const asked: (string | null)[] = [];
  /** When a sample last began on each computer, on the feed's clock. */
  const lastAsked = new Map<string | null, number>();
  /**
   * Each round its timer started that went on: the listed computers no sample
   * began on since the round was due, and the computers it asked.
   */
  const roundsAsked: { due: (string | null)[]; asked: (string | null)[] }[] = [];
  /** The rounds the feed set and that have not yet run or been cancelled. */
  const waiting = new Set<() => void>();
  const listed = () => [
    { computerId: null, label: "This computer" },
    { computerId: "mbp", label: "MacBook Pro" },
    ...(windowsPc ? [{ computerId: "pc", label: "Windows PC" }] : []),
  ];
  const feed = new ComputerResourceFeed({
    resources: {
      read: () => ({ status: "unknown", reason: "missing" }),
      refresh: async (computerId) => {
        asked.push(computerId);
        lastAsked.set(computerId, performance.now());
        if (computerId === null) rounds.push(Date.now());
        return { status: "unknown", reason: "missing" };
      },
      sampledAt: () => undefined,
    },
    computers: listed,
    onComputers: (listener) => {
      computersChanged = listener;
      return () => {};
    },
    onWork: (listener) => tasks.onChange(() => listener()),
    onContact: (listener) => {
      contact = listener;
      return () => {};
    },
    working: () =>
      crewAtWork({ workDevices: () => tasks.workingDevices() }, { active: false }, loads),
    load: (computerId) => loads.read(computerId),
    refreshLoad: (computerId) => loads.refresh(computerId),
    setTimer: (run, ms) => {
      const dueAt = performance.now() + ms;
      const timer = setTimeout(() => {
        waiting.delete(cancel);
        const due = listed()
          .map(({ computerId }) => computerId)
          .filter((computerId) => (lastAsked.get(computerId) ?? -Infinity) < dueAt);
        const [sent, from] = [sends, asked.length];
        run();
        // A round that goes on pushes before it asks; one that finds nothing asking ends silent.
        if (sends > sent) roundsAsked.push({ due, asked: asked.slice(from) });
      }, ms);
      const cancel = () => {
        waiting.delete(cancel);
        clearTimeout(timer);
      };
      waiting.add(cancel);
      return cancel;
    },
    emit: () => {
      sends++;
      vi.advanceTimersByTime(PUSH_MS);
      // A push's listeners can write a task, as the steer for a quiet heavy run does.
      if (writeInPush) {
        writeInPush = false;
        tasks.note(first.id, "Asked the crewmate how the ledger tests are going.", {
          news: false,
        });
      }
    },
  });
  return {
    feed,
    first,
    roundsAsked: () => roundsAsked,
    roundsWaiting: () => waiting.size,
    runEnds: () => {
      ended = [
        ...ended,
        {
          id: randomUUID(),
          taskId: first.id,
          how: "released",
          demand: { cpu: 1, memoryBytes: 2048 * 1024 ** 2 },
          peakBytes: 4476 * 1024 ** 2,
          readings: 8,
          endedAgoMs: 0,
          waitedMs: 0,
          ranMs: 16_000,
        },
      ];
    },
    writeInNextPush: () => {
      writeInPush = true;
    },
    pairingChanges: () => {
      windowsPc = !windowsPc;
      computersChanged();
    },
    reconnects: () => contact({ deviceId: "mbp" }),
    workEnds: () => {
      for (const task of work.splice(0))
        tasks.close(task.id, { status: "dropped", reason: "cancelled", actor: "host" });
    },
    workStarts: () => {
      work.push(crewWork());
    },
    working: () => work.length > 0,
    kept: () => tasks.timeline(first.id).filter((event) => keptLoadRunInEvent(event)).length,
    sends: () => sends,
    /** When this computer's rounds began. */
    rounds: () => rounds,
    dispose: () => {
      feed.dispose();
      loads.dispose();
      for (const task of work.splice(0))
        tasks.close(task.id, { status: "dropped", reason: "cancelled", actor: "host" });
      if (!atWork) tasks.close(first.id, { status: "dropped", reason: "cancelled", actor: "host" });
    },
  };
}

describe("a task change heard inside a resource round", () => {
  it("keeps one round going when a heavy run that ended is kept inside one", async () => {
    vi.useFakeTimers();
    const h = home();
    try {
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
      h.runEnds();
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
      expect(h.kept()).toBe(1);
      const before = h.sends();
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
      expect(h.roundsWaiting()).toBe(1);
      // The round's own push, then one for each of the three computers' readings.
      expect(h.sends() - before).toBe(4);
    } finally {
      h.dispose();
      vi.useRealTimers();
    }
  });
});

// The rules, whatever order its ten steps come in. INF-13791's, that rounds
// stay at one loop per two seconds: the feed never has more than one round
// waiting, and has one while crew work or a window asks for readings.
// INF-16323's approved plan (part idle-info), that a task record's Use cell
// alone may wait four: while crew work goes on or a full-rate reader asks, a
// round follows within two seconds, and while only a Use cell asks, within
// four. INF-16779's, from a lab trial on a Mac where two rounds in a minute
// took no sample, finding the last one 1,999.3 and 1,999.1 ms old: every round
// the timer starts that goes on asks every listed computer no sample began on
// since the round was due.
// A bounded check rather than a spec check, though the rules are about orders:
// every order up to BOUND runs on the real feed, task record and loads, so no
// written copy of the design stands between the check and the code. A
// screen's lease running out is past the bound: BOUND rounds are shorter than
// RESOURCE_DEMAND_LEASE_MS.
const BOUND = 4;
const STEPS = [
  /** Two seconds pass: the waiting round runs and its readings come back. */
  "round",
  /** A heavy run on this computer leaves its line, kept on its task by this computer's next refresh. */
  "run-ends",
  /** A task write outside any round. */
  "task-write",
  /** The next push's listener writes a task. */
  "write-in-push",
  /** The Windows PC is paired or removed. */
  "pairing-changes",
  /** The MacBook Pro's connection is made again. */
  "reconnects",
  /** A window reads the computers' resources. */
  "window-reads",
  /** A task record's Use cell reads them. */
  "use-reads",
  /** The crew work ends: its tasks close. */
  "work-ends",
  /** New crew work starts. */
  "work-starts",
] as const;
type Step = (typeof STEPS)[number];

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of sequences(length - 1)) for (const step of STEPS) yield [...shorter, step];
}

async function check(sequence: readonly Step[], atWork: boolean): Promise<void> {
  const h = home(atWork);
  let windowLeaseEnds = Number.NEGATIVE_INFINITY;
  let useLeaseEnds = Number.NEGATIVE_INFINITY;
  const where = (after: string) =>
    `after ${after} in: ${sequence.join(", ") || "nothing"}, ${atWork ? "at work" : "at rest"}`;
  let roundsSeen = 0;
  const holds = (after: string) => {
    for (const round of h.roundsAsked().slice(roundsSeen))
      expect(new Set(round.asked), `computers a round asked ${where(after)}`).toEqual(
        new Set(round.due),
      );
    roundsSeen = h.roundsAsked().length;
    const waiting = h.roundsWaiting();
    expect(waiting, `rounds waiting ${where(after)}`).toBeLessThanOrEqual(1);
    if (h.working() || Date.now() < windowLeaseEnds || Date.now() < useLeaseEnds)
      expect(waiting, `no round waiting while asked for ${where(after)}`).toBe(1);
  };
  try {
    holds("the feed began");
    for (const [index, step] of sequence.entries()) {
      if (step === "round") {
        const before = Date.now();
        const full = h.working() || before < windowLeaseEnds;
        const asked = full || before < useLeaseEnds;
        await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
        const last = h.rounds().at(-1) ?? Number.NEGATIVE_INFINITY;
        // A full-rate ask held through these two seconds: a round began in them.
        if (full)
          expect(last, `a round within two seconds ${where(`step ${index + 1}`)}`).toBeGreaterThan(
            before,
          );
        // Any ask held: a round began within the last four seconds.
        if (asked)
          expect(last, `a round within four seconds ${where(`step ${index + 1}`)}`).toBeGreaterThan(
            Date.now() - RESOURCE_TASK_USE_REFRESH_MS,
          );
      } else if (step === "run-ends") h.runEnds();
      else if (step === "task-write")
        tasks.note(h.first.id, "Ran the ledger tests: 41 passed.", { news: false });
      else if (step === "write-in-push") h.writeInNextPush();
      else if (step === "pairing-changes") h.pairingChanges();
      else if (step === "reconnects") h.reconnects();
      else if (step === "window-reads") {
        h.feed.read();
        windowLeaseEnds = Date.now() + RESOURCE_DEMAND_LEASE_MS;
      } else if (step === "use-reads") {
        h.feed.readForUse();
        useLeaseEnds = Date.now() + RESOURCE_DEMAND_LEASE_MS;
      } else if (step === "work-ends") h.workEnds();
      else h.workStarts();
      holds(`step ${index + 1}`);
    }
  } finally {
    h.dispose();
    vi.clearAllTimers();
  }
}

// Split by the first two steps, so each test checks 111 sequences from each
// start well within the unit cohort's own time limit (docs/test-cohorts.md).
// Both starts: from crew work a slow wait takes three steps to set (a Use
// cell's read, the work's end and a round), and a full-rate ask and a round
// after it take five, past the bound, while at rest a Use cell's read sets
// one at once.
describe(`the resource feed keeps one round waiting at most, one while asked, the cadence each ask holds, and asks every computer each round, in every order of its ${STEPS.length} steps up to ${BOUND} long`, () => {
  let checked = 0;
  afterAll(() => {
    // 1 + 10 + 100 + 1,000 + 10,000 sequences, from each start.
    expect(checked).toBe(2 * 11_111);
  });

  const run = async (sequence: readonly Step[]) => {
    for (const atWork of [true, false]) {
      vi.useFakeTimers();
      try {
        await check(sequence, atWork);
        checked++;
      } finally {
        vi.useRealTimers();
      }
    }
  };

  it("with fewer than two steps", async () => {
    for (let length = 0; length < 2; length += 1)
      for (const sequence of sequences(length)) await run(sequence);
  });

  for (const start of sequences(2))
    it(`starting ${start.join(", ")}`, async () => {
      for (let length = 0; length <= BOUND - 2; length += 1)
        for (const rest of sequences(length)) await run([...start, ...rest]);
    });
});
