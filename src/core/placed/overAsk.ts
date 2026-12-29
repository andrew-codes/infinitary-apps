import type { LoadDemand, LoadOverAsk } from "@shared/load";
import { memoryHeld, RESOURCE_MAX_AGE_MS } from "@shared/resources";
import type { MemorySize } from "./heldMemory";
import type { ProcessReading } from "./processResources";
import { groupTimes, spentSince } from "./quietStretch";

/**
 * How far past its ask a running run goes before its crewmate hears (INF-17878,
 * the captain's "Twice its ask: small overruns too"), and again at each doubling.
 */
export const ASK_TIMES = 2;
/** The levels, as times the first one; `LoadOverAsk` names them so. */
export const OVER_ASK_TIMES = [1, 2, 4, 8] as const;
/** How long memory stays over before it counts, which skips short spikes. */
export const OVER_MEMORY_MS = 60_000;
/** What the processor average is taken over: the card's "over 5 minutes". */
export const OVER_CPU_WINDOW_MS = 5 * 60_000;
/** The processors past its ask a run averages at least, so an ask of a fraction is no nudge. */
const OVER_CPU_MORE = 2;

/** The memory a level counts from: twice the ask, doubled for each level. */
export function overMemoryBytes(demand: LoadDemand, times: number): number {
  return demand.memoryBytes * ASK_TIMES * times;
}

/** The average processors a level counts from: twice the ask and at least 2 more, doubled for each level. */
export function overProcessors(demand: LoadDemand, times: number): number {
  return Math.max(demand.cpu * ASK_TIMES, demand.cpu + OVER_CPU_MORE) * times;
}

/**
 * A run's memory stretches on the line's monotonic clock: how long it has held
 * each level's memory, undefined where the last reading was under it, and
 * whether the newest reading measured the run at all.
 */
export type MemoryStretch = {
  at: number;
  read: boolean;
  heldBytes: number;
  /** The reading counts graphics and compressed memory (`MemorySize.heldBytes`). */
  footprint: boolean;
  overMs: readonly (number | undefined)[];
};

/**
 * Moves a run's memory stretches on by one reading. A stretch grows only by the
 * time between two readings that both held the level, one after the other: a
 * reading that could not measure the run (`size` undefined), or a gap longer
 * than a reading stays fresh, such as a sleep, neither grows nor ends it.
 */
export function nextMemoryStretch(
  last: MemoryStretch | undefined,
  demand: LoadDemand,
  size: MemorySize | undefined,
  at: number,
): MemoryStretch | undefined {
  if (!size) return last && { ...last, read: false };
  const heldBytes = memoryHeld(size);
  const since = last?.read && at - last.at <= RESOURCE_MAX_AGE_MS ? at - last.at : 0;
  return {
    at,
    read: true,
    heldBytes,
    footprint: size.heldBytes !== undefined,
    overMs: OVER_ASK_TIMES.map((times, level) => {
      if (heldBytes < overMemoryBytes(demand, times)) return undefined;
      const before = last?.overMs[level];
      return before === undefined ? 0 : before + since;
    }),
  };
}

/**
 * A run's processor time over the last `OVER_CPU_WINDOW_MS`: each process's total
 * at the newest table, by process number and birth, and the group's running sum
 * at each table back to the last one at least that old.
 */
export type ProcessorWindow = {
  cpu: ReadonlyMap<string, number>;
  sums: readonly { at: number; spentMs: number }[];
};

/**
 * Moves the window on by one table of the run's group. A table without the group,
 * or without its processor time, changes nothing: the totals are cumulative, so
 * the next table counts what the group spent meanwhile.
 */
export function nextProcessorWindow(
  last: ProcessorWindow | undefined,
  rows: readonly ProcessReading[],
  at: number,
): ProcessorWindow | undefined {
  const cpu = groupTimes(rows, "cpuMs");
  if (!cpu) return last;
  if (!last) return { cpu, sums: [{ at, spentMs: 0 }] };
  const spentMs = (last.sums.at(-1)?.spentMs ?? 0) + spentSince(cpu, last.cpu);
  const sums = [...last.sums, { at, spentMs }];
  // The newest sum at least a window old is the one the average starts from.
  const from = sums.findLastIndex((sum) => at - sum.at >= OVER_CPU_WINDOW_MS);
  return { cpu, sums: from > 0 ? sums.slice(from) : sums };
}

function highest(holds: (level: number, times: number) => boolean): number | undefined {
  return OVER_ASK_TIMES.findLast((times, level) => holds(level, times));
}

/**
 * What a run is over now: for memory the highest level it held for
 * `OVER_MEMORY_MS`, for processors the highest one its average over a whole
 * window reaches. Undefined while it is over neither.
 */
export function overAsk(
  demand: LoadDemand,
  memory: MemoryStretch | undefined,
  processors: ProcessorWindow | undefined,
): LoadOverAsk | undefined {
  const memoryTimes = memory
    ? highest((level) => (memory.overMs[level] ?? -1) >= OVER_MEMORY_MS)
    : undefined;
  const first = processors?.sums[0];
  const newest = processors?.sums.at(-1);
  const overMs = first && newest ? newest.at - first.at : 0;
  const used =
    first && newest && overMs >= OVER_CPU_WINDOW_MS ? (newest.spentMs - first.spentMs) / overMs : 0;
  const cpuTimes = highest((_level, times) => used >= overProcessors(demand, times));
  if (memoryTimes === undefined && cpuTimes === undefined) return undefined;
  return {
    ...(memory && memoryTimes !== undefined
      ? {
          memory: {
            times: memoryTimes,
            heldBytes: memory.heldBytes,
            ...(memory.footprint ? { footprint: true } : {}),
            overMs: Math.floor(
              memory.overMs[OVER_ASK_TIMES.findIndex((t) => t === memoryTimes)] ?? 0,
            ),
          },
        }
      : {}),
    ...(cpuTimes === undefined
      ? {}
      : { processors: { times: cpuTimes, used, overMs: Math.floor(overMs) } }),
  };
}
