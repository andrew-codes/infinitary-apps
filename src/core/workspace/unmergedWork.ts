import { existsSync, realpathSync } from "node:fs";
import { HERE } from "@shared/deviceNames";
import { git } from "./git";
import { lacking } from "./localFetch";
import { withScratchIndex } from "./scratchIndex";
import { strayCloneTips } from "./taskClone";

/**
 * The one reading of what a task's working copy holds that never merged
 * (docs/helper.md, "Its working copies"), on every computer: the home's
 * close, a discard's warning, a computer that runs work's status and
 * retire orders, its removal, and the leftover rule all read it here.
 */

/** A task's working copy as git sees it: its folder, the repository it belongs to and its branch. */
export type CopyAt = { cwd: string; repoDir: string; branch: string };

/** What removing a working copy would lose. */
export type UnmergedWork = {
  /** Edits in the folder, tracked or untracked (ignored files are not work), that the kept commit does not hold. */
  dirty: boolean;
  /**
   * Commits of its task branch, and commits its checkout made, on neither
   * the main line nor in the kept commit; never one its checkout only took
   * in (`takenIn`).
   */
  unlandedCommits: number;
};

/** Whether removing the copy would lose anything. */
export function holdsUnmergedWork(work: UnmergedWork): boolean {
  return work.dirty || work.unlandedCommits > 0;
}

/**
 * Reads what removing the working copy would lose, against `mainLine` (the
 * refs that count as merged: the repository's checked-out HEAD and its
 * tracked integration refs) and `kept`, the commit its work was saved in.
 *
 * A missing folder holds no edits and its branch alone holds commits; a
 * missing branch holds none. `strict` refuses instead: the folder must be
 * there and readable, since a verified release cannot infer that missing
 * means safe. A folder on disk that is not the root of its own checkout
 * throws in strict mode; otherwise only its branch is counted.
 */
export async function unmergedWork(
  copy: CopyAt,
  mainLine: readonly string[],
  options: { strict?: boolean; kept?: string | null } = {},
): Promise<UnmergedWork> {
  const { strict = false, kept = null } = options;
  let dirty = false;
  try {
    // No folder is no working copy here: `git -C ""` would read the
    // process's own folder instead.
    if (!copy.cwd) throw new Error(`The task has no working copy on ${HERE.this}.`);
    dirty = (await git(copy.cwd, ["status", "--porcelain"])) !== "";
  } catch (caught) {
    if (strict) throw caught;
  }
  let unlandedCommits = 0;
  try {
    const tips = await workTips(copy).catch(async (caught: unknown) => {
      if (strict) throw caught;
      const branchTip = await commitAt(copy.repoDir, copy.branch);
      return branchTip ? [branchTip] : [];
    });
    if (tips.length > 0) {
      unlandedCommits = await ownCommits(copy, tips, [...(kept ? [kept] : []), ...mainLine]);
      // Edits the kept commit already holds are kept: its tree is the
      // folder's whole state when it was saved.
      if (dirty && kept && tips[0])
        dirty =
          (await worktreeTree(copy.cwd, tips[0])) !==
          (await git(copy.repoDir, ["rev-parse", `${kept}^{tree}`]));
    }
  } catch (caught) {
    if (strict) throw caught;
  }
  return { dirty, unlandedCommits };
}

/**
 * The commits a working copy's work stands on: its checkout's while the
 * folder is on disk, first, its branch's head when that differs, and then
 * those a task's own clone holds elsewhere, which would go with it.
 * Throws when a folder on disk cannot be read as a checkout of its own.
 */
export async function workTips(copy: CopyAt): Promise<string[]> {
  const { cwd, repoDir, branch } = copy;
  const branchTip = await commitAt(repoDir, branch);
  let tip = branchTip;
  if (cwd && existsSync(cwd)) {
    await assertCheckoutRoot(cwd);
    tip = await git(cwd, ["rev-parse", "--verify", "HEAD^{commit}"]);
  }
  const tips = [tip, branchTip, ...(await strayCloneTips(cwd))];
  return [...new Set(tips.filter((sha): sha is string => Boolean(sha)))];
}

