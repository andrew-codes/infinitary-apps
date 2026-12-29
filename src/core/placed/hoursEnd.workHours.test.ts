import type { WorkHours } from "@shared/workHours";
import { describe, expect, it } from "vitest";
import {
  hoursHost,
  hoursTask,
  MACBOOK,
  MINI,
  NIGHTS,
  type Seen,
  type TaskFacts,
} from "./hoursEndTestKit";

/**
 * INF-16603's plan, part 1, item 5: the hours-end sweep reads each
 * computer's own work hours, with no decision model to ask. Work the app
 * placed on the Mac mini moves at its turn's end once the Mac mini's hours
 * end, pauses when no computer may take it, and continues once the hours
 * open again; a task the captain kept there stays. The Mac mini takes work the app sends it every day from 9 PM to
 * 7 AM in Los Angeles.
 */
const LEDGER = "Fix the ledger export's rounding";
const TRAINING = "Train the ranking model";
// Wednesday Dec 16 2026, 6:30 AM in Los Angeles.
const START = Date.UTC(2026, 11, 16, 14, 30);
const MINUTE = 60_000;

describe("the hours-end sweep and a computer's own work hours", () => {
  it("moves work off the Mac mini when its hours end, leaving the task the captain kept there", async () => {
    let now = START;
    const { sweep, seen } = hoursHost({
      tasks: [
        hoursTask("t-ledger", LEDGER, MINI.computerId),
        hoursTask("t-training", TRAINING, MINI.computerId),
      ],
      facts: (taskId) => ({
        automatic: true,
        kept: taskId === "t-training",
        movable: true,
        safePause: true,
      }),
      now: () => now,
      hoursOf: (computerId) => (computerId === MINI.computerId ? NIGHTS : undefined),
    });
    for (; now <= START + 75 * MINUTE; now += 5 * MINUTE) await sweep.sweep();

    const at = (quarter: number) => (quarter * 15 - START / MINUTE) / 60 + 6.5;
    expect(
      seen.flatMap((event) =>
        event.kind === "move" ? [[event.taskId, event.to, at(event.quarter)]] : [],
      ),
    ).toEqual([["t-ledger", MACBOOK.computerId, 7]]);
  });

  it("pauses work no computer may take, then continues it once the Mac mini's hours open again", async () => {
    let now = START;
    const { sweep, seen } = hoursHost({
      tasks: [hoursTask("t-ledger", LEDGER, MINI.computerId)],
      facts: () => ({ automatic: true, kept: false, movable: true, safePause: true }),
      now: () => now,
      // The MacBook has no room for it all day.
      takes: async () => false,
      hoursOf: (computerId) => (computerId === MINI.computerId ? NIGHTS : undefined),
    });
    // From 6:30 AM to 9:15 PM.
    for (; now <= START + (14 * 60 + 45) * MINUTE; now += 15 * MINUTE) await sweep.sweep();

    const at = (quarter: number) => (quarter * 15 - START / MINUTE) / 60 + 6.5;
    const lines = seen.flatMap((event) =>
      event.kind === "pause" || event.kind === "resume"
        ? [[event.kind, at(event.quarter), event.text]]
        : [],
    );
    expect(lines).toEqual([
      [
        "pause",
        7,
        `Paused on ${MINI.name} until a computer's hours for work the app sends it open. Messages to it wait.`,
      ],
      [
        "resume",
        21,
        `Continues on ${MINI.name}: its hours for work the app sends it are open again.`,
      ],
    ]);
    expect(seen.some((event) => event.kind === "move")).toBe(false);
  });

  // The captain's answer on the review of this change: a task started with
  // Start now keeps running until it closes, through hours its computer takes no work.
  it("leaves a task the captain started with Start now on the Mac mini", async () => {
    let now = START;
    const { sweep, seen } = hoursHost({
      tasks: [hoursTask("t-ledger", LEDGER, MINI.computerId, { startNow: true })],
      facts: () => ({ automatic: true, kept: false, movable: true, safePause: true }),
      now: () => now,
      hoursOf: (computerId) => (computerId === MINI.computerId ? NIGHTS : undefined),
    });
    // From 6:30 AM to 9:15 PM, across the Mac mini's whole closed day.
    for (; now <= START + (14 * 60 + 45) * MINUTE; now += 15 * MINUTE) await sweep.sweep();

    expect(seen).toEqual([]);
  });
});

describe("a pause a direction's hours made before the setting held them", () => {
  // Nothing reads a direction's hours any more (INF-16603's plan, part 2), so a task an
  // earlier version paused for them would otherwise wait for good.
  it("ends at the next look, with no line, letting its messages go", async () => {
    const { sweep, seen } = hoursHost({
      tasks: [
        hoursTask("t-ledger", LEDGER, MINI.computerId, {
          watched: true,
          paused: {
            on: MINI.computerId,
            direction: "Run ledger work on the Mac mini only from 9 PM to 7 AM",
            at: START - 60 * MINUTE,
          },
        }),
      ],
      facts: () => ({ automatic: true, kept: false, movable: true, safePause: true }),
      now: () => START,
      hoursOf: () => undefined,
    });
    await sweep.sweep();
    await sweep.sweep();

    expect(seen.map((event) => [event.kind, "text" in event ? event.text : undefined])).toEqual([
      ["resume", undefined],
      ["deliver", undefined],
    ]);
  });
});

