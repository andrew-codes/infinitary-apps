import type { FmEvent } from "@shared/events";
import { describe, expect, it } from "vitest";
import { afterDueTimers, interruptedJobNote, recoverAtBoot } from "./bootRecovery";
import { PANELS_SAFE_MODE_NOTE } from "./personal/panelLines";
import { openInMemoryDatabase } from "./storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore, SUPERVISION_RECIPIENT } from "./storage/inboxStore";

/**
 * Boot recovery (src/core/bootRecovery.ts), held at the unit layer when the
 * app wiring was split into its owners (INF-2625's plan): the one line a
 * stranded job that wakes nobody gets (WI-13), owned here word for word, and
 * the order boot says and sweeps what the last launch left.
 */

const titles: Record<string, string> = { "task-1": "Fix the login page" };
const titleOf = (taskId: string) => titles[taskId];

describe("interruptedJobNote", () => {
  it("says the first mate's job was stopped when the app quit, as a line with no task", () => {
    expect(
      interruptedJobNote(
        { ownerId: "firstmate", command: "pnpm test", interrupted: "quit" },
        titleOf,
      ),
    ).toEqual({
      type: "firstmate_note",
      text: 'Your first mate\'s background job "pnpm test" was stopped when the app quit.',
    });
  });

  it("names a crewmate's task by its title and puts the line on that task", () => {
    expect(
      interruptedJobNote(
        { ownerId: "task-1", command: "pnpm build", interrupted: "crash" },
        titleOf,
      ),
    ).toEqual({
      type: "firstmate_note",
      text: '"Fix the login page"\'s background job "pnpm build" was running when the app quit unexpectedly. It may have kept running, even to the end.',
      taskId: "task-1",
    });
  });

  it("names a task with no title by its id, and only the command's first 80 characters", () => {
    const command = `node ${"x".repeat(200)}`;
    const note = interruptedJobNote({ ownerId: "task-9", command, interrupted: "quit" }, titleOf);
    expect(note.text).toBe(
      `"task-9"'s background job "${command.slice(0, 80)}" was stopped when the app quit.`,
    );
    expect(note.taskId).toBe("task-9");
  });
});

/** A boot with the crew's sweeps recorded in the order they ran. */
function boot(options: { enteredSafeMode: boolean; sweepRead?: Promise<void>; jobPages?: number }) {
  const db = openInMemoryDatabase();
  const inbox = new InboxStore(db, { now: () => 5_000 });
  const happened: string[] = [];
  const events: FmEvent[] = [];
  return {
    inbox,
    happened,
    events,
    run: () =>
      recoverAtBoot({
        enteredSafeMode: options.enteredSafeMode,
        jobs: {
          recoverInTurns: async (nextTurn) => {
            happened.push("job ends");
            if (!options.jobPages) return;
            for (let page = 1; page < options.jobPages; page++) {
              await nextTurn();
              happened.push("job ends");
            }
          },
        },
        supervisor: {
          reconcileCutOffs: () => void happened.push("cut-offs"),
          costLimits: { clearClosed: () => void happened.push("closed tasks' cost cards") },
          steer: { resumeCrossing: () => void happened.push("cut-off copies") },
          watch: {
            announceCarryOn: () => void happened.push("carry-on"),
            sweepInbox: async (now) => void happened.push(`inbox sweep at ${now}`),
            reconcileIdleInTurns: async (now) => void happened.push(`idle sweep at ${now()}`),
            holdJobDeliveries: () => {
              happened.push("job end deliveries held");
              return () => void happened.push("job end deliveries start");
            },
          },
          turns: { tellCrashHolds: () => void happened.push("crash holds") },
        },
        inbox,
        sweepRead: options.sweepRead ?? Promise.resolve(),
        now: () => 5_000,
        broadcastEvent: (event) => {
          events.push(event);
          happened.push(`line: ${event.type === "firstmate_note" ? event.text : event.type}`);
        },
      }),
  };
}