/**
 * The tree of the folder's whole state laid over `tip`, written through a
 * temporary index so the crewmate's own index is untouched.
 */
export async function worktreeTree(cwd: string, tip: string): Promise<string> {
  return withScratchIndex(cwd, async (index) => {
    const env = { GIT_INDEX_FILE: index };
    await git(cwd, ["read-tree", tip], { env });
    await git(cwd, ["add", "-A"], { env });
    return git(cwd, ["write-tree"], { env });
  });
}

/**
 * The commits of `tips` on none of `not` that the copy holds as its own
 * (#1600): all of its task branch's, and of a checkout that left the branch
 * only those past what it took in (`takenIn`), so a pull request's head or
 * another branch it only read never counts as its work. The save before a
 * removal still keeps every commit of both (`keepUnlandedWork`).
 */
async function ownCommits(
  copy: CopyAt,
  tips: readonly string[],
  not: readonly string[],
): Promise<number> {
  const [checkout] = tips;
  const branchTip = await commitAt(copy.repoDir, copy.branch);
  const read = checkout && copy.cwd && checkout !== branchTip ? await takenIn(copy.cwd) : [];
  // One a task's own clone took in and left again never came to this repository.
  const unknown = new Set(await lacking(copy.repoDir, read));
  const taken = read.filter((sha) => !unknown.has(sha));
  if (!checkout || taken.length === 0) return countCommits(copy.repoDir, tips, not);
  const held = tips.filter((tip) => tip !== checkout);
  const ofBranch = held.length > 0 ? await countCommits(copy.repoDir, held, not) : 0;
  return ofBranch + (await countCommits(copy.repoDir, [checkout], [...not, ...held, ...taken]));
}

/**
 * The commits a checkout or a reset moved the copy's HEAD to that its HEAD
 * log never shows it making there: someone else's work it only read. Every
 * other entry - a commit, an amend, a merge or fast-forward, a cherry-pick,
 * a rebase's steps, a pull, the copy's own creation - counts as made, so a
 * commit it took in that way still counts, the safe side. The pool clears
 * the log before it hands a copy on (`WorktreePool`), so an earlier task's
 * entries never make a commit look made here. A log git cannot read takes
 * nothing in.
 */
async function takenIn(cwd: string): Promise<string[]> {
  const log = await git(cwd, ["reflog", "--format=%H%x09%gs", "HEAD"]).catch(() => "");
  const made = new Set<string>();
  const moved = new Set<string>();
  for (const line of log.split("\n")) {
    const [sha, subject = ""] = line.split("\t");
    if (!sha) continue;
    // i18n-exempt: git's own words for a checkout and a reset in the HEAD log, never shown to a person
    if (subject.startsWith("checkout: moving from ") || subject.startsWith("reset: moving to "))
      moved.add(sha);
    else made.add(sha);
  }
  return [...moved].filter((sha) => !made.has(sha));
}

/** Commits reachable from `from` and from none of `not`. */
export async function countCommits(
  repoDir: string,
  from: readonly string[],
  not: readonly string[],
): Promise<number> {
  const count = await git(repoDir, ["rev-list", "--count", ...from, "--not", ...not]);
  return Number.parseInt(count, 10) || 0;
}

/**
 * Refuses a directory that is not the root of its own checkout: `git -C`
 * walks up to any enclosing repository, and reading THAT repository's
 * status would say nothing about this tree.
 */
export async function assertCheckoutRoot(cwd: string): Promise<void> {
  const top = await git(cwd, ["rev-parse", "--show-toplevel"]);
  if (realpathSync(top) !== realpathSync(cwd)) {
    throw new Error(`${cwd} is not a checkout of its own`);
  }
}

async function commitAt(repoDir: string, ref: string): Promise<string | null> {
  if (!ref) return null;
  try {
    return (await git(repoDir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) || null;
  } catch {
    return null;
  }
}
