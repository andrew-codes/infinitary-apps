import type { LineLevel } from "./loadOrder";
import type { Held } from "./loadRunCalls";

/**
 * How long a run that fits may start ahead of a bigger run first in line,
 * counted from when that run became first (INF-9271, the captain's 5 minutes).
 * After it nothing passes. Only a run of the first run's own rank whose
 * task holds no more passes it (INF-10591, the captain's "only runs of its own
 * priority pass it"; INF-11418); a first run that a run ranking before it put
 * back, more urgent or of a task holding less, keeps the window time it used.
 * In memory only: a restart never restarts a window.
 */
export const PASSING_WINDOW_MS = 5 * 60_000;

/** What the line's front reads of its line, and the window time it shares with it. */
type FrontLine = {
  now: () => number;
  held: () => readonly Held[];
  /** The line's own map (`LoadLine.used`), which its claims write too. */
  used: Map<string, number>;
  levelOf: (taskId: string) => LineLevel;
  levels: () => Map<string, LineLevel>;
  ordered: (levels: Map<string, LineLevel>) => Held[];
};

/** The run first in line and its passing window, for the one `LoadLine` that builds it. */
export class LoadFront {
  /**
   * The run first in line and when its passing window started, on this host
   * lifetime's monotonic clock: when it became first, less the window time it
   * used before a more urgent run put it back.
   */
  private first: { id: string; since: number } | undefined;
  /** The restored waiting runs until their levels are known; idle: its task ran nothing then. */
  private restored: readonly { id: string; taskId: string; idle: boolean }[] | undefined;

  constructor(private readonly line: FrontLine) {}

  /** Read once, as the line restores its holds: the runs that waited then spend their windows. */
  restore(): void {
    const running = (taskId: string) =>
      this.line.held().some((run) => run.taskId === taskId && run.state === "running");
    this.restored = this.line
      .held()
      .filter((held) => held.state === "waiting")
      .map((held) => ({ id: held.id, taskId: held.taskId, idle: !running(held.taskId) }));
    this.spendRestoredWindows();
  }

  /**
   * The levels this line reads are now its home's: a computer that runs work
   * ranks every run as normal until its home's first order names them, so the
   * restart rule runs again with the levels it names, once.
   */
  levelsArrived(): void {
    if (!this.restored) return;
    this.spendRestoredWindows();
    this.restored = undefined;
  }

  /**
   * Any run that could have been first in line before the restart keeps no
   * window. Measured memory and exited programs are not saved, so within a
   * rank that is each task's first waiting run, up to the first of a task
   * that ran nothing, which held nothing and ranked ahead of every later run.
   * Picked among every restored run, even one that started or left since, so a
   * run that only became first after the restart keeps its window.
   */
  private spendRestoredWindows(): void {
    const settled = new Set<number>();
    const tasks = new Set<string>();
    for (const { id, taskId, idle } of this.restored ?? []) {
      const { rank } = this.line.levelOf(taskId);
      if (settled.has(rank) || tasks.has(taskId)) continue;
      tasks.add(taskId);
      if (idle) settled.add(rank);
      const held = this.line.held().find((other) => other.id === id);
      if (held?.state !== "waiting") continue;
      // mark keeps the front's window as now less its start, so the front's start moves instead.
      if (this.first?.id === held.id) this.first = { id: held.id, since: -Infinity };
      else this.line.used.set(held.id, Infinity);
    }
    this.mark();
  }

  /** Whether the run first in line may still be passed by smaller runs (`PASSING_WINDOW_MS`). */
  passing(id: string): boolean {
    return this.first?.id === id
      ? this.line.now() - this.first.since < PASSING_WINDOW_MS
      : (this.line.used.get(id) ?? 0) < PASSING_WINDOW_MS;
  }

  /** When a run's passing window started, as of `now`, for the place it leaves behind. */
  since(id: string, now: number): number | undefined {
    const usedBefore = this.line.used.get(id);
    return this.first?.id === id
      ? this.first.since
      : usedBefore === undefined
        ? undefined
        : now - usedBefore;
  }

  /** The passing-window time a waiting run used; a window a restart spent reads as used up. */
  windowUsed(held: Held): number | undefined {
    const used =
      this.first?.id === held.id ? this.line.now() - this.first.since : this.line.used.get(held.id);
    return used === undefined ? undefined : Math.min(Math.max(0, used), PASSING_WINDOW_MS);
  }

  /**
   * A run that became first in line starts its passing window now, less any
   * window time it used before a more urgent run put it back; a first run put
   * back keeps the time it used until it is first again, starts or leaves.
   */
  mark(levels = this.line.levels()): void {
    const order = this.line.ordered(levels);
    const waiting = new Set(order.map((held) => held.id));
    for (const id of this.line.used.keys()) if (!waiting.has(id)) this.line.used.delete(id);
    const first = order[0];
    if (first?.id === this.first?.id) return;
    const now = this.line.now();
    if (this.first && waiting.has(this.first.id))
      this.line.used.set(this.first.id, now - this.first.since);
    if (!first) {
      this.first = undefined;
      return;
    }
    this.first = { id: first.id, since: now - (this.line.used.get(first.id) ?? 0) };
    this.line.used.delete(first.id);
  }
}
