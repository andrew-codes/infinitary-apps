/**
 * Held-batch answers and stop-rule refusals (`docs/forge.md`, "A held batch"):
 * declaring or withdrawing a fix, filing a repair, declaring a rerun passed,
 * answering a hold with Try again or send-back, and recording stop-rule
 * refusals when a held batch cannot carry an approved fix or held member.
 */
import {
  type BatchAnswer,
  type BatchAsks,
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  type BatchSendBack,
  mergeWait,
  type OpenBatch,
  repairTrialOf,
} from "@shared/batches";
import type { Said } from "@shared/i18n/said";
import type { RepoView } from "@shared/repos";
import type { Forge } from "../forge";
import { repairFiled, repairSettled } from "./asks";
import type { BatchesOptions } from "./batches";
import type { Combined, pushBatch } from "./combine";
import {
  approvalRefused,
  clearMemberRefusal,
  declarationOf,
  declared,
  hold,
  type LinePlace,
  placeOf,
  refusedOf,
  repaired,
  restoresHeldVersion,
  sendBack,
  sentBackOf,
  setFixRefusal,
  setMemberRefusal,
  withBases,
  withdraw,
  withdrawnFix,
} from "./line";
import { BATCH_WORDS } from "./words";

/** Why a repair's declaration that the held version's failed checks passed was refused. */
export type BatchPassedRefusal =
  | "not-held"
  | "other-version"
  | "not-checks"
  | "sent-back"
  | "no-failed-checks"
  /** The fix it withdraws in the same answer is not declared on the held batch. */
  | "no-fix";

/** What `heldAnswers` needs from `Batches`: its serial queue, store and host actions. */
export interface HeldAnswersOwner {
  repo: (repoId: string) => RepoView | undefined;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  recordAsks: (repoId: string, asks: BatchAsks) => void;
  /**
   * A crewmate's write and turn at the record (`BatchTurns`, kind `crew`): asked inside a
   * crewmate's request, each rejects unrun, with words saying nothing was recorded, once it
   * waited too long for its turn or the home gave up on the request. `taskId` is the task it
   * may put in the record, if any (`BatchTurns.take`).
   */
  write: (
    repoId: string,
    taskId: string | undefined,
    change: (record: BatchRecord) => BatchRecord,
  ) => Promise<boolean>;
  serial: <T>(repoId: string, taskId: string | undefined, run: () => Promise<T>) => Promise<T>;
  pass: (repoId: string) => Promise<void>;
  forgeFor: (repo: RepoView) => Forge;
  now: () => number;
  stillAt: (repo: RepoView) => boolean;
  atBatchAddress: (repo: RepoView, open: OpenBatch) => boolean;
  pushedHead: (forge: Forge, branch: string) => Promise<string | undefined>;
  push: typeof pushBatch;
  label: (repo: RepoView, open: OpenBatch) => string;
  approvedFixInLine: (repo: RepoView, record: BatchRecord) => BatchRecord;
  follow: (repo: RepoView, record: BatchRecord) => Promise<BatchRecord>;
  replaceWaited: (repo: RepoView, record: BatchRecord) => Promise<string | Said | undefined>;
  recombine: (
    repo: RepoView,
    record: BatchRecord,
    join: "none" | "fixes" | "line" | "retry",
  ) => Promise<BatchRecord>;
  clashesEnded: (repoId: string) => void;
  note: (fact: Said) => void;
  taskNote: (taskId: string, line: string | Said) => void;
  sentBack: (change: BatchMember, sent: BatchSendBack, earlier: BatchSendBack[]) => void;
  settle: (taskIds: string[]) => void;
  /** A task as the batch's words name it (`memberName`). */
  name: (record: BatchRecord, taskId: string) => string;
  repairRefused?: BatchesOptions["repairRefused"];
}

/**
 * A repair recorded while a held member's approval-ended refusal stands hears that refusal once,
 * as the repair recorded before it did when the refusal was recorded (`reconcileCurrentApprovals`).
 * The member's own crewmate already heard it, so only the new repair is told.
 */
function tellLaterRepair(
  owner: HeldAnswersOwner,
  repoId: string,
  before: BatchRecord,
  after: BatchRecord,
): void {
  if (after.open?.repair !== before.open?.repair) tellRepair(owner, repoId, after);
}

