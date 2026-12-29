import { currentCheckStatus } from "@shared/checkSnapshot";
import { CONTRIBUTION_MERGE_REFUSAL } from "@shared/contributions";
import { forgeOf, hasChangeRequests } from "@shared/forge";
import { overridePasses, softHoldWords } from "@shared/holds";
import { englishOf, type Said, said, saidPart, saidPartSchema } from "@shared/i18n/said";
import {
  isForkReview,
  type MergeReview,
  mergeRuleWords,
  type SkippedRule,
} from "@shared/mergeReview";
import { isMergeConflict, MERGE_HOLD_REFUSAL } from "@shared/plainProblem";
import {
  assertBranchStoryAddress,
  hostedPresentation,
  samePresentationDestination,
} from "@shared/presentationDestination";
import { type PullReview, reviewHolds, reviewWho } from "@shared/pullReview";
import { deliveryForRecord, opensPullRequest, type RepoView } from "@shared/repos";
import { branchWorkGoesInto, resolvedWorkBranch } from "@shared/workingBranch";
import { appTool, inSeatCommands } from "../axi/appToolWords";
import {
  BATCH_WAITING_WORDS,
  type Forge,
  ForgeBaseMoved,
  type ForgeChange,
  ForgeError,
  type ForgePull,
  type ForgeRuleset,
  isRedCheckState,
  isSignInForgeFailure,
  isTransientForgeFailure,
  messageWithoutPresentation,
  whichIs,
} from "../forge";
import { wayToSend } from "../forge/mergeWays";
import { failureWithBlock } from "../forge/projectBlocks";
import { type MergeSend, sendMerge } from "../forge/sendMerge";
import { currentChange, storyNumberOf } from "../storage/changeProjection";
import { mergeResult } from "../storage/mergeReceipt";
import type { QueueApprovalRemoval, TaskRecord } from "../storage/taskRecords";
import type { SettleRefusal } from "../tasks/taskGraph";
import { batchChange, stackedOn, tryEarly } from "./batchEntry";
import { batchPlaceAttempt, heldInLine } from "./batchPlaceAttempt";
import { branchCheckTarget } from "./branchCheckException";
import type { ChangeChecks } from "./changeChecks";
import {
  type ChangeContext,
  type ChangeDeliveryOptions,
  numberLabel,
  projectOf,
} from "./changeContext";
import { UNPUSHED_COMMITS_KEPT, unpushedCommits } from "./checkedOutHead";
import { draftMergeHoldWords, mergeHandoff } from "./draftHandoff";
import { candidateHead, standingAuthorization } from "./mergeAuthorization";
import { type MergedStory, mergedStoryOf } from "./mergedStory";
import {
  alreadyMerged,
  branchInProject,
  closedUnmerged,
  guardedSend,
  hostQueued,
  hostRemoved,
  otherMerged,
  otherMergedFacts,
  readDecided,
  readinessStop,
  readinessStops,
  sleep,
} from "./mergeHostState";
import { approvalOwner, mergeApprover } from "./mergeIssuerWords";
import {
  type GateHold,
  guidanceOutcome,
  type LastLookRefusal,
  type MergeBoundary,
  type MergeGuard,
  type MergeStop,
  type PrOutcome,
  reasonOf,
  withdrawnOutcome,
} from "./mergeOutcome";
import { approveOnce } from "./outsideApproval";
import {
  pinnedRequestRepo,
  publicationRepo,
  requestAtRepo,
  savedRequestAtRepo,
} from "./publicationRepo";
import { carryPassedReview, taskChangeReader } from "./reviewCarry";
import { sendForReview } from "./reviewDraftSend";
import { taskContributesUpstream } from "./workShape";

export {
  branchInProject,
  HOST_QUEUE_WAITING_WORDS,
  hostQueued,
  hostRemoved,
  mergedNote,
  mergedReceipt,
  otherMerged,
  otherMergedFacts,
  readDecided,
  readinessStop,
  readinessStops,
  sleep,
} from "./mergeHostState";
export type { MergeBoundary, MergeGuard, MergeStop, PrOutcome } from "./mergeOutcome";

/**
 * Backoff between put-in attempts retried for a transient host/network
 * failure, or for a refusal because the main branch moved while it merged.
 */
export const MERGE_RETRY_DELAYS_MS = [300, 900];

/**
 * The gaps between reads of a pull request while GitHub has not decided
 * whether it can merge (INF-457): after the captain's click on a pull
 * request the task did not open, and before a merge GitHub refused because
 * the main branch moved is sent again. GitHub answers `mergeable: null`
 * while a check it has just started works out a test merge, often just
 * after the default branch moved, and asks to be read again shortly. Half a
 * minute in all; still undecided after the last read, nothing is sent.
 */
export const UNDECIDED_REREAD_MS = [1_000, 2_000, 3_000, 5_000, 8_000, 11_000];

/**
 * A merge attempt with what decides whether it is tried again: `transient`
 * a hiccup, `dispatched` the version a request that went out sent,
 * `baseMoved` a refusal because the main branch moved while it merged, with
 * nothing else read that stops it. None of them leaves the merge.
 */
export type MergeAttempt = PrOutcome & {
  transient?: boolean;
  dispatched?: string;
  baseMoved?: boolean;
};

/**
 * An approval that ended, newer guidance that held it (`guidance`), or a
 * merge sent earlier whose outcome is unread (`outcome`), at its last check
 * before the merge request left: nothing was sent.
 */
export class MergeWithdrawn extends ForgeError {
  readonly refusal?: SettleRefusal;
  /** A hold that ends without a new version, so the merge waits on it rather than ending as withdrawn. */
  readonly held?: GateHold;
  constructor(
    why: LastLookRefusal,
    readonly stop: "withdrawn" | "guidance" | "outcome" = "withdrawn",
  ) {
    super("refused", typeof why === "string" ? why : why.text, true);
    if (typeof why !== "string") {
      if ("wait" in why) this.held = why;
      else this.refusal = why;
    }
    this.name = "MergeWithdrawn";
  }
}

/**
 * The approval's last checks before a merge, and the attempt it records
 * (`held`, `check`, then `onSent`), at the moment the request leaves: on a
 * host whose merge names no version they run inside the merge as the request
 * leaves, after every read before it, and the hook is returned for
 * `Forge.putIn`; elsewhere they run now. Newer guidance (`held`) or a check
 * that answers why stops the merge (`MergeWithdrawn`), and so does a merge
 * of the pull request sent earlier whose outcome is unread (`unresolved`). On a
 * host whose merge names no version only a kept approval's merge (`guard`) is
 * sent: its attempt record is what reads back a merge whose outcome is unknown.
 */
export function atDispatch(
  forge: Forge,
  guard: Pick<MergeGuard, "held" | "unresolved"> | undefined,
  check: () => LastLookRefusal | undefined,
  onSent: () => void,
): (() => void) | undefined {
  const run = () => {
    if (!guard && forge.mergeNamesNoVersion)
      // i18n-exempt: served to the first mate in the merge answer, stays English
      throw new MergeWithdrawn(
        `${forge.place} ${MERGE_HOLD_REFUSAL.namesNoVersion}, so the app sends it only under the captain's merge approval from the merge card, or the app's under autonomy, which reads back a merge whose outcome is unknown before sending again`,
      );
    const earlier = guard?.unresolved?.();
    if (earlier) throw new MergeWithdrawn(earlier, "outcome");
    const hold = guard?.held?.();
    if (hold) throw new MergeWithdrawn(hold, "guidance");
    const why = check();
    if (why) throw new MergeWithdrawn(why);
    onSent();
  };
  if (forge.mergeNamesNoVersion) return run;
  run();
  return undefined;
}

export const BATCH_MERGE_WORDS = {
  /** The feed line's reason beside `needsCard`. */
  needsCardSaid: saidPart("settleHoldBatchNeedsCard"),
  needsCard:
    "Cannot merge yet: this project merges approved changes together, as one batch pull request. A change joins the batch from its merge card at its current version: its crewmate puts the card up, and the captain's click on it, his own words recorded as passing asking first while it is up at that version, or the task's autonomy approves that version.",
} as const;

/** A merge's refusal on the saved story names the soft hold the captain's words pass (INF-1365). */
/** The merge's answer when the host reads its pull request as conflicting. */
function conflictStop(forge: Forge, checksText: string): PrOutcome {
  const { stop, plain, plainSaid } = readinessStops(forge.place ?? "GitHub").conflict;
  // i18n-exempt: tool text the first mate reads, never shown to a person
  return { ok: false, text: `Cannot merge yet - ${plain}. ${checksText}`, plain, plainSaid, stop };
}

