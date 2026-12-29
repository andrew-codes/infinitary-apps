import { access } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import * as m from "@shared/i18n/messages.generated";
import { KeyedTurns } from "../keyedTurns";
import { defaultBranchName, resolveCommit } from "./changeReading";
import { git, gitFailure, gitFolderOf } from "./git";
import { GIT_SAYS_ENGLISH, MergeUndo } from "./mergeUndo";
import { MergeNotSigned, type MergeSigner } from "./signedMerge";

/**
 * What a local land wrote: the commit the branch it went into stands at
 * now, and the one it stood at before. The land brought in every commit
 * `git rev-list from..sha` names, which for a fast-forward is more than
 * `sha` alone and for a merge commit equals what its first parent leaves
 * out (docs/project-files.md, "Which text runs").
 */
export type LocalLanding = { sha: string; from: string };

export type LocalConflict = { into: string; target: string; head: string; files: string[] };

export class LocalMergeConflict extends Error {
  constructor(readonly clash: LocalConflict) {
    super(
      // i18n-exempt: instructions for the agent preparing the story, never the Activity line.
      `Local merge conflict with ${clash.into} in ${JSON.stringify(clash.files)}. Bring the task branch up to date, resolve the conflict and commit before showing the merge card.`,
    );
  }
}

/** The branch moved, or its folder left it, by a program outside the app, while its merge ran. */
class BranchMoved extends Error {}

/** The folder check refused while another program held the index, whose half-written files it may have read. */
class FolderBusy extends Error {}

/** The folder still holds part of a merge, so running the land again would only refuse it for that. */
class FolderNotPutBack extends Error {}

/** Longer than a person's own commit or an editor's save holds a lock. */
const HELD_LOCK_WAIT_MS = 5_000;
const HELD_LOCK_LOOK_MS = 200;

const landTurns = new KeyedTurns();

/**
 * Runs one local merge after every earlier one of the same repository, from
 * its first read to its last write (outside issues #963 and #2624), so what
 * `land` checks still holds when it writes. Not `withWorktreeFiles`' queue:
 * a land runs `git worktree list`, which waits on that one. A program
 * outside the app takes no turn, so a lock it holds is waited out and the
 * whole land, its checks included, runs again.
 */
export async function landInTurn<T>(
  repoDir: string,
  land: () => Promise<T>,
  waitMs = HELD_LOCK_WAIT_MS,
): Promise<T> {
  return landTurns.run(await gitFolderOf(repoDir), () =>
    pastHeldLocks(land, waitMs).catch((caught: unknown) => {
      // Past the wait, a busy folder's changes are as likely the person's own, so its words stand.
      if (!heldElsewhere(caught) || caught instanceof FolderBusy) throw caught;
      throw new Error(
        // i18n-exempt: the first mate's settle result; Activity uses the catalog.
        `Another program is using git in ${repoDir}, so nothing was merged. Merge again once it is done. ${gitFailure(caught)}`,
      );
    }),
  );
}

/**
 * Runs `run` again while git finds a lock held, and throws its last failure
 * `waitMs` after the first, so a slow merge gets its second try too.
 */
async function pastHeldLocks<T>(run: () => Promise<T>, waitMs = HELD_LOCK_WAIT_MS): Promise<T> {
  let until: number | undefined;
  for (;;) {
    try {
      return await run();
    } catch (caught) {
      until ??= performance.now() + waitMs;
      if (!heldElsewhere(caught) || performance.now() >= until) throw caught;
      await delay(HELD_LOCK_LOOK_MS);
    }
  }
}

/** Read from git's own words, which `GIT_SAYS_ENGLISH` keeps in English. */
function heldElsewhere(caught: unknown): boolean {
  // A signing program's own words can name a lock too, and asking it again is the person's choice.
  if (caught instanceof FolderNotPutBack || caught instanceof MergeNotSigned) return false;
  return (
    caught instanceof BranchMoved ||
    caught instanceof FolderBusy ||
    /Unable to create '.+\.lock': File exists|cannot lock ref '.+': is at \S+ but expected/.test(
      String(caught),
    )
  );
}

