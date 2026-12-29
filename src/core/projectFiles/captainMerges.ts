import type { ChangeRecord } from "@shared/change";

/**
 * A merge that counts as the captain's: the commit it left the default
 * branch at, and for a local land or a plain Git push the commit that
 * branch stood at before, since a fast-forward lands every commit between
 * them and `sha` alone names only the last.
 */
export type CaptainMerge = { sha: string; from?: string; source?: string };

/**
 * The merges that count as the captain's on a repository's default branch,
 * from the change records' receipts (docs/project-files.md, "Which text
 * runs"): every merge the app made of the version an approval covered, by
 * his click or words, the project's autonomy or a standing direction,
 * names its commit. A merge found already made on the host or one that put
 * in a later push says `approved` false, and a discarded or closed change
 * landed nothing. A click alone never credits a later push.
 */
export function captainMergeCommits(
  changes: readonly (Pick<ChangeRecord, "repoId" | "receipt"> &
    Partial<Pick<ChangeRecord, "handle">>)[],
  repoId: string,
): CaptainMerge[] {
  return changes.flatMap((change) =>
    change.repoId === repoId &&
    change.receipt?.outcome === "merged" &&
    change.receipt.approved === true &&
    change.receipt.sha
      ? [
          {
            sha: change.receipt.sha,
            ...(change.handle &&
            change.receipt.from &&
            change.receipt.head &&
            change.receipt.head !== change.receipt.sha
              ? { source: change.receipt.head }
              : {}),
            ...(change.receipt.from ? { from: change.receipt.from } : {}),
          },
        ]
      : [],
  );
}
