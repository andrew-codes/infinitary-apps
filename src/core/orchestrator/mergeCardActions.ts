import { createHash } from "node:crypto";
import { type Card, MERGE_ANYWAY_ACTION, mergeEffectOf } from "@shared/cards";
import { readyPresentation } from "@shared/changePresentation";
import { everyFailureDiagnosed } from "@shared/checkRepair";
import { currentCheckStatus, everyFailureOnMain, failedBatch } from "@shared/checkSnapshot";
import { hasChangeRequests, sameRequestLink } from "@shared/forge";
import { changePageUrl } from "@shared/forgeKinds";
import {
  type BranchCheckTarget,
  choiceWords,
  type HoldOverride,
  overridePasses,
  overrideWords,
} from "@shared/holds";
import { said, saidLine } from "@shared/i18n/said";
import { storyAtOrigin } from "@shared/presentationDestination";
import { offersReviewDraft } from "@shared/pullReview";
import { opensPullRequest } from "@shared/repos";
import type { Rigor } from "@shared/rigor";
import { MERGE_WORDS, mergeWordsFor, REVIEW_CAREFULLY_WORDS } from "@shared/vocabulary";
import { currentChange } from "../storage/changeProjection";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraphRefusal } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import type { LocalConflict } from "../workspace/localLand";
import { branchCheckTarget, currentChecksPassed } from "./branchCheckException";
import type { CardActionUndone } from "./captainWakes";
import { FIRSTMATE_CARD_PREFIX } from "./cardIds";
import { namedFailedChecks } from "./checkVerdicts";
import type { CrewCore } from "./crewCore";
import { SUPERVISOR_STEER } from "./crewRuntime";
import { mergeCardBehindWake } from "./deliveryWakes";
import { offeredHandoff } from "./draftHandoff";
import { approvableOffer, matchesOfferDestination, taskPull } from "./mergeAuthorization";
import { publicationRepo } from "./publicationRepo";
import { offeredDraftReview, offeredPullReview } from "./pullReviews";
import { readerWroteCard } from "./readerData";
import type { PickTarget } from "./reviewModelMenu";
import type { MergeBehind } from "./settleCardFacts";
import type { MergeActor } from "./settleRefusals";
import { mergesInOwnBatch } from "./workShape";

type CheckExceptionTarget =
  | { head: string; prNumber: number; prUrl: string }
  | { branchChecks: BranchCheckTarget };

/** A refresh can change the failures at the same commit while a phone still shows the earlier button. */
function exceptionAction(target: CheckExceptionTarget): string {
  if (!("branchChecks" in target)) return MERGE_ANYWAY_ACTION;
  return `${MERGE_ANYWAY_ACTION}-${createHash("sha256").update(JSON.stringify(target.branchChecks)).digest("base64url")}`;
}

/**
 * The merge card's part of the captain's card actions (`CardActions`, which
 * composes it): which version a merge click approves and what the card says
 * its merge does, both read the same way by the click and by the card's
 * drawing, and the buttons beside the merge - Review carefully and Merge
 * anyway - that change the task before the merge runs.
 */
export class MergeCardActions {
  constructor(private readonly core: CrewCore) {}

  /**
   * A merge effect in the task's own words: the PR on a direct-pr repo, the
   * branch into the local checkout otherwise. The agent that declared the
   * effect never learns the difference (ruling D2).
   */
  mergeModeFor(taskId: string): "merge-pr" | "land" {
    return opensPullRequest(this.core.facts.taskDelivery(taskId)) ? "merge-pr" : "land";
  }

  localRepair(taskId: string, clash: LocalConflict, actor: MergeActor): void {
    const record = this.core.options.tasks.get(taskId);
    if (!record || TaskService.isClosed(record)) return;
    const delivery = record.delivery;
    const offers =
      delivery?.completionOffers?.filter(
        (o) => !o.retired && o.headSha === clash.head && o.prNumber === undefined,
      ) ?? [];
    // A press already resolved its card. An automatic merge replaced its
    // offer with a buttonless note, so match that note by card id.
    const clicked = actor === "captain" ? delivery?.mergeClick?.cardId : undefined;
    const cardId =
      clicked ?? offers.at(-1)?.cardId ?? this.core.cards.openMergeAction(taskId)?.cardId ?? taskId;
    this.core.options.tasks.delivery.recordChangeEvidence(taskId, { localConflict: clash });
    for (const card of this.core.cards.values()) {
      if (card.taskId !== taskId) continue;
      const offer = delivery?.completionOffers?.find(
        (o) => o.cardId === card.id && o.offerId === card.offerId,
      );
      if (offer && offer.headSha !== clash.head) continue;
      if (card.id === cardId || offers.some((o) => o.cardId === card.id))
        this.core.cards.takeDown(card.id, "local-conflict");
    }
    this.mergeFellBehind(cardId, { why: "conflict", shown: clash.head, conflict: clash }, record);
  }

