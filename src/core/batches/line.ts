import {
  BATCH_STATUS_WORDS,
  type BatchChange,
  type BatchHold,
  type BatchMember,
  type BatchRebuild,
  type BatchReceipt,
  type BatchRecord,
  type BatchRepairSet,
  type BatchSendBack,
  type BatchStatus,
  type CreditPerson,
  FINISHED_BATCH_KEPT_MS,
  type FinishedBatch,
  nextBatchAt,
  type OpenBatch,
  repairTrialOf,
} from "@shared/batches";
import { namedCheck, redChecks } from "@shared/checkNames";
import { BATCH_WAITING_WORDS } from "../forge";
import {
  carriedBy,
  carriedVersions,
  openBatchVersions,
  recordedVersions,
  versionsCarryingOwn,
} from "./branchVersions";
import { type Combined, LEFT_OUT_WORDS } from "./combine";
import { retitled, sameCommitWords, withWords } from "./commitWords";
import {
  mainTold,
  practiceCovers,
  practiceStands,
  practiceTold,
  rebuildStands,
  retold,
  settled,
} from "./crewTells";
import { behindNoteWords, goesBehind, type LineBehind, lineBehind, waitingOn } from "./lineBehind";
import { type LineLoop, lineLoops } from "./lineLoops";
import {
  approvalRefused,
  awaitedJoins,
  clearMemberRefusal,
  combineStops,
  declarationOf,
  declarationsOf,
  declared,
  fixLeft,
  fixWaits,
  hasJoinedFixRefusal,
  hasMemberRefusal,
  heldVersions,
  keepsHeldVersion,
  markFix,
  otherAwaited,
  otherFixesFirst,
  otherFixesInLine,
  otherFixWaits,
  refusedOf,
  repairUnanswered,
  restoresHeldVersion,
  setFixRefusal,
  setMemberRefusal,
  setTrial,
  trialBlock,
  trialStands,
  unfixed,
  withdrawnFix,
  withoutTrial,
} from "./repairSet";

export { toldPractice } from "./crewTells";
export { hold, promoted, release, repaired, sameHeldChecks } from "./heldBatch";
export {
  approvalRefused,
  awaitedJoins,
  clearMemberRefusal,
  combineStops,
  declarationOf,
  declarationsOf,
  declared,
  fixLeft,
  fixWaits,
  hasJoinedFixRefusal,
  hasMemberRefusal,
  heldVersions,
  keepsHeldVersion,
  type LineLoop,
  lineLoops,
  mainTold,
  markFix,
  otherAwaited,
  otherFixesFirst,
  otherFixesInLine,
  otherFixWaits,
  practiceCovers,
  practiceStands,
  practiceTold,
  rebuildStands,
  refusedOf,
  repairUnanswered,
  restoresHeldVersion,
  setFixRefusal,
  setMemberRefusal,
  setTrial,
  settled,
  trialBlock,
  trialStands,
  unfixed,
  withdrawnFix,
  withoutTrial,
};

/**
 * The rules of a project's line and its one open batch (docs/forge.md,
 * "Batches of your own"), as pure steps over the saved record. `Batches`
 * decides when each runs and does the work where the project lives;
 * nothing here reads a clock, a host or a folder.
 */

/** What a change's own merge reads of its place in the line and the batch. */
export type Standing =
  | { state: "merged"; receipt: BatchReceipt }
  /**
   * In line, in the open batch while it is checked (`batch`), or in a batch
   * of several that holds (`held`): the batch's repair answers that hold.
   */
  | {
      state: "waiting";
      place: "line" | "batch" | "held";
      /** Why its batch holds, where it does. */
      hold?: BatchHold["reason"];
      /** True when a checks-kind hold was recorded because a change could not be carried. */
      notCarried?: true;
      number?: number;
      url?: string | null;
      /**
       * A loop of line waits that includes this change, or that this change
       * can reach only through other waiting changes.
       */
      loop?: LineLoop;
      /** The task out of the line this change waits behind (`lineBehind`). */
      behind?: LineBehind;
    }
  /**
   * The only change of a batch whose checks failed, or a held batch's declared fix whose
   * early run with the batch failed at this version (`repairSet.fixes[].trial`): its own
   * crewmate repairs it in a new version.
   */
  | ({ state: "failed"; number?: number; url?: string | null } & Pick<
      BatchHold,
      "checks" | "notRun" | "firstFailed"
    >)
  /**
   * Left out; `ahead` names the task of the unmerged change ahead it clashes
   * with; `rebuild`, the version its crewmate was told to rebuild it on
   * and where to fetch it: the open batch's, while that batch is open or
   * after it merged, or a practice version the open batch's changes cover
   * (`practiceCovers`).
   */
  | {
      state: "left-out";
      reason: string;
      ahead?: string;
      rebuild?: { head: string; branch: string };
      alone?: true;
    }
  /**
   * Sent back from its batch at this version (INF-5097 piece 1): like the
   * only change of a failed batch, its crewmate repairs it in a new version.
   */
  | { state: "sent-back"; reason: string; number?: number; url?: string | null }
  /**
   * A held batch's declared fix or member that could not be carried by a combine
   * or early run (INF-5323): nothing was pushed and the batch stays held until
   * a new version, withdrawal, re-approval or send-back ends it.
   */
  | { state: "refused"; reason: string; number?: number; url?: string | null };

/**
 * The receipt a merged batch left for a task's change at `head`, kept while the task is open
 * (`pruned`): what that change's own merge reads first, and answers merged from (`standing`).
 */
export function receiptAt(
  record: BatchRecord,
  taskId: string,
  head: string,
): BatchReceipt | undefined {
  return record.receipts.find((entry) => entry.taskId === taskId && entry.head === head);
}

export function mergedWith(
  record: BatchRecord,
  taskId: string,
  merged?: (id: string) => string | undefined,
) {
  return record.receipts.find((entry) => entry.taskId === taskId)?.head ?? merged?.(taskId);
}

/** A single snapshot for readers of the whole line. Practice counts the open
 * batch as already carried, while the view still names those branch owners. */
function lineStanding(record: BatchRecord, closed: (id: string) => boolean) {
  const waiting = record.line.filter((change) => !rebuildStands(record, change));
  const loops = lineLoops(waiting);
  const owners = [...(record.open?.members ?? []), ...record.line];
  function practice(line: readonly BatchChange[]) {
    const coming = waiting.filter((change) => !declarationsOf(record, change).length);
    const practiced = new Set(line.map((change) => change.taskId));
    const heads = new Map(coming.map((change) => [change.taskId, change.head]));
    return coming.flatMap((change) => {
      if (practiced.has(change.taskId)) return [];
      const ahead = waitingOn(change, coming, practiced, closed, heads);
      return ahead
        ? [{ taskId: change.taskId, head: change.head, state: "waiting-base" as const, ahead }]
        : [];
    });
  }
  function passedOver(change: BatchChange) {
    if (receiptAt(record, change.taskId, change.head)) return undefined;
    const base = goesBehind(change, record.line);
    if (base === undefined || closed(base)) return {};
    const behind = lineBehind(record, change.taskId, closed);
    return behind ? { behind } : undefined;
  }
  return {
    waiting,
    loops,
    visible: waiting.filter((change) => !loops.has(change.taskId)),
    after: (change: BatchChange) => goesBehind(change, owners),
    practice,
    passedOver,
  };
}

export function standing(
  record: BatchRecord,
  closed?: (id: string) => boolean,
): ReturnType<typeof lineStanding>;
export function standing(
  record: BatchRecord,
  taskId: string,
  head: string,
  closed?: (id: string) => boolean,
): Standing | undefined;
/**
 * A change's place at `head`; undefined when the record holds none for that version.
 * `closed` says whether a task closed, merged or not; absent, none has.
 */
