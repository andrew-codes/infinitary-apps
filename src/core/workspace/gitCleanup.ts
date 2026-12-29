import { readdir } from "node:fs/promises";
import { join } from "node:path";

const HOUR_MS = 60 * 60 * 1000;

/**
 * How long after a failed cleanup of a project the next may start: an hour
 * after the first, twice as long after each one more in a row, and never
 * longer than a day, which is how long git itself holds its automatic cleanup
 * back after one that failed (`gc.logExpiry`).
 */
const FIRST_WAIT_MS = HOUR_MS;
const LONGEST_WAIT_MS = 24 * HOUR_MS;

/**
 * Git's automatic cleanup of each project's folder, as the app runs it.
 *
 * A `git fetch` left to itself starts `git maintenance run --auto` as its own
 * child and waits for that program's first part, a pass that locks every ref
 * in turn. Stopping that fetch at its time limit stops the pass with it
 * (`gitProcess.ts`), at times between making a lock and noting it for removal,
 * and the empty lock left behind fails every later cleanup (INF-14069). Git
 * also starts a failed cleanup over at each fetch. So a fetch the app makes
 * starts none (`git.ts`), and each one that ends well asks here instead.
 *
 * A project is named by its git folder, which all its working copies share.
 * A cleanup asked for while that project's last still runs, or too soon after
 * one that failed, is let go: the project's next fetch asks again. So is one
 * asked for while the cleanups are held (`hold`), when no other command the
 * app runs starts git's own either (`runGit` in `git.ts`).
 */
export class GitCleanups {
  private readonly running = new Set<string>();
  private readonly failed = new Map<string, { inARow: number; nextAt: number }>();
  private readonly holds = new Set<object>();

  constructor(
    private readonly options: {
      /** Runs one cleanup to its end, and rejects when it failed. */
      clean: (gitFolder: string) => Promise<void>;
      onFailure: (gitFolder: string, caught: unknown, waitMs: number) => void;
      now?: () => number;
    },
  ) {}

  /** Starts no cleanup in any project until the release it answers is called. */
  hold(): () => void {
    const held = {};
    this.holds.add(held);
    return () => {
      this.holds.delete(held);
    };
  }

  get held(): boolean {
    return this.holds.size > 0;
  }

  async ask(gitFolder: string): Promise<void> {
    if (this.held) return;
    const now = this.options.now ?? Date.now;
    const failed = this.failed.get(gitFolder);
    if (this.running.has(gitFolder) || (failed && now() < failed.nextAt)) return;
    this.running.add(gitFolder);
    try {
      await this.options.clean(gitFolder);
      this.failed.delete(gitFolder);
    } catch (caught) {
      const inARow = (failed?.inARow ?? 0) + 1;
      const waitMs = Math.min(FIRST_WAIT_MS * 2 ** (inARow - 1), LONGEST_WAIT_MS);
      this.failed.set(gitFolder, { inARow, nextAt: now() + waitMs });
      this.options.onFailure(gitFolder, caught, waitMs);
    } finally {
      this.running.delete(gitFolder);
    }
  }
}

/**
 * Git's cleanup tasks that can delete a folder under `.git/worktrees`. `git
 * worktree add` makes its folder there before the lock that marks it as being
 * made, and a prune between the two takes the empty folder for a dead copy's,
 * whatever its expiry, and fails the add (INF-17856). `gc` prunes on every git;
 * `worktree-prune`, in git 2.54's default strategy, runs whenever one such
 * folder is there. So the app runs the cleanup in two passes: these tasks in
 * the queue every worktree command takes (`withWorktreeFiles` in `git.ts`),
 * the rest outside it, where a long repack holds no task's start. Each pass
 * runs only the tasks the project's strategy enables; a task name an older git
 * lacks is a setting it never reads.
 */
const PRUNING_TASKS = ["gc", "worktree-prune"];
const OTHER_TASKS = [
  "prefetch",
  "loose-objects",
  "incremental-repack",
  "geometric-repack",
  "commit-graph",
  "pack-refs",
  "reflog-expire",
  "rerere-gc",
];

const disabled = (tasks: readonly string[]): string[] =>
  tasks.flatMap((task) => ["-c", `maintenance.${task}.enabled=false`]);

/** Settings before `git maintenance run` that leave out every task able to prune a working copy's folder. */
export const WITHOUT_WORKTREE_PRUNING: readonly string[] = disabled(PRUNING_TASKS);
/** Settings before `git maintenance run` that leave it only the tasks able to prune a working copy's folder. */
export const ONLY_WORKTREE_PRUNING: readonly string[] = disabled(OTHER_TASKS);

/**
 * Git's own test for too many loose objects (`too_many_loose_objects` in its
 * `builtin/gc.c`): one of the 256 folders stands for them all, and `limit` is
 * its `gc.auto`, where 0 or less turns the test off.
 */
export async function tooManyLooseObjects(gitFolder: string, limit: number): Promise<boolean> {
  if (limit <= 0) return false;
  const names = await readdir(join(gitFolder, "objects", "17")).catch((): string[] => []);
  return names.filter((name) => /^[0-9a-f]+$/.test(name)).length > Math.ceil(limit / 256);
}

/**
 * Packs the loose objects a cleanup that ended well left behind. Git's
 * automatic cleanup packs only what a branch or a history still names, and
 * keeps every other loose object for two weeks. Once those alone pass its
 * limit, each cleanup ends well, changes nothing, and is due again at the
 * next fetch (INF-17710). Git's own day-long wait for this case is noted only
 * by a cleanup git itself puts in the background, never by one the app or
 * `git maintenance` runs. Packing keeps every object: the second command
 * removes only loose copies a pack holds, and the old ones go when git next
 * repacks the whole project.
 */
export async function packLeftLooseObjects(
  gitFolder: string,
  run: (args: string[]) => Promise<string>,
): Promise<void> {
  const limit = Number(await run(["config", "--type=int", "--default=6700", "--get", "gc.auto"]));
  if (!(await tooManyLooseObjects(gitFolder, limit))) return;
  await run(["maintenance", "run", "--task=loose-objects", "--quiet"]);
  await run(["prune-packed", "--quiet"]);
}