  /**
   * A merge card behind its change (INF-4031): a crewmate's card is redrawn
   * at its newest story once that story is ready at the current version;
   * otherwise its author hears it once per card and version, and
   * show_merge_card revises the card. A first mate card is never redrawn,
   * since its words are its own. A newer story at the same version is only
   * redrawn: the click it keeps needs no one woken.
   */
  mergeFellBehind(cardId: string, behind: MergeBehind, resolved?: TaskRecord): void {
    const card = this.core.cards.get(cardId);
    const record =
      resolved ?? (card?.taskId ? this.core.options.tasks.get(card.taskId) : undefined);
    if (!record || TaskService.isClosed(record)) return;
    const crewmate = !cardId.startsWith(FIRSTMATE_CARD_PREFIX);
    const tell = () => {
      if (behind.why === "story") return;
      const wake = mergeCardBehindWake(
        { id: cardId },
        record,
        behind,
        crewmate ? "crewmate" : "firstmate",
      );
      // A task that merged or closed meanwhile takes no wake: its card goes with it.
      if (crewmate)
        void this.core.steer
          .steerInternal(record.id, wake, SUPERVISOR_STEER)
          .catch(() => undefined);
      else this.core.hooks().notifyOp(wake, "agent", record.id);
    };
    const runtime = crewmate ? this.core.tasks.get(record.id) : undefined;
    if (
      !card ||
      behind.conflict ||
      !runtime ||
      !this.core.crewmateCards.redrawBehind(runtime, card, behind, tell)
    )
      tell();
  }

