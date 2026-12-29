import {
  type BatchChange,
  type BatchRecord,
  type BatchTrial,
  type OpenBatch,
  repairTrialOf,
} from "@shared/batches";
import { checkSnapshotSummary, isRedCheckState } from "@shared/checkSnapshot";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import type { Forge, ForgeChange, ForgeCheck, ForgeChecks, ForgePull } from "../forge";
import { awaitingWorkflows } from "../forge/awaitedWorkflows";
import { gitFailure } from "../workspace/git";
import type { BatchesOptions } from "./batches";
import { batchVersionIn, combine as combineChanges, pushBatch } from "./combine";
import { batchCombineInput } from "./combineInput";
import { sameCommitWords } from "./commitWords";
import {
  asChange,
  declarationOf,
  declarationsOf,
  hasMemberRefusal,
  otherFixWaits,
  promoted,
  refusedOf,
  restoresHeldVersion,
  sameHeldChecks,
  setFixRefusal,
  setMemberRefusal,
  setTrial,
  trialBlock,
  trialStands,
  withBases,
  withoutTrial,
} from "./line";
import { batchRunsNoChecks } from "./noChecks";
import { heldChecks } from "./redChecks";
import type { RecordTrialBlock } from "./repairSet";
import { stackReady } from "./stackPractice";
import { BATCH_WORDS } from "./words";

/**
 * A held batch's early run with its declared fix (docs/forge.md, "A held
 * batch"; `repairSet.fixes[].trial`): once the fix's story is confirmed on its own
 * branch, the batch's own checks run at the held version plus the fix, so
 * a passing run merges at the fix's approval as it is, with no run after it.
 * `Batches` owns the record and its passes; these are the steps it hands over.
 */
export type TrialOwner = {
  options: BatchesOptions;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  recombine: (repo: RepoView, record: BatchRecord, join: "none" | "fixes") => Promise<BatchRecord>;
  follow: (repo: RepoView, record: BatchRecord) => Promise<BatchRecord>;
  pushedHead: (forge: Forge, branch: string) => Promise<string | undefined>;
  read: (repoId: string, head: string, items: readonly ForgeCheck[], checks: ForgeChecks) => void;
  label: (repo: RepoView, open: OpenBatch) => string;
  atBatchAddress: (repo: RepoView, open: OpenBatch) => boolean;
  stillAt: (repo: RepoView) => boolean;
  /** A generated commit on `head` written again and pushed: undefined for none, null once moved away. */
  generated: (
    repo: RepoView,
    branch: string,
    head: string,
    pushed: string,
  ) => Promise<string | null | undefined>;
  /** Give the pull request the run's words: `open` at the run's commit, with its members. */
  describe: (repo: RepoView, open: OpenBatch, forge: Forge) => Promise<void>;
  /** The early run each fix last had not started, by project and task (`trialKey`). */
  notStarted: Map<string, TrialNotStarted>;
};

/** An early run that did not start: the fix's version, the held version it was tried on, and why. */
export type TrialNotStarted = {
  version: string;
  held: string;
  /** What its crewmate heard; absent where nobody was told, as nothing was tried. */
  reason?: string;
  /** The app failed rather than the versions, so each pass tries it again. */
  retry?: true;
};

const trialKey = (repoId: string, taskId: string) => `${repoId}\n${taskId}`;

/** The fix's story as confirmed on its own branch, at its version. */
export type ConfirmedFix = Pick<
  BatchChange,
  "taskId" | "branch" | "head" | "title" | "squashSubject" | "body"
>;

/**
 * Why a fix's confirmed version starts no early run now, worded by `BATCH_WORDS.trialBlocked`,
 * or `stands`: the run it would start is already the batch's.
 */
export type TrialBlock =
  | RecordTrialBlock
  | "undeclared"
  | "awaits-another"
  | "another-approved"
  | "carried"
  | "in-line"
  | "stands";