export function standing(
  record: BatchRecord,
  taskId: string | ((id: string) => boolean) = () => false,
  head?: string,
  closed: (taskId: string) => boolean = () => false,
): Standing | ReturnType<typeof lineStanding> | undefined {
  if (typeof taskId !== "string") return lineStanding(record, taskId);
  if (head === undefined) return undefined;
  const receipt = receiptAt(record, taskId, head);
  if (receipt) return { state: "merged", receipt };
  const request = {
    ...(record.open?.number !== undefined ? { number: record.open.number } : {}),
    ...(record.open?.url !== undefined ? { url: record.open.url } : {}),
  };
  const repairSet = record.repairSet;
  if (repairSet) {
    const refusedMember = repairSet.members.find(
      (entry) =>
        entry.taskId === taskId &&
        entry.refusal?.head === head &&
        !repairSet.sentBack.includes(entry.taskId),
    );
    if (refusedMember?.refusal)
      return { state: "refused", reason: refusedMember.refusal.reason, ...request };
    const refusedFix = repairSet.fixes.find(
      (fix) => (fix.taskId === taskId || fix.boundCommit === head) && fix.refusal?.head === head,
    );
    if (refusedFix?.refusal)
      return { state: "refused", reason: refusedFix.refusal.reason, ...request };
  }
  const member = record.open?.members.find(
    (entry) => entry.taskId === taskId && entry.head === head,
  );
  if (member && record.open) {
    const hold = record.open.hold;
    return hold?.reason === "checks" && record.open.members.length === 1
      ? { state: "failed", ...failedThere(hold.checks, hold), ...request }
      : hold
        ? {
            state: "waiting",
            place: "held",
            hold: hold.reason,
            ...(hold.reason === "checks" && hold.checks.length === 0 && hold.detail
              ? { notCarried: true as const }
              : {}),
            ...request,
          }
        : { state: "waiting", place: "batch", ...request };
  }
  // A held batch's fix whose early run failed at this version, approved or not: its crewmate
  // repairs it in a new version, and the hold stays (`repairSet.fixes[].trial`).
  const trial = repairTrialOf(record);
  if (trial?.failed && trial.task === taskId && trial.version === head)
    return {
      state: "failed",
      ...failedThere(trial.failed, trial),
      ...request,
    };
  if (record.line.some((entry) => entry.taskId === taskId && entry.head === head)) {
    // Told to rebuild while in line, with that rebuild standing: no batch carries this version,
    // and its merge waits for the version rebuilt on that batch.
    const waits = standingRebuild(record, { taskId, head });
    if (waits) return { state: "left-out", ...waits };
    // A rebuild that stands is not coming this turn, so it is not a wait.
    const loop = lineStanding(record, closed).loops.get(taskId);
    if (loop) return { state: "waiting", place: "line", loop };
    const behind = lineBehind(record, taskId, closed);
    return { state: "waiting", place: "line", ...(behind ? { behind } : {}) };
  }
  const left = record.leftOut.find((entry) => entry.taskId === taskId && entry.head === head);
  if (left)
    return {
      state: "left-out",
      reason: left.reason,
      ...(left.ahead && !left.recovery ? { ahead: left.ahead } : {}),
      ...(left.alone ? { alone: true as const } : {}),
      // The rebuild it was told stands while the batch it names is open, after it merged, and
      // while the open batch carries the changes of the practice version it was told.
      ...(left.rebuild &&
      (record.open?.branch === left.rebuild.branch ||
        rebuildStands(record, left) ||
        practiceCovers(record, left))
        ? { rebuild: left.rebuild }
        : {}),
    };
  const sent = sentBackOf(record, taskId).findLast((entry) => entry.head === head);
  if (!sent) return undefined;
  return {
    state: "sent-back",
    reason: sent.reason,
    ...(sent.number !== undefined ? { number: sent.number } : {}),
    ...(sent.url !== undefined ? { url: sent.url } : {}),
  };
}

/** Every send-back of a task's change, at any version, oldest first. */
export function sentBackOf(record: BatchRecord, taskId: string): BatchSendBack[] {
  return (record.sentBack ?? []).filter((entry) => entry.taskId === taskId);
}

/** The checks a failed place names, with what its hold or early run knows of how they ended. */
function failedThere(
  checks: string[],
  { notRun, firstFailed }: Pick<BatchHold, "notRun" | "firstFailed">,
): Pick<BatchHold, "checks" | "notRun" | "firstFailed"> {
  return {
    checks,
    ...(notRun ? { notRun } : {}),
    ...(firstFailed !== undefined ? { firstFailed } : {}),
  };
}

/**
 * The record after the open batch, held at `hold`, sent `taskId` back with
 * its reason: the send-back is kept with the batch's pull request, its
 * failed checks and the checks that never ran, and the change leaves the
 * batch as a withdrawn one does.
 */
export function sendBack(
  record: BatchRecord,
  taskId: string,
  member: Pick<BatchMember, "head" | "title">,
  reason: string,
  at: number,
): { record: BatchRecord; sent: BatchSendBack } {
  const open = record.open;
  const notRun = open?.hold?.notRun;
  const skipped = open?.hold?.skipped;
  const sent: BatchSendBack = {
    taskId,
    head: member.head,
    title: member.title,
    reason,
    at,
    ...(open?.number !== undefined ? { number: open.number } : {}),
    ...(open?.url !== undefined ? { url: open.url } : {}),
    failed: (open?.hold?.checks ?? []).filter((name) => !notRun?.includes(name)),
    ...(notRun ? { notRun } : {}),
    ...(skipped ? { skipped } : {}),
  };
  const without = withdraw(record, taskId);
  const rs = without.repairSet;
  const repairSet: BatchRepairSet | undefined = rs
    ? {
        ...rs,
        sentBack: rs.sentBack.includes(taskId) ? rs.sentBack : [...rs.sentBack, taskId],
        members: rs.members.map((entry) => {
          if (entry.taskId !== taskId) return entry;
          const { refusal: _refusal, ...rest } = entry;
          return rest;
        }),
      }
    : undefined;
  return {
    record: {
      ...without,
      ...(repairSet ? { repairSet } : {}),
      sentBack: [...(without.sentBack ?? []), sent],
    },
    sent,
  };
}

export function batchStatus(place: Standing): BatchStatus {
  const link = (url: string | null | undefined) => (url ? { link: url } : {});
  switch (place.state) {
    case "merged":
      return { kind: "passed", words: BATCH_STATUS_WORDS.merged, ...link(place.receipt.url) };
    case "failed":
      return {
        kind: "failed",
        words: BATCH_STATUS_WORDS.failed(place.checks),
        ...(place.checks.length
          ? { checks: namedCheck(redChecks(place.checks, place.notRun, place.firstFailed)) }
          : {}),
        ...link(place.url),
      };
    case "sent-back":
      return {
        kind: "failed",
        words: BATCH_STATUS_WORDS.sentBack(place.reason),
        ...link(place.url),
      };
    case "refused":
      return {
        kind: "failed",
        words: BATCH_STATUS_WORDS.refused(place.reason),
        ...link(place.url),
      };
    case "left-out":
      // A clash with a change ahead that is not merged yet, or one its crewmate is rebuilding
      // on the open batch, asks nothing more of the change itself.
      return {
        kind: place.ahead || place.rebuild ? "paused" : "failed",
        words: BATCH_STATUS_WORDS.leftOut(place.reason),
        leftOut: true,
      };
    case "waiting":
      return place.place === "line"
        ? {
            kind: "waiting",
            words: place.loop
              ? loopNoteWords(place.loop)
              : place.behind
                ? behindNoteWords(place.behind)
                : BATCH_WAITING_WORDS,
          }
        : place.place === "held"
          ? {
              kind: "paused",
              words: BATCH_STATUS_WORDS.held(place.hold ?? "checks", place.notCarried),
              ...link(place.url),
            }
          : { kind: "in-batch", words: BATCH_STATUS_WORDS.batch, ...link(place.url) };
  }
}

/**
 * Put an approved change in line, in approval order. An earlier version of
 * the same task leaves the line and the open batch: only the approved
 * version is carried. A change carrying a declared fix updates its repair
 * set entry (`approved`, `base`) and drops `onBatch` and any earlier version's
 * refusal; `fix` marks are never written onto line entries.
 */