/**
 * Whether git refused before it wrote a file: it takes the index's lock and
 * checks every path first. Every error must say so, since a project's filter
 * can print the same words partway through.
 */
function refusedBeforeWriting(caught: unknown): boolean {
  const errors = String((caught as { stderr?: unknown }).stderr ?? "")
    .split("\n")
    .filter((line) => /^(error|fatal):/.test(line));
  return (
    errors.length > 0 &&
    errors.every((line) =>
      // From the line's start: a branch's lock, met after the files are written,
      // can end in `index.lock` too, behind "cannot lock ref".
      /^\w+: (Unable to create '.+\/index\.lock': File exists|(unable to|could not) write index|stash failed$|(Your local changes|The following untracked) .+ would be overwritten by merge)/i.test(
        line,
      ),
    )
  );
}

/** The tree a merge of `head` would write; undefined when `head` is ahead of
 * `target`, whose merge writes no tree of its own, or when git cannot say.
 * Git before 2.38 cannot read a merge tree without a common base argument.
 * Only the advisory read can be skipped: landing beside the folder needs a real tree. */
export async function checkLocalMergeTree(
  repoDir: string,
  into: string,
  target: string,
  head: string,
): Promise<string | undefined> {
  if (await isAncestor(repoDir, target, head)) return undefined;
  try {
    return await localMergeTree(repoDir, into, target, head);
  } catch (caught) {
    if ((caught as { code?: unknown }).code !== 129) throw caught;
    return undefined;
  }
}

/** NUL separators keep a newline in a filename from naming two files. */
async function localMergeTree(
  repoDir: string,
  into: string,
  target: string,
  head: string,
): Promise<string> {
  try {
    const tree = await git(repoDir, [
      "merge-tree",
      "--write-tree",
      "--name-only",
      "--no-messages",
      "-z",
      target,
      head,
    ]);
    return tree.split("\0")[0] ?? "";
  } catch (caught) {
    const failure = caught as { code?: unknown; stdout?: unknown };
    if (failure.code !== 1) throw caught;
    const files = String(failure.stdout ?? "")
      .split("\0")
      .slice(1)
      .filter(Boolean);
    if (!files.length) throw caught;
    throw new LocalMergeConflict({ into, target, head, files });
  }
}

type MergeInput = {
  repoDir: string;
  branch: string;
  into: string;
  target: string;
  head: string;
  message: string;
  signer: MergeSigner;
  /** Runs before each write, and throws what refuses the merge. */
  check: () => void;
};

/**
 * Lands `head` on the branch the folder has checked out: a fast-forward when
 * `target` is its merge base, a merge commit otherwise. The folder must hold
 * nothing the merge could lose (`requireFolderTakesMerge`), and a merge that
 * fails after it wrote files leaves the folder as it was, or says that it
 * could not be put back (`MergeUndo`). A merge commit the project signs is
 * signed before the folder or the branch changes, so a signature that never
 * comes leaves both alone.
 */
export async function landInFolder(
  input: MergeInput & { base: string },
): Promise<{ mode: "fast-forward" | "merge"; landed: LocalLanding }> {
  const { repoDir, into, target, head, base, message, signer, check } = input;
  const forward = base === target;
  const tree = forward ? head : await checkLocalMergeTree(repoDir, into, target, head);
  await requireIdleFolderTakesMerge(repoDir, base, head);
  check();
  const signs = !forward && (await signer.signs());
  const signed = signs && tree ? await signer.commitTree(tree, [target, head], message) : undefined;
  // The person had a minute to edit the folder while their signing program asked.
  if (signed) await requireIdleFolderTakesMerge(repoDir, base, head);
  const undo = await MergeUndo.before(repoDir, target, head, tree);
  try {
    check();
    // The commits this merge names as landed, and what an undo goes back to, both start at `target`.
    if ((await git(repoDir, ["rev-parse", "HEAD"])) !== target)
      // i18n-exempt: retried, then worded for the first mate by `landInTurn`.
      throw new BranchMoved(`${into} moved before the merge.`);
    await requireFolderOn(repoDir, into);
  } catch (caught) {
    await undo.done();
    throw caught;
  }
  try {
    if (signs && !signed) await mergeThenSign(input, undo);
    else {
      const onto = forward ? head : signed;
      await git(
        repoDir,
        onto ? ["merge", "--ff-only", onto] : ["merge", "--no-ff", "-m", message, head],
        { env: GIT_SAYS_ENGLISH },
      );
    }
  } catch (caught) {
    throw await undoneMerge(input, undo, caught);
  }
  const sha = forward ? head : await git(repoDir, ["rev-parse", "HEAD"]);
  await undo.done();
  return { mode: forward ? "fast-forward" : "merge", landed: { sha, from: target } };
}