  /**
   * Why an open merge card no longer shows its task's current change
   * (INF-4031), the one fact its click and its drawing both read. A card
   * shown for another change than the current one is behind it (INF-2490),
   * unless its click is kept to the pull request it showed (INF-2746).
   * Approval follows the code, never the story's words (INF-3623): a card
   * with a story is behind after another commit - the newest story's
   * version, the pull request's own newer one, or a local-only change's
   * newer committed tip (#483); a newer story at the version it showed
   * only asks for a redraw.
   */
  mergeBehind(
    card: Card,
    associated = card.taskId ? this.core.options.tasks.get(card.taskId) : undefined,
  ): MergeBehind | null | undefined {
    if (!associated || TaskService.isClosed(associated)) return undefined;
    const delivery = associated.delivery;
    const offered = delivery?.completionOffers?.find(
      (offer) => offer.cardId === card.id && offer.offerId === card.offerId,
    );
    const clash = delivery?.localConflict;
    if (clash && this.mergeModeFor(associated.id) === "land" && offered?.headSha === clash.head)
      return { why: "conflict", shown: clash.head, conflict: clash };
    // A card with no offer of its own shows no version to fall behind.
    if (!offered) return undefined;
    if (offered.retired) return { why: "other", shown: offered.headSha };
    const shownFor = offered.shownFor ?? offered.prNumber;
    const current = currentChange(delivery, associated.branch);
    const changes = this.core.options.tasks.changesFor(associated.id);
    const candidate = taskPull(associated, changes, shownFor, offered.destination);
    const repoId = offered.destination?.repoId ?? candidate?.review?.repoId ?? associated.repoId;
    const repo = repoId ? this.core.options.repos.get(repoId) : undefined;
    const another =
      shownFor !== undefined &&
      (shownFor !== current.number ||
        (current.branch !== offered.destination?.branch && offered.destination !== undefined) ||
        (delivery?.checkTarget?.repoId ?? associated.repoId) !== repoId);
    const elsewhere =
      another &&
      candidate &&
      approvableOffer(
        associated,
        repo,
        this.core.facts.taskDelivery(associated.id),
        { cardId: card.id, offerId: card.offerId },
        changes,
        candidate,
      )
        ? candidate
        : undefined;
    const shown = { shown: offered.headSha };
    if (
      (repo &&
        !matchesOfferDestination(associated, repo, offered, candidate?.branch ?? current.branch)) ||
      (offered.destination && !repo)
    )
      // An offer an earlier version saved names no destination: its click
      // approves nothing, though nothing else became the current change.
      return { why: !offered.destination && !another ? "earlier" : "other", ...shown };
    if (another && !elsewhere) return { why: "other", ...shown };
    const ledger = this.core.options.tasks.delivery.changePresentation(
      associated.id,
      elsewhere?.branch ?? current.branch,
      shownFor ?? current.number,
    );
    const newest = ledger?.revisions.at(-1);
    // Older plain-host cards did not bind the address. Keep their click only where
    // the currently confirmed story still identifies exactly what the card showed.
    if (
      repo?.origin &&
      opensPullRequest(this.core.facts.taskDelivery(associated.id)) &&
      !hasChangeRequests(repo.host?.kind) &&
      offered.presentationRevision !== undefined &&
      (!newest ||
        !storyAtOrigin(newest.destination, publicationRepo(associated, repo).origin ?? null) ||
        (!offered.destination &&
          (!offered.presentationContentHash ||
            readyPresentation(ledger)?.contentHash !== offered.presentationContentHash)))
    )
      return { why: "other", ...shown };
    // A branch-only change of a project that merges in batches of its own
    // records its pushed version the same way (INF-6241).
    const branchOnly =
      current.number === undefined &&
      current.branch === associated.branch &&
      mergesInOwnBatch(associated, repo);
    const read =
      !elsewhere && (current.number !== undefined || branchOnly) ? delivery?.headSha : undefined;
    const pushed = read !== undefined && read !== offered?.headSha;
    // Commits the working copy holds past the version on offer (INF-7438):
    // the merge takes only what was pushed, so the click waits for the
    // crewmate to push them and show the card again.
    const unpushed = delivery?.unpushed;
    if (!pushed && read !== undefined && unpushed?.pushed === read)
      return { why: "unpushed", ...shown, current: unpushed.head };
    const story = ledger !== undefined || offered?.presentationRevision !== undefined;
    // Its publication is part of the reading, so a story confirmed published
    // after it was saved is read again and redrawn (INF-4031).
    const revision = newest
      ? {
          newest: newest.revision,
          published: `${ledger?.published?.revision ?? "-"}:${ledger?.publication?.state ?? "-"}`,
        }
      : {};
    // A local-only change is never pushed: its version is the working copy's
    // committed tip, read after each crewmate turn (#483). A reading taken
    // before the card offered its version says nothing about that card.
    const local =
      !elsewhere &&
      current.number === undefined &&
      this.core.facts.taskDelivery(associated.id) === "local-only";
    const tip = local ? delivery?.localTip : undefined;
    if (tip && tip.at >= offered.at && tip.head !== offered.headSha)
      return { why: "committed", ...shown, current: tip.head, ...revision };
    if (story && (!offered?.presentationRevision || pushed || offered.headSha !== newest?.head)) {
      const now = pushed ? read : newest?.head;
      return {
        why: local ? "committed" : "pushed",
        ...shown,
        ...(now ? { current: now } : {}),
        ...revision,
      };
    }
    if (newest && offered?.presentationRevision && newest.revision > offered.presentationRevision)
      return { why: "story", ...shown, current: newest.head, ...revision };
    return null;
  }

  /**
   * A merge click on a card with no offer of its own while the task's change
   * has a saved story (INF-3623): it shows no version the click could
   * approve, so it is refused, as before INF-4031.
   */
  unboundStoryClick(card: Card, associated: NonNullable<ReturnType<TaskService["get"]>>): boolean {
    const delivery = associated.delivery;
    if (delivery?.completionOffers?.some((o) => o.cardId === card.id && o.offerId === card.offerId))
      return false;
    const current = currentChange(delivery, associated.branch);
    return (
      this.core.options.tasks.delivery.changePresentation(
        associated.id,
        current.branch,
        current.number,
      ) !== undefined
    );
  }

  sendOnlyRound(card: Card): string | null | undefined {
    const record = card.taskId ? this.core.options.tasks.get(card.taskId) : undefined;
    if (!record || card.author !== "crewmate") return undefined;
    const h = offeredHandoff(record, card.id, card.offerId);
    return h ? (this.mergeBehind(card, record) ? null : h.round) : h;
  }

