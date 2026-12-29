/**
 * The day's cap of GitHub's intake (docs/outside-intake.md, "On GitHub").
 *
 * Intent: INF-19188. A run starts on each new issue, so on 2026-12-21 to 25, with 81 to 112 new
 * issues a day, most batches would hold one or two, and a cap that counted each as a full one would
 * stop GitHub's side before the day's end. What a day may use is worked out here in items from the
 * rule alone: 60 full batches, each its 20 items and what starting it costs.
 */

import { describe, expect, it } from "vitest";
import {
  batchShare,
  capBatches,
  FULL_BATCH,
  type Ledger,
  recount,
  START_ITEMS,
} from "../scripts/intake/shadow/list.mjs";
import { batchesOf } from "./helpers/intakeBatches";

describe("Rule: a day reads each of its new issues however few come at once, and uses no more than 60 full batches", () => {
  const now = Date.parse("2026-12-26T20:00:00Z");
  const itemsUsed = (batches: number[][]) =>
    batches.reduce((sum, batch) => sum + START_ITEMS + batch.length, 0);
  const DAY = 60 * (START_ITEMS + 20);

  /** Starts a run for each of `runs`' lists until the day is over; returns every batch started. */
  const day = (runs: Iterable<number[][]>) => {
    let ledger: Ledger | null = null;
    const started: number[][] = [];
    for (const batches of runs) {
      const capped = capBatches(batches, { ledger, now });
      started.push(...capped.start);
      ledger = capped.ledger;
    }
    return started;
  };

  it("reads 200 new issues that each come alone", () => {
    const alone = batchesOf(200, 1).map((batch) => [batch]);
    expect(day(alone)).toHaveLength(200);
  });

  it("stops within one batch of the day's use, for every size of batch and for sizes in turn", () => {
    const sizes = Array.from({ length: FULL_BATCH }, (_, i) => [i + 1]);
    for (const turn of [...sizes, [1, 20], [20, 1, 7], [3, 1, 1, 2, 19]]) {
      const runs = Array.from({ length: 2_000 }, (_, i) => batchesOf(1, turn[i % turn.length]!));
      const used = itemsUsed(day(runs));
      expect(used, `${turn}`).toBeLessThanOrEqual(DAY);
      expect(used, `${turn}`).toBeGreaterThan(DAY - START_ITEMS - Math.max(...turn));
    }
  });

  it("counts a batch by what it uses of a full one, and leaves one the day has no room for waiting", () => {
    expect(batchShare(20)).toBe(1);
    const ledger = { day: "2026-12-26", batches: 59.4 };
    const capped = capBatches([[1], [2, 3], ...batchesOf(1, FULL_BATCH), [4]], { ledger, now });
    expect(capped.start).toEqual([[1], [2, 3]]);
    expect(capped.waiting).toBe(2);
    expect(capped.usedToday).toBe(59.4);
    expect(capped.ledger.batches).toBeCloseTo(59.4 + batchShare(1) + batchShare(2), 6);
    // GitHub keeps no word of how many items a lost attempt's batches held.
    const counted = recount(capped.ledger, { "7/1": 2 }, { now, as: "7/2" });
    expect(counted.batches).toBeCloseTo(capped.ledger.batches + 2, 6);
  });
});