export function enqueue(record: BatchRecord, rawApproved: BatchChange): BatchRecord {
  const { fix: _legacyFix, ...approvedNoFix } = rawApproved;
  const { heldBase } = approvedNoFix;
  let bound = record;
  const repair = declarationOf(bound, approvedNoFix);
  const isFix = Boolean(repair);
  const told = bound.rebuilds?.find((entry) => entry.taskId === approvedNoFix.taskId);
  const approved: BatchChange = isFix
    ? (() => {
        const { onBatch: _onBatch, ...rest } = approvedNoFix;
        return rest;
      })()
    : told && told.head !== approvedNoFix.head
      ? { ...approvedNoFix, rebuilt: true }
      : approvedNoFix;
  if (repair && bound.repairSet) {
    const rs = bound.repairSet;
    bound = {
      ...bound,
      repairSet: {
        ...rs,
        fixes: rs.fixes.map((fix) => {
          if (fix.taskId !== repair) return fix;
          const keepRefusal = fix.refusal?.head === approved.head ? fix.refusal : undefined;
          const { refusal: _r, ...rest } = fix;
          return {
            ...rest,
            approved: approved.head,
            ...(!fix.base && heldBase ? { base: heldBase } : {}),
            ...(keepRefusal ? { refusal: keepRefusal } : {}),
          };
        }),
      },
    };
  }
  // If a held member whose approval ended is re-approved at the same version, clear only its
  // approval-ended refusal (keep any combine refusal until a combine or answer ends it).
  if (
    bound.repairSet?.members.some(
      (entry) => entry.taskId === approved.taskId && entry.refusal?.head === approved.head,
    )
  ) {
    bound = clearMemberRefusal(bound, approved.taskId, "approval");
  }
  const place = standing(bound, approved.taskId, approved.head);
  if (place?.state === "waiting" || place?.state === "refused") {
    const inLine = bound.line.some(
      (entry) => entry.taskId === approved.taskId && entry.head === approved.head,
    );
    const inOpen = bound.open?.members.some(
      (entry) => entry.taskId === approved.taskId && entry.head === approved.head,
    );
    if (inLine || inOpen) {
      const cleaned =
        inOpen && bound.line.some((entry) => entry.taskId === approved.taskId)
          ? { ...bound, line: bound.line.filter((entry) => entry.taskId !== approved.taskId) }
          : bound;
      const marked = isFix ? markFix(cleaned, approved.taskId) : cleaned;
      const based = (entry: BatchChange) =>
        entry.taskId === approved.taskId && entry.head === approved.head && !entry.heldBase
          ? { ...entry, heldBase }
          : entry;
      return heldBase ? { ...marked, line: marked.line.map(based) } : marked;
    }
  }
  // A non-fix held member re-approved at a new version stays in the held batch so
  // held members change only on answers (send-back can still answer it); the new version waits in line.
  const heldMember =
    !isFix &&
    bound.open?.hold !== undefined &&
    bound.open.members.some((entry) => entry.taskId === approved.taskId);
  if (heldMember) {
    return {
      ...bound,
      line: [
        ...bound.line.filter((entry) => entry.taskId !== approved.taskId),
        withJoinTime(bound.line, approved),
      ].sort((a, b) => a.at - b.at),
      leftOut: bound.leftOut.filter((entry) => entry.taskId !== approved.taskId),
    };
  }
  const without = withdraw(bound, approved.taskId);
  return {
    ...without,
    line: [...without.line, withJoinTime(bound.line, approved)].sort((a, b) => a.at - b.at),
    leftOut: without.leftOut.filter((entry) => entry.taskId !== approved.taskId),
  };
}

/**
 * The approved change as it takes its place in line: the same version already there never
 * left, so it keeps when it joined, or that the time is unknown for an entry saved before
 * that was kept (`BatchChange.admitted`); a new version, or one coming back, joins now.
 */
function withJoinTime(line: readonly BatchChange[], approved: BatchChange): BatchChange {
  const same = line.find(
    (entry) => entry.taskId === approved.taskId && entry.head === approved.head,
  );
  if (!same) return approved;
  const { admitted: _now, ...change } = approved;
  return same.admitted === undefined ? change : { ...change, admitted: same.admitted };
}

/**
 * Take a task's change out of the line and the open batch: its approval was
 * withdrawn, or it was sent back. An open batch that carried it combines
 * again without it (`stale`). Any refusal on a member that leaves the open
 * batch is dropped so no orphan refusal can lock the batch.
 */
export function withdraw(record: BatchRecord, taskId: string): BatchRecord {
  const open = record.open;
  const member = open?.members.some((entry) => entry.taskId === taskId);
  // A member built on the withdrawn change, or stacked on its branch, goes back in line: no batch
  // carries it without that change's work.
  const behind = open?.members.filter((entry) => goesBehind(entry, open.members) === taskId) ?? [];
  const leaving = new Set([taskId, ...behind.map((entry) => entry.taskId)]);
  const rs = record.repairSet;
  const nextRs =
    open && member && rs?.members.some((entry) => leaving.has(entry.taskId) && entry.refusal)
      ? {
          ...rs,
          members: rs.members.map((entry) => {
            if (!leaving.has(entry.taskId) || !entry.refusal) return entry;
            const { refusal: _r, ...clean } = entry;
            return clean;
          }),
        }
      : rs;
  return {
    ...record,
    ...(nextRs ? { repairSet: nextRs } : {}),
    line: [...record.line.filter((entry) => entry.taskId !== taskId), ...behind.map(asChange)].sort(
      (a, b) => a.at - b.at,
    ),
    ...(open && member
      ? {
          open: {
            ...open,
            members: open.members.filter((entry) => !leaving.has(entry.taskId)),
            stale: true,
          },
        }
      : {}),
  };
}

/**
 * Where a task's change stands before it leaves the line: in the open batch,
 * in line, or left out. `number` and `fork` name its pull request wherever
 * the record keeps them; a left-out record saved by an older build keeps
 * neither.
 */
export type LinePlace = {
  taskId: string;
  head: string;
  place: "batch" | "line" | "left-out";
  number?: number;
  fork?: string;
};

/** The task's place in the line or open batch at any version; undefined when it holds none. */
export function placeOf(record: BatchRecord, taskId: string): LinePlace | undefined {
  const mine = (entry: { taskId: string }) => entry.taskId === taskId;
  const named = ({ number, fork }: Pick<BatchChange, "number" | "fork">) =>
    number === undefined ? {} : { number, ...(fork ? { fork } : {}) };
  const member = record.open?.members.find(mine);
  if (member) return { taskId, head: member.head, place: "batch", ...named(member) };
  const waiting = record.line.find(mine);
  if (waiting) return { taskId, head: waiting.head, place: "line", ...named(waiting) };
  const left = record.leftOut.findLast(mine);
  return left ? { taskId, head: left.head, place: "left-out", ...named(left) } : undefined;
}

/**
 * Whether the record names a change's task in line, in the open batch, left out, sent back, in
 * a rebuild or in a declared fix, or its commit in another task's declared fix. One it names
 * nowhere has no place, words or early run there for a confirmed story to change.
 */
export function namesChange(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
): boolean {
  const mine = (entry: { taskId: string }) => entry.taskId === change.taskId;
  return (
    placeOf(record, change.taskId) !== undefined ||
    (record.sentBack ?? []).some(mine) ||
    (record.rebuilds ?? []).some(mine) ||
    declarationsOf(record, change).length > 0
  );
}

/**
 * A change's story was confirmed on its pushed branch at `head`. The version
 * already in line or in the open batch keeps its place and takes the story's
 * title and words; an open batch whose member's commit would read differently
 * combines again (`stale`), and one whose member has only a new title keeps its
 * version, as does its early run (`retitledTrial`). Any other version of the task
 * leaves the line and any unheld batch, as a withdrawn one does; a held member
 * under a failed-checks hold, a member holding a combine refusal, or a refused
 * joined fix stays in the held batch so its refusal remains answerable.
 */