/** `until` is when a repair was filed: it heard each refusal recorded since as that one was recorded. */
function tellRepair(
  owner: HeldAnswersOwner,
  repoId: string,
  record: BatchRecord,
  until = Number.POSITIVE_INFINITY,
): void {
  const open = record.open;
  const repair = open?.repair;
  const repo = owner.repo(repoId);
  if (!repo || !open?.hold || !repair) return;
  for (const member of approvalRefused(record)) {
    if (!member.refusal || member.refusal.at > until || member.taskId === repair) continue;
    owner.repairRefused?.({
      repo,
      open,
      kind: "member",
      taskId: member.taskId,
      head: member.refusal.head,
      reason: member.refusal.reason,
      cause: "approval",
      repairOnly: true,
    });
  }
}

export async function declareFixAnswer(
  owner: HeldAnswersOwner,
  repoId: string,
  taskId: string,
  at?: string,
  held?: string,
): Promise<string | undefined> {
  let refused: string | undefined;
  let told: { before: BatchRecord; after: BatchRecord } | undefined;
  const wrote = await owner.write(repoId, taskId, (record) => {
    const hold = record.open?.hold;
    // i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
    if (!hold) refused = "No batch of this project is held, so there is nothing to fix.";
    else if (held && hold.head !== held) refused = BATCH_WORDS.ended;
    if (refused) return record;
    // The task that declared the fix is the hold's repair (`OpenBatch.repair`).
    const after = repaired(declared(record, taskId, at), taskId);
    told = { before: record, after };
    return after;
  });
  if (wrote && told) tellLaterRepair(owner, repoId, told.before, told.after);
  if (!refused) void owner.pass(repoId);
  return refused;
}

/** Refusal when `batch.fix` false names a task with no declared fix on the held batch. */
// i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
export const NO_DECLARED_FIX_REFUSAL =
  "This task has no declared fix on the held batch to withdraw.";

/**
 * Remove `taskId`'s fix declaration from `record` and, when `restore` and the batch goes on
 * held as it was (`restoresHeldVersion`), put the held version back on the batch branch if
 * its early run sat there (shared by `withdrawFixAnswer`, `declarePassedAnswer` and
 * `answerHeldBatch`).
 */
async function applyFixWithdrawal(
  owner: HeldAnswersOwner,
  repo: RepoView | undefined,
  record: BatchRecord,
  taskId: string,
  restore: boolean,
): Promise<{ record: BatchRecord; refused?: undefined } | { refused: string }> {
  const { record: next, removed, droppedTrial } = withdrawnFix(record, taskId);
  if (!removed) return { refused: NO_DECLARED_FIX_REFUSAL };
  const open = record.open;
  if (
    restore &&
    restoresHeldVersion(next) &&
    droppedTrial &&
    repo &&
    open &&
    owner.atBatchAddress(repo, open)
  ) {
    const forge = owner.forgeFor(repo);
    const headAt = await owner.pushedHead(forge, open.branch);
    if (headAt === droppedTrial.head && owner.stillAt(repo)) {
      await owner.push({
        repoDir: repo.path,
        branch: open.branch,
        ...(repo.origin ? { remote: repo.origin } : {}),
        head: open.head,
        expected: headAt,
      });
    }
  }
  return { record: next };
}

/**
 * Withdraw a repair's own fix declaration (`batch.fix` false). If its early run
 * still sits on the batch's branch and the batch goes on held as it was, puts the
 * held version back there. Refused in words when this task has no declared fix on
 * the held batch.
 */
export async function withdrawFixAnswer(
  owner: HeldAnswersOwner,
  repoId: string,
  taskId: string,
): Promise<string | undefined> {
  let refused: string | undefined;
  await owner.serial(repoId, taskId, async () => {
    const repo = owner.repo(repoId);
    const record = owner.record(repoId);
    const done = await applyFixWithdrawal(owner, repo, record, taskId, true);
    if (done.refused !== undefined) {
      refused = done.refused;
      return;
    }
    owner.save(repoId, done.record);
    owner.settle([taskId]);
  });
  if (!refused) void owner.pass(repoId);
  return refused;
}

