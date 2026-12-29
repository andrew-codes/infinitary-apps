import { git, gitFailure, isGitRepo } from "./git";
import { readBranchHead } from "./reviewRevision";
import { pathExists, repositoryOf, worktreeAdmin } from "./worktreeLink";
import { copyToTakeBack, detachedOnBranch } from "./worktreePool";

/**
 * What the folder `cwd` means for a task's working copy made there on
 * `branch` (`createTaskWorktree`), read without changing it: `free` with
 * nothing there; `clear` with a folder that is no git repository, which
 * goes; `reuse` with a working copy already on `branch`, or for a start
 * at a commit detached on its commit (`detachedOnBranch`, checked out on it
 * again by `attach`), whose branch and files go to `moveTo`, `at`'s commit,
 * when it is still idle at `previousHead`; `take` with a copy a quit left at the task's `own`
 * path before its branch switch, which switches losing nothing
 * (`copyToTakeBack`), its index written first when it has none; else `refused`: the copy has
 * `edits` or other `commits`, the folder holds `other` work, or it is a
 * working copy whose repository is no longer where the copy says (`stranded`,
 * with that repository's git folder), as one is after its project's folder
 * moved: git reads it as no repository, though its work is all there (#1808).
 */
export async function worktreePlace(
  repo: string,
  cwd: string,
  branch: string,
  at: { headSha: string; previousHead?: string } | undefined,
  own: boolean,
): Promise<
  | { place: "free" | "clear"; refused?: undefined }
  | { place: "reuse"; attach?: boolean; moveTo?: string; refused?: undefined }
  | { place: "take"; source: "pool" | "new"; unindexed: boolean; refused?: undefined }
  | { refused: "edits" | "commits" | "other"; place?: undefined }
  | { refused: "stranded"; repository: string; place?: undefined }
> {
  const attach = !(await isMatchingWorktree(cwd, branch));
  if (!attach || (at && (await pathExists(cwd)) && (await detachedOnBranch(cwd, repo, branch)))) {
    if (!at) return { place: "reuse" };
    const head = await readBranchHead(repo, branch);
    if (await git(cwd, ["status", "--porcelain"])) return { refused: "edits" };
    if (head === at.headSha) return { place: "reuse", attach };
    if (!at.previousHead || head !== at.previousHead) return { refused: "commits" };
    return { place: "reuse", attach, moveTo: at.headSha };
  }
  if (!(await pathExists(cwd))) return { place: "free" };
  const admin = await worktreeAdmin(cwd);
  if (admin && !(await pathExists(repositoryOf(admin))))
    return { refused: "stranded", repository: repositoryOf(admin) };
  const taken = own ? await copyToTakeBack(cwd, repo) : null;
  if (taken) return { place: "take", ...taken };
  if (at || (await isGitRepo(cwd))) return { refused: "other" };
  return { place: "clear" };
}

export async function isMatchingWorktree(cwd: string, branch: string): Promise<boolean> {
  if (!(await pathExists(cwd))) return false;
  try {
    return (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])) === branch;
  } catch {
    return false;
  }
}

/** Drops git's notes on worktrees whose folders are gone; a failure is only logged, since it must not hold up a removal. */
export async function pruneWorktrees(repoDir: string): Promise<void> {
  await git(repoDir, ["worktree", "prune"]).catch((error: unknown) => {
    // i18n-exempt: a log line
    console.warn("[workspace] worktree metadata cleanup was unavailable:", gitFailure(error));
  });
}