describe("recoverAtBoot", () => {
  it("says safe mode, holds lanes whose copies were cut off, tells the job ends the last run left, then hears cut-offs before the sweeps", async () => {
    const { happened, run } = boot({ enteredSafeMode: true });
    await run();
    // A crewmate's job end must be on its lane before the inbox sweep delivers it. A steer's
    // copies the last run cut off hold its lane before either can serve it (INF-8095).
    expect(happened).toEqual([
      `line: ${PANELS_SAFE_MODE_NOTE}`,
      "cut-off copies",
      "job end deliveries held",
      "job ends",
      "job end deliveries start",
      "closed tasks' cost cards",
      "cut-offs",
      "carry-on",
      "crash holds",
      "inbox sweep at 5000",
      "idle sweep at 5000",
    ]);
  });

  it("says nothing of safe mode on a launch that did not enter it", async () => {
    const { events, happened, run } = boot({ enteredSafeMode: false });
    await run();
    expect(events).toEqual([]);
    expect(happened).toEqual([
      "cut-off copies",
      "job end deliveries held",
      "job ends",
      "job end deliveries start",
      "closed tasks' cost cards",
      "cut-offs",
      "carry-on",
      "crash holds",
      "inbox sweep at 5000",
      "idle sweep at 5000",
    ]);
  });

  it("hands wakes parked on the retired supervision lane to the first mate", async () => {
    const { inbox, run } = boot({ enteredSafeMode: false });
    const first = inbox.enqueue(SUPERVISION_RECIPIENT, "a crewmate reported");
    const second = inbox.enqueue(SUPERVISION_RECIPIENT, "a check finished");
    const own = inbox.enqueue(FIRSTMATE_RECIPIENT, "the captain asked");
    await run();
    expect(inbox.allFor(SUPERVISION_RECIPIENT)).toEqual([]);
    expect(
      inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .map((row) => row.id)
        .sort((a, b) => a - b),
    ).toEqual([first, second, own].sort((a, b) => a - b));
  });

  // INF-15995: with the idle sweep in it, the start's one stretch of the main
  // thread came near the freeze line on a slow processor. The freeze recorder's
  // beat is a timer set before recovery, due later than one recovery sets but
  // overdue once the rest of the start has run, which is when its turn comes.
  it("runs the idle sweep after a beat that came due while the start ran", async () => {
    const { happened, run } = boot({ enteredSafeMode: false });
    setTimeout(() => happened.push("beat"), 10);
    const recovered = run();
    expect(happened.at(-1)).toBe("job ends");
    const startEnds = performance.now() + 15;
    while (performance.now() < startEnds);
    await recovered;
    expect(happened.slice(-2)).toEqual(["beat", "idle sweep at 5000"]);
  });

  // INF-17511: told in one stretch, the last run's job ends made alpha
  // 0.8.21-alpha.263's longest freeze at its start, 612 ms. The freeze
  // recorder's beat that came due meanwhile runs between their pages.
  it("tells the job ends a page per turn, with a beat that came due between pages, and delivers them after the last", async () => {
    const { happened, run } = boot({ enteredSafeMode: false, jobPages: 3 });
    setTimeout(() => happened.push("beat"), 10);
    const recovered = run();
    const startEnds = performance.now() + 15;
    while (performance.now() < startEnds);
    await recovered;
    expect(happened).toEqual([
      "cut-off copies",
      "job end deliveries held",
      "job ends",
      "beat",
      "job ends",
      "job ends",
      "job end deliveries start",
      "closed tasks' cost cards",
      "cut-offs",
      "carry-on",
      "crash holds",
      "inbox sweep at 5000",
      "idle sweep at 5000",
    ]);
  });

  // INF-17647: with none of the record in the system's file cache, the sweep
  // waited for the disk on the main thread, so the database thread reads its
  // rows first.
  it("waits with the idle sweep until the rows it reads are read ahead", async () => {
    let read = () => {};
    const sweepRead = new Promise<void>((resolve) => {
      read = resolve;
    });
    const { happened, run } = boot({ enteredSafeMode: false, sweepRead });
    const recovered = run();
    await afterDueTimers();
    await afterDueTimers();
    expect(happened.at(-1)).toBe("inbox sweep at 5000");
    read();
    await recovered;
    expect(happened.at(-1)).toBe("idle sweep at 5000");
  });
});
