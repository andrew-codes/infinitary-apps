import {
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  repairTrialOf,
} from "@shared/batches";
import type { RepoView } from "@shared/repos";
import type { BatchesOptions } from "./batches";
import { type StackReplay, stackRefsStand } from "./stackReplay";
import { turnRead } from "./turns";

export type StackDisposition = "carry" | "wait" | "recover" | "rebuild";

/** What practice reads of a change beside its own line entry. */
export type PracticeReads = {
  replay: (child: BatchChange, parent: BatchChange) => StackReplay | undefined;
  approved: (change: BatchChange) => boolean;
  merged: (task: string) => string | undefined;
};

const entriesOf = (record: BatchRecord): BatchChange[] => [
  ...(record.open?.members ?? []),
  ...record.line,
];

/** What practice builds every change on: the open batch, its repair and what merged. */
export function practiceBatchKey(record: BatchRecord): string {
  const { open, repairSet: rs } = record;
  return JSON.stringify([
    open?.head,
    !!open?.stale,
    open?.hold?.head,
    open?.hold?.reason,
    repairTrialOf(record)?.head,
    rs?.awaits,
    rs?.passed?.head,
    open?.members.map((m) => [m.taskId, m.head]),
    record.receipts.map((c) => [c.taskId, c.head]),
    rs?.fixes.map((f) => [f.taskId, f.boundCommit, f.base, f.approved, f.refusal?.head]),
    rs?.sentBack,
    rs?.members.map((m) => [m.taskId, m.head, m.refusal?.head]),
  ]);
}

/**
 * What practice read of one change, so it can tell that change from one that moved meanwhile;
 * undefined once neither the open batch nor the line holds it at `head`.
 */
export function practiceChangeKey(
  record: BatchRecord,
  { taskId, head }: Pick<BatchChange, "taskId" | "head">,
  { replay, approved, merged }: PracticeReads,
): string | undefined {
  const entries = entriesOf(record);
  const c = entries.find((entry) => entry.taskId === taskId && entry.head === head);
  if (!c) return undefined;
  const parent = c.after && entries.find((p) => p.taskId === c.after);
  return JSON.stringify([
    c.taskId,
    c.head,
    c.branch,
    c.base,
    c.after,
    c.after && merged(c.after),
    c.heldBase,
    c.fork,
    c.admission,
    c.onBatch,
    approved(c),
    parent && replay(c, parent),
  ]);
}

/**
 * Everything a practice reads, less the rebuilds it tells itself. Excludes story text, dates and
 * generated practice SHAs: none changes the selected deltas.
 */
export function practiceInputsKey(record: BatchRecord, reads: PracticeReads): string {
  return JSON.stringify([
    practiceBatchKey(record),
    entriesOf(record).map((c) => practiceChangeKey(record, c, reads)),
  ]);
}

export function stackPracticeKey(record: BatchRecord, reads: PracticeReads): string {
  return JSON.stringify([
    practiceInputsKey(record, reads),
    record.rebuilds?.map((r) => [r.taskId, r.head, r.members, r.merged]),
  ]);
}

/** Recheck permissions after asynchronous Git and forge reads; an identical SHA can receive a different approval. */
export function stackStands(
  options: Pick<BatchesOptions, "stackReplay" | "approved">,
  repo: RepoView,
  members: readonly BatchMember[],
): boolean {
  return members.every((child, index) => {
    if (!child.appliedParent) return true;
    const parent = members
      .slice(0, index)
      .find((c) => c.taskId === child.after && c.head === child.appliedParent);
    return (
      !!parent &&
      !!options.stackReplay?.(repo, child, parent) &&
      members.slice(0, index + 1).every((c) => options.approved(c.taskId, c.head, repo) === true)
    );
  });
}

/** Check advertised refs before the last synchronous permission check, never on the idle sweep. */
export async function stackReady(
  options: BatchesOptions,
  repo: RepoView,
  members: readonly BatchMember[],
) {
  const last = members.findLastIndex((c) => c.appliedParent !== undefined);
  if (last === -1) return true;
  const origin = repo.origin ?? "origin";
  const stacked = members.slice(0, last + 1);
  const stand = await turnRead(
    () => stackRefsStand(repo.path, origin, stacked),
    () => `stack:${JSON.stringify([origin, stacked])}`,
  );
  return stand && stackStands(options, repo, members);
}
