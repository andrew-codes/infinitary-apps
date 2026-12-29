import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { COMMAND_WAIT_MS, isStillRunning } from "../session/stillRunning";
import type { BoundTool, ToolOutput } from "../session/tools";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { SettingsStore } from "../storage/settingsStore";
import { CommandWaits, commandStore } from "./commandWaits";

// Fix C of the investigation of the captain's report that the first mate
// "never finished its turn", and the rule it was built under: "a command that
// is still running is never run twice because its first answer was late". Two
// rules, checked in every order of what can happen around one slow command, on
// the real waits, inbox and settings:
// - a command runs once until a turn has read its answer or its loss;
// - each run's answer or loss reaches the first mate exactly once.
// INF-18694 adds a third, for the captain's Purge task data: nothing about a
// run made before a purge is told after it, now or at a start, and the
// conversation that starts next may make the same call as its own.

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * What can happen around a command: the same call is made (again), its two
 * minutes pass, its turn is cut, it answers, it refuses, a turn reads the
 * lane, the app closes and opens again, the captain purges.
 */
const EVENTS = ["call", "wait", "cut", "answer", "refuse", "read", "restart", "purge"] as const;
type Event = (typeof EVENTS)[number];
const DEPTH = 4;

const flush = () => vi.advanceTimersByTimeAsync(0);

async function play(events: readonly Event[]): Promise<string[]> {
  const faults: string[] = [];
  const db = freshDatabase();
  const inbox = new InboxStore(db);
  const settings = new SettingsStore(db);

  /** Each run of the command: how it settles, whether the app closed on it, and what was told of it. */
  type Run = {
    settle: (failed: boolean) => void;
    settled: boolean;
    closed: boolean;
    left: boolean;
    told: number;
    /** How often it was told when a purge forgot it, which stays its last. */
    purgedAt?: number;
  };
  const runs: Run[] = [];
  /** The runs whose answer or loss the first mate is still owed. */
  const open = () =>
    runs.filter((run) => run.told === 0 && run.purgedAt === undefined && (!run.closed || run.left));

  const start = () => {
    let closed = false;
    const waits = new CommandWaits<null>({
      now: () => Date.now(),
      disposed: () => closed,
      heldTurn: () => null,
      asksOf: () => [],
      store: () => commandStore(settings, inbox),
      drain: () => {},
    });
    waits.recover();
    const tool = waits.bound({
      name: "app_change",
      run: () =>
        new Promise<ToolOutput>((resolve, reject) => {
          const at = runs.length;
          if (open().length > 0) faults.push("ran while an earlier run was unanswered");
          runs.push({
            settle: (failed) =>
              failed ? reject(new Error(`run ${at} refused`)) : resolve({ text: `run ${at} done` }),
            settled: false,
            closed: false,
            left: false,
            told: 0,
          });
        }),
    } as unknown as BoundTool);
    return {
      tool,
      purge: () => {
        waits.forgetAll();
        // The purge empties the lane beside the commands (`FirstmateAgent.reset`).
        inbox.deleteFor(FIRSTMATE_RECIPIENT);
      },
      close: () => {
        closed = true;
      },
    };
  };

  const toldLost = () => {
    const lost = open().find((run) => run.closed);
    if (lost) lost.told += 1;
    else faults.push("a loss was told that never happened");
  };
  const told = (text: string) => {
    if (text.includes("its answer is lost")) return toldLost();
    const at = /run (\d+) (?:done|refused)/.exec(text)?.[1];
    if (at !== undefined) (runs[Number(at)] as Run).told += 1;
  };

  let app = start();
  let turn = new AbortController();
  const call = () => {
    const before = runs.length;
    const owed = open().length > 0;
    void app.tool.run({ action: "project-batch-control", value: {} }, turn.signal).then(
      (output) => {
        if (isStillRunning(output)) {
          const mine = runs[before];
          if (mine) mine.left = true;
        } else told(output.text);
      },
      (error: Error) => told(error.message),
    );
    // A call that runs has started by the time it hands back its promise.
    if (!owed && runs.length === before) faults.push("a call with nothing owed did not run");
  };
  const read = () => {
    for (const row of inbox.pending(FIRSTMATE_RECIPIENT)) {
      const facts = row.facts;
      if (facts?.kind !== "command-answered") continue;
      inbox.markDelivered([row.id]);
      if (facts.outcome === "lost") toldLost();
      else told(facts.answer ?? "");
    }
  };
  const restart = () => {
    // An answer already on the lane is saved there; the rest go with the app.
    for (const run of runs) if (!run.settled) run.closed = true;
    app.close();
    // The closed app's timers end with its process.
    vi.clearAllTimers();
    turn = new AbortController();
    app = start();
  };

  for (const event of events) {
    // One turn runs at a time, so a call its turn still waits on is never made again.
    if (event === "call" && open().some((run) => !run.left && !run.settled)) return faults;
    if (event === "call") call();
    else if (event === "wait") await vi.advanceTimersByTimeAsync(COMMAND_WAIT_MS);
    else if (event === "cut") {
      turn.abort();
      await flush();
      turn = new AbortController();
    } else if (event === "answer" || event === "refuse") {
      const run = runs.find((each) => !each.settled && !each.closed);
      if (!run) return faults;
      run.settled = true;
      run.settle(event === "refuse");
    } else if (event === "purge") {
      app.purge();
      for (const run of runs) run.purgedAt ??= run.told;
    } else if (event === "read") read();
    else restart();
    await flush();
  }
  // Whatever still runs answers now, and the lane is read: every run is then told once.
  for (const run of runs) {
    if (run.settled || run.closed) continue;
    run.settled = true;
    run.settle(false);
  }
  await flush();
  read();
  for (const [at, run] of runs.entries()) {
    // A turn that closed with the app is told of its cut by the app's own line instead.
    const owed = run.purgedAt ?? (run.closed && !run.left ? 0 : 1);
    if (run.told !== owed) faults.push(`run ${at} was told ${run.told} times, not ${owed}`);
  }
  if (settings.getFirstmateLeftCommands().length > 0)
    faults.push("a finished command stayed saved");
  return faults;
}

function* orders(depth: number): Generator<Event[]> {
  if (depth === 0) {
    yield [];
    return;
  }
  for (const rest of orders(depth - 1)) for (const event of EVENTS) yield [...rest, event];
}

it(`runs once and is answered once, in every order of ${DEPTH} events after the first call`, async () => {
  const broken: string[] = [];
  let played = 0;
  for (const order of orders(DEPTH)) {
    const faults = await play(["call", ...order]);
    played += 1;
    if (faults.length > 0) broken.push(`${order.join(" ")}: ${faults.join("; ")}`);
  }
  expect(broken.slice(0, 5)).toEqual([]);
  expect(played).toBe(EVENTS.length ** DEPTH);
}, 240_000);
