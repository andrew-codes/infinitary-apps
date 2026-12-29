import type { BatchRebuild, BatchRecord, OpenBatch } from "@shared/batches";
import { heldVersions } from "./repairSet";

/** The changes, by task and approved version, the open batch's version carries. */
export function carriedBy(open: OpenBatch): BatchRebuild["members"] {
  return open.members.map(({ taskId, head }) => ({ taskId, head }));
}

/** A version of the open batch's branch and the changes, by task and version, it carried. */
export type BatchBranchVersion = NonNullable<OpenBatch["earlier"]>[number];

/**
 * The versions of the open batch's branch `record` names now: the batch's own and each early
 * run's. While the batch holds, its repair set lists what its version carries: the batch's own
 * list loses a change sent back, and a record saved before `OpenBatch.earlier` keeps it nowhere else.
 */
function namedBatchVersions(record: Pick<BatchRecord, "open" | "repairSet">): BatchBranchVersion[] {
  const open = record.open;
  if (!open) return [];
  const runs = (record.repairSet?.fixes ?? []).flatMap((fix) =>
    fix.trial
      ? [
          {
            head: fix.trial.head,
            members: fix.trial.members.map(({ taskId, head }) => ({ taskId, head })),
          },
        ]
      : [],
  );
  const held = open.hold?.head === open.head ? record.repairSet?.members : undefined;
  const members = held?.length
    ? held.map(({ taskId, head }) => ({ taskId, head }))
    : carriedBy(open);
  return [{ head: open.head, members }, ...runs];
}

/**
 * Every version the open batch's branch carried while it stayed open, with
 * the changes each carried when it was first saved: the batch's version now,
 * each early run's (`repairSet.fixes[].trial`), and each one kept since
 * (`OpenBatch.earlier`, `keptBatchVersions`), whose changes stand over the
 * batch's own list, which loses a change that leaves. Empty with no open batch.
 */
export function openBatchVersions(
  record: Pick<BatchRecord, "open" | "repairSet">,
): BatchBranchVersion[] {
  const earlier = record.open?.earlier ?? [];
  const kept = new Set(earlier.map((version) => version.head));
  return [...namedBatchVersions(record).filter((version) => !kept.has(version.head)), ...earlier];
}

/**
 * `next`, as the record is about to be saved over `previous`, keeping on its
 * open batch each version that batch's branch carried, with the changes it
 * was first saved with, once `next` no longer names it with them
 * (`OpenBatch.earlier`): a combine again, a promoted or dropped early run, a
 * generated commit, or a change that left the batch, whose work its version
 * still holds until the batch is combined again (`withdraw`, `./line`). A
 * crewmate may build its change on any version the branch showed, and the
 * record is all that later says which one its approved head sat on and
 * whether that one carried the change itself (`builtOnVersions`, `./line`).
 * A batch on another branch is another batch and starts with none; what a
 * version that held carried stays with the record (`withHeldCarried`). The
 * same record when nothing is to be kept.
 */
export function keptBatchVersions(previous: BatchRecord, saved: BatchRecord): BatchRecord {
  const next = withHeldCarried(previous, saved);
  const open = next.open;
  if (!open || previous.open?.branch !== open.branch) return next;
  // The first entry for a version wins, so the changes it was first saved with stand.
  const first = new Map<string, BatchBranchVersion>();
  for (const version of [
    ...(previous.open.earlier ?? []),
    ...(open.earlier ?? []),
    ...namedBatchVersions(previous),
  ])
    if (!first.has(version.head)) first.set(version.head, version);
  const named = new Set(namedBatchVersions(next).map((version) => JSON.stringify(version)));
  const earlier = [...first.values()].filter((version) => !named.has(JSON.stringify(version)));
  const same = JSON.stringify(earlier) === JSON.stringify(open.earlier ?? []);
  return same ? next : { ...next, open: { ...open, earlier } };
}

/**
 * How long a version of an ended batch's branch stays on the record: over
 * the longest measured between an approved version and a repair of it, 8.5
 * days among 2,243 repairs. It bounds a list the app rewrites on every pass.
 */
export const ENDED_VERSIONS_KEPT_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * `next`, as the record is about to be saved over `previous` at `now`, with
 * the versions a batch's branch carried kept on it: on the batch while it
 * stays open (`keptBatchVersions`), and on the record once it has ended
 * (`keptEndedVersions`), which comes first because an ended version may be
 * one whose changes the record then keeps (`withHeldCarried`).
 * `Batches.save` writes nothing else.
 */
export function withBatchVersions(
  previous: BatchRecord,
  next: BatchRecord,
  now: number,
): BatchRecord {
  return keptBatchVersions(previous, keptEndedVersions(previous, next, now));
}

/**
 * `next`, as the record is about to be saved over `previous` at `now`,
 * keeping the versions the open batch's branch carried once that batch is
 * gone from it (`BatchRecord.endedVersions`): it merged, closed, was
 * stopped, lost its last change or moved to another branch. A merge writes
 * new commits on the default branch and a closed batch leaves none, so for
 * a change approved on one of those versions the record is all that says
 * what it was built on. The list is always `previous`'s own, so a step that
 * began from an older reading loses none, and what is older than
 * `ENDED_VERSIONS_KEPT_MS` goes. The same record when nothing moves.
 */