/** Whether the recorded checks read passed once the host's conflict is set aside. */
function greenApartFromConflict(delivery: Parameters<typeof currentCheckStatus>[0]): boolean {
  if (!delivery?.checks) return false;
  const { conflict: _conflict, ...checks } = delivery.checks;
  return currentCheckStatus({ ...delivery, checks }) === "green";
}

function storyHeld(caught: unknown): never {
  const message = caught instanceof Error ? caught.message : String(caught);
  throw new Error(`${message} ${inSeatCommands(softHoldWords("story", "firstmate"))}`);
}

/**
 * The task's change merged, or closed, where the project lives: with this
 * person's batch where the project is batched, under the captain's kept
 * approval when the host runs it.
 */
export class ChangeMerge {
  private readonly options: ChangeDeliveryOptions;
  /** The story changes after a click already noted on their task's record. */
  private readonly storyNoted = new Set<string>();

  constructor(
    private readonly context: ChangeContext,
    private readonly checks: ChangeChecks,
  ) {
    this.options = context.options;
  }

  /**
   * Put the task's change in where the project lives. Re-check the complete
   * head check suite at the moment of the click, then ask the forge to put
   * in that exact change at that exact head: an explicit squash with the
   * authored commit text on GitHub, a fast-forward on a plain Git host.
   *
   * A network/host hiccup on either the recheck or the put-in itself is not
   * a verdict about the change - it is retried a couple of times with a
   * short backoff before giving up. So is a refusal because the main branch
   * moved while the host merged: each try after it reads the pull request
   * until the host has decided, and sends only where it says the change may
   * merge. A durable refusal (checks actually failed, a stale head, branch
   * protection, a conflict) is never retried here: it returns straight away
   * so the captain's own retry - after fixing whatever is wrong - is the one
   * that runs next.
   */
  async merge(taskId: string, guard?: MergeGuard, boundary?: MergeBoundary): Promise<PrOutcome> {
    const record = this.options.tasks.get(taskId);
    if (
      taskContributesUpstream(
        record,
        record?.repoId ? this.options.repos.get(record.repoId) : undefined,
      )
    )
      return {
        ok: false,
        text: CONTRIBUTION_MERGE_REFUSAL,
        plainSaid: saidPart("settleHoldContribution"),
      };
    let attempt: MergeAttempt = { ok: false, text: "" };
    let settle = false;
    let sent: string | undefined;
    for (let i = 0; i < MERGE_RETRY_DELAYS_MS.length + 1; i++) {
      attempt = await this.mergeOnce(taskId, guard, boundary, settle, sent);
      if (attempt.ok || !(attempt.transient || attempt.baseMoved)) break;
      settle ||= attempt.baseMoved === true;
      if (attempt.dispatched && attempt.transient) sent = attempt.dispatched;
      // A request that went out and whose answer never came may have merged:
      // read the pull request back before anything is sent again (FI3-304).
      if (guard && attempt.dispatched && attempt.transient) {
        const after = await this.readBack(taskId, guard, sent);
        if (after.merged) return after.merged;
        if (after.closed) return after.closed;
        if (after.open !== true || attempt.stop === "outcome") {
          return {
            ...stripAttempt(attempt),
            // A send whose host names no version may still go in: never "moved".
            stop: after.open === false && attempt.stop !== "outcome" ? "moved" : "outcome",
          };
        }
      }
      if (attempt.stop === "outcome") break;
      const delay = MERGE_RETRY_DELAYS_MS[i];
      if (delay === undefined) break;
      await sleep(delay);
    }
    const outcome = stripAttempt(attempt);
    if (guard && !outcome.ok && attempt.transient && !outcome.stop) {
      return { ...outcome, stop: attempt.dispatched ? "outcome" : "transient" };
    }
    return this.withSkip(taskId, guard, outcome, "current");
  }