export function reworded(
  saved: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head" | "title" | "squashSubject" | "body">,
): BatchRecord {
  const record = retitledTrial(saved, change);
  const waits = (entry: BatchChange) =>
    entry.taskId === change.taskId && entry.head === change.head;
  const open = record.open;
  if (!record.line.some(waits) && !open?.members.some(waits)) {
    const keepInOpen =
      open?.hold !== undefined &&
      open.members.some((entry) => entry.taskId === change.taskId) &&
      (open.hold.reason === "checks" ||
        hasMemberRefusal(record, "combine", change.taskId) ||
        hasJoinedFixRefusal(record, change.taskId));
    if (keepInOpen) {
      const line = record.line.filter((entry) => entry.taskId !== change.taskId);
      const leftOut = record.leftOut.filter((entry) => entry.taskId !== change.taskId);
      return line.length === record.line.length && leftOut.length === record.leftOut.length
        ? record
        : { ...record, line, leftOut };
    }
    return withdraw(record, change.taskId);
  }
  const worded = <Entry extends BatchChange>(entry: Entry): Entry =>
    waits(entry) ? withWords(entry, change) : entry;
  const restarts = open?.members.some((entry) => waits(entry) && !sameCommitWords(entry, change));
  return {
    ...record,
    line: record.line.map(worded),
    ...(open
      ? {
          open: {
            ...open,
            members: open.members.map(worded),
            ...(restarts ? { stale: true as const } : {}),
          },
        }
      : {}),
  };
}

/**
 * The record with the early run on its held batch naming a change by its newest title, the fix
 * included, where the run's commit still says that change's words: the run's pull request lists
 * its own members, and they become the batch's once it is promoted.
 */
function retitledTrial(record: BatchRecord, change: Parameters<typeof reworded>[1]): BatchRecord {
  const rs = record.repairSet;
  if (!rs || !repairTrialOf(record)) return record;
  return {
    ...record,
    repairSet: {
      ...rs,
      fixes: rs.fixes.map((fix) =>
        fix.trial
          ? {
              ...fix,
              trial: {
                ...fix.trial,
                members: fix.trial.members.map((entry) => retitled(entry, change)),
              },
            }
          : fix,
      ),
    },
  };
}

/**
 * The formation rule: at least one change in line, no open batch of this
 * home's, new batches not paused by the captain (`BatchRecord.paused`), and
 * the project's batch gap (`gap`, in minutes) passed since its last batch
 * formed (docs/forge.md, "The batch gap"). With no gap, or no batch formed
 * yet, a batch forms at once. `now` is the pass's own clock.
 */
export function forms(record: BatchRecord, gap?: number, now?: number): boolean {
  if (record.open || record.paused || record.line.length === 0) return false;
  const next = nextBatchAt(record, gap);
  return next === undefined || (now !== undefined && now >= next);
}

export { nextBatchAt };

/** The record with new batches paused since `at`; a pause already set keeps its time. */
export function pausedAt(record: BatchRecord, at: number): BatchRecord {
  return record.paused ? record : { ...record, paused: { at } };
}

/** The record with new batches forming again. */
export function resumed(record: BatchRecord): BatchRecord {
  const { paused: _paused, ...rest } = record;
  return rest;
}

/**
 * The changes the next combine carries, in order. A new batch is offered the
 * whole line in approval order, each rebuilt change behind every one that
 * waited when it came back (`placed`). An open batch that has never held
 * combines its own members again (`none`), or with the line (`line`). Once a batch has held, `join`
 * stops applying: every combine carries the held members still in the set
 * (less those sent back), then its approved fixes from the line, and nothing
 * else from the line, whatever started the combine (INF-9435 part 2).
 */
export function carried(
  record: BatchRecord,
  join: "none" | "fixes" | "line" = "none",
  /** Whether a task closed, merged or not; absent, none has. */
  closed: (taskId: string) => boolean = () => false,
): BatchChange[] {
  const rs = record.repairSet;
  // A declared fix goes with the base its repair was verified on, whichever version of it this
  // is; the held version verified for this very version comes first, whatever is declared now.
  const based = (change: BatchChange): BatchChange => {
    const repair = declarationOf(record, change);
    const fixEntry = rs?.fixes.find((f) => f.taskId === (repair ?? change.taskId));
    const heldBase = change.heldBase ?? fixEntry?.base;
    return heldBase ? { ...change, heldBase } : change;
  };
  const isFix = (entry: BatchChange) => declarationsOf(record, entry).length > 0;
  // A clashing version whose rebuild stands waits for the rebuilt version, in no batch.
  const line = record.line.filter((entry) => !rebuildStands(record, entry));
  const rebuilt = line.filter((entry) => wasRebuilt(entry) && !isFix(entry));
  const rest = line.filter((entry) => !wasRebuilt(entry) && !isFix(entry));
  if (!record.open)
    return inTurn(
      placed(
        line.filter((entry) => !rebuilt.includes(entry)),
        rebuilt,
      ),
      new Set(),
      closed,
    ).map(based);
  const open = record.open;
  const everHeld = open.hold !== undefined || open.holds !== undefined;
  if (everHeld) {
    const sentBack = new Set(rs?.sentBack ?? []);
    const members = open.members.filter((entry) => !sentBack.has(entry.taskId)).map(asChange);
    const memberIds = new Set(members.map((entry) => entry.taskId));
    const fixes = line.filter((entry) => isFix(entry) && !memberIds.has(entry.taskId));
    return [...members, ...inTurn(fixes, memberIds, closed)].map(based);
  }
  const behindOpen = (entry: BatchChange) =>
    entry.onBatch?.members.every(
      (carried) =>
        carried.taskId === entry.taskId ||
        open.members.some(
          (member) => member.taskId === carried.taskId && member.head === carried.head,
        ),
    );
  const fixes = line.filter(isFix);
  const joining =
    join === "line"
      ? [...fixes, ...placed(rest, rebuilt)]
      : join === "fixes"
        ? fixes
        : rebuilt.filter(behindOpen);
  const members = open.members.map(asChange);
  return [
    ...members,
    ...inTurn(joining, new Set(members.map((entry) => entry.taskId)), closed),
  ].map(based);
}

/**
 * The changes that joined the line since a combine began at `at`, while others waited. They
 * wait for the next batch: taking them in would combine every change again each time another is
 * approved. A declared fix is none of them, since a batch never forms again without its fix.
 */
export function joinedSince(record: BatchRecord, at: number): BatchChange[] {
  const late = record.line.filter(
    (change) => (change.admitted ?? 0) > at && declarationsOf(record, change).length === 0,
  );
  return late.length < record.line.length ? late : [];
}

/** Whether a change is one of `changes`, at the same version. */
export const versionIn =
  (changes: readonly BatchChange[]) =>
  ({ taskId, head }: BatchChange): boolean =>
    changes.some((entry) => entry.taskId === taskId && entry.head === head);

/** Whether a version in line came back from a rebuild, or was built on a batch unprompted. */
const wasRebuilt = (entry: BatchChange) => entry.onBatch !== undefined || entry.rebuilt === true;

/**
 * `line`, in approval order, with each of `rebuilt` behind every change that waited when it came
 * back, so its return pushes out none that fits, and ahead of what joined since, so no later
 * approval pushes it out in turn (docs/forge.md, "A change rebuilt while it waits").
 */
function placed(line: readonly BatchChange[], rebuilt: readonly BatchChange[]): BatchChange[] {
  const joined = (entry: BatchChange) => entry.admitted ?? entry.at;
  const order = [...line];
  for (const change of rebuilt.toSorted((a, b) => joined(a) - joined(b)))
    order.splice(order.findLastIndex((entry) => joined(entry) <= joined(change)) + 1, 0, change);
  return order;
}

/**
 * The changes of `changes` whose turn has come, in order (docs/forge.md,
 * "Batches of your own"): a change built on another task's approved
 * version (`after`), or stacked on the branch of another change in
 * `changes` (`goesBehind`), comes once that task's change is carried ahead
 * of it, whatever order the approvals came in, or once that task closed; the
 * combine checks it builds on the version that merged, or leaves it out
 * while it carries the work of a task that closed without merging. The
 * rest wait in line, with no left-out note, since nothing is wrong with them.
 * Two of those waits are not silent: `standing` names a loop of them (`lineLoops`)
 * and a wait behind a task with no change in the line or the batch (`lineBehind`).
 */
