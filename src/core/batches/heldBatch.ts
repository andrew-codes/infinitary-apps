/**
 * The open batch's hold (`OpenBatch.hold`, `docs/forge.md`, "A held batch"): set, ended,
 * answered by a fix's early run, and the task that repairs it. Pure steps over the saved
 * record, re-exported from `line.ts`, which callers import.
 */
import {
  type BatchChange,
  type BatchHold,
  type BatchMember,
  type BatchRecord,
  type BatchRepairSet,
  repairTrialOf,
} from "@shared/batches";

/**
 * Whether two readings say the same of the checks that did not pass: which, how each ended and
 * which failed first. A later one that differs in any of these is the one to keep.
 */
export function sameHeldChecks(
  one: Pick<BatchHold, "checks" | "notRun" | "skipped" | "firstFailed">,
  other: Pick<BatchHold, "checks" | "notRun" | "skipped" | "firstFailed">,
): boolean {
  const said = ({ checks, notRun, skipped, firstFailed }: typeof one) =>
    JSON.stringify([checks, notRun ?? null, skipped ?? null, firstFailed ?? null]);
  return said(one) === said(other);
}

/**
 * Hold the open batch at its version, creating or updating `repairSet` so
 * held versions, members, sent-back list and declared fixes live in one place.
 * Answers `fresh` only for a hold this version did not already carry, so its
 * owner hears of it once.
 */
export function hold(
  record: BatchRecord,
  next: BatchHold,
): { record: BatchRecord; fresh: boolean } {
  const open = record.open;
  if (!open) return { record, fresh: false };
  if (open.hold?.head === next.head && open.hold.reason === next.reason) {
    // A later reading of the same held version names its checks as they
    // stand now: what failed, and what was cancelled or never finished.
    if (sameHeldChecks(open.hold, next) || next.reason !== "checks")
      return { record, fresh: false };
    const { at: _at, ...now } = next;
    return {
      // The hold keeps when it began; the rest is the newer reading's, an unknown list included.
      record: { ...record, open: { ...open, hold: { at: open.hold.at, ...now } } },
      fresh: false,
    };
  }
  const existing = record.repairSet;
  const sameVersion = existing?.held[0] === next.head || open.hold?.head === next.head;
  const held = [next.head, ...(existing?.held ?? []).filter((head) => head !== next.head)];
  const fixes = (existing?.fixes ?? []).map(({ trial: _t, ...fix }) => fix);
  const members = open.members.map(({ taskId, head }) => {
    const prev = sameVersion
      ? existing?.members.find((m) => m.taskId === taskId && m.head === head)
      : undefined;
    return prev?.refusal ? { taskId, head, refusal: prev.refusal } : { taskId, head };
  });
  const repairSet: BatchRepairSet = {
    held,
    members,
    sentBack: sameVersion ? (existing?.sentBack ?? []) : [],
    fixes,
    ...(sameVersion && existing?.awaits !== undefined ? { awaits: existing.awaits } : {}),
    ...(sameVersion && existing?.passed?.head === next.head ? { passed: existing.passed } : {}),
  };
  // A held batch is no longer merging: a release starts that wait again (`OpenBatch.merging`).
  const { merging: _merging, ...rest } = open;
  return {
    record: {
      ...record,
      repairSet,
      open: { ...rest, hold: next, holds: (open.holds ?? 0) + 1 },
    },
    fresh: true,
  };
}

/**
 * End the open batch's hold, any wait for a fix and any early run with one: its checks run
 * again, or it was combined again. Keeps `passed` and declared fixes in `repairSet`. Its wait
 * to merge (`OpenBatch.merging`) starts again from the next pass that finds it unheld.
 */
export function release(record: BatchRecord): BatchRecord {
  if (!record.open?.hold) return record;
  const { hold: _hold, merging: _merging, ...open } = record.open;
  const rs = record.repairSet;
  const repairSet: BatchRepairSet | undefined = rs
    ? (() => {
        const { awaits: _awaits, ...rsRest } = rs;
        const fixes = rsRest.fixes.map(({ trial: _trial, ...fix }) => fix);
        return { ...rsRest, fixes };
      })()
    : undefined;
  return { ...record, open, ...(repairSet ? { repairSet } : {}) };
}

/**
 * The record once the fix was approved at its early run's version and that run passed: the
 * run's commit is the batch's version, with the fix, as approved, its last member, and no
 * hold. The fix leaves the line; every other change in it waits for the next batch.
 */
export function promoted(record: BatchRecord, approved: BatchChange): BatchRecord {
  const open = record.open;
  const trial = repairTrialOf(record);
  const fix = trial?.members.at(-1);
  if (!open || !trial || !fix) return record;
  const { hold: _hold, stale: _stale, generated: _generated, ...rest } = open;
  const { fix: _approvedFix, ...cleanApproved } = approved;
  const heldBase = cleanApproved.heldBase ?? fix.heldBase;
  const nextMembers: BatchMember[] = [
    ...trial.members.slice(0, -1).map(({ fix: _f, ...m }) => m),
    { ...cleanApproved, ...(heldBase ? { heldBase } : {}), commit: fix.commit },
  ];
  const rs = record.repairSet;
  const nextRs: BatchRepairSet | undefined = rs
    ? (() => {
        const { awaits: _a, passed: _p, ...rsRest } = rs;
        return {
          ...rsRest,
          // Keep a declared pass on the promoted early run so the immediate follow() answers those checks.
          ...(rs.passed?.head === trial.head ? { passed: rs.passed } : {}),
          members: nextMembers.map(({ taskId, head }) => ({ taskId, head })),
          sentBack: [],
          fixes: rsRest.fixes.map(({ trial: _t, refusal: _r, ...f }) => f),
        };
      })()
    : undefined;
  return {
    ...record,
    ...(nextRs ? { repairSet: nextRs } : {}),
    line: record.line.filter(
      (entry) => entry.taskId !== approved.taskId || entry.head !== approved.head,
    ),
    open: {
      ...rest,
      head: trial.head,
      base: trial.base,
      ...(trial.generated ? { generated: trial.generated } : {}),
      pushed: trial.pushed ?? trial.at,
      members: nextMembers,
    },
  };
}

/**
 * The record with `taskId` recorded as the repair of its held batch
 * (`OpenBatch.repair`); the same record when no batch is held or that task
 * is recorded already.
 */
export function repaired(record: BatchRecord, taskId: string): BatchRecord {
  const open = record.open;
  if (!open?.hold || open.repair === taskId) return record;
  return { ...record, open: { ...open, repair: taskId } };
}