/**
 * A new branch starts at the commit its folder stands at, so the commit alone
 * cannot tell that the person switched to one while their signing program
 * asked. Run again, the land goes beside the folder with the commit already signed.
 */
async function requireFolderOn(repoDir: string, into: string): Promise<void> {
  const on = await git(repoDir, ["symbolic-ref", "--quiet", "HEAD"]).catch(() => "");
  if (on !== `refs/heads/${into}`)
    // i18n-exempt: retried, then worded for the first mate by `landInTurn`.
    throw new BranchMoved(`${repoDir} left ${into} before the merge.`);
}

/** `requireFolderTakesMerge`, telling a folder another program is writing from one that holds work. */
async function requireIdleFolderTakesMerge(
  repoDir: string,
  base: string,
  head: string,
): Promise<void> {
  const heldBefore = await indexHeld(repoDir);
  try {
    await requireFolderTakesMerge(repoDir, base, head);
  } catch (caught) {
    if (heldBefore || (await indexHeld(repoDir)))
      throw new FolderBusy(caught instanceof Error ? caught.message : String(caught));
    throw caught;
  }
}

/**
 * A signed merge by a git before 2.38, which writes a merge's tree only in
 * the folder: merged there without a commit, signed, and the branch moved
 * last. The caller's undo takes the folder back from any failure.
 */
async function mergeThenSign(input: MergeInput, undo: MergeUndo): Promise<void> {
  const { repoDir, branch, into, target, head, message, signer, check } = input;
  await git(repoDir, ["merge", "--no-ff", "--no-commit", head], { env: GIT_SAYS_ENGLISH });
  const tree = await git(repoDir, ["write-tree"], { env: GIT_SAYS_ENGLISH });
  undo.wrote(tree);
  const commit = await signer.commitTree(tree, [target, head], message);
  check();
  await requireFolderOn(repoDir, into);
  await git(
    repoDir,
    ["update-ref", "-m", mergeReason(branch), `refs/heads/${into}`, commit, target],
    { env: GIT_SAYS_ENGLISH },
  );
  // The merge is in from here on, so a leftover MERGE_HEAD is no reason to undo it.
  await git(repoDir, ["merge", "--quit"]).catch((caught: unknown) =>
    console.warn(`[workspace] ${repoDir} still reads as merging: ${gitFailure(caught)}`),
  );
}

