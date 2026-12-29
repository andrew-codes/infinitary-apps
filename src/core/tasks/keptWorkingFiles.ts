import { fileSizeWords } from "@shared/attachments";
import { type SaidPart, said, saidLine, saidPart } from "@shared/i18n/said";
import {
  KEPT_FILES_MS,
  type KeptFilesKeep,
  type KeptFilesLength,
  type KeptFilesView,
  keepsLonger,
} from "@shared/keptFiles";
import type { AppPaths } from "../paths";
import { KeptFilesStore, keptFilesRequest, keptGoes, noteKeptRemoved } from "./keptFilesStore";
import type { TaskService } from "./taskService";
import { TEMP_DIR_NAME } from "./taskTemp";

/**
 * Kept working files (INF-8658's approved plan; docs/task-retention.md,
 * "Keeping working files longer"): while the person keeps a closed task's
 * working files longer than a week, the passes that would delete them -
 * the temporary folder at the close, evidence and the crewmate's other
 * leftovers a week on - move them here instead, one rename per part, into
 * `kept-files/<task key>/` beside a note saying they are not the task's
 * record. They go once the chosen time after the close ends, as leftovers
 * go today; `forever` never ends.
 *
 * Never moved here: the app's own parts of the task folder (the passes never
 * hand them over), what the app derives (`NEVER_KEPT_PARTS`), and anything
 * Google's clock owns - the hand-over files the outside-data ledger names
 * and the long tool answers in `temp/answers/` - which go at the moment the
 * files would have gone today. The Claude client's background command output
 * moves here, and the outside-data pass replaces the words due in it
 * (`keptOutputs`).
 *
 * This class decides when and what is kept on the first mate's computer;
 * `KeptFilesStore` keeps the folder itself on every computer, a hand-over
 * brings another computer's into it (`bringKeptFiles`), and the pass that
 * ends kept files here is the same order the home sends the computers that
 * run work, on the same clock.
 */

type TasksReader = Pick<TaskService, "get" | "note">;

export type KeptWorkingFilesOptions = {
  paths: Pick<AppPaths, "keptFilesDir" | "worktreeTrashDir" | "crewmatesDir">;
  tasks: TasksReader;
  /** The person's chosen length, read at each decision so a change applies at once. */
  length: () => KeptFilesLength;
  /** The files from outside the ledger names in a task's hand-over folder, and their removal from it. */
  outside: {
    filesOf: (taskId: string) => readonly { file: string }[];
    removed: (taskId: string, files: readonly string[]) => void;
  };
  /**
   * When the person last pressed Remove or purged, on the home's clock, so
   * a computer that runs work deletes what it kept before (`keptBy`);
   * absent before the first.
   */
  removals?: { last: () => number | undefined; record: (at: number) => void };
  deleteInBackground: (dir: string) => Promise<unknown[]>;
  now: () => number;
};

