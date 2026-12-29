import type { BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import type { BatchesOptions } from "./batches";
import { recordedVersions } from "./branchVersions";
import type { CombineInput } from "./combine";
import { mergedWith } from "./line";
import { heldVersions } from "./repairSet";

/**
 * What a combine of the project's open batch reads beside its changes: the project's clone and
 * the branch work goes into, whether its host allows a merge commit, what the app knows of the
 * tasks the changes were built on, the batch's held versions, and what each version of a batch
 * the record names carried. The batch's own combine (`recombine`) and a held batch's early run
 * (`startTrial`) read it from here, so the run carries a held member exactly when the batch's
 * own combine would, a member built on a task that merged since (`mergedBase`) and an outside
 * pull request (`mergeCommits`) among them.
 */
export async function batchCombineInput(
  options: Pick<
    BatchesOptions,
    "forgeFor" | "merged" | "unmergedBase" | "mergedBase" | "parentVersions" | "stackReplay"
  >,
  repo: RepoView,
  record: BatchRecord,
): Promise<Omit<CombineInput, "changes" | "at">> {
  const { merged, unmergedBase, mergedBase, parentVersions } = options;
  return {
    repoDir: repo.path,
    defaultBranch: await resolvedWorkBranch(repo.workingBranch, () =>
      options.forgeFor(repo).defaultBranch(),
    ),
    ...(repo.origin ? { remote: repo.origin } : {}),
    ...(record.ways ? { mergeCommits: record.ways.merge } : {}),
    stackReplay: (child, parent) => options.stackReplay?.(repo, child, parent),
    ...(merged ? { merged } : {}),
    ...(unmergedBase ? { unmergedBase } : {}),
    ...(mergedBase ? { mergedBase } : {}),
    ...(parentVersions ? { parentVersions } : {}),
    held: heldVersions(record),
    versions: recordedVersions(record),
    ...(record.regenerated !== undefined ? { regenerates: true } : {}),
    mergedWith: (taskId) => mergedWith(record, taskId, merged),
  };
}
