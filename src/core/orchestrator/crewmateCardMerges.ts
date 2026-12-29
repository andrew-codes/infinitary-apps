import { type Card, type MergeEffect, mergeEffectOf } from "@shared/cards";
import { readyPresentation } from "@shared/changePresentation";
import { isForkReview, type MergeReview } from "@shared/mergeReview";
import { currentChange } from "../storage/changeProjection";
import type { MergeReceipt } from "../storage/decisionStore";
import type { CompletionOffer } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import type { CrewmateCardsHost } from "./crewmateCards";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { currentHandoff, mergeHandoff } from "./draftHandoff";
import { pendingMergeLine } from "./settleWords";

/** The one merge a card's actions declare, if any (INF-2744). */
export function mergeOf(
  actions: readonly { effect?: unknown }[] | undefined,
): MergeEffect | undefined {
  for (const action of actions ?? []) {
    const merge = mergeEffectOf(action as Parameters<typeof mergeEffectOf>[0]);
    if (merge) return merge;
  }
  return undefined;
}

/**
 * The app's own merge from a crewmate's merge card (INF-2744), and the
 * offer a merge card's click approves: whether the app takes the merge,
 * the approval it keeps or the merge it sends at once, the merging line in
 * place of the buttons, and the buttons back when that merge is refused. A
 * crewmate's cards compose it (`CrewmateCards`).
 */
