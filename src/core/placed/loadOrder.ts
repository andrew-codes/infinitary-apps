import { type LoadDemand, NORMAL_PRIORITY } from "@shared/load";

/**
 * Where a task's runs stand in the line. `rebuild` is set only where the rebuild
 * moves the task, so the words and the journal never name it for an urgent one.
 */
export type LineLevel = { priority: number; rebuild: boolean; rank: number };

/**
 * After urgent (0) and before high (1), whatever the task's own priority: the
 * place of an approved change's owed rebuild (docs/heavy-runs.md, "Capacity and pressure").
 */
const REBUILD_RANK = 0.5;

export function lineLevel(priority: number, rebuildOwed: boolean): LineLevel {
  const rebuild = rebuildOwed && priority > REBUILD_RANK;
  return { priority, rebuild, rank: rebuild ? REBUILD_RANK : priority };
}

/** A level as a run's facts and the journal carry it: nothing for a normal task. */
export function levelFacts({ priority, rebuild }: LineLevel): {
  priority?: number;
  rebuild?: true;
} {
  return {
    ...(priority === NORMAL_PRIORITY ? {} : { priority }),
    ...(rebuild ? { rebuild: true as const } : {}),
  };
}

/** A waiting run as the line ranks it: its task's rank (`LineLevel`) and holding, and its saved place. */
export type InLine = { rank: number; holding: number; index: number };

/**
 * The order waiting runs may start in: lowest rank first, then the run whose
 * task holds the least memory (`taskHoldings`; INF-11418, the captain's "Least-held
 * first"), then their saved order, which is the order they joined.
 */
export function compareInLine(a: InLine, b: InLine): number {
  return a.rank - b.rank || a.holding - b.holding || a.index - b.index;
}

/**
 * The memory each task's running runs hold: for each, the larger of its
 * declaration and the 90th percentile of its memory readings (`memoryHeld`) taken
 * since it started (INF-11418, the captain's "P90 of all memory usage reads so
 * far"). A reading with no process table adds nothing. Once a run has ten
 * readings no single high reading sets its holding; before its tenth, the
 * nearest rank is its highest reading. A run whose program exited counts
 * nothing, as admission reserves nothing for it.
 */
export function taskHoldings(
  held: readonly { id: string; taskId: string; state: string; demand: LoadDemand }[],
  exited: Pick<ReadonlySet<string>, "has">,
  readings: ReadonlyMap<string, { reads: readonly number[] }>,
): Map<string, number> {
  const holdings = new Map<string, number>();
  for (const run of held) {
    if (run.state !== "running" || exited.has(run.id)) continue;
    const bytes = Math.max(run.demand.memoryBytes, percentile90(readings.get(run.id)?.reads ?? []));
    holdings.set(run.taskId, (holdings.get(run.taskId) ?? 0) + bytes);
  }
  return holdings;
}

/** The nearest-rank 90th percentile of sorted readings: the least at or above nine in ten of them; 0 for none. */
export function percentile90(sorted: readonly number[]): number {
  return sorted[Math.ceil(sorted.length * 0.9) - 1] ?? 0;
}

/** Puts a reading into its place in sorted readings. */
export function addReading(sorted: number[], bytes: number): void {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) <= bytes) low = middle + 1;
    else high = middle;
  }
  sorted.splice(low, 0, bytes);
}

/** What a waiting wrapper shows of its run, less the room, free disk and minutes that change with every reading. */
export function shown(run: {
  state: string;
  ahead: number;
  reason?: string;
  diskFreeBytes?: number;
}): string {
  return `${run.state}:${run.ahead}:${run.reason ?? ""}:${run.diskFreeBytes === undefined ? "" : "disk"}`;
}

/** Processors to two decimal places. */
export function round(value: number): number {
  return Math.round(value * 100) / 100;
}
