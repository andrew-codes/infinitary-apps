import { join } from "node:path";
import type { KeptFilesKeep } from "@shared/keptFiles";
import { removeStaging } from "../session/stagingFolders";
import type { KeptWorkingFiles } from "./keptWorkingFiles";
import { keptLeftoversNote } from "./keptWorkingFiles";
import { APP_KEPT_PARTS, leftoverNames, removedSaid, removeTaskLeftovers } from "./taskLeftovers";

export { APP_KEPT_PARTS } from "./taskLeftovers";

import { type AppPaths, crewmateSessionsDir } from "../paths";
import type { RetentionHold } from "../storage/retentionHolds";
import type { TaskRetentionFields } from "../storage/taskRecords";
import { TaskService } from "./taskService";

/**
 * A closed task's leftover files (docs/task-retention.md, "A closed task's
 * leftover files"; the captain's FI3-1199 answer): a week after a task
 * closes, its evidence folder and everything else its crewmate left in
 * `crewmates/<taskId>/` go, unless a live task still builds on it, was
 * filed from it, waits on it, carries its work on or retries it on a
 * stronger model, directly or through earlier tasks. The parts the app
 * keeps for itself stay, but for its sessions' staged skills, which go then
 * on every computer whatever the person chose to keep (#1997).
 */

export const CLOSED_TASK_FILES_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

type TasksReader = Pick<
  TaskService,
  | "get"
  | "retentionHolds"
  | "listClosedRetentionFields"
  | "retentionFields"
  | "note"
  | "onChange"
  | "timeline"
>;

export type ClosedTaskFilesOptions = {
  paths: Pick<AppPaths, "crewmatesDir" | "worktreeTrashDir">;
  tasks: TasksReader;
  /** Deletes a folder already moved into the trash, below the UI (`WorkspaceService`). */
  deleteInBackground: (dir: string) => void;
  now: () => number;
  /**
   * Reads `tasks.retentionHolds` off the main thread, in the record
   * process: the walk from every live task took 32 to 51 ms on a person's
   * record of 25,000 tasks at each close (INF-18707). Without it, or when
   * it fails, the pass reads them on its own thread.
   */
  holds?: (candidates: readonly string[]) => Promise<RetentionHold[]>;
  /**
   * A task on another computer: whether that computer is in reach now, and
   * the removal there. Only an acknowledged removal clears the task; one
   * whose computer is out of reach waits, unasked, for that computer.
   */
  placed?: {
    inReach: (deviceId: string) => boolean;
    /** The computer lists `kept-files-there`, so it keeps files apart there on a `keep`. */
    keepsThere?: (deviceId: string) => boolean;
    remove: (
      record: TaskRetentionFields,
      keep?: KeptFilesKeep,
    ) => Promise<{
      removedFiles: string[];
      bytes: number;
      keptFiles?: string[];
      keptBytes?: number;
    }>;
  };
  /**
   * The person's Keep a closed task's working files (docs/task-retention.md,
   * "Keeping working files longer"): longer than a week, a task's leftovers
   * move apart at this moment instead of going, here or on the computer
   * that runs it; a computer without that change gets no cleanup order
   * before the chosen time ends.
   */
  keep?: Pick<
    KeptWorkingFiles,
    "keptUntil" | "holdsElsewhere" | "keepApart" | "keepThere" | "keptThere"
  >;
};

function closedTaskFilesDue(record: TaskRetentionFields, held: Set<string>, now: number): boolean {
  return (
    TaskService.isClosed(record) &&
    record.closedAt !== null &&
    now - record.closedAt >= CLOSED_TASK_FILES_KEPT_MS &&
    !held.has(record.id)
  );
}