/**
 * File `taskId` as the held batch's repair, saved before this answers and beside the record
 * (`BatchAsks.repair`): a turn at the record can run for minutes, and a filing that waited for
 * one in memory went with the app when it closed. Refused in words when no batch is held.
 */
export function fileRepair(
  owner: HeldAnswersOwner,
  repoId: string,
  taskId: string,
): string | undefined {
  const { open } = owner.record(repoId);
  if (!open?.hold) return BATCH_WORDS.noRepairHeld;
  if (open.repair !== taskId)
    owner.recordAsks(
      repoId,
      repairFiled(owner.repo(repoId)?.batchAsks, { taskId, branch: open.branch, at: owner.now() }),
    );
  return undefined;
}

/**
 * Put a filed repair in the record, first thing in every turn at it, so whatever the turn does
 * next, such as another task's declaration, comes after the filing. One whose batch ended goes.
 */
export function settleRepair(owner: HeldAnswersOwner, repoId: string): void {
  const filed = owner.repo(repoId)?.batchAsks?.repair;
  if (!filed) return;
  const record = owner.record(repoId);
  const stands = record.open?.branch === filed.branch;
  // Before the filing goes: an app that closes between the two settles it again.
  if (stands) owner.save(repoId, record);
  const asks = owner.repo(repoId)?.batchAsks;
  if (asks) owner.recordAsks(repoId, repairSettled(asks));
  if (stands) tellRepair(owner, repoId, record, filed.at);
}

export async function declarePassedAnswer(
  owner: HeldAnswersOwner,
  repoId: string,
  head: string,
  fix?: string | { withdraw: string },
  by?: string,
  at?: string,
): Promise<BatchPassedRefusal | undefined> {
  const declareFix = typeof fix === "string" ? fix : undefined;
  const withdrawFix = typeof fix === "object" ? fix.withdraw : undefined;
  let refused: BatchPassedRefusal | undefined;
  const passedOn = (record: BatchRecord): BatchRecord => {
    const open = record.open;
    const rs = record.repairSet;
    const trial = repairTrialOf(record);
    const isHeld = open?.hold?.head === head && open.head === head;
    const isTrial = Boolean(trial && trial.head === head && open?.hold?.head === open?.head);
    if (!open?.hold || open.unconfirmed?.result) refused = "not-held";
    else if (!isHeld && !isTrial) refused = "other-version";
    else if (open.hold.reason !== "checks") refused = "not-checks";
    else if (isHeld && rs?.awaits !== undefined) refused = "sent-back";
    if (refused || !open?.hold) return record;
    const currentChecks = isTrial ? (trial?.failed ?? []) : open.hold.checks;
    if (currentChecks.length === 0) {
      refused = "no-failed-checks";
      return record;
    }
    // Union with checks already credited at this exact commit so a second pass after a later
    // failure keeps earlier credited checks answered instead of dropping them.
    const prior = rs?.passed?.head === head ? rs.passed.checks : [];
    const checks = [...new Set([...prior, ...currentChecks])];
    const nextRs = {
      ...(rs ?? {
        held: [open.hold.head],
        members: open.members.map(({ taskId, head: h }) => ({ taskId, head: h })),
        sentBack: [],
        fixes: [],
      }),
      passed: { head, checks },
    };
    const passed = { ...record, repairSet: nextRs };
    const next = by ? repaired(passed, by) : passed;
    return declareFix ? declared(next, declareFix, at) : next;
  };
  // The withdrawal goes in the same turn, so no pass starts between the two and a slow pass
  // cannot leave it waiting until it is dropped.
  await owner.serial(repoId, declareFix ?? withdrawFix, async () => {
    const before = owner.record(repoId);
    const next = passedOn(before);
    if (refused) return;
    if (!withdrawFix) {
      tellLaterRepair(owner, repoId, before, owner.save(repoId, next));
      return;
    }
    const done = await applyFixWithdrawal(owner, owner.repo(repoId), next, withdrawFix, true);
    if (done.refused !== undefined) {
      refused = "no-fix";
      return;
    }
    tellLaterRepair(owner, repoId, before, owner.save(repoId, done.record));
    owner.settle([withdrawFix]);
  });
  if (!refused) void owner.pass(repoId);
  return refused;
}

