import { describe, expect, it } from "vitest";
import { hoursHost, hoursTask, MACBOOK, MINI, NIGHTS, type Seen } from "./hoursEndTestKit";

/**
 * INF-15289's approved plan, part 2 (landing rehearsal), with INF-16603's
 * plan's hours-end move: a computer whose rehearsal of the move refuses the
 * task is never asked to take it, sweep after sweep, and the task moves
 * there once that computer's answer changes. The Mac mini's hours end at
 * 7 AM; the MacBook's disk has too little room for the ledger fix until 7:30.
 */
const LEDGER = "Fix the ledger export's rounding";
// Wednesday Dec 16 2026, 6:45 AM in Los Angeles.
const START = Date.UTC(2026, 11, 16, 14, 45);
const MINUTE = 60_000;

describe("the hours-end move and a computer whose rehearsal refuses it", () => {
  it("asks no move while the MacBook's rehearsal refuses, and moves once it takes the task", async () => {
    let now = START;
    const roomAt = START + 45 * MINUTE;
    const asked: number[] = [];
    const { sweep, seen } = hoursHost({
      tasks: [hoursTask("t-ledger", LEDGER, MINI.computerId)],
      facts: () => ({ automatic: true, kept: false, movable: true, safePause: true }),
      now: () => now,
      hoursOf: (computerId) => (computerId === MINI.computerId ? NIGHTS : undefined),
      takes: async (_record, computerId) => {
        asked.push(now);
        return computerId !== MACBOOK.computerId || now >= roomAt;
      },
    });
    for (; now <= START + 60 * MINUTE; now += 5 * MINUTE) await sweep.sweep();

    const at = (event: Seen) => (event.quarter * 15 - START / MINUTE) / 60 + 6.75;
    const moves = seen.flatMap((event) => (event.kind === "move" ? [event] : []));
    expect(moves.map((event) => [event.taskId, event.to, at(event)])).toEqual([
      ["t-ledger", MACBOOK.computerId, 7.5],
    ]);
    expect(asked.some((when) => when < roomAt)).toBe(true);
  });
});