function inTurn(
  changes: readonly BatchChange[],
  ahead: ReadonlySet<string>,
  closed: (taskId: string) => boolean,
): BatchChange[] {
  const carriedIds = new Set(ahead);
  const coming = new Set(changes.map((change) => change.taskId));
  const heads = new Map(changes.map((change) => [change.taskId, change.head]));
  // One rebuilt and back in line after `change` goes behind it, whatever `change` was built on.
  const cameAt = new Map(changes.filter(wasRebuilt).map((entry) => [entry.taskId, entry.admitted]));
  const cameLater = (taskId: string, change: BatchChange) =>
    (cameAt.get(taskId) ?? 0) > (change.admitted ?? Number.POSITIVE_INFINITY);
  // Rebuilt on an open batch: its carried members still to come. One that is not coming,
  // left or merged, is the combine's to judge.
  const membersToCome = (change: BatchChange) =>
    (change.onBatch?.members ?? []).filter(
      (member) =>
        member.taskId !== change.taskId &&
        coming.has(member.taskId) &&
        !carriedIds.has(member.taskId) &&
        !cameLater(member.taskId, change),
    );
  // A member the line holds at the version that batch carried holds the change. One now at
  // another version has left that batch, so it only orders: the change goes behind it, and
  // ahead of it only when nothing else can go, so a loop through it never stalls the line.
  const waits = (change: BatchChange) =>
    waitingOn(change, changes, carriedIds, closed, heads) !== undefined;
  const behindMoved = (change: BatchChange) => membersToCome(change).length > 0;
  const turn: BatchChange[] = [];
  const taken = new Set<BatchChange>();
  const take = (change: BatchChange) => {
    turn.push(change);
    taken.add(change);
    carriedIds.add(change.taskId);
  };
  const takeFirst = (ready: (change: BatchChange) => boolean) => {
    const change = changes.find((entry) => !taken.has(entry) && ready(entry));
    if (change) take(change);
    return change !== undefined;
  };
  while (
    takeFirst((change) => !waits(change) && !behindMoved(change)) ||
    takeFirst((change) => !waits(change))
  );
  return turn;
}

/** The left-out note a loop gets, such as "Waits on INF-11400, which waits on this change". */
export function loopNoteWords(
  loop: LineLoop,
  name: (taskId: string) => string = (id) => id,
): string {
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  return loopChain(loop, name, "Waits on");
}

/** The same note inside a sentence, as a merge answer reads it: "it waits on INF-11400, which waits on this change". */
export function loopNotePlain(loop: LineLoop): string {
  // i18n-exempt: served to the crewmate in the merge answer, stays English
  return loopChain(loop, (id) => id, "it waits on");
}

function loopChain(loop: LineLoop, name: (taskId: string) => string, opening: string): string {
  const chain = loop.path.map((taskId, index) =>
    // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
    index === 0 ? `${opening} ${name(taskId)}` : `which waits on ${name(taskId)}`,
  );
  const close = loop.returnsTo
    ? // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
      `which waits on ${name(loop.returnsTo)}`
    : // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
      "which waits on this change";
  return [...chain, close].join(", ");
}

export function asChange(member: BatchMember): BatchChange {
  const { commit: _commit, appliedParent: _parent, generatedKept: _kept, ...change } = member;
  return change;
}

/**
 * The record with the base each combine verified for a declared fix, whether
 * the fix joined or was left out. It is saved before the push, so a push that
 * never comes back still keeps the base the repair was checked on. A repair
 * keeps the first base verified for it: a version verified on another keeps
 * that one itself (`carried`).
 */
export function withBases(record: BatchRecord, result: Combined): BatchRecord {
  const rs = record.repairSet;
  if (!rs) return record;
  const verified = new Map<string, string>();
  for (const change of [...result.members, ...result.leftOut.map((entry) => entry.change)]) {
    if (!change.heldBase) continue;
    const repair = declarationOf(record, change);
    if (repair && !verified.has(repair)) verified.set(repair, change.heldBase);
  }
  if (verified.size === 0) return record;
  let changed = false;
  const fixes = rs.fixes.map((fix) => {
    const base = verified.get(fix.taskId);
    if (!base || fix.base) return fix;
    changed = true;
    return { ...fix, base };
  });
  return changed ? { ...record, repairSet: { ...rs, fixes } } : record;
}

/**
 * The record after a combine was pushed to `branch`: its members are the
 * open batch, any hold has ended, and each carried change has left the
 * line. A change left out is kept with its reason until its branch moves.
 * A combine that carried nothing leaves no open batch.
 */
export function combined(
  record: BatchRecord,
  result: Combined,
  batch: {
    branch: string;
    at: number;
    /** When the push ended; `at` stands in where it is not given. */
    pushed?: number;
    origin?: string | null;
  },
): BatchRecord {
  const carriedIds = new Set([
    ...result.members.map((member) => member.taskId),
    ...result.leftOut.map((entry) => entry.change.taskId),
  ]);
  const cleanMembers: BatchMember[] = result.members.map(({ fix: _fix, ...member }) => member);
  const { open: previous, pushing: _pushing, ...rest } = record;
  const open: OpenBatch | undefined = cleanMembers.length
    ? {
        branch: batch.branch,
        ...(batch.origin !== undefined ? { origin: batch.origin } : {}),
        head: result.head,
        base: result.base,
        ...(previous?.number !== undefined ? { number: previous.number } : {}),
        ...(previous?.url !== undefined ? { url: previous.url } : {}),
        // The holds it had before its repair combined it again stay counted.
        ...(previous?.holds !== undefined ? { holds: previous.holds } : {}),
        // Its repair stays its repair while the same pull request carries it.
        ...(previous?.repair !== undefined ? { repair: previous.repair } : {}),
        members: cleanMembers,
        since: previous?.since ?? batch.at,
        pushed: batch.pushed ?? batch.at,
      }
    : undefined;
  // A new batch from the line starts the project's gap; the open batch combined again does not.
  const formed = open && !previous ? batch.at : record.formed;
  const withVerified = withBases(record, result);
  const rs = withVerified.repairSet;
  const nextRepairSet: BatchRepairSet | undefined = rs
    ? (() => {
        const joinedFixes = new Set(
          cleanMembers.flatMap((member) => declarationsOf(withVerified, member)),
        );
        const fixes = rs.fixes.map((fix) => {
          if (!joinedFixes.has(fix.taskId)) return fix;
          const { trial: _t, refusal: _r, ...kept } = fix;
          return kept;
        });
        if (!open && fixes.length === 0) return undefined;
        const { awaits: _a, passed: _p, ...rsRest } = rs;
        return {
          ...rsRest,
          members: cleanMembers.map(({ taskId, head }) => ({ taskId, head })),
          sentBack: [],
          fixes,
        };
      })()
    : undefined;
  const { repairSet: _oldRs, ...restNoRs } = rest;
  return {
    ...restNoRs,
    ...(nextRepairSet ? { repairSet: nextRepairSet } : {}),
    ...(formed !== undefined ? { formed } : {}),
    // A change whose base did not combine goes back in line, in approval order.
    line: [
      ...record.line.filter(
        (entry) =>
          !carriedIds.has(entry.taskId) &&
          !result.waiting?.some((change) => change.taskId === entry.taskId),
      ),
      ...(result.waiting ?? []).map(({ fix: _fix, ...change }) => change),
    ].sort((a, b) => a.at - b.at),
    ...(open ? { open } : {}),
    leftOut: [
      ...record.leftOut.filter((entry) => !carriedIds.has(entry.taskId)),
      ...result.leftOut.map((entry) => ({
        taskId: entry.change.taskId,
        head: entry.change.head,
        reason: entry.reason,
        at: batch.at,
        ...(entry.change.number !== undefined ? { number: entry.change.number } : {}),
        ...(entry.change.fork ? { fork: entry.change.fork } : {}),
        ...(entry.ahead ? { ahead: entry.ahead } : {}),
        ...(entry.alone ? { alone: true as const } : {}),
        ...(entry.clash &&
        entry.change.approval &&
        entry.change.fork === undefined &&
        declarationsOf(record, entry.change).length === 0 &&
        !entry.change.heldBase
          ? { candidate: entry.change }
          : {}),
      })),
    ],
  };
}

/**
 * The record after the open batch merged: each member's receipt, naming its
 * own commit on the default branch where one was read, and no open batch.
 */