/** An answer's refusal as its owner words it: English words, or a fact worded where it is shown. */
export async function answerHeldBatch(
  owner: HeldAnswersOwner,
  repoId: string,
  answer: BatchAnswer,
  fix?: string | { withdraw: string },
  by?: string,
  at?: string,
): Promise<string | Said | undefined> {
  const declareFix = typeof fix === "string" ? fix : undefined;
  const withdrawFix = typeof fix === "object" ? fix.withdraw : undefined;
  const task = declareFix ?? withdrawFix;
  const refused = await owner.serial(repoId, task, async (): Promise<string | Said | undefined> => {
    const repo = owner.repo(repoId);
    let record = owner.record(repoId);
    const open = record.open;
    if (open?.unconfirmed?.result) return BATCH_WORDS.ended;
    // A merge the host still reads as running takes Try again alone (`mergeWait`).
    const waiting = answer.action === "try-again" && mergeWait(open)?.head === answer.head;
    if (!repo || !open || (!waiting && open.hold?.head !== answer.head)) return BATCH_WORDS.ended;
    if (!owner.atBatchAddress(repo, open)) return BATCH_WORDS.ended;
    const inLine = owner.approvedFixInLine(repo, record);
    if (inLine !== record) record = owner.save(repoId, inLine);
    const label = owner.label(repo, open);
    if (answer.action === "try-again") {
      if (waiting) {
        // The pass's own reading first: a merge that finished or was queued meanwhile is
        // followed as it is, and the first merge is never sent again. One the host says
        // failed meanwhile holds the batch at this version, so Try again goes on below
        // as on any hold, on the same pull request.
        record = await owner.follow(repo, record);
        const now = record.open;
        if (now?.unconfirmed?.result) return BATCH_WORDS.ended;
        // The reading itself moved a batch whose changes left or changed (`settleUnconfirmed`).
        if (now && now.branch !== open.branch) return undefined;
        if (now && mergeWait(now)?.head === answer.head) {
          const refusal = await owner.replaceWaited(repo, record);
          if (refusal) return refusal;
          owner.clashesEnded(repoId);
          // The new pull request's own line on the feed says what happened; the retried
          // line would say the closed one's checks run again.
          return undefined;
        }
        if (now?.hold?.head !== answer.head) return BATCH_WORDS.ended;
      }
      const afterRetry = await owner.recombine(repo, record, "retry");
      owner.clashesEnded(repoId);
      // The approval-ended stop pushes nothing on Try again too, so the answer says why and what
      // passes rather than reading as done (docs/principles.md, "A refusal carries what passes").
      const ended = approvalRefused(afterRetry);
      if (afterRetry.open?.hold && ended.length > 0)
        return BATCH_WORDS.retryApprovalEnded(
          label,
          ended.map((member) => owner.name(afterRetry, member.taskId)),
          afterRetry.open.head,
        );
      if (!afterRetry.open?.hold) owner.note(BATCH_WORDS.retried(repo.name, label));
      return undefined;
    }
    const missing = answer.changes.find(
      (change) => !open.members.some((member) => member.taskId === change.taskId),
    );
    if (missing) return BATCH_WORDS.notMember(missing.taskId);
    // One send-back per change: a change named twice, by its key and its id or by a repeated
    // row, would count one removal as two.
    const twice = answer.changes.find(
      (change, index) =>
        answer.changes.findIndex((each) => each.taskId === change.taskId) !== index,
    );
    if (twice) return BATCH_WORDS.namedTwice(twice.taskId);
    // Validate and withdraw `batch.fix` false atomically only once hold, membership and
    // duplicate checks all passed, so a refused send-back changes nothing.
    let next = by ? repaired(record, by) : record;
    if (withdrawFix) {
      // The send-back's own combine pushes over the early run's commit, so the held version,
      // which would only fail again, never goes back on the branch first.
      const done = await applyFixWithdrawal(owner, repo, next, withdrawFix, false);
      if (done.refused !== undefined) return done.refused;
      next = done.record;
    }
    const sent: { member: BatchMember; entry: BatchSendBack; earlier: BatchSendBack[] }[] = [];
    for (const change of answer.changes) {
      const member = open.members.find((entry) => entry.taskId === change.taskId) as BatchMember;
      const earlier = sentBackOf(next, change.taskId);
      const done = sendBack(next, change.taskId, member, change.reason, owner.now());
      next = done.record;
      sent.push({ member, entry: done.sent, earlier });
    }
    // Held for the fix: the next pass combines once it is approved (`follow`).
    const saved = owner.save(
      repoId,
      declareFix
        ? (() => {
            const withFix = declared(next, declareFix, at);
            return withFix.repairSet
              ? { ...withFix, repairSet: { ...withFix.repairSet, awaits: declareFix } }
              : withFix;
          })()
        : next,
    );
    tellLaterRepair(owner, repoId, record, saved);
    for (const { member, entry, earlier } of sent) {
      owner.note(BATCH_WORDS.sentBack(repo.name, member.title, entry.reason));
      owner.taskNote(member.taskId, BATCH_WORDS.sentBackTask(entry.reason));
      owner.sentBack(member, entry, earlier);
    }
    // Each kept approval reads its version sent back, as a failed batch of one's does.
    owner.settle([
      ...sent.map(({ member }) => member.taskId),
      ...(withdrawFix ? [withdrawFix] : []),
    ]);
    if (declareFix) return undefined;
    await owner.recombine(repo, next, "fixes");
    owner.clashesEnded(repoId);
    return undefined;
  });
  if (!refused && declareFix) void owner.pass(repoId);
  return refused;
}