/** The day kept files go, as the timeline says it ("2027-03-03"), the same in every language. */
function dayOf(until: number): string {
  // This computer's calendar day, as the note in the folder and the person read it; toISOString would give UTC's.
  const at = new Date(until);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** "the evidence folder and 2 other things its crewmate left, 1.4 GB", as a fact. */
export function leftoversSaid(names: readonly string[], bytes: number): SaidPart {
  const size = fileSizeWords(bytes);
  const count = names.filter((name) => name !== "evidence").length;
  if (!names.includes("evidence")) return saidPart("taskLeftoversOthers", { count, size });
  return count > 0
    ? saidPart("taskLeftoversEvidenceAnd", { count, size })
    : saidPart("taskLeftoversEvidence", { size });
}

/** The timeline's note for leftovers moved apart, kept until `until` (Infinity: until removed). */
export function keptLeftoversNote(until: number, names: readonly string[], bytes: number) {
  const what = leftoversSaid(names, bytes);
  return saidLine(
    Number.isFinite(until)
      ? said("taskKeptLeftovers", { until: dayOf(until), what })
      : said("taskKeptLeftoversForever", { what }),
  );
}

/** The timeline's note for a temporary folder moved apart at the close. */
export function keptTempNote(until: number, bytes: number) {
  const size = fileSizeWords(bytes);
  return saidLine(
    Number.isFinite(until)
      ? said("taskKeptTemp", { until: dayOf(until), size })
      : said("taskKeptTempForever", { size }),
  );
}

export class KeptWorkingFiles {
  private readonly store: KeptFilesStore;
  private running: Promise<unknown[]> | undefined;
  private again = false;

  constructor(private readonly options: KeptWorkingFilesOptions) {
    this.store = new KeptFilesStore(
      options.paths.keptFilesDir,
      options.paths.worktreeTrashDir,
      options.deleteInBackground,
    );
  }

  /**
   * When a closed task's files, due to go now, are kept until instead:
   * its close plus the chosen length, or null when that is not later than
   * now, or the person keeps them no longer than a week, so they go as today.
   */
  keptUntil(closedAt: number): number | null {
    const length = this.options.length();
    if (!keepsLonger(length)) return null;
    const until = closedAt + KEPT_FILES_MS[length];
    return until > this.options.now() ? until : null;
  }

  /**
   * Whether the home holds back a cleanup order to the computer that runs
   * a task closed at `closedAt`: before its close plus the chosen length,
   * so its files wait in place there until that time ends.
   */
  holdsElsewhere(closedAt: number): boolean {
    const length = this.options.length();
    return keepsLonger(length) && closedAt + KEPT_FILES_MS[length] > this.options.now();
  }

  /**
   * What a computer that runs work is sent with a cleanup order for a task
   * closed at `closedAt`, so it keeps the files there instead
   * (`kept-files-there.md`): null when they go as before. It also names
   * the files from outside the task's temporary folder holds, which go
   * there before that folder is kept, whichever order carries it.
   */
  keepThere(taskId: string, closedAt: number): KeptFilesKeep | null {
    if (this.keptUntil(closedAt) === null) return null;
    return this.keepOf(taskId, closedAt, this.outsideOf(taskId));
  }

  /**
   * A computer that runs work answered that it kept these parts of a task's
   * folder under `keep`: when the temporary folder is among them, the files
   * from outside it named went first, so the ledger forgets them.
   */
  keptThere(taskId: string, keep: KeptFilesKeep, kept: readonly string[]): void {
    if (keep.outside && keep.outside.length > 0 && kept.includes(TEMP_DIR_NAME))
      this.options.outside.removed(taskId, keep.outside);
  }

  /**
   * Moves these leftovers of a task's folder apart here, as a computer that
   * runs work does with a `keep`. A part that cannot be renamed stays in
   * place and the call throws, so the pass tries again.
   */
  async keepApart(
    taskId: string,
    closedAt: number,
    folder: string,
    names: readonly string[],
  ): Promise<{ keptFiles: string[]; removedFiles: string[]; bytes: number; removedBytes: number }> {
    const outside = names.includes(TEMP_DIR_NAME) ? this.outsideOf(taskId) : [];
    const kept = await this.store.keepLeftovers(
      taskId,
      folder,
      names,
      this.keepOf(taskId, closedAt, outside),
    );
    if (outside.length > 0) this.options.outside.removed(taskId, outside);
    return {
      keptFiles: kept.keptFiles,
      removedFiles: kept.removedFiles,
      bytes: kept.keptBytes,
      removedBytes: kept.bytes,
    };
  }

  /** A provisioned temporary folder at its task's close, moved apart here as `temp`. Answers whether it moved. */
  async keepTemp(taskId: string, closedAt: number, temp: string): Promise<boolean> {
    const outside = this.outsideOf(taskId);
    const moved = await this.store.keepTemp(taskId, temp, this.keepOf(taskId, closedAt, outside));
    // Gone from the hand-over folder whether or not the rest moved.
    if (outside.length > 0) this.options.outside.removed(taskId, outside);
    return moved;
  }

  /**
   * One pass: the kept-files order the home sends every computer that runs
   * work, run on this one's folder, with a quiet note on each task whose
   * files went. Never throws; a folder that cannot move is tried again, and
   * the answer is what refused, for a shorter time the person chose.
   */
  sweep(): Promise<unknown[]> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      const refusals: unknown[] = [];
      try {
        do {
          await Promise.resolve();
          this.again = false;
          await this.expire(this.options.removals?.last()).catch((caught) => {
            console.warn("[tasks] the pass over kept working files failed:", caught);
            refusals.push(caught);
          });
        } while (this.again);
        return refusals;
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  async settled(): Promise<void> {
    await this.running;
  }

  view(): KeptFilesView {
    const tasks = this.store.list();
    return {
      length: this.options.length(),
      bytes: tasks.reduce((sum, task) => sum + task.bytes, 0),
      tasks: tasks.length,
      goes: keptGoes(tasks, this.options.now()),
    };
  }

  /** The Kept working files folder, made owner-only when it is not there yet. */
  folder(): string {
    return this.store.folder();
  }

  /**
   * Deletes every kept file for good, on the person's Remove or a purge: the
   * same pass with the Remove's time, which every computer that runs work
   * also hears at its next pass. Throws the first refusal once everything
   * else is gone, from the trash included.
   */
  async removeAll(): Promise<void> {
    await this.running;
    const at = this.options.now();
    this.options.removals?.record(at);
    await this.expire(at);
  }

  private async expire(keptBy: number | undefined): Promise<void> {
    const refusals: unknown[] = [];
    const { removed } = await this.store.pass(
      [keptFilesRequest(this.options.length(), this.options.now(), keptBy)],
      (caught) => refusals.push(caught),
    );
    noteKeptRemoved(this.options.tasks, removed);
    if (refusals.length > 0) throw refusals[0];
  }

  /** The `keep` for a task closed at `closedAt`, as a computer that runs work is sent it. */
  private keepOf(taskId: string, closedAt: number, outside: readonly string[]): KeptFilesKeep {
    const record = this.options.tasks.get(taskId);
    const keptBy = this.options.removals?.last();
    const until = closedAt + KEPT_FILES_MS[this.options.length()];
    return {
      key: record?.key || taskId,
      title: record?.title ?? "",
      closedAt,
      until: Number.isFinite(until) ? until : null,
      at: this.options.now(),
      ...(keptBy !== undefined ? { keptBy } : {}),
      ...(outside.length > 0 ? { outside: [...outside] } : {}),
    };
  }

  private outsideOf(taskId: string): string[] {
    return this.options.outside.filesOf(taskId).map((entry) => entry.file);
  }
}