type TrialStart = {
  repo: RepoView;
  record: BatchRecord;
  open: OpenBatch;
  hold: NonNullable<OpenBatch["hold"]>;
  rs: BatchRecord["repairSet"];
  repair: string;
  currentTrial: BatchTrial | undefined;
};

/**
 * Whether `fix` would start or restart an early run on `repoId`, or what stops it: the one rule
 * that the start, the pass that owes one and every answer about it read, so none can drift.
 */
export function trialStartTarget(
  owner: TrialOwner,
  repoId: string,
  fix: ConfirmedFix,
): TrialStart | TrialBlock {
  const { options } = owner;
  const repo = options.repos.get(repoId);
  const record = owner.record(repoId);
  const open = record.open;
  const hold = open?.hold;
  const rs = record.repairSet;
  if (!repo || !open || !hold || !owner.atBatchAddress(repo, open)) return "not-held";
  const blocked = trialBlock(record);
  if (blocked) return blocked;
  const repair = declarationOf(record, fix);
  if (!repair || !options.live(fix.taskId)) return "undeclared";
  if (rs?.awaits && !declarationsOf(record, fix).includes(rs.awaits)) return "awaits-another";
  // A held change's own task may be its repair, and its confirmed story still names the version
  // that failed, or was sent back, until it confirms the repair.
  if (
    open.members.some((member) => member.head === fix.head) ||
    record.sentBack?.some((sent) => sent.number === open.number && sent.head === fix.head)
  )
    return "carried";
  const currentTrial = repairTrialOf(record);
  const earlier = currentTrial?.members.at(-1);
  if (
    currentTrial?.task === fix.taskId &&
    currentTrial.version === fix.head &&
    earlier &&
    sameCommitWords(earlier, fix)
  )
    return "stands";
  // Approved already at this version: it joins the held changes as without a run.
  if (record.line.some((entry) => entry.taskId === fix.taskId && entry.head === fix.head))
    return "in-line";
  if (otherFixWaits(record, fix)) return "another-approved";
  return { repo, record, open, hold, rs, repair, currentTrial };
}

/**
 * Why `fix`'s confirmed version starts no early run, in the words its crewmate reads, or
 * undefined where one starts or runs: what blocks it now, or what the last try at this version
 * and the held one found.
 */
function noTrialWords(owner: TrialOwner, repoId: string, fix: ConfirmedFix): string | undefined {
  const target = trialStartTarget(owner, repoId, fix);
  if (target === "stands") return undefined;
  if (typeof target === "string") return BATCH_WORDS.trialBlocked[target];
  const last = owner.notStarted.get(trialKey(repoId, fix.taskId));
  return last?.version === fix.head && last.held === target.hold.head && !last.retry
    ? last.reason
    : undefined;
}

/** What a story confirmed at a version does to a held batch's early run, as `open_change` says it. */
export type ConfirmedRun = {
  /** The passed run it restarts though the files are the same. */
  replacedPassedTrial?: { head: string; cause: "words" | "version"; version: string };
  /** Why no run starts with the version. */
  noRun?: string;
};

/**
 * What confirming `fix`'s story starts, read before it does. `noRun` goes to a task that declared
 * a fix or is recorded as the batch's repair; any other change owes nobody that answer.
 */
export function confirmedRun(
  owner: TrialOwner,
  repoId: string,
  fix: ConfirmedFix,
  sameFiles?: (first: string, second: string) => boolean,
): ConfirmedRun {
  const start = trialStartTarget(owner, repoId, fix);
  const record = owner.record(repoId);
  const asked =
    declarationsOf(record, fix).length > 0 ||
    (start === "undeclared" && record.open?.repair === fix.taskId);
  const noRun = asked ? noTrialWords(owner, repoId, fix) : undefined;
  const trial = typeof start === "string" ? undefined : start.currentTrial;
  const replaces =
    trial?.passed &&
    !trial.failed &&
    trial.task === fix.taskId &&
    trialStands(record) &&
    (trial.version === fix.head || Boolean(sameFiles?.(trial.version, fix.head)));
  return {
    ...(replaces
      ? {
          replacedPassedTrial: {
            head: trial.head,
            cause: trial.version === fix.head ? "words" : "version",
            version: trial.version,
          },
        }
      : {}),
    ...(noRun ? { noRun } : {}),
  };
}

