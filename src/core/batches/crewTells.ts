/**
 * What a change's crewmate was told to rebuild it on (`BatchRecord.rebuilds`), and whether that
 * still stands. Pure steps over the saved record, re-exported from `line.ts`, which callers import.
 */
import type { BatchChange, BatchRebuild, BatchRecord } from "@shared/batches";

/**
 * Whether `change` was told, at this version, to bring it up to date with the
 * default branch (a practice tell carrying no changes, as `wakeStanding`
 * sends once a batch merged before its rebuild arrived and no approval
 * covers the version): that tell stays its
 * one instruction for this version, so a batch formed meanwhile never sends
 * it a second, contradicting target.
 */
export function mainTold(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
): boolean {
  const told = record.rebuilds?.find((entry) => entry.taskId === change.taskId);
  return told?.practice === true && told.members.length === 0 && told.head === change.head;
}

/**
 * Whether `change` was told, at this version, to rebuild on a practice
 * version whose changes it settles a clash with (`settled`) all stand where a
 * batch carries them now: in the open batch or merged, at their versions
 * (docs/forge.md, "A change rebuilt while it waits"). The open batch then tells
 * it nothing new: the version rebuilt on that practice version goes behind those changes.
 */
export function practiceCovers(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
): boolean {
  const told = record.rebuilds?.find((entry) => entry.taskId === change.taskId);
  if (!told?.practice || told.head !== change.head || !record.open) return false;
  // A tell to bring it up to date with the default branch carries no change the batch could.
  return told.members.length > 0 && practiceStands(record, settled(told), []);
}

/**
 * The changes a practice tell stands or falls with (`BatchRebuild.settles`). Its version carries
 * every waiting change that fits, and one leaving that the rebuild never touches is no reason
 * to send its crewmate to another version.
 */
export function settled(told: BatchRebuild): BatchRebuild["members"] {
  const { settles, members } = told;
  return settles ? members.filter((member) => settles.includes(member.taskId)) : members;
}

/**
 * Whether each of `members` stands at its version in the open batch, among
 * `ahead`, or merged: a version rebuilt on a practice version carrying them
 * still goes behind them.
 */
export function practiceStands(
  record: BatchRecord,
  members: BatchRebuild["members"],
  ahead: BatchRebuild["members"],
): boolean {
  const at =
    (carried: { taskId: string; head: string }) => (entry: { taskId: string; head: string }) =>
      entry.taskId === carried.taskId && entry.head === carried.head;
  return members.every(
    (carried) =>
      ahead.some(at(carried)) ||
      (record.open?.members ?? []).some(at(carried)) ||
      record.receipts.some(at(carried)),
  );
}

/**
 * The record after a change waiting in line, or tried while its own checks
 * still run, had its crewmate told to rebuild it on a practice version of the next batch, or to bring it up to
 * date with the default branch (`BatchRebuild.practice`).
 */
export function toldPractice(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
  target: Pick<BatchRebuild, "on" | "branch" | "members" | "settles">,
  at: number,
): { record: BatchRecord; told: BatchRebuild } {
  const told = retold(
    record.rebuilds?.find((entry) => entry.taskId === change.taskId),
    { taskId: change.taskId, head: change.head, ...target, at, practice: true },
  );
  return {
    record: {
      ...record,
      rebuilds: [
        ...(record.rebuilds ?? []).filter((entry) => entry.taskId !== change.taskId),
        told,
      ],
    },
    told,
  };
}

/**
 * `told`, keeping every version its task was told before it
 * (`BatchRebuild.earlier`), so a version rebuilt on any of them is still
 * read as built on that version.
 */
export function retold(previous: BatchRebuild | undefined, told: BatchRebuild): BatchRebuild {
  if (!previous) return told;
  const { on, members, restoredApproval } = previous;
  const kept = [
    ...(previous.earlier ?? []),
    { on, members, ...(restoredApproval ? { restoredApproval } : {}) },
  ].filter(
    (entry, index, all) =>
      entry.on !== told.on && all.findLastIndex((other) => other.on === entry.on) === index,
  );
  if (!kept.length) return told;
  // The same click can cover a new candidate after a legitimate repair: its bases survive, not the old candidate's refusals.
  const earlier =
    previous.head === told.head ? kept : kept.map(({ on, members }) => ({ on, members }));
  return { ...told, earlier };
}

/**
 * Whether `change` was already told, at this version, on a practice version whose changes it
 * settles a clash with (`settled`) still stand among `ahead`, in the open batch or merged.
 */
export function practiceTold(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
  ahead: BatchRebuild["members"],
): boolean {
  const told = record.rebuilds?.find((entry) => entry.taskId === change.taskId);
  return (
    told?.practice === true &&
    told.head === change.head &&
    practiceStands(record, settled(told), ahead)
  );
}

/**
 * Whether the line left `change`, at its approved version, for its crewmate to rebuild: told
 * to, or left out with nothing ahead of it to wait for, which its kept merge sends the crewmate
 * as a repair. A tell outlives the batch it named, since the rebuild it asked for is still under
 * way; it ends as the approval moves to another version, or as the open batch takes this one after all.
 */
export function rebuildOwed(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
): boolean {
  const at = (entry: { taskId: string; head: string }) =>
    entry.taskId === change.taskId && entry.head === change.head;
  if (record.open?.members.some(at)) return false;
  if (record.rebuilds?.some((told) => at(told) && !told.retired)) return true;
  const left = record.leftOut.find(at);
  return !!left && !left.alone && (!left.ahead || left.recovery === true);
}

/**
 * The rebuild told for `change` at its version, once the batch it named
 * merged carrying each change the crewmate was told about (`merged`): the
 * clashing version waits for the version rebuilt on it, in no batch, until
 * the task closes or a new version takes its place.
 */
export function rebuildStands(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
): boolean {
  const told = record.rebuilds?.find((entry) => entry.taskId === change.taskId);
  return told?.merged === true && !told.retired && told.head === change.head;
}