  /**
   * One try. `settle` follows a refusal because the main branch moved: the
   * pull request is read until the host decides, and only a change it says
   * may merge is sent, the captain's own click included.
   */
  private async mergeOnce(
    taskId: string,
    guard?: MergeGuard,
    boundary?: MergeBoundary,
    settle = false,
    previousSend?: string,
  ): Promise<MergeAttempt> {
    const batched = await this.mergeInBatch(taskId, guard, boundary);
    if (batched) return batched;
    // A reviewed outside pull request its review put in the next batch reads its place there.
    const target = this.options.tasks.get(taskId)?.delivery?.checkTarget;
    if (target?.batch && isForkReview(target)) {
      if (!guard)
        return {
          ok: false,
          text: BATCH_MERGE_WORDS.needsCard,
          ...reasonOf(BATCH_MERGE_WORDS.needsCardSaid),
        };
      const placed = await this.outsidePlace(taskId, target, guard);
      if (placed) return placed;
    }
    // The change this re-check read, never an earlier one: a stale earlier
    // success must never survive a failed re-check.
    const status = await this.checks.run(taskId);
    const reading = this.checks.reading(taskId);
    const checked = status.checked;
    if (status.problem) {
      return {
        ok: false,
        text: `Cannot merge yet - the checks could not be read. ${status.text}`,
        problem: status.problem,
        ...(status.transient ? { transient: true } : {}),
        ...(status.signIn ? { signIn: status.signIn } : {}),
        ...(guard && status.signIn ? { stop: "sign-in" as const } : {}),
      };
    }
    // The pull request the task names was merged outside the app: nothing
    // is sent, and the merge is the one already made (FI3-213).
    const merged = status.merged;
    const previousAttempt = () => ({
      ...guardedSend(guard, previousSend),
      delivery: this.options.tasks.get(taskId)?.delivery,
    });
    if (reading?.overall === "merged" && merged)
      return alreadyMerged(merged.forge, merged.pull, guard?.head, previousAttempt());
    // The approval pins one pull request: no open one for the branch is
    // read back by its number, merged or closed, never taken as either.
    if (guard && reading?.overall === "no-pr") {
      const after = await this.readBack(taskId, guard, previousSend);
      if (after.merged) return after.merged;
      if (after.closed) return after.closed;
    }
    if (guard && checked) {
      if (checked.change.number !== guard.prNumber) {
        return {
          ok: false,
          text: `Cannot merge: the branch's open pull request is ${checked.forge.label(checked.change)}, not the ${guard.prNumber === undefined ? "pushed branch" : numberLabel(checked.forge, guard.prNumber)} ${mergeApprover(guard.issuer)} approved.`,
          ...reasonOf(saidPart("settleHoldOtherPull")),
          stop: "identity",
        };
      }
      if (checked.change.headSha !== guard.head) {
        return {
          ok: false,
          text: `Cannot merge yet: the pull request is at ${checked.change.headSha}, and ${approvalOwner(guard.issuer)} approval covers ${guard.head}. A repair of the approved change is declared with ${appTool("check_change")} conflictRepair.`,
          ...reasonOf(saidPart("settleHoldMoved")),
          stop: "moved",
        };
      }
    }
    // Every merge reads it, an unapproved one sent on the captain's words included.
    const unpushed =
      checked && (await this.unpushedPast(taskId, guard?.head ?? checked.change.headSha, guard));
    if (unpushed) return unpushed;
    // The host's own merge queue took this version: its place there is read
    // before any gate, since the checks and the branch's rules are the
    // queue's to hold now (docs/forge.md, "The host's merge queue").
    const handed =
      guard && checked ? await this.handedOver(checked.forge, checked.change, guard) : undefined;
    if (handed) return handed;
    const draftHold = () => {
      const d = this.options.tasks.get(taskId)?.delivery;
      const h = mergeHandoff(d);
      if (!h || checked?.change.number !== h.number) return undefined;
      const approval = d?.mergeAuthorization;
      if (
        !h.draft &&
        approval?.status === "standing" &&
        approval.issuer === "captain" &&
        approval.target.prNumber === h.number &&
        guard?.approval === approval.id &&
        approval.afterDraft === h.round
      )
        return undefined;
      return draftMergeHoldWords();
    };
    const heldDraft = draftHold();
    if (heldDraft) return { ok: false, stop: "draft", text: heldDraft };
    // The crew's review draft goes for review first, whatever its checks
    // read: checks that skip drafts start only once it is ready, so the
    // merge reads them again from the top rather than pass on this reading.
    // It cannot loop: the second pass finds the draft sent under this approval.
    const sent =
      guard && checked
        ? await sendForReview(
            this.context,
            this.checks,
            taskId,
            checked.forge,
            checked.change,
            guard,
          )
        : undefined;
    if (sent === "sent") return this.mergeOnce(taskId, guard, boundary, settle, previousSend);
    if (sent) return sent;
    // Actual check results are a soft hold: the captain's override on
    // the checks passes them at the version it covers. GitHub's own rules
    // still decide whether it merges.
    const unfinished = reading?.overall === "red" || reading?.overall === "pending";
    const checksPassed =
      unfinished &&
      status.recorded &&
      checked !== undefined &&
      overridePasses(
        this.options.tasks.get(taskId)?.delivery,
        "checks",
        checked.change.headSha,
        checked.change.number === undefined
          ? undefined
          : (checked.forge.url(checked.change) ?? null),
      );
    // A conflict holds a merge that reads the host's readiness before it
    // sends (the kept approval's unattended merge, a settle, a host whose
    // merge names no version) whatever its checks read or an override passes:
    // the host would refuse it, and on GitHub the checks it lacks never start
    // while it conflicts (#544). The captain's own click with checks
    // otherwise passed still goes to the host, whose refusal names the
    // conflict in its own words.
    if (
      checked &&
      status.conflict &&
      (guard?.unattended || boundary?.unattended || settle || checked.forge.mergeNamesNoVersion)
    )
      return conflictStop(checked.forge, status.text);
    const green =
      reading?.overall === "green" ||
      (checked !== undefined &&
        status.conflict !== undefined &&
        greenApartFromConflict(this.options.tasks.get(taskId)?.delivery));
    if (!checked || (!checksPassed && (!status.recorded || !green))) {
      const problem = this.options.tasks.get(taskId)?.delivery?.checks?.problem;
      const plainSaid = problem
        ? saidPart("settleHoldChecksUnread", { problem })
        : reading?.overall === "red"
          ? saidPart("settleHoldChecksFailed")
          : reading?.overall === "no-pr"
            ? saidPart("settleHoldNoPull")
            : saidPart("settleHoldChecksUnfinished");
      const reason = englishOf(plainSaid);
      return {
        ok: false,
        text: `Cannot merge yet - ${reason}. ${status.text}${unfinished ? ` ${inSeatCommands(softHoldWords("checks", "firstmate"))}` : ""}`,
        notGreen: true,
        ...(guard ? { stop: "checks" as const } : {}),
        plain: reason,
        plainSaid,
      };
    }
    const { change, forge } = checked;
    let send: MergeSend | undefined;
    try {
      const record = this.options.tasks.get(taskId);
      const target = record?.delivery?.checkTarget;
      const fork = target && isForkReview(target) ? target : undefined;
      // A selected request may live in another project; only the task's own
      // branch can use its working copy to verify the range.
      const own = !fork && change.branch === record?.branch;
      if (own && record && !record.delivery?.presentation) await this.context.branchHome(record);
      // Another change is read in the project it is in (INF-2510).
      const elsewhere =
        !own && record && change.number !== undefined
          ? this.projectOfNumber(record, change.number)
          : undefined;
      const repo =
        elsewhere ?? (record?.repoId ? this.options.repos.get(record.repoId) : undefined);
      const dir = own
        ? await this.context.validateRange(
            record,
            change.branch,
            forge,
            change.headSha,
            undefined,
            change.base,
          )
        : (repo?.path ?? record?.repoDir ?? "");

      const fresh = this.options.tasks.get(taskId) ?? record;
      if (fresh && !fork) {
        await carryPassedReview({
          tasks: this.options.tasks,
          taskId,
          record: fresh,
          repoDir: dir,
          head: change.headSha,
          read: taskChangeReader(this.options, fresh),
        });
      }
      // A merge the host runs on the captain's kept approval goes only where
      // the host itself says the change may merge now: the app never leans on
      // a sign-in that could bypass the branch's rules (FI3-304 section 4).
      // Guidance is read after the carry, so a newer word during that wait
      // still stops the merge.
      // A host whose merge names no version is read this way on every merge,
      // the captain's own click included: its merge would not hold to the
      // version or, for an owner's sign-in, to the branch's rules.
      if (
        hasChangeRequests(forge.kind) &&
        (guard?.unattended || boundary?.unattended || settle || forge.mergeNamesNoVersion)
      ) {
        if (change.number === undefined)
          return {
            ok: false,
            text: "Cannot merge: the pull request identity is missing.",
            plainSaid: saidPart("settleHoldNoPull"),
          };
        const number = guard?.prNumber ?? change.number;
        const head = guard?.head ?? change.headSha;
        const { pull } = await readDecided(
          () => this.context.pullOf(forge, number),
          head,
          settle ? UNDECIDED_REREAD_MS : [],
        );
        // The host's own merge queue merges whenever its checks pass: a merge
        // made since the checks were read is the merge, never a closed pull request.
        if (pull.merged) return alreadyMerged(forge, pull, head, previousAttempt());
        this.checks.observeReview(taskId, pull);
        const kept = this.options.tasks.get(taskId)?.delivery?.pullReview;
        const held = readinessStop(forge, pull, { head }, kept);
        if (held) return held;
      }
      // The review this merge's own checks read just now, not the one the card
      // showed: Activity names it as skipped only while that read still holds
      // it, so an approval since, or a read the host could not answer, gives
      // the plain line (INF-8780 f18).
      const skippedReview =
        reviewHolds(checked.review) && checked.review?.signInMaySkip ? checked.review : undefined;
      // The change's saved story, the same way a continuing merge reads it.
      // A saved-story card names no review: its ordinary merge still reads
      // the selected fork by number and uses the crew's title, not the
      // contributor's title or a same-named project branch.
      const storyForge = fork ? this.context.contributorForge(taskId, forge, fork, repo) : forge;
      const storied = await this.withPublishedStory(taskId, storyForge, change, guard);
      if ("held" in storied) return guidanceOutcome(storied.held);
      const publishedChange = storied.change;
      if (fork) {
        // Recheck the reviewed source/version after the story's awaits,
        // including when no story exists, before the merge.
        if (!(await storyForge.changeFor(change.branch)))
          return {
            ok: false,
            text: "Cannot merge: the contributor's request is no longer open.",
            plainSaid: saidPart("settleHoldPullNotOpen"),
            stop: "closed",
          };
      }
      if (!hasChangeRequests(forge.kind) && repo) {
        const destination = this.options.tasks.delivery
          .changePresentation(taskId, change.branch)
          ?.revisions.at(-1)?.destination;
        if (destination && !hostedPresentation(destination) && destination.kind === "branch") {
          const actual = await forge.storyDestination?.();
          if (!actual || !samePresentationDestination(destination, actual))
            throw new Error("The story's destination or audience changed.");
          assertBranchStoryAddress(destination, this.context.approvedOrigin(taskId));
        }
      }
      if (fork?.batch && guard) {
        const lined = await this.outsideInLine(
          taskId,
          fork,
          forge,
          publishedChange,
          guard,
          boundary,
        );
        if (lined) return lined;
      }
      // The merge the project allows, read where it lives before anything is sent.
      const way = await wayToSend(forge, publishedChange);
      const held = guard?.held?.();
      if (held) return guidanceOutcome(held);
      send = await sendMerge(forge, publishedChange, publishedChange.headSha, way, {
        prepare: (sent) =>
          atDispatch(
            forge,
            guard,
            () =>
              draftHold() ??
              guard?.beforeDispatch(change.headSha) ??
              boundary?.beforeDispatch(change.headSha),
            sent,
          ),
        markUnbound: guard?.markUnbound,
        markUnconfirmed: guard?.markUnconfirmed,
      });
      if (send.kind === "queued") return hostQueued(forge, change);
      if (send.kind === "merged") {
        const receipt = send.answer;
        // A host whose merge names no version says which one it merged: a
        // push between the app's read and the merge went in too, is told, and
        // the receipt names the version that merged.
        const newer = otherMerged(change.headSha, receipt?.mergedHead);
        return {
          ok: true,
          ...this.putInText(taskId, forge, change, newer, skippedReview),
          receipt: mergeResult(
            { head: newer ?? change.headSha, sha: receipt.sha, from: receipt.from },
            { sent: change.headSha },
            true,
          ),
        };
      }
    } catch (caught) {
      send = { kind: "refused", cause: caught, sent: false };
    }
    if (send.kind === "unconfirmed")
      return {
        ok: false,
        text: `Cannot merge: ${send.message}`,
        problem: send.message,
        dispatched: change.headSha,
        transient: true,
        stop: "outcome",
        mergeTask: send.mergeTask,
      };
    const caught = send.cause;
    if (caught instanceof MergeWithdrawn) {
      if (caught.stop === "guidance") return guidanceOutcome(caught.message);
      if (caught.stop === "outcome")
        return {
          ok: false,
          // i18n-exempt: served to the crewmate in the merge answer, stays English
          text: `Cannot merge yet: ${caught.message}.`,
          plainSaid: saidPart("settleHoldEarlierMerge"),
          stop: "outcome",
        };
      return withdrawnOutcome(caught.refusal ?? caught.held ?? caught.message);
    }
    const message = await failureWithBlock(forge, caught);
    const repoId = this.options.tasks.get(taskId)?.repoId;

    const stop = guard ? await this.refusalStop(forge, guard, caught, message, taskId) : undefined;
    // The main branch moved while the host merged: tried again unless the
    // pull request's own state already says why it cannot merge.
    const baseMoved =
      caught instanceof ForgeBaseMoved && (stop === undefined || stop === "computing");
    return {
      ok: false,
      text: `Cannot merge: ${message}`,
      problem: message,
      ...(isTransientForgeFailure(caught) ? { transient: true } : {}),
      ...(send.sent ? { dispatched: change.headSha } : {}),
      ...(baseMoved ? { baseMoved: true } : {}),
      ...(stop ? { stop } : {}),
      ...(isSignInForgeFailure(caught) ? { signIn: this.context.signInFact(forge, repoId) } : {}),
    };
  }