/**
 * Stop rule (INF-5323): a combine of a batch that is or was held that cannot
 * carry a declared fix, or a combine of a held batch (`includeMembers`) that
 * cannot carry a held member, pushes nothing, keeps the batch held at its
 * version, records the refusal of the changes at fault (`refusedOf`) in
 * `repairSet` and wakes each one's crewmate and the repair once. Returns the
 * saved record when the combine stopped, or `undefined` to push.
 */
export function recordHeldRefusals(
  owner: HeldAnswersOwner,
  repo: RepoView,
  open: OpenBatch,
  result: Combined,
  fixTasks: ReadonlySet<string>,
  at: number,
  includeMembers = true,
): BatchRecord | undefined {
  // A released batch goes on without a held change it cannot carry, but never without its fix.
  if (!includeMembers && !result.leftOut.some(({ change }) => fixTasks.has(change.taskId)))
    return undefined;
  const refusedLeft = refusedOf(result.leftOut, open.members, fixTasks);
  if (refusedLeft.length === 0) return undefined;
  let stopped = withBases(owner.record(repo.id), result);
  // If the stop fires after a previous combine released the hold (e.g. a moved default
  // branch), hold the batch at its version with the refusal detail so Settings and batch checks
  // say a change could not be carried (not that checks failed) and answers work.
  if (!stopped.open?.hold) {
    const first = refusedLeft[0] as Combined["leftOut"][number];
    stopped = hold(stopped, {
      at,
      head: open.head,
      reason: "checks",
      checks: [],
      detail: first.reason,
    }).record;
  }
  const heldOpen = stopped.open ?? open;
  const toSettle: string[] = [];
  for (const left of refusedLeft) {
    const isFix = fixTasks.has(left.change.taskId);
    if (isFix) {
      const repair = declarationOf(stopped, left.change) ?? left.change.taskId;
      const fixBase =
        stopped.repairSet?.fixes.find((f) => f.taskId === repair)?.base ?? left.change.heldBase;
      const res = setFixRefusal(stopped, repair, {
        head: left.change.head,
        reason: left.reason,
        at,
        cause: "combine",
      });
      stopped = res.record;
      if (res.fresh) {
        owner.repairRefused?.({
          repo,
          open: heldOpen,
          kind: "fix",
          taskId: left.change.taskId,
          head: left.change.head,
          reason: left.reason,
          cause: "combine",
          ...(fixBase ? { base: fixBase } : {}),
        });
        toSettle.push(left.change.taskId);
      }
    } else {
      const res = setMemberRefusal(stopped, left.change.taskId, {
        head: left.change.head,
        reason: left.reason,
        at,
        cause: "combine",
      });
      stopped = res.record;
      if (res.fresh) {
        owner.repairRefused?.({
          repo,
          open: heldOpen,
          kind: "member",
          taskId: left.change.taskId,
          head: left.change.head,
          reason: left.reason,
          cause: "combine",
        });
        toSettle.push(left.change.taskId);
      }
    }
  }
  const saved = owner.save(repo.id, stopped);
  if (toSettle.length) owner.settle(toSettle);
  return saved;
}