export function merged(
  record: BatchRecord,
  landed: ReadonlyMap<string, string | undefined>,
  at: number,
  /** The credited people each member's landed commit no longer names (`missingCredit`). */
  creditMissing?: ReadonlyMap<string, readonly CreditPerson[]>,
): BatchRecord {
  const { open, finished: _finished, ...rest } = record;
  if (!open || open.number === undefined) return record;
  const number = open.number;
  // A rebuild told on this batch stands once it merged carrying each change the crewmate was
  // told about, at that version: the version rebuilt on it goes in the next batch.
  const carriedAll = (told: BatchRebuild) =>
    told.members.every((carried) =>
      open.members.some(
        (member) => member.taskId === carried.taskId && member.head === carried.head,
      ),
    );
  // A practice tell stands once its changes merged, with this batch or an earlier one. One to
  // bring the change up to date with the default branch carries no change, so no merge ends it.
  const practiceMerged = (told: BatchRebuild) =>
    told.practice === true && settled(told).length > 0 && practiceStands(record, settled(told), []);
  const rebuilds = record.rebuilds?.map((told) =>
    !told.retired && ((told.branch === open.branch && carriedAll(told)) || practiceMerged(told))
      ? { ...told, merged: true as const }
      : told,
  );
  return {
    ...rest,
    ...(rebuilds ? { rebuilds } : {}),
    ...finishedWith(record, open, "merged", at),
    receipts: [
      ...record.receipts.filter(
        (entry) => !open.members.some((member) => member.taskId === entry.taskId),
      ),
      ...open.members.map((member) => {
        const sha = landed.get(member.taskId);
        const missing = creditMissing?.get(member.taskId);
        return {
          taskId: member.taskId,
          head: member.head,
          ...(sha ? { sha } : {}),
          number,
          ...(open.url !== undefined ? { url: open.url } : {}),
          at,
          ...(missing?.length ? { creditMissing: [...missing] } : {}),
        };
      }),
    ],
  };
}

/**
 * The record after its open batch's pull request was closed without a
 * merge where the project lives: the members go back to the front of the
 * line, in their order, and the next batch forms from it. `stopped` marks
 * the captain's Stop (docs/forge.md, "Batch controls"): the batch ends as
 * stopped by them, and new batches pause until they start or resume them.
 */
export function reopened(record: BatchRecord, at?: number, stopped?: true): BatchRecord {
  // Left on the record, a held batch's early run would be read as a version of the next batch's
  // branch (`keptBatchVersions`), so a repair could sit on it.
  const { open, finished, ...rest } = withoutTrial(record);
  if (!open) return record;
  const back: BatchRecord = {
    ...rest,
    ...(at !== undefined
      ? finishedWith(record, open, "closed", at, stopped)
      : finished
        ? { finished }
        : {}),
    line: [...open.members.map(asChange), ...record.line],
  };
  return stopped && at !== undefined ? pausedAt(back, at) : back;
}

/**
 * The record after every member of its open batch was withdrawn and its
 * pull request closed: no open batch, and the batch kept as closed.
 */
export function abandoned(record: BatchRecord, at: number): BatchRecord {
  const { open, finished: _finished, ...rest } = record;
  if (!open) return record;
  return unfixed({ ...rest, ...finishedWith(record, open, "closed", at) }, []);
}

/**
 * The record's batches that ended, with `open` ended at `at` as `outcome`,
 * and none that ended longer ago than `FINISHED_BATCH_KEPT_MS`. A batch
 * whose pull request was never confirmed ended nothing anyone could see.
 */
function finishedWith(
  record: BatchRecord,
  open: OpenBatch,
  outcome: FinishedBatch["outcome"],
  at: number,
  stopped?: true,
): Pick<BatchRecord, "finished"> {
  const kept = finishedWithin(record.finished ?? [], at);
  const ended: FinishedBatch[] =
    open.number === undefined
      ? []
      : [
          {
            number: open.number,
            ...(open.url !== undefined ? { url: open.url } : {}),
            formed: open.since,
            ended: at,
            outcome,
            ...(stopped ? { stopped } : {}),
            members: [
              ...open.members.map(({ taskId, title }) => ({ taskId, title })),
              ...(outcome === "closed" ? sentBackFrom(record, open) : []),
            ],
            holds: open.holds ?? 0,
          },
        ];
  const finished = [...kept, ...ended];
  return finished.length ? { finished } : {};
}

/**
 * The changes sent back from `open` that are no longer its members, in the order they were sent
 * back: a closed batch keeps naming them, since withdrawing them emptied its members first.
 */
function sentBackFrom(record: BatchRecord, open: OpenBatch): FinishedBatch["members"] {
  if (open.number === undefined) return [];
  const members: FinishedBatch["members"] = [];
  for (const sent of record.sentBack ?? []) {
    if (sent.number !== open.number || sent.title === undefined) continue;
    if (open.members.some((member) => member.taskId === sent.taskId)) continue;
    if (members.some((member) => member.taskId === sent.taskId)) continue;
    members.push({ taskId: sent.taskId, title: sent.title });
  }
  return members;
}

/** The batches of `finished` that ended within `FINISHED_BATCH_KEPT_MS` of `now`. */
export function finishedWithin(finished: readonly FinishedBatch[], now: number): FinishedBatch[] {
  return finished.filter((batch) => now - batch.ended < FINISHED_BATCH_KEPT_MS);
}

/**
 * A left-out change's clash with a change ahead that ended; `rebuilt` when
 * its crewmate was told to rebuild it on the batch that merged, and that
 * rebuild stands (`rebuildStands`); `mainTold` when this version was already
 * told to bring it up to date with the default branch (`mainTold`), its one
 * rebuild instruction, so no second wake asks the same.
 */
export type EndedClash = {
  taskId: string;
  head: string;
  ahead: string;
  how: "merged" | "left";
  rebuilt?: true;
  mainTold?: true;
};

/**
 * The left-out changes whose clash with a change ahead ended: that change
 * merged with its batch (`merged`), or it is in neither the open batch nor
 * the line any more (`left`). A merged clash is now one with the default
 * branch, so the entry keeps its place under that reason and its crewmate
 * brings the branch up to date (`conflict`, the combine's words for it); a
 * clash that left drops the entry, so the change's kept approval puts the
 * same version back in line.
 */
export function clashesEnded(
  record: BatchRecord,
  conflict: string,
  defer: (entry: BatchRecord["leftOut"][number]) => boolean = () => false,
): {
  record: BatchRecord;
  ended: EndedClash[];
} {
  const ended: EndedClash[] = [];
  const leftOut = record.leftOut.flatMap((entry) => {
    const ahead = entry.ahead;
    if (!ahead) return [entry];
    if (record.receipts.some((receipt) => receipt.taskId === ahead)) {
      ended.push({
        taskId: entry.taskId,
        head: entry.head,
        ahead,
        how: "merged",
        ...(rebuildStands(record, entry) ? { rebuilt: true as const } : {}),
        ...(mainTold(record, entry) ? { mainTold: true as const } : {}),
      });
      const { ahead: _ahead, ...rest } = entry;
      return [{ ...rest, reason: conflict }];
    }
    const waits =
      record.open?.members.some((member) => member.taskId === ahead) ||
      record.line.some((change) => change.taskId === ahead);
    if (waits || defer(entry)) return [entry];
    if (entry.recovery) return [entry];
    ended.push({ taskId: entry.taskId, head: entry.head, ahead, how: "left" });
    return [];
  });
  return ended.length ? { record: { ...record, leftOut }, ended } : { record, ended };
}

/**
 * The record after a change that clashes with the open batch, left out of
 * it, waiting in line or tried while its own checks still run, had its
 * crewmate told to rebuild it on the batch's version (docs/forge.md, "A change rebuilt on an open batch"). `fresh` is
 * true only when the crewmate has not heard it for this version of the
 * change and the same changes in the batch, so it hears once; a left-out
 * entry at that version names the version it was told. The same record
 * with no open batch to rebuild on.
 */
