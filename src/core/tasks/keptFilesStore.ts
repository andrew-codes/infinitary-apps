import { join } from "node:path";
import { fileSizeWords } from "@shared/attachments";
import { said, saidLine } from "@shared/i18n/said";
import { failureLine } from "@shared/i18n/saidError";
import {
  KEPT_FILES_LENGTHS,
  KEPT_FILES_MS,
  KEPT_FILES_ORDER,
  KEPT_FILES_REFUSAL_CHARS,
  type KeptFilesKeep,
  type KeptFilesLength,
  type KeptFilesPassed,
  type KeptFilesThere,
  type KeptFilesView,
  keptFilesOrders,
} from "@shared/keptFiles";
import { cutText } from "@shared/textCut";
import { lstat } from "../plainFs";
import {
  type KeptEntry,
  keepParts,
  keepTempFolder,
  keptFolderName,
  keptRoot,
  keptTaskFolder,
  readKeptIndex,
  writeKeptEntry,
  writeKeptIndex,
} from "./keptFilesFolder";
import { trashParts } from "./taskLeftovers";
import type { TaskService } from "./taskService";

/** In a task's folder on a computer that runs work: the whole output of its long commands. */
export const COMMAND_OUTPUT_DIR_NAME = "command-output";

/**
 * What a computer that runs work derives in a task's folder besides
 * `NEVER_KEPT_PARTS`: its background jobs' rows, its Secrets receipts and
 * its commands' long output.
 */
const DERIVED_HERE: ReadonlySet<string> = new Set([
  "jobs.json",
  "secret-receipts.json",
  COMMAND_OUTPUT_DIR_NAME,
]);

/** The kept-files order's request (`inf:computer:kept-files`). */
export type KeptFilesRequest = { closedBy: number | null; keptBy?: number };

/**
 * Kept working files on one computer, the same owner on the first mate's
 * computer and on each computer that runs work (docs/task-retention.md,
 * "Keeping working files longer"; docs/helper.md, "Kept working files").
 * While the person keeps a closed task's working files longer than a week,
 * the moments that would delete them hand them here with a `keep` instead,
 * and they move into `kept-files/<task key>/`, outside the task's folder,
 * beside a note saying they are not the task's record. They leave only on a
 * pass the home orders with its own clock (`pass`): the home runs it here
 * for its own files and sends it as `inf:computer:kept-files` to the others,
 * so one rule ends kept files everywhere.
 *
 * The folder may have more writers in one process - a computer's own orders,
 * its conversations' and the files a hand-over brings (`bringKeptFiles`) - so
 * each change reads the index from disk and writes it back in the same turn
 * of the event loop, and nothing is held in memory between calls.
 */
export class KeptFilesStore {
  constructor(
    readonly dir: string,
    private readonly trashDir: string,
    /** Deletes a folder in the trash and answers what in it refused (`WorkspaceService.deleteInBackground`). */
    private readonly deleteInBackground: (dir: string) => Promise<unknown[]>,
  ) {}

  /** Moves a closed task's leftovers apart instead of deleting them (`inf:session:clean-files`). */
  async keepLeftovers(
    task: string,
    folder: string,
    names: readonly string[],
    keep: KeptFilesKeep,
  ): Promise<{ removedFiles: string[]; bytes: number; keptFiles: string[]; keptBytes: number }> {
    await this.dropRemoved(keep);
    const kept = await keepParts({
      folder,
      names,
      outside: keep.outside ?? [],
      into: () => this.folderFor(keep),
      kept: (bytes) => this.add(task, keep, bytes),
      trash: this.trash(task),
      derived: DERIVED_HERE,
    });
    return {
      removedFiles: kept.removedFiles,
      bytes: kept.removedBytes,
      keptFiles: kept.keptFiles,
      keptBytes: kept.bytes,
    };
  }

  /** Moves a closed task's provisioned temporary folder apart (`inf:session:clean-temp`). */
  async keepTemp(task: string, temp: string, keep: KeptFilesKeep): Promise<boolean> {
    await this.dropRemoved(keep);
    const kept = await keepTempFolder({
      temp,
      outside: keep.outside ?? [],
      into: () => this.folderFor(keep),
      trash: this.trash(task),
    });
    if (kept.moved) this.add(task, keep, kept.bytes);
    return kept.moved;
  }

  /**
   * The home's pass (`inf:computer:kept-files`): each task's kept files
   * whose close is at or before `closedBy`, or that were kept at or before
   * `keptBy`, go to the trash and are deleted; answers what stays and what went.
   * A task's folder that refuses to leave stays listed for the next pass, is
   * told to `refused`, and leaves the other tasks' to go. So is what refuses
   * in the trash, which the next start tries again: the answer waits for
   * those deletes, since a Remove says there what it could not delete.
   */
  async pass(
    args: unknown,
    refused: (caught: unknown) => void = (caught) => {
      console.warn("[tasks] a task's kept working files could not be deleted:", caught);
    },
  ): Promise<{ tasks: KeptFilesThere[]; removed: KeptFilesThere[] }> {
    const [{ closedBy, keptBy }] = keptFilesOrders[KEPT_FILES_ORDER].request.parse(args);
    const ended = [...readKeptIndex(this.dir).values()].filter((entry) =>
      endedBy(entry, closedBy, keptBy),
    );
    const removed: KeptFilesThere[] = [];
    const deletes: Promise<unknown[]>[] = [];
    for (const entry of ended) {
      try {
        const bytes = await this.removeOne(entry, deletes);
        removed.push({ ...answerOf(entry), bytes: bytes || entry.bytes });
      } catch (caught) {
        refused(caught);
      }
    }
    for (const refusals of await Promise.all(deletes)) refusals.forEach(refused);
    return { tasks: this.list(), removed };
  }

