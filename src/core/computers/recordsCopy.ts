import type { TaskRecord } from "../storage/taskRecordTypes";

/**
 * The record names a working copy of its task's: here by its folder, or on
 * the computer that runs it, where its folder is that computer's own. In a
 * file of its own, since the small bundled programs that read the task record
 * must not carry the workspace code.
 */
export function recordsCopy(record: Pick<TaskRecord, "worktreeDir" | "deviceId">): boolean {
  return Boolean(record.worktreeDir || record.deviceId);
}