  /**
   * The version a merge would send, when the task's working copy holds
   * commits past it that were never pushed (INF-7438): a merge would leave
   * them out, so it stops, under an approval as a moved version does, so a
   * kept approval waits for the push. Read fresh here, since a click that
   * waits for the turn's end, a kept approval and an autonomy merge all
   * reach this step long after the card was read.
   */
  private async unpushedPast(
    taskId: string,
    head: string,
    guard: MergeGuard | undefined,
  ): Promise<MergeAttempt | undefined> {
    const record = this.options.tasks.get(taskId);
    const unpushed = record
      ? await unpushedCommits(record, head, { unpushed: this.options.unpushed })
      : undefined;
    // A computer that cannot say (null) holds no merge, as a missing reading never has.
    if (!unpushed) return undefined;
    const count = unpushed.commits.length;
    const commits =
      count === UNPUSHED_COMMITS_KEPT
        ? `${count} or more commits`
        : `${count} commit${count === 1 ? "" : "s"}`;
    return {
      ok: false,
      // i18n-exempt: served to the crewmate in the merge answer, stays English
      text: guard
        ? `Cannot merge yet: the task's branch holds ${commits} past ${head}, the version ${mergeApprover(guard.issuer)} approved, up to ${unpushed.head}, that were never pushed. Push them; a repair of the approved change is declared with ${appTool("check_change")} conflictRepair.`
        : `Cannot merge yet: the task's branch holds ${commits} past ${head}, the version the pull request is at, up to ${unpushed.head}, that were never pushed. Its crewmate pushes them first, and the merge is of the version that push makes.`,
      ...reasonOf(saidPart("settleHoldUnpushed")),
      ...(guard ? { stop: "moved" as const } : {}),
    };
  }

  /**
   * The merge of a change that joins this person's batch (docs/forge.md,
   * "Batches of your own"); undefined for every other task, which merges
   * as its own pull request. The approval is kept at its version: the
   * first run reads the pushed branch's checks, range, title, review and
   * story as any merge does, then puts the change in line and sends
   * nothing. Each later run reads the change's place: waiting, left out,
   * sent back, the only change of a failed batch, or merged with the batch, whose
   * receipt names the change's own commit on the default branch.
   */
  private async mergeInBatch(
    taskId: string,
    guard: MergeGuard | undefined,
    boundary?: MergeBoundary,
  ): Promise<MergeAttempt | undefined> {
    const batches = this.context.batches;
    const repo = batches ? this.context.ownBatch(taskId) : undefined;
    const located = repo ? this.context.locate(taskId) : undefined;
    if (!batches || !repo || !located || "said" in located) return undefined;
    const { forge } = located;
    const entry = { tasks: this.options.tasks, context: this.context };
    if (!guard)
      return {
        ok: false,
        text: BATCH_MERGE_WORDS.needsCard,
        ...reasonOf(BATCH_MERGE_WORDS.needsCardSaid),
      };
    const placed = batchPlaceAttempt(forge, batches.standing(repo.id, taskId, guard.head), guard);
    if (placed) return placed;
    const status = await this.checks.run(taskId);
    const reading = this.checks.reading(taskId);
    const checked = status.checked;
    if (status.problem)
      return {
        ok: false,
        text: `Cannot merge yet - the checks could not be read. ${status.text}`,
        problem: status.problem,
        ...(status.transient ? { transient: true } : {}),
        ...(status.signIn ? { signIn: status.signIn, stop: "sign-in" as const } : {}),
      };
    if (checked && checked.change.number !== guard.prNumber)
      return {
        ok: false,
        text: `Cannot merge: the branch's change is ${checked.forge.label(checked.change)}, not the ${guard.prNumber === undefined ? "pushed branch" : numberLabel(checked.forge, guard.prNumber)} ${mergeApprover(guard.issuer)} approved.`,
        ...reasonOf(saidPart("settleHoldOtherChange")),
        stop: "identity",
      };
    if (checked && checked.change.headSha !== guard.head)
      return {
        ok: false,
        text: `Cannot merge yet: the branch is at ${checked.change.headSha}, and ${approvalOwner(guard.issuer)} approval covers ${guard.head}. A repair of the approved change is declared with ${appTool("check_change")} conflictRepair.`,
        ...reasonOf(saidPart("settleHoldMoved")),
        stop: "moved",
      };
    const unpushed = await this.unpushedPast(taskId, guard.head, guard);
    if (unpushed) return unpushed;
    const unfinished = reading?.overall === "red" || reading?.overall === "pending";
    const task = this.options.tasks.get(taskId);
    const passed =
      unfinished &&
      status.recorded &&
      checked !== undefined &&
      overridePasses(
        task?.delivery,
        "checks",
        checked.change.headSha,
        checked.change.number === undefined
          ? branchCheckTarget(task, repo, checked.change.headSha, checked.change.branch)
          : (checked.forge.url(checked.change) ?? null),
      );
    if (checked && status.conflict) return conflictStop(checked.forge, status.text);
    if (!checked || (!passed && (!status.recorded || reading?.overall !== "green"))) {
      const plainSaid = saidPart(
        reading?.overall === "red"
          ? "settleHoldChecksFailed"
          : reading?.overall === "no-pr"
            ? "settleHoldNothingPushed"
            : "settleHoldChecksUnfinished",
      );
      const reason = englishOf(plainSaid);
      if (checked && status.recorded && reading?.overall === "pending")
        await tryEarly(entry, taskId, repo, located, checked.change, guard, boundary);
      return {
        ok: false,
        text: `Cannot merge yet - ${reason}. ${status.text}${unfinished ? ` ${inSeatCommands(softHoldWords("checks", "firstmate"))}` : ""}`,
        notGreen: true,
        stop: "checks",
        plain: reason,
        plainSaid,
      };
    }
    const { change } = checked;
    try {
      const record = this.options.tasks.get(taskId);
      if (record && !record.delivery?.presentation) await this.context.branchHome(record);
      const { dir, heldBase, rangeBase } = await this.context.checkRange(
        record,
        change.branch,
        forge,
        change.headSha,
        // Only the batch applies a held batch's fix as its own difference from the held version.
        record && change.branch === record.branch ? taskId : undefined,
        change.base,
      );
      // A change that still has a pull request of its own carries that
      // pull request's story; a pushed branch carries the one confirmed on it.
      let commit: { title: string; body: string; squashSubject?: string };
      if (change.number !== undefined) {
        const storied = await this.withPublishedStory(taskId, forge, change, guard);
        if ("held" in storied) return guidanceOutcome(storied.held);
        commit = {
          title: change.title ?? "",
          squashSubject: storied.change.squashSubject,
          body: storied.change.squashMessage ?? "",
        };
      } else {
        if (!this.options.presentations)
          throw new Error("The current story cannot be checked for complete evidence.");
        try {
          // A repair the app accepted under the kept approval moved the branch
          // past its confirmed story: the story is confirmed again at the
          // repaired version, words unchanged, as a pull request's story is
          // republished (docs/forge.md, "Batches of your own").
          const kept = standingAuthorization(this.options.tasks.get(taskId)?.delivery);
          if (kept && kept.lineage.length > 0 && candidateHead(kept) === change.headSha)
            await this.options.presentations.confirmRepairedBranch(
              taskId,
              change.branch,
              (head) =>
                head === kept.approvedHead || kept.lineage.some((step) => step.toHead === head),
              change.headSha,
              forge,
            );
          commit = this.options.presentations.batchCommit(taskId, change.branch, change.headSha);
        } catch (caught) {
          storyHeld(caught);
        }
      }

      const fresh = this.options.tasks.get(taskId) ?? record;
      if (fresh)
        await carryPassedReview({
          tasks: this.options.tasks,
          taskId,
          record: fresh,
          repoDir: dir,
          head: change.headSha,
          read: taskChangeReader(this.options, fresh),
        });
      const stacked = await stackedOn(located, change);
      const held = guard.held?.();
      if (held) return guidanceOutcome(held);
      // The settle's own last look follows the approval's, as before a merge
      // request, so the decisions hold stops a merge the captain did not
      // click before its change goes in line.
      const withdrawn =
        guard.beforeDispatch(change.headSha, true) ??
        boundary?.beforeDispatch(change.headSha, true);
      if (withdrawn) return withdrawnOutcome(withdrawn);
      await batches.enqueue(
        repo.id,
        batchChange(entry, taskId, repo, change, guard, { heldBase, rangeBase, stacked }, commit),
      );
      // The reading now carries the change's place in the batch, so the
      // check watch follows it and wakes its crewmate if the batch fails it.
      await this.checks.run(taskId).catch(() => {});
      // A version already in a batch, left out, as one a merged batch's rebuild still holds out,
      // or merged says so rather than that it waits for the next batch.
      const place = batches.standing(repo.id, taskId, change.headSha);
      if (place?.state === "waiting" && place.place === "batch")
        return {
          ok: false,
          // i18n-exempt: served to the crewmate in the merge answer, stays English
          text: `Approved and in ${place.number === undefined ? "the batch being opened" : `batch ${numberLabel(forge, place.number)}`}: ${BATCH_WAITING_WORDS.toLowerCase()}. The change merges with that batch once its checks pass, as one commit of its own.`,
          ...reasonOf(saidPart("settleHoldBatchWaiting")),
          stop: "queue",
        };
      const elsewhere =
        !place || (place.state === "waiting" && place.place === "line")
          ? undefined
          : batchPlaceAttempt(forge, place, { head: change.headSha });
      if (elsewhere) return elsewhere;
      // i18n-exempt: served to the crewmate in the merge answer, stays English
      const inLine = heldInLine(
        place,
        "The change",
        "merges with this project's next batch, as one commit of its own.",
      );
      if (inLine) return inLine;
      return {
        ok: false,
        text: `Approved and in line: ${BATCH_WAITING_WORDS.toLowerCase()}. The change merges with this project's next batch, as one commit of its own.`,
        ...reasonOf(saidPart("settleHoldBatchWaiting")),
        stop: "queue",
      };
    } catch (caught) {
      const message = await failureWithBlock(forge, caught);
      return {
        ok: false,
        text: `Cannot merge: ${message}`,
        problem: message,
        ...(isTransientForgeFailure(caught) ? { transient: true } : {}),
        ...(isSignInForgeFailure(caught)
          ? { signIn: this.context.signInFact(forge, repo.id), stop: "sign-in" as const }
          : {}),
      };
    }
  }