/** Puts the folder back after `caught` ended its merge, and answers what to refuse with. */
async function undoneMerge(input: MergeInput, undo: MergeUndo, caught: unknown): Promise<unknown> {
  const { repoDir, branch, into, target, head } = input;
  // What stands in the folder after such a refusal is another program's, even where it matches the merge.
  const untouched = refusedBeforeWriting(caught) && !(await undo.merging());
  // Older Git cannot preflight, so its conflicts are read here, and undoing
  // the merge removes the unmerged entries that tell one from another failure.
  const files = untouched ? [] : await unmergedPaths(repoDir).catch(() => []);
  const moved = (await git(repoDir, ["rev-parse", "HEAD"])) !== target;
  const said = caught instanceof Error ? caught.message : String(caught);
  try {
    if (!untouched) await pastHeldLocks(() => undo.run(files.length > 0));
  } catch (left) {
    return new FolderNotPutBack(
      // i18n-exempt: the first mate's settle result; Activity uses the catalog.
      `Merging ${branch} into ${into} stopped partway and ${repoDir} could not be put back as it was: ${gitFailure(left)}. Any ignored files the merge replaced are kept in ${undo.scratch}. The merge had failed with: ${gitFailure(caught)}`,
    );
  }
  await undo.done();
  if (files.length) return new LocalMergeConflict({ into, target, head, files });
  // Not a git command's failure: a signature that never came, or `check`'s refusal.
  if (!(caught instanceof Error && "stderr" in caught)) return caught;
  if (heldElsewhere(caught)) return caught;
  // i18n-exempt: retried, then worded for the first mate by `landInTurn`.
  if (moved) return new BranchMoved(`${into} moved during the merge: ${said}`);
  // A conflict left unmerged paths above, so this failure is git's own, such as a project filter.
  return new Error(
    // i18n-exempt: the first mate's settle result; Activity uses the catalog.
    `Git could not merge ${branch} into ${into}, and nothing of the merge is left in ${repoDir}: ${gitFailure(caught)}`,
  );
}

/**
 * Lands `head` on the branch `into` of `repoDir` while the folder has
 * another branch checked out (INF-7250's finding 4), never touching the
 * folder's files: a fast-forward or a merge commit written with
 * `merge-tree` and `commit-tree`, signed where the project signs, and the branch moves only from `target`,
 * the commit read (`update-ref` with its old value), never forced. A conflict throws
 * the same words the in-folder merge does and moves nothing.
 */
export async function landBesideFolder(
  input: MergeInput,
): Promise<{ mode: "fast-forward" | "merge"; landed: LocalLanding }> {
  const { repoDir, branch, into, target, head, message, signer, check } = input;
  await requireNotCheckedOut(repoDir, into);
  const ref = `refs/heads/${into}`;
  const reason = mergeReason(branch);
  check();
  if (await isAncestor(repoDir, target, head)) {
    await git(repoDir, ["update-ref", "-m", reason, ref, head, target], {
      env: GIT_SAYS_ENGLISH,
    });
    return { mode: "fast-forward", landed: { sha: head, from: target } };
  }
  check();
  const tree = await localMergeTree(repoDir, into, target, head);
  let commit: string;
  if (await signer.signs()) {
    commit = await signer.commitTree(tree, [target, head], message);
    // The person had a minute to switch the folder while their signing program asked.
    await requireNotCheckedOut(repoDir, into);
    check();
  } else
    commit = await git(repoDir, ["commit-tree", tree, "-p", target, "-p", head, "-m", message]);
  await git(repoDir, ["update-ref", "-m", reason, ref, commit, target], {
    env: GIT_SAYS_ENGLISH,
  });
  return { mode: "merge", landed: { sha: commit, from: target } };
}

/** Moving a branch a working copy has checked out would leave that copy's files behind its branch. */
async function requireNotCheckedOut(repoDir: string, into: string): Promise<void> {
  const holder = await checkedOutAt(repoDir, into);
  if (holder)
    throw new Error(
      `${into} is checked out at ${holder}; switch that folder to another branch first.`,
    );
}

// i18n-exempt: the reflog's line, read only through git.
const mergeReason = (branch: string) => `infinitary: merge ${branch}`;

/**
 * The branch a local merge lands in (`landTaskWork`): the working branch when
 * one is set, else the host default when it is a local branch here, else the
 * checked-out branch; empty on a detached HEAD with neither.
 */
export async function landingBranch(
  repoDir: string,
  workingBranch?: string | null,
): Promise<string> {
  const configured = workingBranch?.trim();
  if (configured) {
    if (!(await resolveCommit(repoDir, `refs/heads/${configured}`)))
      throw new Error(m.projectsWorkingBranchMissing({ branch: configured }));
    return configured;
  }
  const named = await defaultBranchName(repoDir);
  if (await resolveCommit(repoDir, `refs/heads/${named}`)) return named;
  return git(repoDir, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "");
}