export class ClosedTaskFiles {
  /** Tasks whose folder holds nothing more to remove, by id and close. */
  private readonly cleared = new Set<string>();
  private running: Promise<void> | undefined;
  private again = false;
  private lastPassAt = Number.NEGATIVE_INFINITY;
  /** What the last pass found held by live work: due now if that work let go. */
  private readonly held = new Set<string>();
  /** A witness is useful only until a write to its source. */
  private readonly roots = new Set<string>();
  private readonly edges = new Map<string, Set<string>>();
  private holdsDirty = false;
  /** Counts the writes that broke a witness, so a read they overtook keeps none of its own. */
  private broken = 0;
  /** Tasks a pass found due but could not clear yet, tried again at the next. */
  private retry = new Set<string>();
  /**
   * Due tasks whose computer was out of reach, by computer: neither asked
   * nor read again until a pass finds that computer in reach, such as the
   * pass its contact starts (INF-4685).
   */
  private readonly waiting = new Map<string, Set<string>>();
  /**
   * Tasks on a computer without `kept-files-there` whose cleanup order waits
   * for the chosen keeping time to end, by their close and computer: read
   * again once that time ends under the length chosen then, so a shorter
   * choice frees them at once, or once that computer can keep them itself.
   */
  private readonly heldThere = new Map<string, { closedAt: number; deviceId: string }>();

  constructor(private readonly options: ClosedTaskFilesOptions) {}

  /**
   * Each close starts a pass: a task closing may free others it held, and
   * a long-running app passes the week of earlier closes. The app's own
   * writes on older closed rows (this class's notes among them) start none.
   */
  watch(): () => void {
    return this.options.tasks.onChange(({ taskIds, removed, reset, republish }) => {
      if (reset || removed.length) this.forgetHolds();
      else if (!republish) {
        for (const id of taskIds) {
          if (this.roots.delete(id)) this.brokeWitness();
          if (this.edges.delete(id)) this.brokeWitness();
        }
      }
      const closedSince = taskIds.some((id) => {
        const record = this.options.tasks.get(id);
        return (
          record !== undefined &&
          TaskService.isClosed(record) &&
          (record.closedAt ?? 0) >= this.lastPassAt
        );
      });
      if (closedSince) void this.requestPass();
    });
  }

  /**
   * One pass over every closed task, or one more after the pass already
   * running. Never throws; what cannot be removed now is tried again.
   */
  sweep(): Promise<void> {
    this.forgetHolds();
    return this.requestPass();
  }

  private forgetHolds(): void {
    this.roots.clear();
    this.edges.clear();
    this.brokeWitness();
  }

  private brokeWitness(): void {
    this.holdsDirty = true;
    this.broken += 1;
  }

  private async readHolds(candidates: readonly string[]): Promise<RetentionHold[]> {
    if (this.options.holds) {
      try {
        return await this.options.holds(candidates);
      } catch (caught) {
        console.warn("[tasks] the record process could not read what holds closed tasks:", caught);
      }
    }
    return this.options.tasks.retentionHolds(candidates);
  }

  /** Discard unreachable cycles as well as direct holds a close broke. */
  private lostWitnesses(): string[] {
    if (!this.holdsDirty) return [];
    const reached = new Set(this.roots);
    for (const id of reached) {
      for (const target of this.edges.get(id) ?? []) reached.add(target);
    }
    for (const id of this.edges.keys()) if (!reached.has(id)) this.edges.delete(id);
    return [...this.held].filter((id) => !reached.has(id));
  }

  private requestPass(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          // Out of the writer's change listener before reading the record.
          await Promise.resolve();
          this.again = false;
          await this.pass().catch((caught) => {
            console.warn("[tasks] the pass over closed tasks' leftover files failed:", caught);
          });
        } while (this.again);
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  /** Resolves once the pass running now, and any queued after it, has finished (tests). */
  async settled(): Promise<void> {
    await this.running;
  }