/** The confirmed version a held batch runs its checks with, or, with `noRun`, why it does not. */
export type DeclaredRun = { version: string; noRun?: string };

/**
 * What a held batch does with `taskId`'s declared fix as it stands. Undefined while no story is
 * confirmed at the commit the task declared, so that is still its crewmate's step, and once that
 * version is approved in line, so it joins the held changes instead.
 */
export function declaredRun(
  owner: TrialOwner,
  repoId: string,
  taskId: string,
): DeclaredRun | undefined {
  const repo = owner.options.repos.get(repoId);
  const declared = owner.record(repoId).repairSet?.fixes.find((fix) => fix.taskId === taskId);
  const fix = repo && declared && owner.options.confirmedFix?.(repo, taskId);
  if (!fix || (declared.boundCommit ?? fix.head) !== fix.head) return undefined;
  if (trialStartTarget(owner, repoId, fix) === "in-line") return undefined;
  const noRun =
    declared.refusal?.head === fix.head
      ? declared.refusal.reason
      : noTrialWords(owner, repoId, fix);
  return { version: fix.head, ...(noRun ? { noRun } : {}) };
}

/**
 * Start the early run a held batch owes a declared fix, whichever came last: the fix's story,
 * its declaration or the hold itself. Confirming a story starts one at once (`Batches.revise`),
 * and nothing else asks for it, so each pass calls here for a story confirmed before its
 * declaration was recorded, a batch held again, a start that failed and an app that closed
 * before the start ran.
 *
 * The awaited fix goes alone, else the newest declared first, and none while a run stands.
 * `taskId` names a fix declared just now, which takes the place of another fix's run as its
 * story confirmed just now does. A version that could not be the run is not tried again until
 * its story is confirmed again or the batch holds at another version.
 */
export async function startDeclaredTrial(
  owner: TrialOwner,
  repoId: string,
  taskId?: string,
): Promise<void> {
  const repo = owner.options.repos.get(repoId);
  const record = owner.record(repoId);
  const held = record.open?.hold?.head;
  if (!repo || !held || (taskId === undefined && repairTrialOf(record))) return;
  for (const declared of (record.repairSet?.fixes ?? []).toReversed()) {
    if (taskId !== undefined && declared.taskId !== taskId) continue;
    const fix = owner.options.confirmedFix?.(repo, declared.taskId);
    if (!fix || declared.refusal?.head === fix.head) continue;
    if (typeof trialStartTarget(owner, repoId, fix) === "string") continue;
    const key = trialKey(repoId, fix.taskId);
    const last = owner.notStarted.get(key);
    if (last?.version === fix.head && last.held === held && !last.retry) continue;
    // Declared at another commit than its story's: only a version built on the held one is this
    // hold's fix, and any other is earlier work whose crewmate still has the fix to confirm.
    if (declared.boundCommit !== undefined && declared.boundCommit !== fix.head) {
      const on = await heldVersionUnder(owner.options, repo, fix, held);
      if (on === undefined) owner.notStarted.set(key, { version: fix.head, held });
      if (!on) continue;
    }
    await startTrial(owner, repoId, fix);
    if (repairTrialOf(owner.record(repoId))) return;
  }
}

/** The held version when the fix's branch builds on it; null when it cannot be read now. */
async function heldVersionUnder(
  options: BatchesOptions,
  repo: RepoView,
  fix: ConfirmedFix,
  held: string,
): Promise<string | undefined | null> {
  try {
    return await (options.builtOnVersion ?? batchVersionIn)({
      repoDir: repo.path,
      ...(repo.origin ? { remote: repo.origin } : {}),
      defaultBranch: await resolvedWorkBranch(repo.workingBranch, () =>
        options.forgeFor(repo).defaultBranch(),
      ),
      branch: fix.branch,
      head: fix.head,
      versions: [held],
    });
  } catch {
    return null;
  }
}