/**
 * The head of `branch` once it is in `into`, merged there by hand or by a
 * local merge; undefined while it is not, or when either cannot be read.
 */
export async function headLandedIn(
  repoDir: string,
  branch: string,
  into: string,
): Promise<string | undefined> {
  if (!into) return undefined;
  const ref = `refs/heads/${branch}^{commit}`;
  const head = await git(repoDir, ["rev-parse", "--verify", "--quiet", ref]).catch(() => "");
  return head && (await isAncestor(repoDir, head, `refs/heads/${into}`)) ? head : undefined;
}

/**
 * Refuses a merge into the folder's own checked-out branch while the folder
 * holds work the merge could lose: an edit to a tracked file, or an
 * untracked file where the branch adds a file - the same path, or a folder
 * and a file under one name (#1135). Every other untracked file stays where
 * it is, as git's own merge leaves it; an ignored one git may replace, so it
 * never refuses. The words keep the tracked-edit refusal's opening, which
 * the feed's plain line reads, and name the clashing files.
 */
export async function requireFolderTakesMerge(
  repoDir: string,
  base: string,
  head: string,
): Promise<void> {
  if (await git(repoDir, ["status", "--porcelain", "--untracked-files=no"]))
    throw new Error("The repository has uncommitted changes; commit or stash them first.");
  const untracked = await paths(repoDir, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (untracked.length === 0) return;
  const added = await paths(repoDir, [
    "diff",
    "--name-only",
    "--no-renames",
    "--diff-filter=A",
    "-z",
    base,
    head,
  ]);
  // A folder that ignores case, as macOS's does by default, cannot hold two
  // names that differ only in case, so git refuses the merge over either.
  const folded =
    (await git(repoDir, ["config", "--bool", "core.ignorecase"]).catch(() => "")) === "true";
  const key = (path: string) => (folded ? path.toLowerCase() : path);
  const adds = added.map(key);
  const clash = (path: string) =>
    adds.some((add) => add === path || add.startsWith(`${path}/`) || path.startsWith(`${add}/`));
  const inTheWay = untracked.filter((path) => clash(key(path)));
  if (inTheWay.length === 0) return;
  const named = inTheWay.slice(0, 5).join(", ");
  const more = Math.max(0, inTheWay.length - 5);
  throw new Error(
    `The repository has uncommitted changes: the merge would overwrite untracked ${named}${more ? ` and ${more} more` : ""}; move or commit them first.`,
  );
}

const unmergedPaths = (repoDir: string) =>
  paths(repoDir, ["diff", "--name-only", "--diff-filter=U", "-z"]);

async function indexHeld(repoDir: string): Promise<boolean> {
  const lock = await git(repoDir, [
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "index.lock",
  ]);
  return access(lock).then(
    () => true,
    () => false,
  );
}

async function paths(repoDir: string, args: string[]): Promise<string[]> {
  return (await git(repoDir, args, { trim: false })).split("\0").filter(Boolean);
}

/**
 * The folder of a working copy of `repo` that has `branch` checked out, or
 * undefined when none does. The project's own folder counts too: it reaches
 * here only on another branch, so holding `branch` now means the person
 * switched it during the merge.
 */
async function checkedOutAt(repo: string, branch: string): Promise<string | undefined> {
  const list = await git(repo, ["worktree", "list", "--porcelain"]).catch(() => "");
  const held = `refs/heads/${branch}`;
  for (const entry of list.split("\n\n")) {
    const lines = entry.split("\n");
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    if (path && lines.some((line) => line.startsWith("branch ") && line.slice(7) === held))
      return path;
  }
  return undefined;
}

async function isAncestor(repo: string, ancestor: string, descendant: string): Promise<boolean> {
  return git(repo, ["merge-base", "--is-ancestor", ancestor, descendant]).then(
    () => true,
    () => false,
  );
}
