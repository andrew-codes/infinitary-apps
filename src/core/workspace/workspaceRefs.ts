import { type SaidPart, saidPart } from "@shared/i18n/said";

/**
 * Where a computer that runs work keeps the home's default workspace in its
 * own (docs/helper.md, "Its working copies"): the commit a task with no
 * project there starts from.
 */
export const SEEDED_REF = "refs/infinitary/home-main";
/** Where Firstmate 3000 kept it, read beside `SEEDED_REF` (the Infinitary rename). */
export const OLDER_SEEDED_REF = "refs/fm3000/home-main";

/**
 * Where a closed task's unlanded work is kept once its worktree and branch
 * are gone: a ref outside `refs/heads`, `refs/tags` and `refs/remotes`, so
 * no branch listing, no branch picker and no push of branches or tags ever
 * shows it. `git log refs/infinitary/kept/<id>` reads it back; nothing
 * expires it yet.
 */
export const KEPT_REF_PREFIX = "refs/infinitary/kept/";
/**
 * Where Firstmate 3000 kept that work before the Infinitary rename: still
 * read, so work kept before an update is found after it, here and on a
 * computer that runs work.
 */
export const OLDER_KEPT_REF_PREFIX = "refs/fm3000/kept/";

export function keptRefFor(taskId: string): string {
  return `${KEPT_REF_PREFIX}${taskId}`;
}

/**
 * Where the home keeps the other branch a placed task's crewmate checked
 * out on the computer that runs it, to deliver it (INF-2490): one ref of
 * the task's own, so a branch of the same name here is never moved.
 */
export function checkedOutRefFor(taskId: string): string {
  return `refs/infinitary/checked-out/${taskId}`;
}

/** Where the copies a task left on computers it moved off are kept, each on its own ref (`awayCopyRefFor`). */
export const AWAY_COPY_REF_PREFIX = "refs/infinitary/away-copy/";

/**
 * Where the home keeps what a task's copy left on a computer it moved off
 * while that computer was out of reach held that never merged, once that
 * computer is back (docs/helper.md, "Moving a task off a computer that is
 * out of reach"): one ref per move, so the task's own kept ref is never
 * written over.
 */
export function awayCopyRefFor(taskId: string, movedAt: number): string {
  return `${AWAY_COPY_REF_PREFIX}${taskId}/${movedAt}`;
}

/** Every name a task's kept work may be under, Infinitary's first. */
export function keptRefsFor(taskId: string): string[] {
  return [keptRefFor(taskId), `${OLDER_KEPT_REF_PREFIX}${taskId}`];
}

/**
 * The private ref a destination computer fetches a task's starting work
 * into (docs/helper.md, "Starting from a source task"): Infinitary's name
 * for a computer that takes it (`speaksInfinitaryNames`), Firstmate 3000's
 * for an older one, which takes no other.
 */
export function sourceRefFor(taskId: string, sourceId: string, infinitary: boolean): string {
  return `refs/${infinitary ? "infinitary" : "fm3000"}/sources/${taskId}-${sourceId}`;
}

/** The refs a destination computer may keep a task's starting work under, in either name. */
export function sourceRefPatterns(taskId: string): string[] {
  return [`refs/infinitary/sources/${taskId}-*`, `refs/fm3000/sources/${taskId}-*`];
}

/** The one commit a retired worktree's unlanded work was saved as. */
export type KeptWork = {
  ref: string;
  sha: string;
  dirty: boolean;
  unlandedCommits: number;
};

/** What a save held, worded in the reader's language: "its 2 commits not in yet and uncommitted edits". */
export function keptWorkSaid(kept: KeptWork): SaidPart {
  const count = kept.unlandedCommits;
  if (count > 0)
    return kept.dirty
      ? saidPart("recordNoteHostKeptCommitsAndEdits", { count })
      : saidPart("recordNoteHostKeptCommits", { count });
  return kept.dirty ? saidPart("recordNoteHostKeptEdits") : saidPart("recordNoteHostKeptWork");
}

/**
 * Where the commits only a task's own clone holds are in the project's
 * repository (`syncTaskClone`), one ref per commit named by its id, until
 * the clone goes.
 */
export function cloneRefPrefix(taskId: string): string {
  return `refs/infinitary/clone/${taskId}/`;
}

/**
 * Where a clone gets the project's tip of its branch when that holds commits
 * the clone's own does not (`syncTaskClone`), for its crewmate to merge. One
 * name whatever the branch, so a branch of another name never blocks it.
 */
export const PROJECT_BRANCH_REF = "refs/infinitary/project-branch";

/** The tree of a clone's edits while they are being saved (`withTree`). */
export function cloneTreeRefFor(taskId: string): string {
  return `refs/infinitary/clone-tree/${taskId}`;
}
