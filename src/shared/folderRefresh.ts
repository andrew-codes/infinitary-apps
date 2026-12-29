import { z } from "zod";
import { englishOf, type SaidPart, saidPart } from "./i18n/said";

/**
 * Why the host could not bring a project's folder up to date after a merge
 * (INF-549; `WorkspaceService.refreshManagedCheckout`). The host only ever
 * fast-forwards a clean folder on the branch work goes into (FI3-55); every other
 * state is one of these, and the task the host then files carries it.
 */
export const folderRefreshCauseSchema = z.enum([
  "missing",
  "no-origin",
  "no-default-branch",
  "dirty",
  "detached",
  "other-branch",
  "fetch-failed",
  "no-remote-branch",
  "diverged",
  "changed",
  "fast-forward-refused",
  "unreadable",
]);
export type FolderRefreshCause = z.infer<typeof folderRefreshCauseSchema>;

/**
 * What found a project's folder in a state the host could not work with
 * (INF-572): a merge's update (the only one before it, and what a repair
 * with none recorded was filed by), a task starting on this computer, a
 * branch coming home from a computer that runs work, a merge into the
 * folder itself, or the check at each app start.
 */
export const folderNoticedSchema = z.enum(["merge", "start", "branch-home", "land", "app-start"]);
export type FolderNoticed = z.infer<typeof folderNoticedSchema>;

/**
 * How a fetch failed (INF-14571), from what git and the app's time limit
 * report, never from git's words: `timeout` when the limit stopped it,
 * `ref-update` when git exited 1, having fetched but not written or pruned a
 * ref (a lock, or another fetch moving it), `transport` when git exited 128,
 * having fetched nothing (where the project lives could not be reached,
 * refused the sign-in or lacks the branch, or the download broke), and
 * `other` for anything else, such as a git that could not start.
 */
export const fetchFailureKindSchema = z.enum(["timeout", "ref-update", "transport", "other"]);

export const fetchFailureSchema = z.object({
  kind: fetchFailureKindSchema,
  /** Git's own line, with any sign-in in an address and any token taken out (`fetchFailure`). */
  said: z.string().optional(),
});
export type FetchFailure = z.infer<typeof fetchFailureSchema>;

/**
 * How `git status` failed when the host read whether a project's folder has
 * uncommitted edits (INF-14995): git's own line, with any sign-in in an
 * address taken out (`statusFailure`). A status that failed says nothing
 * about edits, so such a folder is `unreadable`, never `dirty`.
 */
export const statusFailureSchema = z.object({
  said: z.string().optional(),
});
export type StatusFailure = z.infer<typeof statusFailureSchema>;

/** A refused refresh: the typed cause, and what the host read before it stopped. */
export type FolderRefreshRefusal = {
  refreshed: false;
  cause: FolderRefreshCause;
  /** How the fetch failed, on `fetch-failed` alone. */
  fetch?: FetchFailure;
  /** How `git status` failed, on `unreadable` when that read is what failed. */
  status?: StatusFailure;
  /** The branch work goes into, when it was read. */
  branch?: string;
  /** That branch as last fetched from origin, when it was read. */
  remote?: string;
};

/** Each cause in the words a person reads, after "could not be brought up to date: ". */
export function folderRefreshWords(cause: FolderRefreshCause): string {
  return englishOf(folderCausePart(cause));
}

/**
 * Each cause as a fact for a saved line's blank, which the record words in
 * the reader's language; its English is `folderRefreshWords`.
 */
export function folderCausePart(cause: FolderRefreshCause): SaidPart {
  switch (cause) {
    case "missing":
      return saidPart("recordNoteMergeFolderCauseMissing");
    case "no-origin":
      return saidPart("recordNoteMergeFolderCauseNoOrigin");
    case "no-default-branch":
      return saidPart("recordNoteMergeFolderCauseNoDefaultBranch");
    case "dirty":
      return saidPart("recordNoteMergeFolderCauseDirty");
    case "detached":
      return saidPart("recordNoteMergeFolderCauseDetached");
    case "other-branch":
      return saidPart("recordNoteMergeFolderCauseOtherBranch");
    case "fetch-failed":
      return saidPart("recordNoteMergeFolderCauseFetchFailed");
    case "no-remote-branch":
      return saidPart("recordNoteMergeFolderCauseNoRemoteBranch");
    case "diverged":
      return saidPart("recordNoteMergeFolderCauseDiverged");
    case "changed":
      return saidPart("recordNoteMergeFolderCauseChanged");
    case "fast-forward-refused":
      return saidPart("recordNoteMergeFolderCauseFastForwardRefused");
    case "unreadable":
      return saidPart("recordNoteMergeFolderCauseUnreadable");
  }
}