  /** The home's order as a computer that runs work answers it: the pass, and why the first refusal stayed. */
  async answer(args: unknown): Promise<KeptFilesPassed> {
    const refusals: unknown[] = [];
    const passed = await this.pass(args, (caught) => refusals.push(caught));
    if (refusals.length === 0) return passed;
    console.warn("[tasks] kept working files could not be deleted whole:", refusals[0]);
    return {
      ...passed,
      refused: cutText(failureLine(refusals[0]).text, KEPT_FILES_REFUSAL_CHARS),
    };
  }

  /** Each task whose files are kept here, in the order's answer shape. */
  list(): KeptFilesThere[] {
    return [...readKeptIndex(this.dir).values()].map(answerOf);
  }

  /** The Kept working files folder, made owner-only when it is not there yet. */
  folder(): string {
    return keptRoot(this.dir);
  }

  /** A Remove the home heard since these files' first move here: what was kept before it goes first. */
  private async dropRemoved(keep: KeptFilesKeep): Promise<void> {
    if (keep.keptBy === undefined) return;
    const earlier = readKeptIndex(this.dir).get(keep.key);
    if (earlier && endedBy(earlier, null, keep.keptBy)) await this.removeOne(earlier, []);
  }

  /** Moves one task's kept files to the trash; `deletes` hears each delete it began there. */
  private async removeOne(entry: KeptEntry, deletes: Promise<unknown[]>[]): Promise<number> {
    const name = keptFolderName(entry.key);
    const bytes = await trashParts(
      this.dir,
      (await lstat(join(this.dir, name)).catch(() => undefined)) ? [name] : [],
      this.trashDir,
      entry.taskId,
      (dir) => deletes.push(this.deleteInBackground(dir)),
    );
    const entries = readKeptIndex(this.dir);
    entries.delete(entry.key);
    writeKeptIndex(this.dir, entries.values());
    return bytes;
  }

  private folderFor(keep: KeptFilesKeep): Promise<string> {
    return keptTaskFolder(this.dir, {
      key: keep.key,
      title: keep.title,
      closedAt: keep.closedAt,
      until: keep.until ?? Number.POSITIVE_INFINITY,
    });
  }

  private add(task: string, keep: KeptFilesKeep, bytes: number): void {
    const entries = readKeptIndex(this.dir);
    const earlier = entries.get(keep.key);
    // A task closed again keeps its earlier files with its newest close.
    const entry: KeptEntry = {
      taskId: task,
      key: keep.key,
      closedAt: Math.max(earlier?.closedAt ?? keep.closedAt, keep.closedAt),
      bytes: (earlier?.bytes ?? 0) + bytes,
      keptAt: earlier?.keptAt ?? keep.at,
    };
    entries.set(keep.key, entry);
    writeKeptEntry(this.dir, entry);
    writeKeptIndex(this.dir, entries.values());
  }

  private trash(task: string) {
    return { dir: this.trashDir, taskId: task, deleteInBackground: this.deleteInBackground };
  }
}

function endedBy(entry: KeptEntry, closedBy: number | null, keptBy: number | undefined): boolean {
  if (closedBy !== null && entry.closedAt <= closedBy) return true;
  // An entry with no keptAt was kept on the first mate's computer before any
  // Remove was recorded, so every recorded Remove came after it.
  return keptBy !== undefined && (entry.keptAt ?? 0) <= keptBy;
}

function answerOf(entry: KeptEntry): KeptFilesThere {
  return {
    task: entry.taskId,
    key: entry.key,
    closedAt: entry.closedAt,
    bytes: Math.round(entry.bytes),
  };
}

/** The one pass every computer runs, on the home's clock: what the chosen time and the last Remove end. */
export function keptFilesRequest(
  length: KeptFilesLength,
  now: number,
  keptBy: number | undefined,
): KeptFilesRequest {
  const ms = KEPT_FILES_MS[length];
  return {
    closedBy: Number.isFinite(ms) ? now - ms : null,
    ...(keptBy !== undefined ? { keptBy } : {}),
  };
}

/** How many kept tasks each length would end now, over any computers' answers. */
export function keptGoes(tasks: readonly KeptFilesThere[], now: number): KeptFilesView["goes"] {
  return Object.fromEntries(
    KEPT_FILES_LENGTHS.map((length) => [
      length,
      tasks.filter((task) => task.closedAt + KEPT_FILES_MS[length] <= now).length,
    ]),
  ) as KeptFilesView["goes"];
}

/** A quiet timeline note on each task whose kept files a pass deleted, naming the computer when not this one. */
export function noteKeptRemoved(
  tasks: Pick<TaskService, "get" | "note">,
  removed: readonly KeptFilesThere[],
  where: { deviceId?: string } = {},
): void {
  for (const gone of removed) {
    if (!tasks.get(gone.task)) continue;
    const line = saidLine(said("taskKeptRemoved", { size: fileSizeWords(gone.bytes) }));
    tasks.note(gone.task, line.text, {
      news: false,
      data: {
        said: line.said,
        keptRemoved: gone.closedAt,
        bytes: gone.bytes,
        ...where,
      },
    });
  }
}