export class CrewmateCardMerges {
  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: CrewmateCardsHost,
    private readonly mergeReviewOf: (taskId: string, reviewId: string) => MergeReview | undefined,
  ) {}

  /**
   * Whether the app merges from this merge card itself (INF-2744): the one
   * merge gate lets the app through - autonomy on, no hold on the task, and
   * no asks-first declaration on the card. A review the app cannot keep -
   * one that merges past the branch rules - stays the captain's click.
   */
  appMergesFromCard(taskId: string, merge: MergeEffect, decision?: number | null): boolean {
    const record = this.options.tasks.get(taskId);
    if (!record) return false;
    const target = merge.review
      ? this.mergeReviewOf(taskId, merge.review)
      : record.delivery?.checkTarget;
    if (target && (target.skips || isForkReview(target))) return false;
    const mode = merge.review ? "merge-pr" : this.host.mergeModeFor(taskId);
    return (
      this.host.settling.settle.mergeRefusal(record, mode, "app", merge.asksFirst, {
        review: merge.review,
        decision,
      }) === undefined
    );
  }

  /**
   * The app's merge from this card waits while a direction that may forbid it
   * is first read. The card went up with the captain's buttons, so they may
   * merge it meanwhile, and the app comes back to it once that read ended.
   */
  mergeOnceHeard(taskId: string, merge: MergeEffect): void {
    const record = this.options.tasks.get(taskId);
    if (!record) return;
    this.host.mergeDirections
      ?.heard(record, merge.review)
      ?.then(() => this.mergeOpenCards(taskId))
      .catch((caught: unknown) => {
        console.warn("[crew] a merge card held for a direction could not go on:", caught);
      });
  }

  /**
   * The app merges from each of a task's merge cards already up, as it does
   * from a card that goes up under autonomy, and the first mate is not woken:
   * the captain set the task to merge on its own (INF-2744), or the read a
   * card waited for ended (`mergeOnceHeard`). A card the app cannot take -
   * asks first, a hold, a merge past the branch rules - stays the captain's,
   * and one it took keeps no wait on them.
   */
  mergeOpenCards(taskId: string): void {
    let took = false;
    // Each card's approval stands on its own: one for another pull request
    // waits beside an approval that already stands (INF-2746).
    for (const card of this.host.cards.values()) {
      if (card.taskId !== taskId || card.author !== "crewmate") continue;
      const merge = mergeOf(card.actions);
      const record = this.options.tasks.get(taskId);
      if (!merge || !record) continue;
      if (!this.appMergesFromCard(taskId, merge)) {
        this.mergeOnceHeard(taskId, merge);
        continue;
      }
      const head = this.host.mergeDirections?.questionHead(record, merge.review);
      if (!this.mergeFromCard(taskId, card.id, merge, undefined, head)) continue;
      if (record.delivery?.captainWait?.cardId === card.id)
        this.options.tasks.delivery.clearCaptainWait(taskId);
      this.showMerging(taskId, card);
      took = true;
    }
    // The crewmate may already be idle, so no turn's end runs the approval.
    if (took)
      void this.host.settling.kept.runMergeAuthorization(taskId).catch((caught: unknown) => {
        console.warn("[crew] kept merge could not run:", caught);
      });
  }

  showMerging(taskId: string, card: Card, direction?: MergeReceipt["direction"]): void {
    const autonomy = this.options.tasks.policiesOf(this.options.tasks.get(taskId))?.autonomy;
    this.host.cards.put({
      ...card,
      actions: [],
      body: `${pendingMergeLine(autonomy?.source ?? "project", direction, autonomy?.source === "task" ? autonomy.direction : undefined)}${card.body}`,
    });
  }

  /**
   * The app approves the merge on the card that just went up, as the
   * captain's click would (INF-2744): a pull request's merge keeps an
   * approval the host runs once its crewmate is idle and the checks pass;
   * a local merge waits for the crewmate's turn to end and merges. The
   * first mate is not woken for it. Returns whether the app took it.
   */
  mergeFromCard(
    taskId: string,
    cardId: string,
    merge: MergeEffect,
    direction?: import("../storage/taskRecords").MergeAuthorization["direction"],
    questionHead?: string,
  ): boolean {
    const shown = this.host.cards.get(cardId);
    if (!shown) return false;
    // A merge the app sends now gives the card back its buttons when it is
    // refused, so the merge is never left with no one (INF-2746).
    const mergeNow = (mode: "land" | "merge-pr") => {
      void this.host.settling.settle
        .reportCardSettle(
          taskId,
          mode,
          undefined,
          merge.proceedWithOpen,
          merge.after,
          "app",
          direction,
          questionHead,
        )
        .then((result) => {
          if (!result.ok && !result.localConflict) this.restoreButtons(taskId, shown);
        });
      return true;
    };
    if (!merge.review && this.host.mergeModeFor(taskId) === "land") return mergeNow("land");
    const kept = this.host.settling.approvals.authorizeMerge(
      taskId,
      {
        cardId,
        ...(shown.lifecycleId ? { lifecycleId: shown.lifecycleId } : {}),
        ...(shown.offerId ? { offerId: shown.offerId } : {}),
        actionId: "merge",
      },
      merge.proceedWithOpen ?? false,
      merge.review,
      { after: merge.after, issuer: direction ? "direction" : "autonomy", direction, questionHead },
    );
    if (kept || merge.review) return kept !== undefined;
    // A change the app keeps no approval for - no project's host with
    // checks, such as a plain Git host - merges now, through the same
    // gates as the captain's click (INF-2744).
    return mergeNow("merge-pr");
  }

  /**
   * The app's merge from a card was refused: the card it took is put back
   * as it went up, with the captain's buttons, while the task is open and
   * the card still shows only the merging line. With its crewmate idle no
   * close-out is coming to release it, so it reaches the stage now. The put
   * gives it a new offer, so the offer kept when it went up moves to that
   * one, or the captain's press on the returned card would name no kept
   * offer and be refused (#1135).
   */
  private restoreButtons(taskId: string, shown: Card): void {
    const record = this.options.tasks.get(taskId);
    const current = this.host.cards.get(shown.id);
    if (!record || TaskService.isClosed(record) || !current || current.actions.length > 0) return;
    if (current.lifecycleId !== shown.lifecycleId) return;
    this.host.cards.put(shown);
    if (!this.host.settling.locks.working(taskId)) this.host.cards.releaseHeld(shown.id);
    const offerId = this.host.cards.get(shown.id)?.offerId;
    const offers = this.options.tasks.get(taskId)?.delivery?.completionOffers ?? [];
    const kept = (offer: CompletionOffer) =>
      offer.cardId === shown.id && offer.offerId === shown.offerId;
    if (!offerId || offerId === shown.offerId || !offers.some(kept)) return;
    this.options.tasks.delivery.recordPermissionRecords(taskId, {
      completionOffers: offers.map((offer) => (kept(offer) ? { ...offer, offerId } : offer)),
    });
  }

  /**
   * A merge card's offer went up (FI3-304). It replaces any standing merge
   * approval - the crewmate is asking again - and, when its checks were
   * just read green, its offer is kept with the head they read: the
   * baseline a click on exactly that offer approves. An offer that shows
   * the same content at another head is ambiguous and keeps no baseline.
   * The change it was shown for is kept apart from the baseline (INF-2490):
   * an offer that approves no head still refuses its click once another
   * change is current.
   */
  recordCompletionOffer(
    taskId: string,
    cardId: string,
    checked: boolean,
    presentation: { revision: number; head: string } | undefined,
    continues: boolean,
    contribution = false,
  ): void {
    // A new merge card for the current change asks again; an approval of
    // another of the task's pull requests stands beside it (INF-2744).
    if (!contribution) this.host.settling.approvals.askAgain(taskId, undefined);
    const record = this.options.tasks.get(taskId);
    const offerId = this.host.cards.get(cardId)?.offerId;
    const head = presentation?.head ?? record?.delivery?.headSha;
    // The offer is for the task's current change, whoever opened it (INF-2490).
    const prNumber = record ? currentChange(record.delivery, record.branch).number : undefined;
    if (!record || !offerId || !head) return;
    const offers = record.delivery?.completionOffers ?? [];
    const same = (offer: { cardId: string; offerId: string }) =>
      offer.cardId === cardId && offer.offerId === offerId;
    const ambiguous = offers.some((offer) => same(offer) && offer.headSha !== head);
    const baseline =
      !ambiguous &&
      (checked || presentation !== undefined) &&
      (prNumber !== undefined || presentation !== undefined);
    if (!baseline && prNumber === undefined) {
      if (ambiguous)
        this.options.tasks.delivery.recordPermissionRecords(taskId, {
          completionOffers: offers.filter((offer) => !same(offer)),
        });
      return;
    }
    const handoff = mergeHandoff(record.delivery);
    const draft = currentHandoff(record.delivery);
    this.host.keepOffer(taskId, offers, {
      ...(handoff &&
      !contribution &&
      baseline &&
      record.delivery?.headSha === head &&
      handoff.number === prNumber
        ? draft?.draft
          ? { sendRound: draft.round }
          : !handoff.draft
            ? { afterDraft: handoff.round }
            : {}
        : {}),
      cardId,
      offerId,
      headSha: head,
      ...(prNumber === undefined ? {} : { shownFor: prNumber }),
      ...(baseline && prNumber !== undefined ? { prNumber } : {}),
      ...(continues ? { continues: true as const } : {}),
      ...(baseline && presentation
        ? {
            presentationRevision: presentation.revision,
            presentationContentHash: readyPresentation(record.delivery?.presentation)?.contentHash,
          }
        : {}),
      at: this.host.now(),
    });
  }
}