/**
 * Start the early run for a fix whose story is confirmed: the batch is held for its
 * checks at its version, no rerun is declared passed there, the version carries a declared
 * fix (after a send-back beside a fix, the awaited one) and is not approved yet. The held
 * members, less any sent back, and the fix's own difference from the newest held version are
 * combined, pushed to the batch's branch and pull request, and kept as the run; the line does
 * not join. Anything else starts nothing and pushes nothing: the batch goes on as without it.
 * A combine that leaves a change out records a refusal; one that leaves nothing out yet cannot
 * be the run tells the fix's task why, once for each version and reason, and a start that fails
 * tells it once for each version and held version, since each pass tries that again.
 */
export async function startTrial(
  owner: TrialOwner,
  repoId: string,
  fix: ConfirmedFix,
): Promise<void> {
  const target = trialStartTarget(owner, repoId, fix);
  if (typeof target === "string") return;
  try {
    await runTrial(owner, repoId, fix, target);
  } catch (caught) {
    const failure = gitFailure(caught);
    console.warn(`[batches] ${repoId}: ${failure}`);
    notStarted(owner, target, fix, BATCH_WORDS.trialFailedToStart(failure), true);
  }
}

/** Keep why the early run did not start, and tell the fix's crewmate and the batch's repair once. */
function notStarted(
  owner: TrialOwner,
  { repo, open, hold }: TrialStart,
  fix: ConfirmedFix,
  reason: string,
  retry = false,
): void {
  const key = trialKey(repo.id, fix.taskId);
  const last = owner.notStarted.get(key);
  const heard =
    last?.version === fix.head &&
    (retry ? last.retry && last.held === hold.head : last.reason === reason);
  owner.notStarted.set(key, {
    version: fix.head,
    held: hold.head,
    reason,
    ...(retry ? { retry } : {}),
  });
  if (heard) return;
  const { options } = owner;
  // A push cut short may have landed, so a failed start's line cannot say nothing was pushed.
  if (!retry)
    options.taskNote(fix.taskId, BATCH_WORDS.trialNotStartedTask(owner.label(repo, open), reason));
  options.trialNotStarted?.({
    repo,
    open,
    taskId: fix.taskId,
    head: fix.head,
    reason,
    ...(retry ? { retry } : {}),
  });
}