  /**
   * An outside pull request's place in the project's batch at the approved
   * version (docs/forge.md, "An outside pull request in a batch"): merged
   * with the batch; waiting, left out,
   * sent back or failed, as a change of the person's own reads it. Undefined
   * while it has no place there or merges alone. A merged one that still reads open at a
   * newer version had a push from its author after the batch took it: that
   * version needs a new review and click, told in the answer and on the
   * task's merge line.
   */
  async outsidePlace(
    taskId: string,
    review: MergeReview,
    guard: MergeGuard,
  ): Promise<MergeAttempt | undefined> {
    const repo = this.context.ownBatch(taskId, "own");
    const batches = this.context.batches;
    const located = this.context.locate(taskId, "check", review);
    if (!repo || !batches || "said" in located) return undefined;
    const { forge } = located;
    const place = batches.standing(repo.id, taskId, guard.head);
    // Left out once the project stopped allowing merge commits: the kept approval merges it alone.
    if (place?.state === "left-out" && place.alone) return undefined;
    const placed = batchPlaceAttempt(forge, place, guard);
    if (!placed?.ok || !forge.pull) return placed;
    const pull = await forge.pull(review.number).catch(() => undefined);
    if (!pull || pull.merged || pull.state !== "open" || pull.headSha === guard.head) return placed;
    const change = numberLabel(forge, review.number);
    const lineSaid = forge.place
      ? said("mergedOutsideNewerOpen", { change, place: forge.place })
      : undefined;
    return {
      ...placed,
      // i18n-exempt: served to the crewmate in the merge answer, stays English
      text: `${placed.text} ${change} still reads open at ${pull.headSha}: its author pushed after the batch took the approved version ${guard.head}, so that newer version needs a new review with ${appTool("check_change")} pull and a new merge card. The task's merge line tells the captain.`,
      ...(lineSaid ? { line: englishOf(lineSaid), lineSaid } : {}),
    };
  }

  /**
   * The captain's click on an outside pull request that joins the next batch
   * (docs/forge.md, "An outside pull request in a batch"), once every gate a
   * merge alone passes has passed: the project's rules are read again, the
   * last look before anything goes out runs, then one approving review goes
   * to the pull request at the approved version and the version goes in
   * line, carrying the crew's story words. Nothing is merged now. Undefined
   * when the project no longer allows a merge commit: it merges alone.
   */
  async outsideInLine(
    taskId: string,
    review: MergeReview,
    forge: Forge,
    change: ForgeChange,
    guard: MergeGuard,
    boundary?: MergeBoundary,
  ): Promise<MergeAttempt | undefined> {
    const repo = this.context.ownBatch(taskId, "own");
    const batches = this.context.batches;
    if (!repo || !batches || !forge.mergeWays || !(await forge.mergeWays()).merge) return undefined;
    const story = this.options.tasks.delivery
      .changePresentation(taskId, change.branch, change.number)
      ?.revisions.at(-1);
    const title = story?.title ?? change.title ?? review.title;
    // Read after the last await before the approving review goes out, with the settle's own
    // last look after the approval's, as mergeInBatch reads them before a change goes in line.
    const held = guard.held?.();
    if (held) return guidanceOutcome(held);
    const withdrawn =
      guard.beforeDispatch(change.headSha, true) ?? boundary?.beforeDispatch(change.headSha, true);
    if (withdrawn) return withdrawnOutcome(withdrawn);
    await approveOnce(this.options.tasks, taskId, review, forge, change.headSha, () =>
      this.context.now(),
    );
    await batches.enqueue(repo.id, {
      taskId,
      branch: change.branch,
      head: change.headSha,
      title,
      ...(change.squashSubject ? { squashSubject: change.squashSubject } : {}),
      body: change.squashMessage ?? "",
      at: guard.approvedAt ?? this.context.now(),
      number: review.number,
      fork: review.headRepo ?? "",
    });
    // As for a change of the person's own: the reading now carries its place in the batch, so
    // the check watch follows it and wakes the review's crewmate if the batch fails it.
    await this.checks.run(taskId).catch(() => {});
    const place = batches.standing(repo.id, taskId, change.headSha);
    // i18n-exempt: served to the crewmate in the merge answer, stays English
    const inLine = heldInLine(
      place,
      numberLabel(forge, review.number),
      "merges with this project's next batch, which carries its author's own commits unchanged under a merge commit.",
    );
    if (inLine) return inLine;
    return {
      ok: false,
      // i18n-exempt: served to the crewmate in the merge answer, stays English
      text: `Approved and in line: ${BATCH_WAITING_WORDS.toLowerCase()}. ${numberLabel(forge, review.number)} merges with this project's next batch, which carries its author's own commits unchanged under a merge commit.`,
      ...reasonOf(saidPart("settleHoldBatchWaiting")),
      stop: "queue",
    };
  }

