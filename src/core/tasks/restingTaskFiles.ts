import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { findFolderHolders, type HoldersReading } from "../placed/folderHolders";
import { lstat, mkdir, rename } from "../plainFs";
import { hostPlatform } from "../platform";
import { markedCaches } from "../workspace/markedCaches";
import { type CleanFiles, cleanFiles, settle, shareFiles } from "../workspace/sharedFiles";

/**
 * Frees the disk an open task's files need not take while it rests
 * (docs/task-retention.md, "A resting task's files"). It runs on every
 * computer that holds tasks, the home and a computer that runs work alike:
 * each names its tasks and says which work now, and the rule is here once.
 *
 * What it does to a task's working copy and temporary folder:
 * - the caches their own tools mark as rebuildable go (../workspace/markedCaches.ts);
 * - files equal to the repository's clean checkout share its blocks again
 *   (../workspace/sharedFiles.ts).
 * Everything else stays, whatever its size.
 */

/** Long enough that a task between two steps of its work keeps what it just built. */
export const REST_MS = 2 * 60 * 60 * 1000;
export const RESTING_PASS_MS = 10 * 60 * 1000;

export type RestingTask = {
  id: string;
  /** The working copy the app made for it here, if it has one; never a folder of the person's own. */
  work: string | null;
  temp: string;
};

export type RestingTaskFilesOptions = {
  /** This computer's open tasks. */
  tasks: () => readonly RestingTask[] | Promise<readonly RestingTask[]>;
  /** When a task last worked, in ms since the epoch; null when nothing says. */
  lastWorked: (taskId: string) => number | null | Promise<number | null>;
  /** Whether a turn, a job or a client's background work runs for the task now. */
  working: (taskId: string) => boolean;
  /** The clean checkout kept for the repository of a working copy, if there is one. */
  cleanCheckout: (work: string) => Promise<string | null>;
  trashDir: string;
  deleteInBackground: (dir: string) => void;
  now: () => number;
  holders?: (folders: readonly string[]) => Promise<HoldersReading>;
};

/** Where a task's files wait between leaving their path and going (`settle`): in its own folder, so they go with it. */
const asideDir = (task: RestingTask) => join(dirname(task.temp), "set-aside");

export class RestingTaskFiles {
  /** The `lastWorked` each task was freed at: a task that has not worked since has nothing new. */
  private readonly freed = new Map<string, number>();
  private running: Promise<void> | undefined;

  constructor(private readonly options: RestingTaskFilesOptions) {}

  /** One pass; a pass already running answers for both. Never throws. */
  sweep(): Promise<void> {
    return this.once(() => this.pass());
  }

  /** The app's start: settles the files a quit left between two places. Never throws. */
  settle(): Promise<void> {
    return this.once(async () => this.settleAll(await this.options.tasks()));
  }

  private once(run: () => Promise<void>): Promise<void> {
    this.running ??= run()
      .catch((caught: unknown) => {
        console.warn("[resting-files] a pass failed:", caught);
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async settleAll(tasks: readonly RestingTask[]): Promise<void> {
    for (const task of tasks) await settle(asideDir(task));
  }

  private async pass(): Promise<void> {
    const tasks = await this.options.tasks();
    const open = new Set(tasks.map((task) => task.id));
    for (const id of this.freed.keys()) if (!open.has(id)) this.freed.delete(id);
    await this.settleAll(tasks);
    const clean = new Map<string, Promise<CleanFiles>>();
    for (const task of tasks) {
      try {
        // Read at its turn: the tasks before it may have taken long enough for this one to work again.
        const since = await this.options.lastWorked(task.id);
        if (since === null || this.freed.get(task.id) === since) continue;
        if (this.options.now() - since < REST_MS) continue;
        if (await this.free(task, since, clean)) this.freed.set(task.id, since);
      } catch (caught) {
        console.warn(`[resting-files] ${task.id} could not be freed:`, caught);
      }
    }
  }

  /** Frees one task's files; false when something holds them, so the next pass tries again. */
  private async free(
    task: RestingTask,
    since: number,
    clean: Map<string, Promise<CleanFiles>>,
  ): Promise<boolean> {
    const working = () => this.options.working(task.id);
    const folders: string[] = [];
    for (const dir of [task.work, task.temp]) {
      if (dir && (await lstat(dir).catch(() => null))?.isDirectory()) folders.push(dir);
    }
    if (folders.length === 0) return true;
    // The app's own children count too: a job or a client of this task may still read there.
    const holders =
      this.options.holders ?? ((dirs) => findFolderHolders(dirs, { protectDescendants: false }));
    const unheld = async () => {
      const reading = await holders(folders);
      return reading.status === "checked" && reading.holders.length === 0;
    };
    if (working() || !(await unheld())) return false;

    const { trashDir } = this.options;
    const caches: string[] = [];
    for (const dir of folders) caches.push(...(await markedCaches(dir, hostPlatform())));
    // Finding them takes a while, and a program may have begun a build in one meanwhile.
    if (caches.length > 0 && !(await unheld())) return false;
    let cleared = 0;
    for (const cache of caches) {
      // A turn that began and ended since rests from its own end.
      if ((await this.options.lastWorked(task.id)) !== since || working()) return false;
      await mkdir(trashDir, { recursive: true });
      const aside = join(trashDir, `${task.id}-cache-${randomUUID().slice(0, 8)}`);
      // One rename: a task that wakes meanwhile finds the cache whole or gone.
      const moved = await rename(cache, aside).then(
        () => true,
        () => false,
      );
      if (!moved) continue;
      this.options.deleteInBackground(aside);
      cleared++;
    }

    let shared = 0;
    const checkout = task.work ? await this.options.cleanCheckout(task.work) : null;
    if (checkout) {
      const files = clean.get(checkout) ?? cleanFiles(checkout);
      clean.set(checkout, files);
      for (const dir of folders)
        shared += await shareFiles(dir, await files, {
          scratch: asideDir(task),
          goOn: () => !working(),
        });
    }
    if (cleared > 0 || shared > 0) {
      console.info(
        `[resting-files] ${task.id}: ${cleared} marked caches cleared, ${shared} bytes shared again`,
      );
    }
    return !working();
  }
}