  /**
   * What a completion card's merge says it does (captain INF-1555 F12):
   * pending checks keep the captain's approval and read Merge when checks pass;
   * failed checks read Merge after fixing errors (captain INF-1555 F20);
   * otherwise Merge the pull request. Raw check results remain separate. The captain's override on the checks
   * at the card's version passes either, so a click merges now and it reads
   * Merge the pull request (INF-756). At green, a review the host still
   * requires of the task's pull request reads Merge once approved, unless
   * the host lets the sign-in skip it, while check words keep their place on
   * pending or failed checks. Undefined - the
   * label as it stands - on a card whose click approves nothing
   * (`approvableOffer`), where a click on such checks is only refused.
   */
  mergeLabel(card: Card): string | undefined {
    const record = card.taskId ? this.core.options.tasks.get(card.taskId) : undefined;
    if (!record) return undefined;
    const repo = record.repoId ? this.core.options.repos.get(record.repoId) : undefined;
    const offer = approvableOffer(record, repo, this.core.facts.taskDelivery(record.id), {
      cardId: card.id,
      offerId: card.offerId,
    });
    if (!offer) return undefined;
    // A merge of a reviewed pull request merges it; the task's own change
    // goes in by its project's way, a batched one in the next batch (INF-4196).
    const delivery = this.core.facts.taskDelivery(record.id);
    const merge = card.actions.map(mergeEffectOf).find(Boolean);
    // An outside pull request its review put in the next batch reads as a batched change does.
    const reviewed = merge?.review
      ? record.delivery?.mergeReviews?.find((item) => item.id === merge.review)
      : record.delivery?.checkTarget;
    const head = offer.baseline.headSha;
    // A review the host still requires holds a merge the checks would let
    // through: the click keeps the approval until it clears (docs/forge.md,
    // "A review the host requires"). It is the fact the strip's Approval
    // state shows, and holds only the pull request and version this card offers.
    // A sign-in the host lets skip the review merges at once on the click, so
    // its button keeps the plain merge words (INF-8780 f1, the captain's answer).
    const kept = offeredPullReview(record.delivery);
    const held =
      kept &&
      !kept.signInMaySkip &&
      kept.head === (merge?.review ? reviewed?.headSha : head) &&
      (!merge?.review || reviewed?.number === kept.number);
    const passed = reviewed?.batch
      ? MERGE_WORDS.batch
      : held
        ? MERGE_WORDS.onceApproved
        : merge?.review
          ? MERGE_WORDS["merge-pr"]
          : mergeWordsFor(delivery, mergesInOwnBatch(record, repo));
    // The crew's review draft (docs/forge.md, "A project whose merges need a
    // review"): the click sends it for review, whatever its checks read, since
    // checks that skip drafts start only then. A sign-in the host lets merge
    // past the review keeps the plain merge words: its click marks the draft
    // ready and merges at once (INF-8780, the captain's answer).
    if (!merge?.review && offersReviewDraft(record.delivery))
      return offeredDraftReview(record.delivery)?.signInMaySkip
        ? MERGE_WORDS["merge-pr"]
        : MERGE_WORDS.sendForReview;
    if (record.delivery?.headSha === head && currentChecksPassed(record, repo)) return passed;
    const ci = currentCheckStatus(record.delivery);
    if (ci === "red") return MERGE_WORDS.afterFixing;
    return ci === "pending" ? MERGE_WORDS.whenChecksPass : passed;
  }

  /**
   * The exception action for the offered pull request or batch branch, absent when its
   * failures no longer need consent. A batch's own checks never belong to this offer.
   */
  mergeAnyway(card: Card): string | undefined {
    const target = this.checkExceptionTarget(card);
    return target && exceptionAction(target);
  }

  exceptionFromClick(card: Card, actionId: string): CheckExceptionTarget | undefined {
    const target = this.checkExceptionTarget(card);
    return target && exceptionAction(target) === actionId ? target : undefined;
  }

