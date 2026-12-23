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
 * starts none (`git.ts`), and each one that ends well asks here instead,
 * unless it passes `--no-auto-maintenance`, as a hand-over's fetch and a
 * computer's first clone of a project do (`clone.ts`).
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