  /**
   * The first pass reads every close a week old. A later one reads only
   * the closes that turned a week old since the last pass, and the tasks
   * that pass left: held by live work then but not now, not cleared yet, or
   * waiting for a computer in reach now. A task comes due only by its close
   * aging or its holder letting go, so that is every task that can have
   * come due, read without the whole record; a task still held is never
   * due, so it is not read again (INF-15578 measured 3,202 such reads on
   * each close).
   */
  private async pass(): Promise<void> {
    const now = this.options.now();
    const since = this.lastPassAt;
    const tasks = this.options.tasks;
    const aged = tasks.listClosedRetentionFields(
      since === Number.NEGATIVE_INFINITY ? null : since - CLOSED_TASK_FILES_KEPT_MS,
      now - CLOSED_TASK_FILES_KEPT_MS,
    );
    const back = [...this.waiting].filter(([deviceId]) => this.options.placed?.inReach(deviceId));
    const freed = [...this.heldThere]
      .filter(
        ([, held]) =>
          !this.options.keep?.holdsElsewhere(held.closedAt) ||
          (this.options.placed?.inReach(held.deviceId) &&
            this.options.placed.keepsThere?.(held.deviceId)),
      )
      .map(([id]) => id);
    const candidates = new Set([
      ...this.lostWitnesses(),
      ...this.retry,
      ...back.flatMap(([, ids]) => [...ids]),
      ...freed,
    ]);
    const agedIds = new Set(aged.map(({ id }) => id));
    const checking = new Set([...candidates, ...agedIds]);
    // A lost witness is never permission to delete. A second holder may
    // have appeared since the previous pass without changing the first.
    const broken = this.broken;
    const paths = checking.size ? await this.readHolds([...checking]) : [];
    const protectedIds = new Set(paths.map(({ id }) => id));
    const left = tasks.retentionFields(
      [...candidates].filter((id) => !protectedIds.has(id) && !agedIds.has(id)),
    );
    // Only once read: a pass that failed before reads its window again.
    this.lastPassAt = now;
    for (const id of freed) this.heldThere.delete(id);
    for (const { id, holder } of paths) {
      if (holder === null) this.roots.add(id);
      else {
        let targets = this.edges.get(holder);
        if (!targets) {
          targets = new Set();
          this.edges.set(holder, targets);
        }
        targets.add(id);
      }
    }
    for (const id of checking) {
      if (protectedIds.has(id)) this.held.add(id);
      else this.held.delete(id);
    }
    // A write during the read may have broken a witness it just gave back.
    if (this.broken === broken) this.holdsDirty = false;
    else this.forgetHolds();
    this.retry = new Set();
    for (const [deviceId] of back) this.waiting.delete(deviceId);
    const read = new Set<string>();
    for (const record of [...aged, ...left]) {
      if (read.has(record.id)) continue;
      read.add(record.id);
      if (!closedTaskFilesDue(record, this.held, now)) continue;
      const key = `${record.id}@${record.closedAt}`;
      if (this.cleared.has(key)) continue;
      // Not working files: they go whatever the Keep working files choice,
      // and while the computer that ran the task is out of reach (#1997).
      await removeStaging(crewmateSessionsDir(this.options.paths, record.id));
      const placed = this.options.placed;
      if (record.deviceId && placed && !placed.inReach(record.deviceId)) {
        this.wait(record.deviceId, record.id);
        continue;
      }
      // A computer that cannot keep the files there gets no order before the
      // chosen time ends, so they wait in place (the captain's choice on
      // INF-8666's review); one that can is sent the keep now.
      const keepsThere = !!record.deviceId && !!placed?.keepsThere?.(record.deviceId);
      if (
        record.deviceId &&
        record.closedAt !== null &&
        !keepsThere &&
        this.options.keep?.holdsElsewhere(record.closedAt)
      ) {
        this.heldThere.set(record.id, { closedAt: record.closedAt, deviceId: record.deviceId });
        continue;
      }
      this.retry.add(record.id);
      try {
        if (record.deviceId) {
          if (!placed) continue;
          const keep =
            keepsThere && record.closedAt !== null
              ? (this.options.keep?.keepThere(record.id, record.closedAt) ?? undefined)
              : undefined;
          const result = await placed.remove(record, keep);
          const there = { deviceId: record.deviceId, closedAt: record.closedAt };
          if (keep) {
            this.options.keep?.keptThere(record.id, keep, result.keptFiles ?? []);
            this.noteKeptThere(
              record.id,
              keep,
              result.keptFiles ?? [],
              result.keptBytes ?? 0,
              there,
            );
          }
          this.noteRemoved(record.id, result.removedFiles, result.bytes, there);
        }
        await this.remove(record);
        this.cleared.add(key);
        this.retry.delete(record.id);
      } catch (caught) {
        console.warn(`[tasks] could not remove the leftover files of task ${record.id}:`, caught);
      }
    }
  }