function keptEndedVersions(previous: BatchRecord, next: BatchRecord, now: number): BatchRecord {
  const ended = previous.open?.branch === next.open?.branch ? [] : openBatchVersions(previous);
  const kept = (previous.endedVersions ?? []).filter(
    (version) => now - version.at <= ENDED_VERSIONS_KEPT_MS,
  );
  const named = new Set(kept.map((version) => version.head));
  const endedVersions = [
    ...kept,
    ...ended
      .filter((version) => !named.has(version.head))
      .map(({ head, members }) => ({
        head,
        at: now,
        tasks: members.filter((member) => !mergedAt(next, member)).map((member) => member.taskId),
      })),
  ];
  if (JSON.stringify(endedVersions) === JSON.stringify(next.endedVersions ?? [])) return next;
  const { endedVersions: _stale, ...rest } = next;
  return endedVersions.length ? { ...rest, endedVersions } : rest;
}

/**
 * Whether a change a batch version carried has merged at the version it had
 * there: its files are then on the default branch, so that batch version
 * hides none of them from a later version of the change built on it.
 */
export function mergedAt(record: BatchRecord, carried: BatchRebuild["members"][number]): boolean {
  return record.receipts.some(
    (entry) => entry.taskId === carried.taskId && entry.head === carried.head,
  );
}

/**
 * Each version a tell to `taskId`'s crewmate or the open batch's branch
 * names, with the changes it carried: those it was told to rebuild on, and
 * every one that branch carried (`openBatchVersions`).
 */
export function carriedVersions(record: BatchRecord, taskId: string): BatchBranchVersion[] {
  const told = record.rebuilds?.find((entry) => entry.taskId === taskId);
  return [
    ...(told ? [told, ...(told.earlier ?? [])] : []).map(({ on, members }) => ({
      head: on,
      members,
    })),
    ...openBatchVersions(record),
  ];
}

/**
 * The versions the record knows carried `taskId`'s own change at a version
 * that has not merged (`mergedAt`), which are never that change's base.
 */
export function versionsCarryingOwn(record: BatchRecord, taskId: string): Set<string> {
  const marked = [...record.line, ...(record.open?.members ?? [])].flatMap((entry) =>
    entry.taskId === taskId && entry.onBatch ? [entry.onBatch] : [],
  );
  return new Set([
    ...[...carriedVersions(record, taskId), ...marked, ...(record.heldCarried ?? [])]
      .filter((version) =>
        version.members.some((member) => member.taskId === taskId && !mergedAt(record, member)),
      )
      .map((version) => version.head),
    ...(record.endedVersions ?? [])
      .filter((version) => version.tasks.includes(taskId))
      .map((version) => version.head),
  ]);
}

/**
 * The versions of ended batches' branches that `taskId`'s change may have
 * been approved on: every one the record still keeps that did not carry the
 * change itself. They say what an approved version was built on and nothing
 * of where a change may go now, so `builtOnVersions` (`./line`) leaves them out.
 */
export function endedBuiltOnVersions(record: BatchRecord, taskId: string): string[] {
  const carryingIt = versionsCarryingOwn(record, taskId);
  return (record.endedVersions ?? [])
    .map((version) => version.head)
    .filter((head) => !carryingIt.has(head));
}

/**
 * Every batch or practice version a change's branch may hold other changes'
 * work from, with the changes each carried: those the record keeps apart
 * (`BatchRecord.heldCarried`), those the open batch's branch carried
 * (`openBatchVersions`), those any crewmate was told to rebuild on, and those
 * of ended batches that a change left. One of these an earlier build saved
 * without its changes is among them with none, so a change built on it is
 * left out rather than carried with work nobody can name (`ownWork`, `./ownEarlier`).
 */
export function recordedVersions(record: BatchRecord): BatchBranchVersion[] {
  const told = (record.rebuilds ?? [])
    .flatMap((entry) => [entry, ...(entry.earlier ?? [])])
    .filter((entry) => entry.members.length > 0)
    .map(({ on, members }) => ({ head: on, members }));
  const first = new Map<string, BatchBranchVersion>();
  for (const version of [
    ...(record.heldCarried ?? []),
    ...openBatchVersions(record),
    ...told,
    ...endedWithDepartures(record).map((head) => ({ head, members: [] })),
  ])
    if (!first.has(version.head)) first.set(version.head, version);
  return [...first.values()];
}

/**
 * The versions of ended batches that carried a change which has not merged at
 * its version there: work that must not come back with a change built on one.
 * On any other, all of that work is on the default branch.
 */
function endedWithDepartures(record: BatchRecord): string[] {
  return (record.endedVersions ?? [])
    .filter((version) => version.tasks.length > 0)
    .map((version) => version.head);
}

/**
 * `next` with what each version it names outside the open batch carried. A
 * declared fix, its held versions and the base verified for it outlive the
 * batch (`repairSet`), as an ended batch's version does (`endedVersions`),
 * while `openBatchVersions` ends with it, and only these lists say which of a
 * version's commits is whose. A version neither record can name is left
 * without an entry; an ended one whose changes neither can say is kept with
 * none, which still names it as a version nobody can read (`recordedVersions`).
 */
function withHeldCarried(previous: BatchRecord, next: BatchRecord): BatchRecord {
  const known = [...recordedVersions(previous), ...recordedVersions(next)];
  const named = new Set([
    ...heldVersions(next),
    ...endedWithDepartures(next),
    ...(next.repairSet?.fixes ?? []).flatMap((fix) => (fix.base ? [fix.base] : [])),
    ...[...next.line, ...(next.open?.members ?? [])].flatMap((entry) =>
      entry.heldBase ? [entry.heldBase] : [],
    ),
  ]);
  const heldCarried = [...named].flatMap(
    (head) => known.find((version) => version.head === head) ?? [],
  );
  if (JSON.stringify(heldCarried) === JSON.stringify(next.heldCarried ?? [])) return next;
  const { heldCarried: _was, ...rest } = next;
  return heldCarried.length ? { ...rest, heldCarried } : rest;
}