export function toldRebuild(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
  at: number,
  replaceUnavailable = false,
): { record: BatchRecord; fresh: boolean; told?: BatchRebuild } {
  const open = record.open;
  if (!open || open.members.length === 0 || mainTold(record, change))
    return { record, fresh: false };
  const members = carriedBy(open);
  const earlier = record.rebuilds?.find((entry) => entry.taskId === change.taskId);
  const same =
    !replaceUnavailable &&
    ((earlier?.head === change.head && !earlier.retired && sameBatch(earlier, open)) ||
      practiceCovers(record, change));
  const told: BatchRebuild =
    same && earlier
      ? earlier
      : retold(earlier, {
          taskId: change.taskId,
          head: change.head,
          on: open.head,
          branch: open.branch,
          members,
          at,
        });
  const rebuild = { head: told.on, branch: told.branch };
  return {
    record: {
      ...record,
      rebuilds: [
        ...(record.rebuilds ?? []).filter((entry) => entry.taskId !== change.taskId),
        told,
      ],
      leftOut: record.leftOut.map((entry) =>
        entry.taskId === change.taskId && entry.head === change.head
          ? { ...entry, rebuild }
          : entry,
      ),
    },
    fresh: !same,
    told,
  };
}

/**
 * Whether the crewmate of `change` was already told to rebuild it on the
 * open batch as that batch stands now, so a pass need not try it again.
 */
export function rebuildTold(record: BatchRecord, change: Pick<BatchChange, "taskId" | "head">) {
  const open = record.open;
  const earlier = record.rebuilds?.find((entry) => entry.taskId === change.taskId);
  return (
    (!!open && earlier?.head === change.head && !earlier.retired && sameBatch(earlier, open)) ||
    practiceCovers(record, change) ||
    mainTold(record, change)
  );
}

/**
 * Whether a tell names the open batch as it stands now: its branch, carrying
 * the same changes at the same versions. A batch combined again on that
 * branch without one of them is a batch the tell no longer applies to.
 */
export function sameBatch(told: BatchRebuild, open: OpenBatch): boolean {
  return (
    told.branch === open.branch && JSON.stringify(told.members) === JSON.stringify(carriedBy(open))
  );
}

/**
 * Why a version in line whose rebuild stands waits in no batch, and the
 * version it waits to be rebuilt on (`rebuildStands`): its merge and the
 * Batches panel read it as left out. Undefined for any other version.
 */
export function standingRebuild(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "head">,
): { reason: string; rebuild: { head: string; branch: string } } | undefined {
  const told = record.rebuilds?.find((entry) => entry.taskId === change.taskId);
  if (!told || !rebuildStands(record, change)) return undefined;
  return {
    reason: LEFT_OUT_WORDS.batchMerged(told.on),
    rebuild: { head: told.on, branch: told.branch },
  };
}

function instructedVersions(
  record: BatchRecord,
  taskId: string,
  include: (entry: Pick<BatchRebuild, "members">) => boolean = () => true,
): string[] {
  const told = record.rebuilds?.find((entry) => entry.taskId === taskId);
  return (told ? [told, ...(told.earlier ?? [])] : []).filter(include).map((entry) => entry.on);
}

function recordedRebuildVersions(
  record: BatchRecord,
  taskId: string,
  include?: (entry: Pick<BatchRebuild, "members">) => boolean,
): string[] {
  const versions = instructedVersions(record, taskId, include);
  if (record.open?.members.length && !record.open.hold) versions.push(record.open.head);
  return [...new Set(versions)];
}

/** Only an instructed rebuild carrying other tasks can exclude their unmerged files from this offer. */
export function offeredRebuildBases(record: BatchRecord, taskId: string): string[] {
  return instructedVersions(
    record,
    taskId,
    ({ members }) => members.length > 0 && members.every((member) => member.taskId !== taskId),
  );
}

/**
 * The versions a pass offers a waiting change as the one it was rebuilt on; the combine reads
 * every other version the record names (`recordedVersions`, `./branchVersions`). A tell with no
 * carried changes is an instruction to update from default, not a batch mark.
 */
export function rebuildVersions(record: BatchRecord, taskId: string): string[] {
  return recordedRebuildVersions(record, taskId, (entry) => entry.members.length > 0);
}

/**
 * Every batch or practice version the record says `taskId`'s change may
 * have been rebuilt on, whatever its version now: each version its
 * crewmate was told to rebuild on, every version the open batch's branch
 * carried while it stayed open (`openBatchVersions`), a version in line or
 * in the open batch marked rebuilt on one (`onBatch`), and the held version
 * a fix was built on. Only versions that carry other changes and none of
 * its own, whichever of these names one (`versionsCarryingOwn`): a version
 * carrying an earlier version of the change would hide that change's own
 * files when its difference is read from it. A version of a batch that has
 * ended is among them only where a tell or a mark names it
 * (`endedBuiltOnVersions` answers the others).
 */
export function builtOnVersions(record: BatchRecord, taskId: string): string[] {
  const entries = [...record.line, ...(record.open?.members ?? [])].filter(
    (entry) => entry.taskId === taskId,
  );
  const carryingIt = versionsCarryingOwn(record, taskId);
  return [
    ...new Set([
      ...carriedVersions(record, taskId)
        .filter((version) => version.members.length > 0)
        .map((version) => version.head),
      ...entries.flatMap((entry) => (entry.onBatch ? [entry.onBatch.head] : [])),
      ...entries.flatMap((entry) => (entry.heldBase ? [entry.heldBase] : [])),
    ]),
  ].filter((head) => !carryingIt.has(head));
}

/**
 * The other changes under `on`, a batch or practice version, that must go in
 * by themselves for an approval of `taskId`'s change to move there, or
 * undefined when the record names no such version for it or cannot say what
 * that version carried. None must on a version the app itself named to its
 * crewmate, to rebuild on or to build a held batch's fix on. On any other,
 * every other change that version carried must, at the version it had there.
 * The combine brings none of their work back with this change
 * (`readFrom`, `./versionsUnder`): it takes the change's own difference, or
 * leaves the change out. An approval still stays off work nobody approves, as
 * one that has left the batch or a fix not approved yet in an early run.
 */
export function batchBaseCarries(
  record: BatchRecord,
  taskId: string,
  on: string,
): BatchRebuild["members"] | undefined {
  const own = [...record.line, ...(record.open?.members ?? [])].filter(
    (entry) => entry.taskId === taskId,
  );
  const fixes = record.repairSet?.fixes.filter((fix) => fix.taskId === taskId) ?? [];
  const carriedFrom = [
    ...instructedVersions(record, taskId, ({ members }) => members.length > 0),
    ...[...own.map((entry) => entry.heldBase), ...fixes.map((fix) => fix.base)],
    ...(fixes.length ? heldVersions(record) : []),
  ];
  if (carriedFrom.includes(on)) return [];
  const members = [
    ...recordedVersions(record),
    ...own.flatMap((entry) => (entry.onBatch ? [entry.onBatch] : [])),
  ].find(({ head }) => head === on)?.members;
  // A version recorded with no changes is one whose work nobody can name, never one with none.
  return members?.length ? members.filter((member) => member.taskId !== taskId) : undefined;
}

/** The pending or already verified batch boundaries for the count at an offered version. */
export function changeLineBatchBases(
  record: BatchRecord,
  taskId: string,
  head: string | undefined,
): string[] {
  const kept = [...record.line, ...(record.open?.members ?? [])].find(
    (change) => change.taskId === taskId && change.head === head,
  );
  const fix = declarationOf(record, { taskId, head: head ?? "" });
  if (fix || kept?.heldBase) {
    const held =
      kept?.heldBase ??
      (fix ? record.repairSet?.fixes.find((f) => f.taskId === fix)?.base : undefined);
    return held ? [held] : heldVersions(record);
  }
  if (kept?.onBatch) return [kept.onBatch.head];
  return recordedRebuildVersions(record, taskId);
}

/**
 * Every recorded batch or practice version a version of `taskId` may be
 * built on, for its change reading (`readChangeReading`): the versions its
 * crewmate was told to rebuild on, the open batch's, and each boundary
 * `changeLineBatchBases` gives its versions in line and its declared fix.
 * The reading takes the nearest one each version builds on, so one list
 * serves the reviewed version and every later one.
 */
