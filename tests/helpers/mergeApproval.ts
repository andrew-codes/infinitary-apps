import type { MergeAuthorization } from "../../src/core/storage/taskRecords";

/**
 * The merge approval a task's delivery facts keep: the captain's click on
 * the first of `versions`, and an accepted repair to each one after it.
 */
export function mergeApproval(
  repoId: string,
  versions: readonly [string, ...string[]],
  status: MergeAuthorization["status"] = "standing",
): MergeAuthorization {
  const [approvedHead, ...repaired] = versions;
  return {
    version: 1,
    id: `approval-${approvedHead.slice(0, 8)}`,
    generation: 1,
    issuer: "captain",
    at: 1_000,
    card: { id: "card-approved", offerId: "offer-1", actionId: "merge" },
    target: {
      repoId,
      host: "github.com",
      owner: "acme",
      name: "totals",
      branch: "inf/totals",
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead,
    lineage: repaired.map((toHead) => ({
      fromHead: approvedHead,
      toHead,
      newBase: approvedHead,
      impact: "none",
      changedPaths: [],
      evidence: "The same change on newer work.",
      validation: "The checks passed at the repaired version.",
      generation: 1,
      at: 2_000,
    })),
    proceedWithOpen: false,
    status,
  };
}