async function runTrial(
  owner: TrialOwner,
  repoId: string,
  fix: ConfirmedFix,
  target: TrialStart,
): Promise<void> {
  const { options } = owner;
  const { repo, record, open, hold, rs, repair, currentTrial } = target;
  const forge = options.forgeFor(repo);
  const at = options.now();
  const heldBase = rs?.fixes.find((f) => f.taskId === repair)?.base;
  const sentBack = new Set(rs?.sentBack ?? []);
  const changes: BatchChange[] = [
    ...open.members.filter((m) => !sentBack.has(m.taskId)).map(asChange),
    { ...fix, at, ...(heldBase ? { heldBase } : {}) },
  ];
  // Its branch now holds the next version, so a combine would leave the held one out as moved
  // and refuse a fix nothing is wrong with.
  const replaced = changes.slice(0, -1).find((change) => change.taskId === fix.taskId);
  if (replaced)
    return notStarted(owner, target, fix, BATCH_WORDS.trialReplaces(hold.head, replaced.head));
  const result = await (options.combine ?? combineChanges)({
    ...(await batchCombineInput(options, repo, record)),
    changes,
    fixTasks: new Set([fix.taskId]),
    at,
    excludeHeads: [open.head, ...(currentTrial ? [currentTrial.head] : [])],
  });
  // Only every held member, plus the fix carried as its own difference from the version that
  // held: a run of anything else would answer for content the batch will not merge. Record
  // the refusal instead of returning silently (INF-5323).
  const joined = result.members.at(-1);
  if (result.leftOut.length > 0) {
    const based = withBases(record, result);
    let next = based;
    const heard: Parameters<NonNullable<BatchesOptions["repairRefused"]>>[0][] = [];
    for (const { change, reason } of refusedOf(
      result.leftOut,
      open.members,
      new Set([fix.taskId]),
    )) {
      const { taskId, head } = change;
      const refusal = { head, reason, at, cause: "combine" as const };
      const isFix = taskId === fix.taskId;
      const refused = isFix
        ? setFixRefusal(next, repair, refusal)
        : setMemberRefusal(next, taskId, refusal);
      next = refused.record;
      if (refused.fresh)
        heard.push({
          repo,
          open,
          kind: isFix ? "fix" : "member",
          taskId,
          head,
          reason,
          cause: "combine",
          trial: true,
        });
    }
    if (next !== record) owner.save(repoId, next);
    for (const each of heard) options.repairRefused?.(each);
    if (heard.length) options.settle(heard.map((each) => each.taskId));
    return;
  }
  const waiting = result.waiting ?? [];
  const notCarried = waiting.length
    ? BATCH_WORDS.trialWaiting(waiting.map((change) => change.title))
    : result.members.length !== changes.length || joined?.taskId !== fix.taskId
      ? BATCH_WORDS.trialNotCarried(hold.head)
      : joined.heldBase === hold.head
        ? undefined
        : joined.heldBase
          ? BATCH_WORDS.trialEarlierHeld(joined.heldBase, hold.head)
          : BATCH_WORDS.trialOffHeld(hold.head);
  if (notCarried) return notStarted(owner, target, fix, notCarried);
  const expected = (await owner.pushedHead(forge, open.branch)) ?? currentTrial?.head ?? open.head;
  const ready = await stackReady(options, repo, result.members);
  if (!owner.stillAt(repo)) return;
  if (!ready) return notStarted(owner, target, fix, BATCH_WORDS.trialStackMoved, true);
  await (options.push ?? pushBatch)({
    repoDir: repo.path,
    branch: open.branch,
    ...(repo.origin ? { remote: repo.origin } : {}),
    head: result.head,
    expected,
  });
  if (!owner.stillAt(repo)) return;
  const trial: BatchTrial = {
    task: fix.taskId,
    version: fix.head,
    head: result.head,
    base: result.base,
    members: result.members,
    at,
    pushed: options.now(),
  };
  owner.save(repoId, setTrial(withBases(record, result), repair, trial));
  owner.notStarted.delete(trialKey(repoId, fix.taskId));
  const label = owner.label(repo, open);
  options.note(BATCH_WORDS.trial(repo.name, label));
  options.taskNote(fix.taskId, BATCH_WORDS.trialTask(label));
}

/**
 * Follow the open batch's early run with its fix, from the host's reading of its pull
 * request and of the checks at the run's commit. Answers the record when the run decided
 * this pass, or undefined once the run no longer answers the batch: it is dropped, and the
 * batch goes on as without one.
 *
 * - The fix approved at the run's version with the run passed: the run's commit becomes the
 *   batch's version and merges as it is, after the same last look as any batch.
 * - Approved at the run's version and words while the run still runs: the batch waits for it.
 * - Approved at another version or with another commit message, with the pull request behind or
 *   conflicting, or another fix approved: the run is dropped and the held changes combine
 *   with the approved fixes alone, as without a run; the line forms the next batch.
 * - Failed: the hold stays at its version, approved or not, and the fix's crewmate and the
 *   batch's repair hear it once; an approval meanwhile goes in line, so Try again takes it.
 *   Checks that then read otherwise end the failure, as they end a held version's hold.
 * - The project's checks added a generated commit on the run: it is written again and stands
 *   as the run's commit, as on any batch.
 * - The fix's task closed: the batch stays held, as without a run.
 *
 * A run dropped while the branch is still at its commit puts the held version back on it,
 * so the batch goes on held where it was, unless a combine follows (`restoresHeldVersion`):
 * a member left or was reworded, or a send-back made the batch wait for its fix. That
 * combine pushes over the run's commit, and the held version pushed before it would only
 * run checks it already failed.
 */