export function readingBatchBases(record: BatchRecord, taskId: string): string[] {
  const heads = [...record.line, ...(record.open?.members ?? [])]
    .filter((change) => change.taskId === taskId)
    .map((change) => change.head);
  // A declared fix reads from the held version it is carried from, whatever its head.
  const declaredFix = record.repairSet?.fixes.find((f) => f.taskId === taskId);
  const fix = declaredFix ? (declaredFix.boundCommit ?? "") : undefined;
  return [
    ...new Set([
      ...recordedRebuildVersions(record, taskId),
      ...[...heads, ...(fix === undefined ? [] : [fix])].flatMap((head) =>
        changeLineBatchBases(record, taskId, head),
      ),
    ]),
  ];
}

/**
 * The batch version a repair declared as its new base, as the line carries
 * it (`BatchChange.onBatch`): one its crewmate was told to rebuild on or the
 * open batch's branch carried, with every change it carried, in commit order.
 * The change's own earlier version stays among them, since the combine reads
 * that version's files from there (`ownWork`, `./ownEarlier`). Undefined for
 * any other version, and for one that carried no other change.
 */
export function builtOnBatch(
  record: BatchRecord,
  taskId: string,
  on: string,
): BatchChange["onBatch"] | undefined {
  const told = record.rebuilds?.find((entry) => entry.taskId === taskId);
  const members =
    openBatchVersions(record).find((version) => version.head === on)?.members ??
    (told?.on === on ? told.members : told?.earlier?.find((entry) => entry.on === on)?.members);
  return members?.some((entry) => entry.taskId !== taskId) ? { head: on, members } : undefined;
}

/**
 * The record with each mark an earlier build saved (`BatchChange.onBatch`)
 * without a change its version carried made again, while the record still
 * names them all: the combine leaves a change out when its version holds a
 * commit its mark does not name (`ownWork`). A change the open batch already
 * carries whose mark named no earlier version of its own went in without that
 * version's files, so the batch is combined again.
 */
export function remarked(record: BatchRecord): BatchRecord {
  const again = <Entry extends BatchChange>(entry: Entry): Entry => {
    const mark = entry.onBatch;
    if (!mark) return entry;
    const onBatch = builtOnBatch(record, entry.taskId, mark.head);
    return onBatch && onBatch.members.length > mark.members.length ? { ...entry, onBatch } : entry;
  };
  const line = record.line.map(again);
  const open = record.open;
  const carried = open?.members ?? [];
  const members = carried.map(again);
  const was = [...record.line, ...carried];
  if ([...line, ...members].every((entry, at) => entry === was[at])) return record;
  const namingOwn = (entries: readonly BatchChange[]) =>
    entries.filter(({ taskId, onBatch }) =>
      onBatch?.members.some((change) => change.taskId === taskId),
    ).length;
  const lost = namingOwn(members) > namingOwn(carried);
  return {
    ...record,
    line,
    ...(open ? { open: { ...open, members, ...(lost ? { stale: true as const } : {}) } } : {}),
  };
}

/**
 * Whether `taskId`'s change reaches `carried` through a batch now: its
 * crewmate's current tell, still standing, names a batch version that
 * carries `carried` at its version, or its version waiting in line or in the
 * open batch is marked as rebuilt on one (`onBatch`, read from git's history
 * by `BatchRebuilds.markRebuilt`). The part under it is then reached through
 * that batch, never by replaying onto that part's own version
 * (docs/task-graph.md, "Following the part under it"). An earlier tell, one
 * whose batch is no longer open, or one for a version the line has replaced
 * reaches nothing.
 */
export function rebuiltOnCarrier(
  record: BatchRecord,
  taskId: string,
  carried: { taskId: string; head: string },
): boolean {
  const entries = [...record.line, ...(record.open?.members ?? [])].filter(
    (entry) => entry.taskId === taskId,
  );
  const told = record.rebuilds?.find((entry) => entry.taskId === taskId);
  const current =
    told &&
    !told.retired &&
    entries.every((entry) => entry.head === told.head) &&
    (told.practice
      ? practiceTold(
          record,
          told,
          record.line.map(({ taskId, head }) => ({ taskId, head })),
        )
      : !!record.open && sameBatch(told, record.open));
  return [
    ...(current ? [told.members] : []),
    ...entries.map((entry) => entry.onBatch?.members ?? []),
  ].some((members) => carries(members, carried));
}

function carries(
  members: BatchRebuild["members"],
  carried: { taskId: string; head: string },
): boolean {
  return members.some((member) => member.taskId === carried.taskId && member.head === carried.head);
}

/**
 * The batch versions `taskId`'s change may be rebuilt on that carry
 * `carried` at its version: each version its crewmate was told to rebuild
 * on, and the open batch's. A version rebuilt on one of them is built on
 * `carried` as the batch carries it (INF-6854).
 */
export function versionsCarrying(
  record: BatchRecord,
  taskId: string,
  carried: { taskId: string; head: string },
): string[] {
  const told = record.rebuilds?.find((entry) => entry.taskId === taskId);
  const versions = [
    ...(told ? [{ on: told.on, members: told.members }, ...(told.earlier ?? [])] : []),
    ...(record.open ? [{ on: record.open.head, members: carriedBy(record.open) }] : []),
  ];
  return versions
    .filter((version) => carries(version.members, carried))
    .map((version) => version.on);
}

/**
 * Drop what only closed tasks still hold: a merged receipt once read, a
 * left-out note, a send-back, a declared fix, and the repair of the open
 * batch (`OpenBatch.repair`). A held batch that waited
 * for a repair whose task closed stays held with no owner of the wait
 * (`repairSet.awaits` empty), until another repair's fix is approved or Try again.
 * A merged receipt a live task's rebuild instruction or rebuilt version still
 * names stays: it is how that instruction reads as standing once the batch
 * ahead merged (`practiceStands`), so dropping it would tell the crewmate
 * again while it rebuilds.
 */
export function pruned(record: BatchRecord, live: (taskId: string) => boolean): BatchRecord {
  const rebuilds = record.rebuilds?.filter((entry) => live(entry.taskId));
  const named = new Set(
    [
      ...(rebuilds ?? []).flatMap((told) => [
        ...told.members,
        ...(told.earlier ?? []).flatMap((entry) => entry.members),
      ]),
      ...[...record.line, ...(record.open?.members ?? [])]
        .filter((entry) => live(entry.taskId))
        .flatMap((entry) => entry.onBatch?.members ?? []),
    ].map((member) => `${member.taskId}:${member.head}`),
  );
  const receipts = record.receipts.filter(
    (entry) => live(entry.taskId) || named.has(`${entry.taskId}:${entry.head}`),
  );
  const leftOut = record.leftOut.filter((entry) => live(entry.taskId));
  const sentBack = record.sentBack?.filter((entry) => live(entry.taskId));
  const open = record.open;
  const rs = record.repairSet;
  const fixes = rs?.fixes.filter(
    (fix) => live(fix.taskId) || (Boolean(open?.hold) && Boolean(fix.trial)),
  );
  const orphaned = Boolean(rs?.awaits) && !live(rs?.awaits as string);
  const unrepaired = open?.repair !== undefined && !live(open.repair);
  if (
    receipts.length === record.receipts.length &&
    leftOut.length === record.leftOut.length &&
    sentBack?.length === record.sentBack?.length &&
    rebuilds?.length === record.rebuilds?.length &&
    fixes?.length === rs?.fixes.length &&
    !orphaned &&
    !unrepaired
  )
    return record;
  const { sentBack: _sentBack, rebuilds: _rebuilds, repairSet: _oldRs, ...rest } = record;
  let kept = open;
  if (kept && unrepaired) {
    const { repair: _repair, ...without } = kept;
    kept = without;
  }
  let nextRs = rs;
  if (nextRs) {
    const keptFixes = fixes ?? [];
    const awaits = orphaned ? "" : nextRs.awaits;
    if (keptFixes.length === 0 && !kept?.hold && !nextRs.passed && awaits === undefined) {
      nextRs = undefined;
    } else {
      nextRs = {
        ...nextRs,
        fixes: keptFixes,
        ...(awaits !== undefined ? { awaits } : {}),
      };
    }
  }
  return {
    ...rest,
    receipts,
    leftOut,
    ...(sentBack?.length ? { sentBack } : {}),
    ...(rebuilds?.length ? { rebuilds } : {}),
    ...(nextRs ? { repairSet: nextRs } : {}),
    ...(kept && kept !== open ? { open: kept } : {}),
  };
}
