import type { LoadFillsGraphics } from "@shared/load";
import { RESOURCE_MAX_AGE_MS } from "@shared/resources";
import type { ProcessReading } from "./processResources";
import { groupTimes, spentSince } from "./quietStretch";

/**
 * When a running run counts as filling the graphics chip of a computer someone
 * uses (INF-17878's approved plan): for a whole minute the chip is at least 90%
 * busy, and the run's programs make up at least half of that.
 */
export const FULL_CHIP = 0.9;
export const FILLS_GRAPHICS_MS = 60_000;
export const RUN_PART = 0.5;

/** What one reading says of a run: its programs, the chip, and whether someone is there. */
export type GraphicsReading = {
  rows: readonly ProcessReading[];
  busyFraction: number | undefined;
  someoneUsing: boolean | undefined;
};

/**
 * How long the chip has been full while someone used the computer, on the
 * line's monotonic clock: each of the run's programs' graphics time at the
 * newest reading, whether that reading told all three facts, and the running
 * sums, back to the newest one a whole `FILLS_GRAPHICS_MS` old. The sums are
 * empty while the chip is not full or nobody is there.
 */
export type GraphicsStretch = {
  at: number;
  read: boolean;
  times: ReadonlyMap<string, number>;
  sums: readonly { overMs: number; runMs: number; chipMs: number }[];
};

/**
 * Moves a run's stretch on by one reading. It grows only by the time between
 * two readings that both found the chip full and someone there, one straight
 * after the other: a reading missing one of the facts, or a gap longer than a
 * reading stays fresh, such as a sleep, neither grows nor ends it.
 */
export function nextGraphicsStretch(
  last: GraphicsStretch | undefined,
  reading: GraphicsReading | undefined,
  at: number,
): GraphicsStretch | undefined {
  const { rows = [], busyFraction, someoneUsing } = reading ?? {};
  const times = groupTimes(rows, "graphicsMs");
  if (!times || busyFraction === undefined || someoneUsing === undefined)
    return last && { ...last, read: false };
  if (busyFraction < FULL_CHIP || !someoneUsing) return { at, read: true, times, sums: [] };
  const newest = last?.sums.at(-1);
  if (!last || !newest)
    return { at, read: true, times, sums: [{ overMs: 0, runMs: 0, chipMs: 0 }] };
  const passed = at - last.at;
  if (!last.read || passed > RESOURCE_MAX_AGE_MS) return { ...last, at, read: true, times };
  const sums = [
    ...last.sums,
    {
      overMs: newest.overMs + passed,
      runMs: newest.runMs + spentSince(times, last.times),
      chipMs: newest.chipMs + busyFraction * passed,
    },
  ];
  const overMs = newest.overMs + passed;
  const from = sums.findLastIndex((sum) => overMs - sum.overMs >= FILLS_GRAPHICS_MS);
  return { at, read: true, times, sums: from > 0 ? sums.slice(from) : sums };
}

/** What the run's row says while it fills the chip, over the last `FILLS_GRAPHICS_MS`; else undefined. */
export function fillsGraphics(stretch: GraphicsStretch | undefined): LoadFillsGraphics | undefined {
  const first = stretch?.sums[0];
  const newest = stretch?.sums.at(-1);
  if (!first || !newest) return undefined;
  const overMs = newest.overMs - first.overMs;
  if (overMs < FILLS_GRAPHICS_MS) return undefined;
  const runMs = newest.runMs - first.runMs;
  const chipMs = newest.chipMs - first.chipMs;
  if (runMs < chipMs * RUN_PART) return undefined;
  return {
    // Two rounded sums can divide to a hair over 1, which the row's reader refuses.
    busyFraction: Math.min(1, chipMs / overMs),
    // Work the chip overlaps can add up past the whole of what it was busy.
    runPart: Math.min(1, runMs / chipMs),
    overMs: Math.floor(overMs),
  };
}