export async function followTrial(
  owner: TrialOwner,
  repo: RepoView,
  record: BatchRecord,
  forge: Forge,
  pull: ForgePull,
): Promise<BatchRecord | undefined> {
  const { options } = owner;
  const open = record.open as OpenBatch;
  const trial = repairTrialOf(record) as BatchTrial;
  const repair = declarationOf(record, { taskId: trial.task, head: trial.version }) ?? trial.task;
  const drop = async (pushed?: string) => {
    const at = pushed ?? (await owner.pushedHead(forge, open.branch));
    if (at === trial.head && restoresHeldVersion(record) && owner.stillAt(repo))
      await (options.push ?? pushBatch)({
        repoDir: repo.path,
        branch: open.branch,
        ...(repo.origin ? { remote: repo.origin } : {}),
        head: open.head,
        expected: at,
      });
    owner.save(repo.id, withoutTrial(owner.record(repo.id)));
    return undefined;
  };
  // A member left or was reworded, the hold ended, or a rerun was declared passed.
  if (!trialStands(record)) return drop();
  if (pull.headSha !== trial.head) {
    const pushed = await owner.pushedHead(forge, open.branch);
    // A pull request can trail its branch for a moment after a push.
    if (pushed === trial.head) return record;
    if (pushed && trial.generated === undefined) {
      const written = await owner.generated(repo, open.branch, trial.head, pushed);
      if (written === null) return record;
      if (written) {
        const taken = { ...trial, head: written, generated: written, pushed: options.now() };
        const { failed: _failed, passed: _passed, ...run } = taken;
        return owner.save(repo.id, {
          ...setTrial(record, repair, run),
          regenerated: options.now(),
        });
      }
    }
    return drop(pushed);
  }
  const approved = record.line.find(
    (entry) => entry.taskId === trial.task && entry.head === trial.version,
  );
  if (otherFixWaits(record, { taskId: trial.task, head: trial.version }))
    return owner.recombine(repo, owner.save(repo.id, withoutTrial(record)), "fixes");
  const readChecks = async () => {
    const change: ForgeChange = {
      number: pull.number,
      url: open.url ?? null,
      branch: open.branch,
      headSha: trial.head,
      title: pull.title ?? "",
    };
    const checks = await forge.checks(change);
    const answered =
      record.repairSet?.passed?.head === trial.head ? record.repairSet.passed.checks : [];
    // The same wait for the project's batch workflows as the batch's own reading's.
    const items = awaitingWorkflows(
      checks.items.map((item) =>
        isRedCheckState(item.state) && answered.includes(item.name)
          ? { ...item, state: "success" as const }
          : item,
      ),
      record.workflows,
      trial.pushed ?? trial.at,
      options.now(),
    );
    owner.read(repo.id, trial.head, items, checks);
    return { checks, items };
  };
  // A run whose fix's task closed still has its checks read, so the panel's "a check still
  // runs" ends with them and a restart's unread checks end at this pass.
  if (!options.live(trial.task)) {
    await readChecks();
    return record;
  }
  if (!declarationsOf(record, { taskId: trial.task, head: trial.version }).length) return drop();
  const fix = trial.members.at(-1);
  await owner.describe(repo, { ...open, head: trial.head, members: trial.members }, forge);
  const { checks, items } = await readChecks();
  const summary = checkSnapshotSummary({
    headSha: trial.head,
    items,
    ...(checks.complete !== undefined ? { complete: checks.complete } : {}),
    ...(checks.problem ? { problem: checks.problem } : {}),
    // The same rule as the batch's own reading (`Batches.follow`).
    absenceDeclared: batchRunsNoChecks({
      hostHasChecks: forge.hasChecks,
      projectRecord: options.repos.get(repo.id)?.noChecks !== undefined,
      pushed: trial.pushed ?? trial.at,
      now: options.now(),
    }),
  });
  if (summary.overall === "red") {
    // An early run is no hold: what its project skipped is read by nothing.
    const { checks: failed, skipped: _skipped, ...found } = heldChecks(items, checks);
    const inLine = approvedFixInLine(options, repo, record);
    const current = inLine === record ? record : owner.save(repo.id, inLine);
    const { passed: _passed, failed: before, notRun, firstFailed, ...run } = trial;
    const kept = before && {
      checks: before,
      ...(notRun ? { notRun } : {}),
      ...(firstFailed !== undefined ? { firstFailed } : {}),
    };
    if (!trial.passed && kept && sameHeldChecks(kept, { checks: failed, ...found })) return current;
    const saved = owner.save(repo.id, setTrial(current, repair, { ...run, failed, ...found }));
    if (!trial.failed) {
      options.note(
        BATCH_WORDS.trialFailed(repo.name, owner.label(repo, open), { checks: failed, ...found }),
      );
      options.trialFailed?.({
        repo,
        open: saved.open as OpenBatch,
        trial: { ...run, failed, ...found },
      });
      if (approved) options.settle([trial.task]);
    }
    return saved;
  }
  // A reading where no check ran passes only where the rule above counts it as no checks.
  const green = summary.overall === "green" || summary.overall === "none";
  if (trial.failed || Boolean(trial.passed) !== green) {
    const {
      failed: _failed,
      notRun: _notRun,
      firstFailed: _first,
      passed: _passed,
      ...run
    } = trial;
    record = owner.save(repo.id, setTrial(record, repair, green ? { ...run, passed: true } : run));
  }
  if (!approved) return record;
  // Never promote or recombine while a held member's approval ended (promoting would
  // strip the hold and member refusals, letting the merge's last look drop the member).
  if (hasMemberRefusal(record, "approval")) return record;
  // The approved words are the commit's: new commit words since the run combine again, as
  // does a run the host reads behind or conflicting with the default branch. Approved as it
  // runs, the batch waits for the run, since combining again would check the same content.
  if (
    fix &&
    sameCommitWords(approved, fix) &&
    pull.readiness !== "behind" &&
    pull.readiness !== "conflict"
  ) {
    if (green) return owner.follow(repo, owner.save(repo.id, promoted(record, approved)));
    if (summary.overall === "pending") return record;
  }
  return owner.recombine(repo, owner.save(repo.id, withoutTrial(record)), "fixes");
}