/** `read`, which reads many changes' approvals, as one reading of them (`BatchesOptions.readApprovals`). */
export function readingApprovals<T>(
  options: Pick<BatchesOptions, "readApprovals">,
  read: () => T,
): T {
  return options.readApprovals ? options.readApprovals(read) : read();
}

/**
 * Check every waiting and open-batch change against its current approval:
 * checks-held members whose approval ended stay held with an `"approval"`
 * refusal instead of triggering a silent push dropping them (INF-5323), while a
 * stale line entry for a checks-held member at another version leaves only the
 * line, and a still-approved member clears only an `"approval"` refusal.
 */
export function reconcileCurrentApprovals(
  owner: Pick<HeldAnswersOwner, "now" | "taskNote" | "settle" | "repairRefused"> & {
    approved: BatchesOptions["approved"];
    leftLine?: (left: LinePlace) => void;
    addressMoved: (change: BatchChange, reason: string) => void;
  },
  repo: RepoView,
  record: BatchRecord,
): BatchRecord {
  let next = record;
  const heldOpen = record.open?.hold?.reason === "checks" ? record.open : undefined;
  const toSettle: string[] = [];
  for (const entry of [...record.line, ...(record.open?.members ?? [])]) {
    const approved = owner.approved(entry.taskId, entry.head, repo);
    if (approved === "checking") continue;
    const isHeldMember =
      heldOpen?.members.some((m) => m.taskId === entry.taskId && m.head === entry.head) &&
      !next.repairSet?.sentBack.includes(entry.taskId);
    if (approved === true) {
      // Clear only an approval-ended refusal here; a combine refusal stays until a combine or answer ends it.
      if (isHeldMember) next = clearMemberRefusal(next, entry.taskId, "approval");
      continue;
    }
    // Stop rule (INF-5323): a checks-held batch's member whose approval ended while held does not
    // trigger a silent push dropping it. Keep the batch held, record the refusal and wake once.
    if (isHeldMember && approved === false && heldOpen) {
      // i18n-exempt: batch refusal reason shared with host check, crewmate wake, and Settings hold-box detail (like host refusal detail)
      const reason = "its approval ended while the batch was held";
      const refused = setMemberRefusal(next, entry.taskId, {
        head: entry.head,
        reason,
        at: owner.now(),
        cause: "approval",
      });
      next = refused.record;
      if (refused.fresh) {
        owner.repairRefused?.({
          repo,
          open: heldOpen,
          kind: "member",
          taskId: entry.taskId,
          head: entry.head,
          reason,
          cause: "approval",
        });
        toSettle.push(entry.taskId);
      }
      continue;
    }
    // A stale waiting line entry for a task that also stands as a held member at another version
    // leaves the line alone without withdrawing the held member from the held batch.
    if (
      !isHeldMember &&
      approved === false &&
      heldOpen?.members.some((m) => m.taskId === entry.taskId && m.head !== entry.head)
    ) {
      next = {
        ...next,
        line: next.line.filter(
          (item) => !(item.taskId === entry.taskId && item.head === entry.head),
        ),
      };
      continue;
    }
    const left = placeOf(next, entry.taskId);
    next = withdraw(next, entry.taskId);
    if (left && approved === false) owner.leftLine?.(left);
    if (approved === "former-address") {
      // i18n-exempt: batch send-back reason shared with host check and crewmate wake
      const reason =
        "its approval belongs to the project's former address; confirm the change at the approved address and request fresh approval";
      owner.taskNote(entry.taskId, BATCH_WORDS.sentBackTask(reason));
      owner.addressMoved(entry, reason);
    }
  }
  if (toSettle.length) owner.settle(toSettle);
  return next;
}
