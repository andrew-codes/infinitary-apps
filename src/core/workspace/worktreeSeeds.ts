import { existsSync, readdirSync, statSync } from "node:fs";
import { lstat, mkdir, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";
import { clonesFrom } from "../folderMove/copy";
import { hostPlatform } from "../platform";
import { git } from "./git";
import { cloneEntry } from "./macFiles";
import { commonDir, ownCheckout, repoKey, repoOf } from "./worktreePool";

// Issue #276: `git worktree add` writes every tracked file again, so where the
// disk clones a new copy is cloned from one clean detached checkout of its
// repository kept at `<seeds>/<repo key>`, its seed. The core is one process,
// so an in-process queue per repository keeps a seed still while it moves or
// is cloned.

export type WorktreeSeedsOptions = {
  platform?: NodeJS.Platform;
  maxIdleAgeMs?: number;
};

const MAX_IDLE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One clone of a folder clones everything under it, so a checkout of tens of
 * thousands of files clones in well under a second where `cp -c -R` clones
 * file by file; Node cannot clone on a Mac.
 */
async function cloneEntries(from: string, to: string): Promise<void> {
  for (const entry of readdirSync(from)) {
    if (entry !== ".git") await cloneEntry(join(from, entry), join(to, entry));
  }
}

export class WorktreeSeeds {
  private readonly queues = new Map<string, Promise<unknown>>();
  /** Repositories whose fresh checkout or its clone git did not read clean; they stay on `git worktree add` until the app restarts. */
  private readonly unclonable = new Set<string>();

  constructor(
    private readonly seedsDir: string,
    private readonly discard: (dir: string) => Promise<void>,
    private readonly options: WorktreeSeedsOptions = {},
  ) {}

  /**
   * Answers true with a copy of `repoDir`'s repository at `target`, detached
   * at `commit`, that git reads clean; or false with nothing left at
   * `target`, so the caller adds the copy as git writes it. Never throws.
   */
  async addDetached(repoDir: string, target: string, commit: string): Promise<boolean> {
    const platform = this.options.platform ?? hostPlatform();
    if (platform !== "darwin") return false;
    const common = await commonDir(repoDir).catch(() => null);
    if (!common) return false;
    const key = repoKey(common);
    if (this.unclonable.has(key)) return false;
    const seed = join(this.seedsDir, key);
    // Only the seed's move and the clone need the seed still; the copy's
    // refresh hashes every file and runs outside the queue.
    const cloned = await this.serial(key, async () => {
      await mkdir(this.seedsDir, { recursive: true });
      await mkdir(dirname(target), { recursive: true });
      if (!clonesFrom(this.seedsDir, dirname(target), platform)) return false;
      if (!(await this.moveSeed(seed, key, common, commit))) return false;
      await git(repoDir, ["worktree", "add", "--no-checkout", "--detach", target, commit]);
      try {
        await cloneEntries(seed, target);
      } catch (caught) {
        await this.drop(repoDir, target);
        throw caught;
      }
      const now = new Date();
      await utimes(seed, now, now).catch(() => {});
      return true;
    }).catch((caught) => {
      console.warn(`[worktree-seeds] could not clone a copy at ${target}:`, caught);
      return false;
    });
    if (!cloned) return false;
    try {
      // --no-checkout leaves no index: read it from the commit, then let git
      // compare every cloned file with it.
      await git(target, ["reset", "--quiet"]);
      await git(target, ["update-index", "-q", "--refresh"]);
      if (await isCleanCheckout(target)) return true;
      this.unclonable.add(key);
      console.warn(`[worktree-seeds] the copy cloned from ${seed} does not match ${commit}`);
    } catch (caught) {
      console.warn(`[worktree-seeds] could not check the copy at ${target}:`, caught);
    }
    await this.drop(repoDir, target);
    return false;
  }

  /**
   * The clean checkout kept for the repository of the checkout `dir`, when
   * there is one on the same volume to share files with. The caller reads it
   * outside the queue, so a file there may change or go at any moment.
   */
  async seedFor(dir: string): Promise<string | null> {
    if (!clonesFrom(this.seedsDir, dir, this.options.platform ?? hostPlatform())) return null;
    const common = await commonDir(dir).catch(() => null);
    const seed = common && join(this.seedsDir, repoKey(common));
    return seed && (await lstat(seed).catch(() => null))?.isDirectory() ? seed : null;
  }

  /** Boot: retires each seed whose repository is gone, that is not a checkout of its own, or that sat unused past the age limit. Never throws. */
  async sweep(): Promise<void> {
    let keys: string[];
    try {
      keys = readdirSync(this.seedsDir);
    } catch {
      return;
    }
    const now = Date.now();
    for (const key of keys) {
      const seed = join(this.seedsDir, key);
      await this.serial(key, async () => {
        const common = await ownCheckout(seed).catch(() => null);
        let used = 0;
        try {
          used = statSync(seed).mtimeMs;
        } catch {}
        if (common && repoKey(common) === key && now - used <= this.maxIdleAgeMs) return;
        await this.retire(seed);
      });
    }
  }

  /** Answers whether `seed` is now a clean detached checkout of `commit`. */
  private async moveSeed(
    seed: string,
    key: string,
    common: string,
    commit: string,
  ): Promise<boolean> {
    if (existsSync(seed)) {
      const own = await ownCheckout(seed).catch(() => null);
      const moved =
        own === common &&
        (await git(seed, ["checkout", "--quiet", "--detach", commit]).then(
          () => true,
          () => false,
        ));
      if (moved && (await isCleanCheckout(seed))) return true;
      await this.retire(seed);
    }
    await git(repoOf(common), ["worktree", "add", "--detach", seed, commit]);
    if (await isCleanCheckout(seed)) return true;
    // A checkout git itself just wrote that does not read clean (paths that
    // differ only in case, line-ending rules) never will.
    this.unclonable.add(key);
    await this.retire(seed);
    return false;
  }

  private async drop(repoDir: string, target: string): Promise<void> {
    await this.discard(target).catch(() => {});
    await git(repoDir, ["worktree", "prune"]).catch(() => {});
  }

  private async retire(seed: string): Promise<void> {
    const common = await commonDir(seed).catch(() => null);
    await this.discard(seed).catch((caught) => {
      console.warn(`[worktree-seeds] could not retire ${seed}:`, caught);
    });
    if (common) await git(repoOf(common), ["worktree", "prune"]).catch(() => {});
  }

  private get maxIdleAgeMs(): number {
    return this.options.maxIdleAgeMs ?? MAX_IDLE_AGE_MS;
  }

  private serial<T>(key: string, step: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(key) ?? Promise.resolve()).then(step, step);
    this.queues.set(
      key,
      run.catch(() => {}),
    );
    return run;
  }
}

/**
 * Untracked and ignored files are asked for explicitly, so a repository that
 * hides them in its config cannot make a stray file read as clean.
 */
async function isCleanCheckout(dir: string): Promise<boolean> {
  const status = await git(dir, [
    "status",
    "--porcelain=v2",
    "--branch",
    "--ignored",
    "--untracked-files=all",
  ]).catch(() => null);
  if (status === null) return false;
  const lines = status.split("\n").filter(Boolean);
  // i18n-exempt: git's own porcelain header for a detached HEAD
  const detached = lines.includes("# branch.head (detached)");
  return detached && lines.every((line) => line.startsWith("# "));
}