  private checkExceptionTarget(card: Card): CheckExceptionTarget | undefined {
    const record = card.taskId ? this.core.options.tasks.get(card.taskId) : undefined;
    if (!record?.delivery) return undefined;
    const offered = record.delivery.completionOffers?.find(
      (item) => item.cardId === card.id && item.offerId === card.offerId,
    );
    const destination = offered?.destination;
    if (!offered || !destination) return undefined;
    const repo = this.core.options.repos.get(destination.repoId);
    const changes = this.core.options.tasks.changesFor(record.id);
    const pull = taskPull(record, changes, offered.prNumber, destination);
    const offer =
      pull &&
      approvableOffer(
        record,
        repo,
        this.core.facts.taskDelivery(record.id),
        { cardId: card.id, offerId: card.offerId },
        changes,
        pull,
      );
    if (!offer || !repo?.host) return undefined;
    const { headSha: head } = offer.baseline;
    const { host, owner, name } = offer;
    const prNumber = offered.prNumber;
    if (prNumber === undefined) {
      const branchChecks = branchCheckTarget(record, repo, head, destination.branch);
      if (!branchChecks) return undefined;
      const named = new Set(namedFailedChecks(record.delivery));
      return branchChecks.failed.every((check) => named.has(check)) &&
        (everyFailureDiagnosed(record.delivery) || everyFailureOnMain(record.delivery)) &&
        !overridePasses(record.delivery, "checks", head, branchChecks)
        ? { branchChecks }
        : undefined;
    }
    const prUrl = changePageUrl(repo.host.kind, host, `${owner}/${name}`, prNumber);
    const saved = changes.find(
      (item) =>
        item.repoId === destination.repoId &&
        item.head.branch === destination.branch &&
        sameRequestLink(item.handle?.url, prUrl),
    );
    const current = sameRequestLink(record.delivery.prUrl, prUrl);
    const red = current
      ? record.delivery.headSha === head && currentCheckStatus(record.delivery) === "red"
      : saved?.versions.at(-1)?.head === head && saved.versions.at(-1)?.checks?.state === "red";
    if (
      !red ||
      (current && failedBatch(record.delivery, head)) ||
      overridePasses(record.delivery, "checks", head, prUrl)
    )
      return undefined;
    return { head, prNumber, prUrl };
  }

  /**
   * The captain's care from a card's button (INF-562): the same writer and
   * notice as update_task, with the captain as its author and the merge
   * card as where it came from. A refusal is a feed line and the first
   * mate's wake, never a silent no-op.
   */
  careFromCard(card: Card, taskId: string, label: string, care: Rigor): boolean {
    const before = this.core.options.tasks.policiesOf(this.core.options.tasks.get(taskId));
    try {
      this.core.options.tasks.updateFields(
        taskId,
        { policies: { rigor: care }, direction: "the merge card" },
        "captain",
      );
    } catch (caught) {
      if (!(caught instanceof TaskGraphRefusal)) throw caught;
      this.core.options.broadcastEvent({ type: "firstmate_note", text: caught.message, taskId });
      this.cardActionUndone(card, taskId, label, "set-rigor", caught.message);
      return false;
    }
    this.core.policiesChanged(taskId, { rigor: care }, before);
    return true;
  }

  /**
   * The review the captain's Review carefully asks for (INF-1875): the app
   * starts it on the builder's committed version - the one its merge card
   * offered - as soon as the care is on the record. The click is a typed
   * fact starting an operation, never a judgment; the reviewer's brief
   * carries the card the captain read. A task whose record holds no words
   * of the captain's is reviewed against its goal (INF-4072 finding 1).
   * What the app cannot start it says in the feed and wakes the first mate
   * with at once, to start the review as on any Careful task.
   */
  async reviewFromCard(
    card: Card,
    taskId: string,
    label: string,
    /** Where the model picked on the button's menu leads; absent for Auto, the app's choice as before. */
    picked?: Promise<PickTarget>,
  ): Promise<void> {
    const builder = this.core.options.tasks.get(taskId);
    if (!builder || TaskService.isClosed(builder)) return;
    try {
      const target = await picked;
      // A picked model that cannot review now starts nothing, and the press is undone saying why.
      if (target && "miss" in target)
        throw new Error(
          `${target.name}, the model picked on the card, cannot review now: ${target.why}.`,
        );
      const { taskId: reviewId, review: assigned } = await this.core.intake.commissionReview(
        {
          title: `Review: ${builder.title}`,
          intent: builder.intent ?? { goal: builder.goal?.trim() || builder.title, userWords: "" },
          ...(builder.repoId ? { repoId: builder.repoId } : {}),
          ...(target && "named" in target ? { named: target.named } : {}),
          ...(target && "level" in target ? { level: target.level } : {}),
        },
        builder.id,
      );
      const review = this.core.options.tasks.get(reviewId);
      // The review reads the builder's newest commit, which can be newer
      // than the version the merge card offered: the note names both
      // when they differ (INF-3141).
      const offered = builder.delivery?.headSha;
      const at = assigned.head.slice(0, 7);
      const key = review?.key || reviewId;
      const newer = offered && offered !== assigned.head ? offered.slice(0, 7) : undefined;
      if (this.core.options.tasks.get(taskId))
        this.core.options.tasks.note(
          taskId,
          newer !== undefined
            ? assigned.uncommitted
              ? said("recordNoteMergeReviewStartedNewerUncommitted", { key, at, newer })
              : said("recordNoteMergeReviewStartedNewer", { key, at, newer })
            : assigned.uncommitted
              ? said("recordNoteMergeReviewStartedUncommitted", { key, at })
              : said("recordNoteMergeReviewStarted", { key, at }),
          { news: true, data: { reviewTaskId: reviewId } },
        );
      // A pick's line names the model the review routed to, the one picked or its level's.
      const routed = target ? this.core.options.router?.servedChoice(reviewId)?.model : undefined;
      if (routed && this.core.options.tasks.get(taskId)) {
        const line = saidLine(
          said("cardReviewModelStarted", {
            review: review?.key || reviewId,
            model: this.core.options.router?.modelLabel(routed) ?? routed.id,
          }),
        );
        this.core.options.tasks.note(taskId, line.text, {
          news: false,
          data: { said: line.said, reviewTaskId: reviewId },
        });
      }
      this.toldBuilder(
        taskId,
        {
          review: {
            key: review?.key || reviewId,
            head: assigned.head,
            ...(offered && offered !== assigned.head ? { offered } : {}),
            ...(assigned.uncommitted ? { uncommitted: true as const } : {}),
          },
        },
        `review-from-card:${reviewId}`,
      );
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      this.core.options.broadcastEvent({
        type: "firstmate_note",
        text: `${REVIEW_CAREFULLY_WORDS}: the app could not start the review of ${builder.key || builder.id}: ${message}`,
        taskId,
      });
      this.cardActionUndone(card, taskId, label, "start-review", message);
      this.toldBuilder(taskId, { undone: message }, `review-from-card:undone:${this.core.now()}`);
    }
  }