  private wait(deviceId: string, taskId: string): void {
    const tasks = this.waiting.get(deviceId) ?? new Set<string>();
    tasks.add(taskId);
    this.waiting.set(deviceId, tasks);
  }

  /**
   * Moves every part the app does not keep out of the task's folder, one
   * rename apiece into one folder in the trash, notes what went, and
   * deletes it in the background; the next boot's trash sweep finishes a
   * delete a quit cut short. A link is moved or removed as a link, never
   * followed, and a task folder that is itself a link is left alone. While
   * the person keeps working files longer and the time has not ended, the
   * parts move apart into the Kept working files folder instead.
   */
  private async remove(record: TaskRetentionFields): Promise<void> {
    const folder = join(this.options.paths.crewmatesDir, record.id);
    const until =
      record.closedAt === null ? null : (this.options.keep?.keptUntil(record.closedAt) ?? null);
    if (until === null || record.closedAt === null || !this.options.keep) {
      const { removedFiles, bytes } = await removeTaskLeftovers(
        folder,
        this.options.paths.worktreeTrashDir,
        record.id,
        APP_KEPT_PARTS,
        this.options.deleteInBackground,
      );
      this.noteRemoved(record.id, removedFiles, bytes);
      return;
    }
    const names = await leftoverNames(folder, APP_KEPT_PARTS);
    if (names.length === 0) return;
    const kept = await this.options.keep.keepApart(record.id, record.closedAt, folder, names);
    if (kept.keptFiles.length > 0) {
      const line = keptLeftoversNote(until, kept.keptFiles, kept.bytes);
      this.options.tasks.note(record.id, line.text, {
        news: false,
        data: {
          said: line.said,
          keptFiles: kept.keptFiles,
          bytes: kept.bytes,
          keptUntil: Number.isFinite(until) ? until : null,
        },
      });
    }
    this.noteRemoved(record.id, kept.removedFiles, kept.removedBytes);
  }

  /** Leftovers a computer that runs work kept apart there, noted once per close. */
  private noteKeptThere(
    taskId: string,
    keep: KeptFilesKeep,
    names: string[],
    bytes: number,
    there: { deviceId: string; closedAt: number | null },
  ): void {
    if (names.length === 0) return;
    // The computer replays its acknowledged answer after a home restart.
    if (
      this.options.tasks
        .timeline(taskId)
        .some(
          (event) =>
            event.data?.keptFiles !== undefined &&
            event.data.deviceId === there.deviceId &&
            event.data.closedAt === there.closedAt,
        )
    )
      return;
    const until = keep.until ?? Number.POSITIVE_INFINITY;
    const line = keptLeftoversNote(until, names, bytes);
    this.options.tasks.note(taskId, line.text, {
      news: false,
      data: { said: line.said, keptFiles: names, bytes, keptUntil: keep.until, ...there },
    });
  }

  private noteRemoved(
    taskId: string,
    names: string[],
    bytes: number,
    placed?: { deviceId: string; closedAt: number | null },
  ): void {
    if (names.length === 0) return;
    // The computer replays its acknowledged answer after a home restart.
    if (
      placed &&
      this.options.tasks
        .timeline(taskId)
        .some(
          (event) =>
            event.data?.removedFiles !== undefined &&
            event.data.deviceId === placed.deviceId &&
            event.data.closedAt === placed.closedAt,
        )
    )
      return;
    this.options.tasks.note(taskId, removedSaid(names, bytes), {
      news: false,
      data: { removedFiles: names, bytes, ...placed },
    });
  }
}