/**
 * Formal verification, a bounded check of the rule from the same plan item
 * and INF-14681's move rules, now read from each computer's own hours: "Work
 * the app placed moves or pauses for its computer's hours only at a safe
 * pause, never when the captain kept it there or started it with Start
 * now and never while a move is under way; it moves at most once a quarter hour and only onto a computer
 * inside its hours; and a pause for hours ends only once its computer's hours
 * open." The sweep reaches no decision model, so none can be asked. Every run
 * of three sweeps across one or two quarter hours, over each task's place,
 * whether a move lands, and each sweep's safe pause and which of the two
 * computers is inside its hours: 3 x 2 x 5 x 8^3 runs.
 */
describe("every run of the sweep over a computer's own hours", () => {
  // Wednesday Dec 16 2026, 7:00 AM in Los Angeles, a quarter hour's start.
  const AT = Date.UTC(2026, 11, 16, 15, 0);
  const TIMES = [
    [0, 1, 2],
    [0, 1, 15],
    [0, 15, 16],
  ].map((minutes) => minutes.map((at) => AT + at * MINUTE));
  /** Hours that are closed at every time this check runs: one minute after midnight. */
  const CLOSED: WorkHours = {
    zone: "America/Los_Angeles",
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 1 }],
  };
  const BOOLS = [false, true] as const;
  const PLACES: (Omit<TaskFacts, "safePause"> & { startNow?: true })[] = [
    { automatic: true, kept: false, movable: true },
    { automatic: true, kept: false, movable: false },
    { automatic: false, kept: false, movable: true },
    { automatic: true, kept: true, movable: true },
    { automatic: true, kept: false, movable: true, startNow: true },
  ];
  type Look = { safePause: boolean; miniOpen: boolean; macbookOpen: boolean };
  const LOOKS: Look[] = BOOLS.flatMap((safePause) =>
    BOOLS.flatMap((miniOpen) => BOOLS.map((macbookOpen) => ({ safePause, miniOpen, macbookOpen }))),
  );
  const open = (look: Look, computerId: string | null) =>
    computerId === MINI.computerId ? look.miniOpen : look.macbookOpen;

  function checkRun(byLook: Seen[][], looks: Look[], startNow: boolean): void {
    const moves = new Map<number, number>();
    byLook.forEach((seen, index) => {
      const look = looks[index] as Look;
      for (const event of seen) {
        if (event.kind === "move" || event.kind === "pause") {
          expect(startNow).toBe(false);
          expect(event.at.safePause).toBe(true);
          expect(event.at.automatic && !event.at.kept).toBe(true);
          expect(event.at.moving).toBe(false);
          expect(open(look, event.at.on)).toBe(false);
        }
        if (event.kind === "move") {
          expect(event.at.movable).toBe(true);
          expect(open(look, event.to)).toBe(true);
          moves.set(event.quarter, (moves.get(event.quarter) ?? 0) + 1);
          expect(moves.get(event.quarter)).toBe(1);
        }
        if (event.kind === "resume") expect(open(look, event.at.on)).toBe(true);
      }
    });
  }

  it("keeps every rule in every run of one task", async () => {
    let runs = 0;
    let moved = 0;
    let paused = 0;
    let resumed = 0;
    for (const times of TIMES)
      for (const moves of ["land", "wait"] as const)
        for (const place of PLACES)
          for (const first of LOOKS)
            for (const second of LOOKS)
              for (const third of LOOKS) {
                const looks = [first, second, third];
                let index = 0;
                const look = () => looks[index] as Look;
                const { startNow, ...facts } = place;
                const { sweep, seen } = hoursHost({
                  tasks: [
                    hoursTask(
                      "t-ledger",
                      LEDGER,
                      MINI.computerId,
                      startNow ? { startNow } : undefined,
                    ),
                  ],
                  facts: () => ({ ...facts, safePause: look().safePause }),
                  now: () => times[index] as number,
                  moves,
                  hoursOf: (computerId) => (open(look(), computerId) ? undefined : CLOSED),
                });
                const byLook: Seen[][] = [];
                for (index = 0; index < looks.length; index += 1) {
                  const from = seen.length;
                  await sweep.sweep();
                  byLook.push(seen.slice(from));
                }
                checkRun(byLook, looks, startNow === true);
                runs += 1;
                if (seen.some((event) => event.kind === "move")) moved += 1;
                if (seen.some((event) => event.kind === "pause")) paused += 1;
                if (seen.some((event) => event.kind === "resume")) resumed += 1;
              }
    expect(runs).toBe(3 * 2 * 5 * 8 ** 3);
    // The runs reach a move, a pause and a return, so the rules were tried on each.
    expect(moved).toBeGreaterThan(0);
    expect(paused).toBeGreaterThan(0);
    expect(resumed).toBeGreaterThan(0);
  }, 600_000);
});