  /**
   * The pull request as it merges with its change's saved story - each
   * change keeps its own (INF-2490) - for both merges, the finishing one and
   * a continuing one: the published story at this version, or the
   * description's own words under the captain's override on the story
   * (INF-1365). A pull request with no story of this task merges as it is.
   * On the captain's kept approval of a merge card's offer the newest story
   * merges, even one revised after the click: approval follows the code
   * (INF-3623). A pull request that moved past the published version
   * has the story republished at its version first, words unchanged
   * (INF-2509): on a kept approval only at the version it covers, and a
   * repair the host accepted keeps its own words (FI3-304). The captain's
   * guidance that holds the merge is answered instead, read before that
   * refresh.
   */
  async withPublishedStory(
    taskId: string,
    forge: Forge,
    change: ForgeChange,
    guard?: MergeGuard,
  ): Promise<{ change: ForgeChange } | { held: string }> {
    const ledger = this.options.tasks.delivery.changePresentation(
      taskId,
      change.branch,
      change.number,
    );
    const published = ledger?.published ?? ledger?.publication;
    // A publication names the pull request it went to.
    if (!ledger || (published?.number !== undefined && published.number !== change.number)) {
      // Without a saved story the request itself supplies the commit subject.
      const subject = change.squashSubject ?? change.title ?? "";
      if (change.number !== undefined && !subject.trim())
        throw new Error(
          `The request supplied no commit subject: ${JSON.stringify(subject)}. Read its title before merging.`,
        );
      return { change };
    }
    const read = await forge.changeFor(change.branch, whichIs(change));
    if (
      !read ||
      read.number !== change.number ||
      read.headSha !== change.headSha ||
      !this.options.presentations
    )
      throw new Error("The current story cannot be checked for complete evidence.");
    const record = this.options.tasks.get(taskId);
    // INF-1365: the captain's override on the saved story passes its publication at this
    // version: nothing is marked published, uploaded or refreshed, and the squash carries the
    // description's own words, not an older story's. It is read after the last wait before the
    // send, so a withdrawn override holds this merge.
    const written = [ledger.published?.region, ledger.publication?.region];
    const squashMessage = messageWithoutPresentation(read.body ?? "", taskId, written);
    if (overridePasses(record?.delivery, "story", change.headSha))
      return { change: { ...read, squashMessage } };
    const authorization = guard ? standingAuthorization(record?.delivery) : undefined;
    // Approval follows the code, never the story's words (INF-3623): a story
    // revised after the click merges as the newest one, noted once.
    if (authorization && !authorization.review) {
      const offered = record?.delivery?.completionOffers?.find(
        (offer) =>
          offer.cardId === authorization.card.id && offer.offerId === authorization.card.offerId,
      );
      const now = ledger.published?.contentHash;
      const seen = `${taskId}:${offered?.offerId}:${now}`;
      if (offered && now && offered.presentationContentHash !== now && !this.storyNoted.has(seen)) {
        this.storyNoted.add(seen);
        this.options.tasks.note(taskId, said("recordNoteMergeStoryChangedAfterClick"), {
          news: false,
          data: { storyChangedAfterClick: now },
        });
      }
    }
    const held = guard?.held?.();
    if (held) return { held };
    let current = read;
    const publishedHead = ledger.published?.head;
    const moved =
      publishedHead !== undefined &&
      publishedHead !== change.headSha &&
      (!authorization || candidateHead(authorization) === change.headSha);
    const repaired =
      moved &&
      authorization !== undefined &&
      authorization.lineage.length > 0 &&
      (publishedHead === authorization.approvedHead ||
        authorization.lineage.some((step) => step.toHead === publishedHead));
    if (moved) {
      // INF-2509: any other move past the published story republishes it
      // too, words unchanged; a newer story its author prepared stays theirs.
      if (repaired)
        await this.options.presentations.refreshConflictOnly(
          taskId,
          publishedHead,
          change.headSha,
          forge,
          change.branch,
          change.title ?? "",
          this.context.attestsAt(taskId),
          change.number,
        );
      else
        await this.options.presentations.republishMoved(
          taskId,
          change,
          forge,
          this.context.attestsAt(taskId),
        );
      const refreshed = await forge.changeFor(change.branch, whichIs(change));
      if (!refreshed || refreshed.number !== change.number || refreshed.headSha !== change.headSha)
        throw new Error("The pull request changed during the story refresh.");
      current = refreshed;
    }
    return {
      change: await this.options.presentations
        .assertPublished(taskId, current, forge)
        .catch(storyHeld),
    };
  }

  /**
   * The approval of a version ended: its change leaves this person's line
   * and open batch, which combines again without it (docs/forge.md,
   * "Batches of your own"). A change that merges as its own pull request
   * holds no place to remove, and a merge already sent cannot be undone.
   * An outside pull request in line is the contributor's branch, not the
   * task's, so it is found by the reviewed version it holds there
   * (docs/forge.md, "An outside pull request in a batch").
   */
  async removeQueuedApproval(taskId: string, removal: QueueApprovalRemoval): Promise<void> {
    const record = this.options.tasks.get(taskId);
    const batches = this.context.batches;
    if (!record || !batches) return;
    const own = this.context.ownBatch(taskId);
    if (own?.id === removal.target.repoId && removal.target.branch === record.branch)
      return batches.withdraw(own.id, taskId);
    const outside = this.context.ownBatch(taskId, "own");
    if (!outside || outside.id !== removal.target.repoId) return;
    const number = removal.review?.number ?? removal.target.prNumber;
    const fork = removal.review?.headRepo;
    // Only the place still holding this pull request at this version leaves. A left-out
    // record an older build saved keeps no pull request, and nothing saved says which
    // pull request held it, so no ended approval takes it.
    await batches.withdraw(
      outside.id,
      taskId,
      (place) =>
        number !== undefined &&
        place.head === removal.head &&
        place.number === number &&
        (fork === undefined || place.fork === fork),
    );
  }

  /**
   * The pinned pull request read by its number (FI3-304): what a kept
   * approval's reconcile asks after a restart or an answer that never came.
   * Undefined where the host has no pull requests or the task no change.
   */
  async pullState(
    taskId: string,
    prNumber: number,
    mergeTask?: string,
    place?: { host: string; owner: string; name: string },
  ): Promise<ForgePull | undefined> {
    const record = this.options.tasks.get(taskId);
    if (!record) return undefined;
    // A kept approval's read names the repository it pinned (`place`): it is
    // read there, whatever the task's own project delivers now or whether it
    // is still managed, so a merge sent earlier is always read back, and a
    // number another project shares never answers it.
    const pinned = place ? this.pinnedRepo(record, place) : undefined;
    if (place && !pinned) return undefined;
    const repo = record.repoId ? this.options.repos.get(record.repoId) : undefined;
    if (!pinned && (!repo || !opensPullRequest(deliveryForRecord(record, repo.delivery, repo))))
      return undefined;
    // Reading a named pull request needs the project's saved host identity,
    // not a local branch or folder (nor an in-reach work computer): the
    // task's own project, or the other managed one the task opened that
    // number in (INF-2510).
    const elsewhere = pinned ? undefined : this.projectOfNumber(record, prNumber);
    if (elsewhere === null) return undefined;
    const own = pinned ?? elsewhere ?? (repo ? publicationRepo(record, repo) : undefined);
    if (!own) return undefined;
    const forge = this.options.forgeFor(own);
    if (!forge.pull) return undefined;
    const pull = await this.context.pullOf(forge, prNumber);
    // A merge the host took and had not confirmed, still open: the host's
    // own word on that merge says whether it failed.
    if (!mergeTask || pull.state !== "open" || pull.merged) return pull;
    const failed = await forge.mergeTaskFailed?.(prNumber, mergeTask);
    if (typeof failed === "string") return { ...pull, mergeTaskFailed: failed };
    // A result the host no longer keeps says nothing more: its reference is dropped as a
    // refused one is, so it is not asked about again.
    if (failed === null || (await forge.mergeTaskRefused?.(prNumber, mergeTask)))
      return { ...pull, mergeTaskRefused: true };
    return pull;
  }

  /**
   * The merge card a pull request read merged outside the app can show, or
   * why it has none (INF-3799), from the project `pullState` read it in: the
   * verdict check_change and the merge card read, for the merge's wake.
   */
  mergedStory(taskId: string, pull: ForgePull): MergedStory | undefined {
    const record = this.options.tasks.get(taskId);
    const repo = record?.repoId ? this.options.repos.get(record.repoId) : undefined;
    if (!record?.branch || !repo) return undefined;
    const elsewhere = this.projectOfNumber(record, pull.number);
    if (elsewhere === null) return undefined;
    return mergedStoryOf(
      this.options.tasks,
      taskId,
      this.options.forgeFor(elsewhere ?? publicationRepo(record, repo)),
      currentChange(record.delivery, record.branch).branch,
      pull,
    );
  }

  /**
   * The other managed project a pull request number of this task is in
   * (INF-2510): the one its current change, its approved review, a kept
   * review or a change record names for that number, in that order.
   * Undefined for the task's own project; null when that project is no
   * longer managed.
   */
  private projectOfNumber(record: TaskRecord, number: number): RepoView | undefined | null {
    const delivery = record.delivery;
    const reviews = [
      delivery?.checkTarget,
      delivery?.mergeAuthorization?.review,
      ...[...(delivery?.mergeReviews ?? [])].sort((a, b) => b.at - a.at),
    ];
    const review = reviews.find((item) => item?.number === number);
    const change = this.options.tasks
      .changesFor(record.id)
      .find(
        (change) =>
          change.handle?.number === number &&
          (!review || change.repoId === (review.repoId ?? record.repoId)),
      );
    const repoId = review ? (review.repoId ?? record.repoId) : (change?.repoId ?? record.repoId);
    if (!repoId) return undefined;
    const repo = this.options.repos.get(repoId);
    if (!repo) return null;
    const destination = publicationRepo(record, repo);
    const link =
      (delivery?.prNumber === number ? delivery.prUrl : undefined) ?? change?.handle?.url;
    if (
      review
        ? !requestAtRepo(destination, review)
        : !savedRequestAtRepo(
            record,
            destination,
            number,
            change?.head.branch ?? record.branch,
            link,
          )
    )
      return null;
    return repoId === record.repoId ? undefined : repo;
  }

