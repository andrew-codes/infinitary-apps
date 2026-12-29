import type { BatchRecord } from "@shared/batches";
import { rebuildOwed } from "../batches/crewTells";
import type { TaskRecord } from "../storage/taskRecords";
import { candidateHead, standingApprovals } from "./mergeAuthorization";

/**
 * Whether one of the task's kept merge approvals waits for a rebuild its project's batch line
 * asked for, which ranks its heavy runs (docs/heavy-runs.md, "Capacity and pressure"). An
 * accepted repair moves the approval past the version told, and one declared with an unknown
 * impact (`undecided`) is declared all the same, so either ends it, as the approval's end does.
 */
export function owesRebuild(
  record: Pick<TaskRecord, "id" | "delivery"> | undefined,
  batchOf: (repoId: string) => BatchRecord | undefined,
): boolean {
  if (!record) return false;
  return standingApprovals(record.delivery).some((approval) => {
    if (approval.undecided) return false;
    const batch = batchOf(approval.target.repoId);
    return !!batch && rebuildOwed(batch, { taskId: record.id, head: candidateHead(approval) });
  });
}
