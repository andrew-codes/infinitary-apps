import { contractChange, listsChange } from "@core/connection/contractChanges";

/** A task record's Use cell names itself when it reads the computers' resources (`task-use-readings.md`). */
export const TASK_USE_READINGS = contractChange("task-use-readings");

/**
 * A resources read as a home can take it: one that does not list the change
 * refuses the argument, so the read goes without it and that home samples
 * at its usual cadence.
 */
export function taskUseReadArgsFor(
  channel: string,
  rawArgs: unknown[],
  homeChanges: readonly string[] | null,
): unknown[] {
  if (channel !== "inf:computers:resources" || rawArgs.length === 0) return rawArgs;
  return listsChange(homeChanges, TASK_USE_READINGS) ? rawArgs : [];
}