  /**
   * A version the host's own merge queue took under this approval
   * (docs/forge.md, "The host's merge queue"), read where it stands before
   * anything is sent: still queued waits on; merged is the merge; out of
   * the queue and open, the host removed it, and it is sent again only on
   * its crewmate's answer to that removal or the captain's own click.
   * Undefined when nothing was handed over, or it is to be sent again.
   */
  async handedOver(
    forge: Forge,
    change: ForgeChange,
    guard: MergeGuard,
  ): Promise<PrOutcome | undefined> {
    const handed = guard.handed?.();
    if (!handed || !forge.inHostQueue || change.number === undefined) return undefined;
    if (await forge.inHostQueue(change.number)) return hostQueued(forge, change);
    // The host may have merged it between the two reads.
    const pull = await this.context.pullOf(forge, change.number);
    if (pull.merged) return alreadyMerged(forge, pull, guard.head, guardedSend(guard));
    if (pull.state !== "open") return closedUnmerged(forge, pull);
    return guard.unattended && !handed.answered ? hostRemoved(forge, change) : undefined;
  }

  /** The managed repository a kept approval pinned its pull request in (`pinnedRequestRepo`). */
  private pinnedRepo(
    record: TaskRecord,
    place: { host: string; owner: string; name: string },
  ): RepoView | undefined {
    return pinnedRequestRepo(record, this.options.repos, place);
  }

  /**
   * The forge a read-back reads: the repository the approval pinned when it
   * names one, so a number another project shares never answers it, and the
   * task's located project otherwise.
   */
  private pinnedForge(
    taskId: string,
    place: { host: string; owner: string; name: string } | undefined,
  ): Forge | undefined {
    if (!place) {
      const located = this.context.locate(taskId);
      return "said" in located ? undefined : located.forge;
    }
    const record = this.options.tasks.get(taskId);
    const pinned = record ? this.pinnedRepo(record, place) : undefined;
    return pinned ? this.options.forgeFor(pinned) : undefined;
  }

  /**
   * After a request whose answer never came, or with no open pull request
   * for the branch: the pinned pull request as the host holds it now. A
   * merge at the approved head is the merge; a closed one ends the approval;
   * an open one at the approved head may be tried again.
   */
  private async readBack(
    taskId: string,
    guard: MergeGuard,
    sent?: string,
  ): Promise<{ merged?: PrOutcome; closed?: PrOutcome; open?: boolean }> {
    const forge = this.pinnedForge(taskId, guard.place);
    if (!forge || guard.prNumber === undefined) return {};
    let pull: ForgePull;
    try {
      pull = await this.context.pullOf(forge, guard.prNumber);
    } catch {
      return {};
    }
    if (pull.merged)
      return { merged: alreadyMerged(forge, pull, guard.head, guardedSend(guard, sent)) };
    if (pull.state !== "open") return { closed: closedUnmerged(forge, pull) };
    return { open: pull.headSha === guard.head };
  }

  /**
   * What a merge past the rules would skip, read fresh: the pull request
   * must be able to merge but for its rules and checks, every check must
   * have finished, and GitHub must say this sign-in may skip every rule set
   * holding the default branch, with squash allowed. `rules` names only the
   * rules of rule sets GitHub applies to this sign-in; `exempt` names the
   * rule sets it is exempt from. Otherwise why not, in the host's words.
   */
  async skipState(
    taskId: string,
    forge: Forge,
    pull: ForgePull,
    project: { project?: string },
  ): Promise<
    | { ok: true; rules: SkippedRule[]; failedChecks: string[]; exempt: string[] }
    | { ok: false; text: string; stop?: MergeStop }
  > {
    const place = forge.place ?? "GitHub";
    const task = this.options.tasks.get(taskId);
    const work = task?.repoId
      ? branchWorkGoesInto(task, this.options.repos.get(task.repoId))
      : undefined;
    const destination = await resolvedWorkBranch(work, () => forge.defaultBranch()).catch(
      () => undefined,
    );
    if (!destination || pull.base !== destination) {
      return {
        ok: false,
        // i18n-exempt: a tool answer, not shown in the window
        text: `pull request ${pull.number} merges into ${pull.base}, not ${work ? destination : "this project's default branch"}.`,
        stop: "identity",
      };
    }
    if (
      pull.readiness === "conflict" ||
      pull.readiness === "draft" ||
      pull.readiness === "computing"
    ) {
      const { stop, plain } = readinessStops(place)[pull.readiness];
      return { ok: false, text: `${plain}. Skipping rules does not change that.`, stop };
    }
    const change: ForgeChange = {
      number: pull.number,
      url: null,
      branch: pull.branch ?? "",
      headSha: pull.headSha,
      headRepo: pull.headRepo,
      title: pull.title ?? "",
      body: "",
    };
    let checks: Awaited<ReturnType<Forge["checks"]>>;
    let sets: ForgeRuleset[];
    try {
      checks = await forge.checks(change);
      sets = forge.branchRules ? await forge.branchRules(pull.base) : [];
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      return {
        ok: false,
        text: `the checks or the branch rules could not be read. ${message}`,
        stop: isSignInForgeFailure(caught) ? "sign-in" : "checks",
      };
    }
    this.checks.endNoChecks({ forge, change, ...project }, checks.items);
    // Captain F4: final results precede both bypass preparation and sending.
    if (checks.problem)
      return { ok: false, text: `The checks cannot be read. ${checks.problem}`, stop: "checks" };
    const record = this.options.tasks.get(taskId);
    const absent = record && this.checks.absenceDeclared(record, { forge, change, ...project });
    const items = checks.items;
    if (
      checks.complete === false ||
      items.some((item) => item.state === "pending") ||
      (items.length === 0 && !absent)
    )
      return {
        ok: false,
        text: "The checks have not finished. Wait for their final results before preparing or sending a rule-bypass review.",
        stop: "checks",
      };
    const failedChecks = items
      .filter((item) => isRedCheckState(item.state))
      .map((item) => item.name);
    const holding = sets.filter((set) => set.rules.some((rule) => mergeRuleWords(rule)));
    const locked = holding.filter((set) => set.bypass === null || set.bypass === "never");
    if (locked.length) {
      return {
        ok: false,
        text: `${place} says your sign-in may not skip ${locked.map((set) => `the rule set ${set.name}`).join(", ")}.`,
        stop: "protected",
      };
    }
    const noSquash = holding.find(
      (set) => set.mergeMethods && !set.mergeMethods.includes("squash"),
    );
    if (noSquash) {
      return {
        ok: false,
        text: `the rule set ${noSquash.name} allows no squash merge, the one method the app sends.`,
        stop: "protected",
      };
    }
    // GitHub applies no rule of a rule set this sign-in is exempt from: its
    // pull request reads `unstable`, not `blocked`, with a required check
    // failed, and the merge logs as passing the rules, never as a bypass
    // (docs/forge.md, "A merge past the branch rules"). Such a merge skips
    // none of its rules, and a hold it cannot explain lies outside it.
    const applying = holding.filter((set) => set.bypass !== "exempt");
    const exempt = holding.filter((set) => set.bypass === "exempt").map((set) => set.name);
    if ((pull.readiness === "blocked" || pull.readiness === "behind") && applying.length === 0) {
      // i18n-exempt: a tool answer, not shown in the window
      const outside = `${place} holds it by a rule outside its rule sets, such as classic branch protection, which the app cannot skip.`;
      return {
        ok: false,
        text: exempt.length
          ? // i18n-exempt: a tool answer, not shown in the window
            `${outside} Your sign-in is exempt from ${exempt.map((name) => `the rule set ${name}`).join(", ")}, so ${place} applies none of ${exempt.length === 1 ? "its" : "their"} rules to it.`
          : outside,
        stop: "protected",
      };
    }
    const rules = applying.flatMap((set) =>
      set.rules.flatMap((rule) => {
        const words = mergeRuleWords(rule);
        return words ? [{ ruleset: set.name, rule: words, type: rule }] : [];
      }),
    );
    return { ok: true, rules, failedChecks, exempt };
  }