  /**
   * The builder hears what its card's Review carefully press started, on its
   * durable lane: guidance its next or running turn reads, never a turn of
   * its own (`isStandingNotice`).
   */
  private toldBuilder(
    taskId: string,
    outcome:
      | { review: { key: string; head: string; offered?: string; uncommitted?: true } }
      | {
          undone: string;
        },
    once: string,
  ): void {
    const record = this.core.options.tasks.get(taskId);
    if (!record || TaskService.isClosed(record)) return;
    this.core.options.inbox.enqueueSteerOnce(taskId, {
      facts: {
        kind: "review-from-card",
        task: { id: taskId, key: record.key, title: record.title },
        ...outcome,
      },
      once,
    });
    if (this.core.tasks.get(taskId)?.turn.running)
      void this.core.watch.sweepTaskLane(taskId, this.core.now());
  }

  /**
   * A card button the app could not carry out (INF-4072 finding 1): the
   * first mate hears it at once, with the reason, on the task's ref.
   */
  private cardActionUndone(
    card: Card,
    taskId: string,
    label: string,
    undone: CardActionUndone,
    reason: string,
  ): void {
    const record = this.core.options.tasks.get(taskId);
    this.core.hooks().notifyOp(
      {
        facts: {
          kind: "card-action-undone",
          card: { id: card.id, title: card.title },
          task: { id: taskId, key: record?.key || taskId, title: record?.title ?? card.title },
          label,
          undone,
          reason,
          ...(readerWroteCard(this.core.options.tasks, card) ? { readerCard: true as const } : {}),
        },
      },
      "agent",
      taskId,
    );
  }

  /**
   * The captain's Merge anyway click (INF-1137 friction 6): his own word,
   * one click, that the failed checks do not hold the version the card
   * offers. It is the recorded override on the checks for that version
   * (`HoldOverride`), in his name and with the button's words as its
   * reason, so the merge it starts and every other site that reads the
   * checks hold see the same record. A new version brings the hold back.
   */
  passChecksFromCard(
    card: Card,
    target: CheckExceptionTarget,
    label: string,
    written?: string,
  ): void {
    const taskId = card.taskId;
    if (!taskId) return;
    const override: HoldOverride = {
      words: choiceWords(label, card.title, written),
      holds: ["checks"],
      until: "version",
      ...target,
      at: this.core.now(),
    };
    this.core.options.tasks.delivery.recordPermissionRecords(
      taskId,
      { override },
      {
        kind: "note",
        actor: "captain",
        feed: true,
        text: overrideWords(override),
        data: { news: true },
      },
    );
    this.core.overrides.overrideNoticed(taskId, override);
  }
}