/**
 * The record with the early run's fix in line once its approval stands at the run's version.
 * Approved at a failed run's version, the fix reads failed, so its merge never puts it in line
 * (`standing`): the run's follow and a by-hand answer put it there, so Try again or a send-back
 * takes it with the held changes, as an approved fix without a run.
 */
export function approvedFixInLine(
  options: Pick<BatchesOptions, "approved" | "now">,
  repo: RepoView,
  record: BatchRecord,
): BatchRecord {
  const trial = repairTrialOf(record);
  const fix = trial?.members.at(-1);
  if (!trial || fix?.taskId !== trial.task) return record;
  if (record.line.some((entry) => entry.taskId === trial.task && entry.head === trial.version))
    return record;
  if (options.approved(trial.task, trial.version, repo) !== true) return record;
  const { commit: _commit, fix: _fix, generatedKept: _kept, ...change } = fix;
  const now = options.now();
  return { ...record, line: [...record.line, { ...change, at: now, admitted: now }] };
}

/**
 * The record once the batch's pull request merged where the project lives at its early run's
 * commit, as a person may merge it by hand: that commit carried the fix, so the fix is the
 * batch's last member and gets its receipt. Undefined for any other commit.
 */
export function mergedAtTrial(record: BatchRecord, merged: string): BatchRecord | undefined {
  const trial = repairTrialOf(record);
  const fix = trial?.members.at(-1);
  if (!trial || !fix || trial.head !== merged) return undefined;
  const { commit: _commit, fix: _fix, generatedKept: _kept, ...change } = fix;
  return promoted(
    record,
    record.line.find((entry) => entry.taskId === trial.task && entry.head === trial.version) ??
      change,
  );
}