  /**
   * A guarded merge stopped for GitHub's branch rules, a required review
   * among them, carries whether this sign-in may skip them (INF-4360,
   * `PrOutcome.skip`); every other outcome
   * comes back as it is. `on` locates the pull request the guard names.
   */
  async withSkip(
    taskId: string,
    guard: MergeGuard | undefined,
    outcome: PrOutcome,
    on: "current" | { repoId?: string },
  ): Promise<PrOutcome> {
    if (
      outcome.ok ||
      (outcome.stop !== "protected" && outcome.stop !== "review") ||
      guard?.prNumber === undefined
    )
      return outcome;
    const skip = await this.protectedSkip(taskId, guard.prNumber, guard.head, on);
    return skip ? { ...outcome, skip } : outcome;
  }

  /**
   * Whether this sign-in may skip what holds pull request `number` at
   * `head` (INF-4360): the reading `skipState` makes for a merge past the
   * rules. Undefined when it cannot tell - not GitHub, the pull request past
   * that version, unfinished checks, or a failed read.
   */
  private async protectedSkip(
    taskId: string,
    number: number,
    head: string,
    on: "current" | { repoId?: string },
  ): Promise<PrOutcome["skip"]> {
    const located = this.context.locate(taskId, "check", on);
    // Only what check_change skipRules can prepare: the task's own project.
    if ("said" in located || located.elsewhere) return undefined;
    const { forge } = located;
    const origin = forgeOf(located.repo?.origin);
    if (
      forge.kind !== "github" ||
      !forge.pull ||
      !forge.branchRules ||
      !forge.putInSkippingRules ||
      !origin.owner ||
      !origin.name
    )
      return undefined;
    try {
      const pull = await forge.pull(number);
      if (pull.state !== "open" || pull.merged || pull.headSha !== head) return undefined;
      if (!branchInProject(pull, `${origin.owner}/${origin.name}`)) return undefined;
      const state = await this.skipState(taskId, forge, pull, projectOf(located));
      if (state.ok) return state.rules.length ? { may: true, rules: state.rules } : undefined;
      return state.stop === "protected" ? { may: false, why: state.text } : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Why GitHub refused a guarded merge request, read from its typed answer
   * and the pull request's own state - never from the words, but for the
   * merge endpoint's conflict refusal the feed already recognizes. A refusal
   * because the main branch moved, with nothing in the pull request's state
   * that stops it, waits on the host: the app reads it again on its own.
   */
  async refusalStop(
    forge: Forge,
    guard: MergeGuard,
    caught: unknown,
    message: string,
    /** The task whose pull request it is, which keeps the review the read carries. */
    taskId?: string,
  ): Promise<MergeStop | undefined> {
    if (isSignInForgeFailure(caught)) return "sign-in";
    if (isTransientForgeFailure(caught)) return undefined;
    if (!(caught instanceof ForgeError) || caught.failure !== "refused") return undefined;
    if (
      /^GitHub (?:answered 409 to PUT \S+\/merge(?:-async)?|did not merge \S+): Head branch was modified/i.test(
        message,
      )
    ) {
      return "moved";
    }
    try {
      if (guard.prNumber !== undefined) {
        const pull = await this.context.pullOf(forge, guard.prNumber);
        if (taskId !== undefined) this.checks.observeReview(taskId, pull);
        const kept =
          taskId === undefined ? undefined : this.options.tasks.get(taskId)?.delivery?.pullReview;
        const held = readinessStop(forge, pull, guard, kept);
        if (held?.stop && held.stop !== "computing") return held.stop;
      }
    } catch {
      // The read is evidence only; the refusal itself still speaks.
    }
    if (caught instanceof ForgeBaseMoved) return "computing";
    return isMergeConflict(message) ? "conflict" : undefined;
  }

  /**
   * The merge result and its Activity line: GitHub's change by its number
   * ("Merged #N on GitHub"), a pushed branch by the task's title and the
   * host's name - the provider's name is the person's word, a host's
   * address is the thing itself. Only the result carries the change's
   * address; the line sits beside the task's key (INF-1845).
   */
  private putInText(
    taskId: string,
    forge: Forge,
    change: ForgeChange,
    /** The newer version the host merged instead of the approved one, when it said so. */
    newer?: string,
    /** The review the host let this sign-in merge past, as read right before the merge. */
    skippedReview?: PullReview,
  ): { text: string; textSaid?: Said; line: string; lineSaid: Said } {
    const url = forge.url(change);
    const place = forge.place;
    if (change.number !== undefined) {
      const label = forge.label(change);
      // The merge went past a review the host let this sign-in skip (INF-8780 f1).
      const skippedWho = skippedReview ? reviewWho(skippedReview) : undefined;
      const lineSaid =
        place && newer
          ? said("mergedChangeNewerOn", { change: label, place })
          : place && skippedWho !== undefined
            ? skippedWho
              ? said("mergedChangeSkippedReview", { change: label, place, who: skippedWho })
              : said("mergedChangeSkippedReviewUnnamed", { change: label, place })
            : place
              ? said("mergedChangeOn", { change: label, place })
              : said("mergedChangeWhereItLives", { change: label });
      const line = englishOf(lineSaid);
      const { told, toldSaid } = otherMergedFacts(place, label, newer, change.headSha);
      const text = `${line}.${url ? ` ${url}` : ""}${told}`;
      // The close's line as a fact: the merge's own line, its address and what the host merged.
      const linePart = saidPartSchema.safeParse(lineSaid);
      const textSaid = !linePart.success
        ? undefined
        : url && toldSaid
          ? said("recordClosedMergeLineAtTold", { line: linePart.data, url, told: toldSaid })
          : url
            ? said("recordClosedMergeLineAt", { line: linePart.data, url })
            : toldSaid
              ? said("recordClosedMergeLineTold", { line: linePart.data, told: toldSaid })
              : said("recordClosedMergeLine", { line: linePart.data });
      return { text, ...(textSaid ? { textSaid } : {}), line, lineSaid };
    }
    const title = this.options.tasks.get(taskId)?.title ?? forge.label(change);
    const lineSaid = place ? said("mergedOn", { place }) : said("mergedWhereItLives");
    const textSaid = place
      ? said("recordClosedMergeTitleOn", { title, place })
      : said("recordClosedMergeTitleWhereItLives", { title });
    return { text: englishOf(textSaid), textSaid, line: englishOf(lineSaid), lineSaid };
  }

  /**
   * Discard's counterpart to merge: best-effort close of the task's open
   * change where the project lives without putting it in, so an abandoned
   * task never leaves one open behind it. Every "nothing to do" edge (no
   * branch, no change on the record, local-only, the folder already gone,
   * no open change) is silent success; only a forge failure once a change
   * is found is reported. A task that never opened a change asks the host
   * nothing at all: its record is where the host learns of one
   * (`pr_opened`), and a discard of one that has none must not fail on a
   * host it never needed. A branch offered onto several bases has a story for
   * each request still open, and each of those is closed (#354).
   */
  async close(taskId: string): Promise<PrOutcome> {
    const record = this.options.tasks.get(taskId.trim());
    if (!record?.branch) return { ok: true, text: "" };
    const delivery = record.delivery;
    if (delivery?.prNumber === undefined && delivery?.changeLabel === undefined) {
      return { ok: true, text: "" };
    }
    // The task's own branch: a change it opened elsewhere stays as it is.
    const located = this.context.locate(record.id, "check", "own");
    if ("said" in located) return { ok: true, text: "" };
    const { forge, branch } = located;
    try {
      const change = await forge.changeFor(branch, this.context.namedRequest(record, branch));
      if (!change) return { ok: true, text: "" };
      await forge.close(change);
      const url = forge.url(change);
      const closed = [forge.label(change)];
      for (const story of this.options.tasks.delivery.presentationsOn(record.id, branch)) {
        const number = storyNumberOf(story);
        if (number === undefined || number === change.number) continue;
        const other = await forge.changeFor(branch, { number });
        if (other?.number !== number) continue;
        await forge.close(other);
        closed.push(forge.label(other));
      }
      const changes = closed.join(", ");
      const place = forge.place;
      const textSaid =
        change.number === undefined
          ? place
            ? said("recordNoteMergeDeletedPushedBranchOn", { place })
            : said("recordNoteMergeDeletedPushedBranch")
          : place
            ? url
              ? said("recordNoteMergeClosedPrOnAt", { changes, place, url })
              : said("recordNoteMergeClosedPrOn", { changes, place })
            : url
              ? said("recordNoteMergeClosedPrAt", { changes, url })
              : said("recordNoteMergeClosedPr", { changes });
      return { ok: true, text: englishOf(textSaid), textSaid };
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      const textSaid = said("recordNoteMergeCloseFailed", { error: message });
      return { ok: false, text: englishOf(textSaid), textSaid, problem: message };
    }
  }
}

export function stripAttempt(attempt: MergeAttempt): PrOutcome {
  const {
    transient: _transient,
    dispatched: _dispatched,
    baseMoved: _baseMoved,
    ...outcome
  } = attempt;
  return outcome;
}
