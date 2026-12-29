import type { WorkHours } from "@shared/workHours";
import { describe, expect, it } from "vitest";
import { replayNight } from "./waitingMovesTestKit";

/**
 * INF-16603's plan, part 3, which the captain approved ("Yes, at its next
 * safe pause, unless you named or kept its computer"): "a replayed night with
 * 26 waiting runs on one computer and another opening at 2:00 AM. Moves start
 * by 2:15 AM." The runs declare the sizes this project's own checks ask for,
 * from a small check to a phone build. The other computer has room for 8.96
 * processors and 13.6 GiB.
 */
const TWO_AM = Date.parse("2026-12-22T10:00:00Z");
const TWO_TO_EIGHT: WorkHours = {
  zone: "America/Los_Angeles",
  windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: 2 * 60, to: 8 * 60 }],
};
const SIZES = [
  { cpu: 2, memoryMib: 15_360 },
  { cpu: 4, memoryMib: 8_192 },
  { cpu: 2, memoryMib: 6_144 },
  { cpu: 2, memoryMib: 3_072 },
  { cpu: 4, memoryMib: 4_096 },
] as const;
const RUNS = Array.from({ length: 26 }, (_, index) => ({
  ...(SIZES[index % SIZES.length] as (typeof SIZES)[number]),
  // From 6 hours 20 minutes down to 40 minutes at 2:00 AM.
  waitedMinutes: 380 - Math.round((index * 340) / 25),
  priority: index === 7 ? 1 : 2,
}));

describe("a night with 26 runs waiting while another computer opens at 2:00 AM", () => {
  it("moves nothing before 2:00, starts moves by 2:15, never past the other computer's room, and leaves named and kept work", async () => {
    const night = await replayNight({
      openAt: TWO_AM,
      hours: TWO_TO_EIGHT,
      runs: RUNS,
      named: [0, 3],
      kept: [1, 4],
      until: TWO_AM + 6 * 60 * 60_000,
    });
    expect(night.moves.length).toBeGreaterThan(0);
    const first = Math.min(...night.moves.map((move) => move.at));
    expect(first).toBeGreaterThanOrEqual(TWO_AM);
    expect(first).toBeLessThanOrEqual(TWO_AM + 15 * 60_000);
    // The one high-priority run goes first.
    expect(night.moves[0]?.run).toBe(7);
    for (const untouched of [0, 1, 3, 4])
      expect(night.moves.map((move) => move.run)).not.toContain(untouched);
    expect(night.mostHeld.cpu).toBeLessThanOrEqual(14 * 0.8 * 0.8);
    expect(night.mostHeld.memoryBytes).toBeLessThanOrEqual(13.6 * 1024 ** 3);
    // Moves asked together land together: one never fills the line against the next.
    expect(night.stopped).toEqual([]);
    // More than the first round: the other computer takes work again once its line empties.
    expect(new Set(night.moves.map((move) => move.at)).size).toBeGreaterThan(1);
  });
});
