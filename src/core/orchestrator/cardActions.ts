import { randomUUID } from "node:crypto";
import { needsOwnSettings } from "@shared/cardShellClicks";
import {
  anythingElseOf,
  type Card,
  type CardActionSource,
  type CardAnswer,
  type CardThread,
  cardAnswerer,
  mergeEffectOf,
  onStage,
  type ShellEffect,
  scriptChooser,
} from "@shared/cards";
import { readyPresentation } from "@shared/changePresentation";
import { choiceWords } from "@shared/holds";
import * as m from "@shared/i18n/messages.generated";
import { notAllowedAsks, unreadableRowAnswers } from "@shared/integrations";
import type { InvokeRequest } from "@shared/ipc";
import { SHARE_AGREEMENT_FIELD, SHARE_AGREEMENT_VALUE } from "@shared/listingShare";
import { tickedRequests } from "@shared/liveValidation";
import { heldMerges } from "@shared/mergeHeld";
import { isTurnReferencedFile } from "@shared/pictureSets";
import { keptDraftOfAnswers } from "@shared/putOff";
import { asksSecondRead } from "@shared/reviewAdvice";
import { hasModelMenu } from "@shared/reviewModels";
import { SECRET_BRING_CARD_WORDS } from "@shared/secretBring";
import { SECRET_ASK_CARD_WORDS, SECRET_USE_CARD, secretRowsProblem } from "@shared/secrets";
import type { TaskBrowserHandle } from "@shared/taskBrowser";
import type { MarkedThrough } from "@shared/through";
import { ACTION_VALUE_MAX_BYTES } from "../../shared/plugins/bridge";
import { askedFromAView, askingViewLists } from "../askedFromAView";
import { throughNow } from "../askedFromTheCommand";
import { browserPolicyResult, isOpenBrowser } from "../browser/browserPolicy";
import type { BrowserReturned, BrowserSlotFree, PageUnanswered } from "../browser/taskBrowsers";
import { CARD_DRAFTS_CHANGE } from "../connection/cardCompatibility";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import { MOVE_FROM_A_VIEW, SECRETS_FROM_A_VIEW } from "../secrets/fromAWindow";
import { checklistApprovesNothing, StaleValidationDecisionError } from "../tasks/liveValidation";
import { TaskService } from "../tasks/taskService";
import { answerTaskChoice } from "./answerTaskResponse";
import { cardClickHolds } from "./automaticChoice";
import { carriedText, type WakeChoice } from "./captainWakes";
import { CardBrowserClicks } from "./cardBrowserClicks";
import { CardDecisionActions } from "./cardDecisionActions";
import { cardEmitter, FIRSTMATE_CARD_PREFIX } from "./cardEmit";
import type { CardInteractionEvidence } from "./cardEvidence";
import { CardForgeSignIns } from "./cardForgeSignIns";
import { CardReplies } from "./cardReplies";
import type { CardService } from "./cardService";
import {
  chromeValue,
  forCrewmate,
  gestureSchema,
  interactionOf,
  type KeptCarried,
  keepCarried,
  keptPictures,
  type NotePress,
  withoutCarried,
} from "./cardSubmissionValue";
import { CardWriteAsks } from "./cardWriteAsks";
import { yesSaid } from "./cardYeses";
import { recordMergeClick } from "./carefulRepair";
import type { CrewCore } from "./crewCore";
import { SUPERVISOR_STEER } from "./crewRuntime";
import { currentHandoff } from "./draftHandoff";
import type { WriteAskSent } from "./githubGateway";
import type { TakenCard } from "./integrationAsks";
import { type CardStillAsking, stillAskingOf } from "./keepsOpen";
import { standingAuthorization } from "./mergeAuthorization";
import { MergeCardActions } from "./mergeCardActions";
import { filesRefusal as taskFilesRefusal } from "./messageHandover";
import { PlanCritiques } from "./planCritiques";
import type { ProjectFilter } from "./projectFilter";
import { ReviewAdvices } from "./reviewAdvices";
import { reviewedTaskOf } from "./reviewCard";
import { reviewHistory } from "./reviewHistory";
import { ReviewModelMenu } from "./reviewModelMenu";
import { decliningAction, parseRunCardArg, rowOwnAnswers } from "./runCards";
import { holdsMerge, localConflictFills, type MergeBehind } from "./settleCardFacts";
import { type ChoiceSource, clickOnlyForVoice } from "./voiceClickOnly";
import type { TypedWake } from "./wakes";

/** Typed refusal lets non-UI consumers retain the open card rather than accept it. */
export class CardChoiceUnavailableError extends Error {
  constructor(
    reason:
      | "not-ready"
      | "task-closed"
      | "undeclared"
      | "action-changed"
      | "merge-behind"
      | "merge-redrawn"
      | "nothing-ticked"
      | "click-only" = "not-ready",
    behind?: MergeBehind,
  ) {
    super(
      reason === "merge-behind"
        ? mergeBehindRefusal(behind)
        : reason === "merge-redrawn"
          ? "This card changed while you were reading it, so I did not merge. Read it again before you choose."
          : reason === "click-only"
            ? // i18n-exempt: served only to a call's voice, which says it in its own words
              "This choice stays the captain's own click on the screen, even after a spoken yes."
            : reason === "nothing-ticked"
              ? "Tick at least one check to accept it, or choose another option."
              : reason === "action-changed"
                ? "This action changed or still waits for other work. Read its current card before confirming."
                : reason === "undeclared"
                  ? "This choice is not offered on this card. Choose one of its available options."
                  : reason === "task-closed"
                    ? "This choice is not available. Its task is no longer open."
                    : "This choice is not ready. Wait for the card to return.",
    );
  }
}

/** A choice the captain's own command or a call's voice made says so (INF-3898 piece 2). */
function throughFact(): { through?: MarkedThrough } {
  const through = throughNow();
  return through ? { through } : {};
}

/**
 * The refused click on a merge card behind its change (INF-4031): what
 * changed, and that the card now shows it, since the refusal holds or
 * redraws the card at once.
 */
function mergeBehindRefusal(behind: MergeBehind | undefined): string {
  if (behind?.conflict) return m.mergeLocalConflict(localConflictFills(behind.conflict));
  if (behind?.why === "earlier") return m.mergeRefusedEarlier();
  if (behind?.why === "unpushed") return m.mergeRefusedUnpushed();
  if (behind?.why === "committed") return m.mergeRefusedCommitted();
  if (behind?.why === "other")
    return "Another pull request became this task's current change after this card went up, so I did not merge. The card now says so.";
  const version = behind?.current ? `, ${behind.current.slice(0, 7)},` : "";
  return `A newer version${version} was pushed after this card went up, so I did not merge. The card now shows it.`;
}

/**
 * The captain's card actions (docs/card-threads.md): a click on a card's
 * button, dispatched on its declared effect, a reply typed under a card,
 * a crewmate's kept write sent on the captain's click, and an ordinary
 * read's close told to its author. Shares the crew's state through
 * `CrewCore`, and composes the merge card's part (`MergeCardActions`), a
 * request card's browser (`CardBrowserClicks`) and the held writes a card
 * answers (`CardWriteAsks`).
 */
export { forgeHostOfSignIn } from "./cardForgeSignIns";

export class CardActions {
  readonly merges: MergeCardActions;
  /** The model menu on Critique, Advise and Review carefully (docs/delivery-rigor.md, "Choosing the model that reviews"). */
  readonly reviewModels: ReviewModelMenu;
  private readonly decisions: CardDecisionActions;
  private readonly browsers: CardBrowserClicks;
  private readonly forgeSignIns: CardForgeSignIns;
  readonly writeAsks: CardWriteAsks;
  private readonly replies: CardReplies;

  constructor(private readonly core: CrewCore) {
    this.merges = new MergeCardActions(core);
    this.reviewModels = new ReviewModelMenu(core);
    this.decisions = new CardDecisionActions(core, (card, reviewId, source, choice) =>
      this.reviewChoice(card, reviewId, source, choice),
    );
    this.browsers = new CardBrowserClicks(core, {
      taskTitle: (taskId) => this.taskTitle(taskId),
      steerChoice: (taskId, card, source, choice, browserGone) =>
        this.steerChoice(taskId, card, source, choice, browserGone),
    });
    this.forgeSignIns = new CardForgeSignIns(core);
    this.writeAsks = new CardWriteAsks(core);
    this.replies = new CardReplies(core, {
      captainFrom: () => this.captainFrom(),
      browserHeldFor: (card) => this.browsers.browserHeldFor(card),
    });
  }

  /** At start, tell each asker what a stop left untold of a press (`CardWriteAsks.tellCutPresses`). */
  tellCutPresses(cut: Parameters<CardWriteAsks["tellCutPresses"]>[0]): void {
    this.writeAsks.tellCutPresses(cut);
  }

  finishForgeSignIn(host: string, name?: string, options?: { suppressWake?: boolean }): boolean {
    return this.forgeSignIns.finish(host, name, options);
  }

  /** A reply as a window or the phone sends it (`inf:cards:reply`), with the filter it came with. */
  replyFromView(
    cardId: string,
    payload: InvokeRequest<"inf:cards:reply">[1],
    submission: unknown,
    projectFilter: ProjectFilter | null,
  ): CardThread {
    const reply: Exclude<typeof payload, string> =
      typeof payload === "string" ? { text: payload } : payload;
    const thread = this.replyToCard(
      cardId,
      reply.text ?? "",
      reply.images,
      submission,
      reply.answers,
      reply.files,
      reply.notes,
      undefined,
      projectFilter,
      reply.attachedFiles,
    );
    // A window or the phone sends its card field whole and empties it. The
    // captain's command sends words typed elsewhere, a call's voice words it
    // heard, and a view that keeps no drafts sent a field of its own, so the
    // field the draft keeps stays.
    if (!throughNow() && (!askedFromAView() || askingViewLists(CARD_DRAFTS_CHANGE)))
      this.core.options.emptyCardField?.(thread.cardId);
    return thread;
  }

  /**
   * The captain's Send my picks or Not now on a rule's run card (docs/automation.md,
   * "A run's card"), already checked against the offer it showed and, for a
   * send, a whole reading of it (`RunCards.complete`): each row the host
   * kept for that offer, whose own card still shows the offer drawn there,
   * is answered through a click on its own card at that offer, with the
   * row's choice, or its own way to say no, and only the answers to its own
   * fields. A row that joined or changed since, or whose card refuses, stays
   * open, and the run card raised next lists it again.
   */
  answerRunCard(
    runCard: Card,
    arg: string | undefined,
    answers: readonly CardAnswer[] | undefined,
    source: ChoiceSource = "chrome",
  ): void {
    const parsed = parseRunCardArg(arg);
    if (!parsed || !runCard.offerId) return;
    const runs = this.core.cards.runs;
    runs.holding(() => {
      for (const { row, drawn } of runs.answerable(parsed.ruleId, runCard.offerId ?? "")) {
        const card = row.card;
        const choice = answers?.find((answer) => answer.name === drawn.field)?.values[0];
        const picked =
          parsed.answer === "decline"
            ? decliningAction(card)
            : card.actions.find((action) => action.id === choice);
        if (!picked) continue;
        try {
          this.act(
            card.id,
            picked.id,
            source,
            { answers: rowOwnAnswers(drawn, answers) },
            {
              id: randomUUID(),
              offerId: drawn.offerId,
              ...(drawn.lifecycleId ? { lifecycleId: drawn.lifecycleId } : {}),
            },
          );
          runs.noteAnswered(card.id, picked.label);
        } catch (caught) {
          console.warn(`[crew] a run card's row ${card.id} was not answered:`, caught);
        }
      }
    });
  }

  /** A reply typed under a card; its owner is `CardReplies`. */
  replyToCard(...args: Parameters<CardReplies["replyToCard"]>): CardThread {
    return this.replies.replyToCard(...args);
  }

  replyNotDelivered(taskId: string, title: string, why: string): void {
    this.replies.replyNotDelivered(taskId, title, why);
  }

  private refusePictureSet(taskId: string | undefined, count: number): void {
    this.replies.refusePictureSet(taskId, count);
  }

  refuseNotePictures(card: Card, press: NotePress | undefined): void {
    this.replies.refuseNotePictures(card, press);
  }

  notePress(value: unknown): NotePress | undefined {
    return this.replies.notePress(value);
  }

  replyWithEndedClose(cardId: string, press: NotePress): void {
    this.replies.replyWithEndedClose(cardId, press);
  }

  filesRefusal(...args: Parameters<CardReplies["filesRefusal"]>): Error | undefined {
    return this.replies.filesRefusal(...args);
  }

  notePressRefusal(card: Card, press: NotePress): Error | undefined {
    return this.replies.notePressRefusal(card, press);
  }

  replyWithNotePress(card: Card, press: NotePress, closesTask: boolean): void {
    this.replies.replyWithNotePress(card, press, closesTask);
  }

  /** A task's title for a feed line, or what the caller had when there is no record. */
  taskTitle(taskId: string | null | undefined): string {
    if (!taskId) return "a task";
    return this.core.options.tasks.get(taskId)?.title ?? taskId;
  }

  /**
   * A card action (cards/tasks/agents P1): the host dispatches on the
   * action's declared EFFECT and never on its id. A settle effect runs the
   * host settle for the card's task (a merge resolved from the delivery
   * posture); an open effect is handed to the shell; a host effect is one
   * of the agent-down cards' own operations; no effect is a reply - an
   * [fm-op] for a Firstmate card, a steer for a crewmate's. Returns the
   * shell-level effect the renderer applies, if any; card bookkeeping
   * happens here.
   *
   * A footer click carries the answers to the questions the body asked with
   * its own form (inline decisions, contract 4.22): they ride the choice's
   * wake in words, and a closing choice records them on the card row and
   * the task's `card_resolved` event.
   */
  act(
    cardId: string,
    actionId: string,
    source: ChoiceSource = "chrome",
    value?: unknown,
    submission?: unknown,
  ): { effect?: ShellEffect } {
    // The captain's own press: their click, or a call's voice pressing for them.
    const captains = source === "chrome" || source === "voice";
    // A voice's press records as the captain's controls, marked through the
    // voice (`throughFact`), so the saved choice and wakes keep their shape.
    const hand: CardActionSource = source === "voice" ? "chrome" : source;
    // The version the captain chose from: the stage's, while a revision
    // waits on its author's close-out.
    const card = this.core.cards.shown(cardId);
    if (!card) return {};
    // A reviewer's question is the builder's to answer once its review closed.
    const asked = reviewedTaskOf(card, this.core.options.tasks) ?? card.taskId;
    const associated = asked
      ? this.core.options.tasks.get(asked)
      : (this.core.options.tasks.capture.openCardTaskFor(card.id) ??
        this.core.options.tasks.capture.taskForCard(card.id));
    const taskUnavailable = Boolean(
      (asked && !associated) || (associated && TaskService.isClosed(associated)),
    );
    if (!onStage(card) || card.status !== "ready" || taskUnavailable) {
      throw new CardChoiceUnavailableError(taskUnavailable ? "task-closed" : "not-ready");
    }
    // Admit only an action declared by the shown offer, before any choice
    // bookkeeping. Resolution can close the card's answer task as well.
    const chosen = card.actions.find((action) => action.id === actionId);
    if (!chosen) {
      // A Merge the app took off a card behind its change (INF-4031) says why.
      const behind = heldMerges(card.body)?.some((held) => held.id === actionId)
        ? this.merges.mergeBehind(card, associated)
        : undefined;
      if (holdsMerge(behind)) throw new CardChoiceUnavailableError("merge-behind", behind);
      // A Secrets card drawn again, as when a use joined or left its rows, offers
      // new passes: a click on its older offer answers no row, and the card
      // shows its current list (docs/secrets.md, "Uses that wait together").
      if (card.author === "host" && card.id.startsWith(SECRET_USE_CARD)) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      throw new CardChoiceUnavailableError("undeclared");
    }
    // A put-off (INF-3846 piece 3) is kept only on the captain's own press,
    // never a body's script; the frame is never offered it (`bridgeActionIds`).
    if (chosen.until && !captains) throw new CardChoiceUnavailableError("undeclared");
    // What stays the captain's click even after a spoken yes (`clickOnlyForVoice`).
    if (
      source === "voice" &&
      clickOnlyForVoice(
        chosen,
        cardClickHolds(associated?.delivery, card).skippingReviews,
        chromeValue(value)?.answers,
      )
    )
      throw new CardChoiceUnavailableError("click-only");
    // Keep on an ask card goes with its typed values on `inf:secrets:keep`, never
    // as a choice: a window or phone that draws no field, an older one, sends it
    // here, and the card stays up saying where to answer (docs/secrets.md).
    if (chosen.effect?.kind === "host" && chosen.effect.op === "secrets-keep")
      throw new Error(SECRET_ASK_CARD_WORDS.elsewhere);
    // Bring into Secrets goes with its ticked rows on `inf:secrets:bring`, never as a choice.
    if (chosen.effect?.kind === "host" && chosen.effect.op === "secrets-bring")
      throw new Error(SECRET_BRING_CARD_WORDS.fine);
    // A window too old to show the offered control must not consume its card.
    if (
      askedFromAView() &&
      needsOwnSettings(chosen.effect, {
        move: askingViewLists(MOVE_FROM_A_VIEW),
        secrets: askingViewLists(SECRETS_FROM_A_VIEW),
      })
    )
      throw new Error(m.viewFromHomeOnlyThere());
    if (chosen.effect?.kind === "host") {
      this.core.hostOps.checkFseventsdPress(card, chosen.effect, source);
      this.core.hostOps.checkSettingPress(card, chosen.effect, source);
    }
    this.core.hostOps.checkTerminalStep(chosen, source, card.taskId);
    // A frame value belongs only to a frame reply, never a host effect; a
    // footer click's value is only ever its answers.
    let valueJson: string | undefined;
    if (source === "frame" && value !== undefined) {
      const json = JSON.stringify(value);
      if (json === undefined || Buffer.byteLength(json, "utf8") > ACTION_VALUE_MAX_BYTES) {
        throw new Error("Card settings must be JSON no larger than 4,096 bytes.");
      }
      valueJson = json;
    }
    // A body script's own choice carries nothing from the card's field.
    const chrome = captains ? chromeValue(value) : undefined;
    const answers = chrome?.answers;
    const decisionTaskId = card.taskId ?? associated?.id;
    if (
      source === "frame" &&
      (chosen.effect || chosen.care || asksSecondRead(chosen) || chosen.sendDraft)
    ) {
      throw new Error("This action is available only from the card controls.");
    }
    // A pick on the button's model menu rides only its own press (`hasModelMenu`).
    const reviewModel = hasModelMenu(chosen) ? chrome?.reviewModel : undefined;
    const pickTarget = () => reviewModel && this.reviewModels.target(card, chosen, reviewModel);
    if (chosen.critique)
      return new PlanCritiques(this.core).press(card, anythingElseOf(answers), pickTarget());
    if (chosen.advise)
      return new ReviewAdvices(this.core).press(card, anythingElseOf(answers), pickTarget());
    // An approval card's rows are read off these answers once the card
    // resolves, so a row that reads as no choice the card offers refuses the
    // click here, before any row is taken or any write runs.
    const unreadable =
      card.author === "host" && chosen.effect?.kind === "request_write" && chosen.effect.integration
        ? unreadableRowAnswers(
            answers,
            card.taskId ? this.core.buildRows.offeredChoices(card.taskId, card.id) : () => [],
          )
        : [];
    // A Secrets card's rows: a box read as no answer it offers runs nothing,
    // and an allow with every row unticked allows nothing.
    const rows =
      card.author === "host" &&
      chosen.effect?.kind === "host" &&
      chosen.effect.op === "secrets-decision"
        ? secretRowsProblem(answers, chosen.effect.arg)
        : undefined;
    if (rows === "nothing-ticked") throw new CardChoiceUnavailableError("nothing-ticked");
    if (rows) unreadable.push(...rows.unreadable);
    if (unreadable.length > 0)
      throw new Error(
        `Nothing ran: the answer for ${unreadable.join(", ")} is not one this card offers. Read the card again and choose.`,
      );
    if (
      card.taskId &&
      this.core.options.browserDisabled?.(card.taskId) &&
      isOpenBrowser(chosen.effect)
    ) {
      throw new Error(browserPolicyResult().text);
    }
    // The request stays with the page (docs/task-browser.md, "Asking for
    // help"): the captain's open-browser click on a request card hands him
    // its browser and leaves the card up, docked beside the page with its
    // thread, until his Return control closes it. A card whose browser is
    // gone is answered as before, so its crewmate hears that it was gone.
    if (
      captains &&
      chosen.effect?.kind === "open" &&
      chosen.effect.target === "browser" &&
      !chosen.effect.savedSignIn &&
      card.attachment?.kind === "browser" &&
      card.attachment.handoff &&
      card.taskId &&
      card.attachment.taskId === card.taskId &&
      !this.browsers.cardBrowserGone(card.taskId, card.attachment)
    )
      return this.browsers.openBrowserBesideCard(card, { id: chosen.id, label: chosen.label });
    // The record keeps the task as it stood before this choice moves it
    // (docs/card-evidence.md), beside what the shell said it showed.
    const context = decisionTaskId
      ? this.core.options.tasks.capture.decisionContext(decisionTaskId)
      : undefined;
    const evidence: CardInteractionEvidence = {
      source: hand,
      ...(submission !== undefined ? { submission } : {}),
      ...(valueJson !== undefined ? { frameValue: valueJson } : {}),
      ...(context ? { context } : { contextGap: decisionTaskId ? "task-missing" : "no-task" }),
    };
    const by = captains ? "captain" : scriptChooser(card.author);
    // Resolution records the choice and its true source, not operation
    // success. All actions retire their card before external work starts.
    // An answer task closes on this very resolution (Task B), so its
    // crewmate is gone: the choice has nowhere to round-trip to.
    const effect = chosen.effect;
    // The one merge effect (INF-2744), whichever pull request it names.
    const merge = mergeEffectOf(chosen);
    if (chosen.sendDraft) {
      const gesture = submission === undefined ? undefined : gestureSchema.safeParse(submission);
      if (
        !captains ||
        chosen.effect ||
        chosen.care ||
        chosen.passes ||
        !card.taskId ||
        !card.offerId ||
        chosen.sendDraft !== this.merges.sendOnlyRound(card) ||
        !this.core.options.sendDraftOnly ||
        (gesture &&
          (!gesture.success ||
            gesture.data.remounted ||
            gesture.data.offerId !== card.offerId ||
            gesture.data.lifecycleId !== card.lifecycleId))
      )
        throw new CardChoiceUnavailableError("action-changed");
    }
    if (
      merge &&
      !merge.review &&
      (associated?.delivery?.completionOffers?.some(
        (o) => o.cardId === card.id && o.offerId === card.offerId && !!o.sendRound,
      ) ||
        currentHandoff(associated?.delivery)?.draft)
    )
      throw new CardChoiceUnavailableError("action-changed");
    // A merge click merges the change its card was shown for, at the version
    // it showed: a card behind its change is refused (`mergeBehind`), and
    // the card is held or redrawn at once, so the next look shows why.
    if (merge && !merge.review && associated) {
      if (this.merges.unboundStoryClick(card, associated)) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      const behind = this.merges.mergeBehind(card, associated);
      if (holdsMerge(behind)) {
        this.core.cards.refreshSettleFacts([associated.id]);
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("merge-behind", behind);
      }
    }
    const exception =
      chosen.passes === "checks" && captains
        ? this.merges.exceptionFromClick(card, actionId)
        : undefined;
    if (chosen.passes === "checks" && captains && !exception)
      throw new CardChoiceUnavailableError("action-changed");
    // The captain's merge click mints his approval of the offer he was
    // reading, in the resolution's own transaction (FI3-304). A frame or
    // agent never reaches here with a settle effect, so nothing else can.
    // An approval of another pull request than the one whose approval
    // stands waits its turn, and the host runs it then (INF-2746).
    let queued = false;
    const approve =
      captains &&
      card.taskId &&
      merge &&
      (merge.review || this.merges.mergeModeFor(card.taskId) === "merge-pr")
        ? () => {
            queued =
              this.core.settling.approvals.authorizeMerge(
                card.taskId as string,
                {
                  cardId: card.id,
                  ...(card.lifecycleId ? { lifecycleId: card.lifecycleId } : {}),
                  ...(card.offerId ? { offerId: card.offerId } : {}),
                  actionId,
                  ...interactionOf(submission),
                },
                merge.proceedWithOpen ?? false,
                merge.review,
                { after: merge.after },
              ) === "queued";
          }
        : undefined;
    // A card for a step only the captain can do (docs/required-actions.md).
    const stepCard = Boolean(card.taskId && associated?.delivery?.captainAction);
    // The captain's no on it - the app's Decline, which such a card always
    // takes - drops the step and closes the card (INF-7234), instead of
    // reaching its thread the way It failed does.
    const declinesStep = stepCard && captains && chosen.declines === true && !effect;
    const confirming = effect?.kind === "host" && effect.op === "confirm-required-action";
    const consequentialMerge = card.requiredActions !== undefined && merge !== undefined;
    if ((confirming || consequentialMerge || declinesStep) && submission !== undefined) {
      const gesture = gestureSchema.safeParse(submission);
      if (
        !gesture.success ||
        gesture.data.remounted ||
        gesture.data.offerId !== card.offerId ||
        gesture.data.lifecycleId !== card.lifecycleId
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError(merge ? "merge-redrawn" : "action-changed");
      }
    }
    if (effect?.kind === "host" && effect.op === "confirm-required-action") {
      if (this.core.cards.get(card.id)?.awaiting === "answer")
        throw new CardChoiceUnavailableError("not-ready");
      const [id, generation] = (effect.arg ?? "").split(":");
      const action = associated?.delivery?.captainAction;
      if (
        !id ||
        id !== card.taskId ||
        !action ||
        action.generation !== Number(generation) ||
        action.presentedGeneration !== Number(generation) ||
        !this.core.options.tasks.delivery.captainActionReady(id)
      ) {
        if (id && this.core.options.tasks.delivery.captainActionReady(id)) {
          this.core.cards.presentRequiredAction(id);
          this.core.cards.showOpenCard(action?.cardId ?? card.id);
        }
        throw new CardChoiceUnavailableError("action-changed");
      }
    }
    const carryOffer =
      captains && merge && card.taskId
        ? () => {
            if (card.requiredActions !== undefined && card.offerId)
              this.core.options.tasks.delivery.declareRequiredActions(card.taskId as string, {
                cardId: card.id,
                offerId: card.offerId,
                actions: card.requiredActions,
                head: merge.review
                  ? this.core.crewmateCards.mergeReviewOf(card.taskId as string, merge.review)
                      ?.headSha
                  : (readyPresentation(associated?.delivery?.presentation)?.head ??
                    associated?.delivery?.headSha),
              });
            else if (associated?.delivery?.requiredActionOffer)
              this.core.options.tasks.delivery.recordPermissionRecords(card.taskId as string, {
                requiredActionOffer: undefined,
              });
            // Which card's after-merge steps the captain saw, for a merge
            // with no kept approval to say it (INF-4574).
            if (!merge.review && card.offerId)
              recordMergeClick(this.core.options.tasks, associated, card, this.core.now());
            approve?.();
          }
        : approve;
    const validationDecision = associated?.delivery?.liveValidation?.permissions.some(
      (item) => item.state === "requested" && item.decision?.card === card.id,
    );
    if (validationDecision) {
      if (
        !associated?.delivery?.liveValidation?.permissions.some(
          (item) =>
            item.state === "requested" &&
            item.decision?.card === card.id &&
            item.decision.offer === card.offerId,
        )
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      const gesture = submission === undefined ? undefined : gestureSchema.safeParse(submission);
      if (
        !captains ||
        (gesture &&
          (!gesture.success ||
            gesture.data.remounted ||
            gesture.data.offerId !== card.offerId ||
            gesture.data.lifecycleId !== card.lifecycleId))
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      // INF-4497 finding 3: approving a list with no row ticked accepts
      // nothing, so it is refused and records no decision; the card stays.
      if (
        associated?.delivery?.liveValidation &&
        card.offerId &&
        checklistApprovesNothing(associated.delivery.liveValidation, {
          card: card.id,
          offer: card.offerId,
          action: actionId,
          ticked: tickedRequests(answers),
        })
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("nothing-ticked");
      }
    }
    // INF-3170 piece 2: the captain's own click on a crewmate's marked yes
    // is kept as what they allowed. A click on an older offer of the card,
    // whose yes may have covered something else, is refused.
    const allowanceOffer =
      captains && card.taskId && card.author === "crewmate"
        ? this.core.options.tasks.delivery.allowanceOffer(
            card.taskId,
            card.id,
            card.offerId,
            actionId,
          )
        : undefined;
    if (allowanceOffer && submission !== undefined) {
      const gesture = gestureSchema.safeParse(submission);
      if (!gesture.success || gesture.data.remounted || gesture.data.offerId !== card.offerId) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
    }
    // The button sends the card's answers too, so the click alone is no yes:
    // it keeps one only when they hold an answer the card named.
    const allowed = allowanceOffer && yesSaid(card.body, allowanceOffer.when, answers);
    // An approval card, whoever asked, lists the asks that joined it while it
    // waited (INF-2993 piece 2): a click answers exactly the asks of the
    // offer it showed, so a click on an older offer, or a yes that names no
    // offer, is refused and the card shows its current list. A Not now, or a
    // place's own Don't allow, that names no offer stands: it runs nothing
    // and turns down only the card's own asks.
    if (card.author === "host" && effect?.kind === "request_write" && effect.integration) {
      const gesture = submission === undefined ? undefined : gestureSchema.safeParse(submission);
      if (
        gesture === undefined
          ? effect.integration !== "deny" && chosen.declines !== true
          : !gesture.success || gesture.data.remounted || gesture.data.offerId !== card.offerId
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
    }
    // The same offer can still draw other asks than now name its card, as
    // when the app stopped between keeping an ask and drawing it: the click
    // is refused before it resolves the card, so its saved picks stay, and
    // the card is drawn again from the asks now naming it.
    const askedOn = card.taskId ?? associated?.id;
    if (
      askedOn !== undefined &&
      card.author === "host" &&
      effect?.kind === "request_write" &&
      effect.integration &&
      !this.core.integrationAsks.drewAsks(askedOn, card.id, card.body, effect.ask)
    ) {
      this.core.integrationAsks.showAsks(askedOn, card.id);
      throw new CardChoiceUnavailableError("action-changed");
    }
    // A rule's run card answers only the rows the offer it showed drew, and
    // a send only with every row's answers read: a click with no reading of
    // that offer, or a row it left unread, sends nothing (docs/automation.md,
    // "A run's card").
    if (effect?.kind === "host" && effect.op === "answer-run-card") {
      const gesture = gestureSchema.safeParse(submission);
      if (!gesture.success || gesture.data.remounted || gesture.data.offerId !== card.offerId) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
      const run = parseRunCardArg(effect.arg);
      if (
        !run ||
        (run.answer === "send" &&
          !this.core.cards.runs.complete(run.ruleId, card.offerId ?? "", answers))
      ) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("not-ready");
      }
    }
    // A share's click publishes the files the person read (docs/listing-share.md,
    // "The card"): one that names no offer, or an older one than a revision
    // now shows, is refused before it resolves the card, so nothing is sent.
    const shared =
      card.taskId && effect?.kind === "request_write" && !effect.integration
        ? this.core.options.tasks
            .get(card.taskId)
            ?.delivery?.writeAsks?.find((ask) => ask.id === effect.ask)
        : undefined;
    if (shared && "share" in shared && shared.share) {
      const gesture = gestureSchema.safeParse(submission);
      if (!gesture.success || gesture.data.remounted || gesture.data.offerId !== card.offerId) {
        this.core.cards.showOpenCard(card.id);
        throw new CardChoiceUnavailableError("action-changed");
      }
    }
    // Its agreement takes one tick, and a click without it is refused as early.
    if (
      shared &&
      "share" in shared &&
      shared.share?.agreement &&
      !answers?.some(
        (answer) =>
          answer.name === SHARE_AGREEMENT_FIELD && answer.values.includes(SHARE_AGREEMENT_VALUE),
      )
    ) {
      this.core.cards.showOpenCard(card.id);
      throw new CardChoiceUnavailableError("not-ready");
    }
    // INF-1108: the first mate's and a panel's held calls wait on their card's
    // own row, which this resolution closes.
    const hostCard =
      !card.taskId &&
      associated &&
      card.author === "host" &&
      captains &&
      effect?.kind === "request_write" &&
      effect.integration
        ? {
            rowId: associated.id,
            ask: effect.ask,
            choice: effect.integration,
            pick: effect.pick,
            // Not now refuses on any approval card; a place's own Don't allow sends its answer and declines.
            declined: chosen.declines === true || effect.integration === "deny",
          }
        : undefined;
    // An approval card: the click takes its rows in the write that resolves
    // it, so a stop after the click never offers them again.
    let takenCard: TakenCard | undefined;
    // INF-4446: the captain's yes to a check, kept with their other yeses.
    let checkYes = false;
    // What else the field sent goes on the choice's record, its pictures
    // copied once for every reader (`choice-attachments.md`).
    const recipient = this.choiceRecipient(card, chosen, stepCard && !declinesStep);
    this.refusePictureSet(recipient, chrome?.carried?.images?.length ?? 0);
    const carriedKeptCount = (chrome?.carried?.attachedFiles ?? []).filter(
      (file) => !isTurnReferencedFile(file),
    ).length;
    this.refuseChoiceFiles(
      recipient,
      carriedKeptCount + (stepCard && !declinesStep ? (chrome?.carried?.files?.length ?? 0) : 0),
    );
    const kept = chrome?.carried
      ? keepCarried(chrome.carried, this.core.options.captainPlaces?.sourceComputer?.(), card)
      : undefined;
    if (kept) evidence.carried = kept.record;
    // Read before the resolve, whose write deletes the card's draft.
    const keptDraft = chosen.until
      ? keptDraftOfAnswers(answers, this.core.options.keptCardDraft?.(card.id)?.reviewModel)
      : undefined;
    let answered: ReturnType<CardService["resolve"]>;
    try {
      answered = this.core.cards.resolve(card, actionId, actionId, answers, by, evidence, () => {
        if (chosen.until) this.core.cards.putOffs.keep(card, actionId, chosen.until, keptDraft);
        // The captain's click on a merge card of the task's own change is
        // their last act there, which a returning merge card names
        // (INF-5035, `sinceSeen.ts`), with or without a sighting before it.
        if (captains && card.offerId)
          this.core.cards.keepSeenMerge(
            card,
            card.offerId,
            merge ? { kind: "approved" } : { kind: "chose", button: chosen.label },
          );
        const rowsOn = hostCard?.rowId ?? card.taskId;
        if (
          rowsOn &&
          captains &&
          card.author === "host" &&
          effect?.kind === "request_write" &&
          effect.integration
        )
          takenCard = this.writeAsks.takeIntegrationCard(
            card.id,
            rowsOn,
            effect.integration,
            notAllowedAsks(answers),
          );
        if (validationDecision && card.taskId && card.offerId)
          checkYes = this.core.options.tasks.delivery.decideLiveValidation(card.taskId, {
            card: card.id,
            offer: card.offerId,
            action: actionId,
            label: chosen.label,
            words: choiceWords(chosen.label, card.title, anythingElseOf(answers)),
            head: associated?.delivery?.validationHead ?? "",
            ticked: tickedRequests(answers),
          });
        if (allowanceOffer && allowed && card.taskId)
          this.core.options.tasks.delivery.recordAllowance(card.taskId, {
            words: choiceWords(chosen.label, card.title, allowed.words),
            covers: allowanceOffer.covers,
            card: card.id,
            at: this.core.now(),
            ...(allowanceOffer.gate ? { gate: allowanceOffer.gate } : {}),
          });
        carryOffer?.();
        if (card.taskId && associated?.delivery?.captainAction) {
          if (effect?.kind === "host" && effect.op === "confirm-required-action") {
            const [id, generation] = (effect.arg ?? "").split(":");
            if (id === card.taskId)
              this.core.options.tasks.delivery.completeCaptainAction(
                id,
                Number(generation),
                "confirmed",
              );
          } else if (declinesStep)
            this.core.options.tasks.close(card.taskId, {
              status: "dropped",
              reason: "cancelled",
              actor: "captain",
            });
          else this.core.options.tasks.delivery.deferCaptainAction(card.taskId);
        }
      });
    } catch (error) {
      if (!(error instanceof StaleValidationDecisionError) || !card.taskId || !card.offerId)
        throw error;
      this.core.options.tasks.delivery.expireValidationDecision(
        card.taskId,
        card.id,
        card.offerId,
        error.message,
      );
      this.core.cards.put({
        ...card,
        actions: [],
        title: "This validation question needs a new answer",
        body: `<p>This question changed, so I accepted no answer.</p><p>The crewmate must ask about the current validation facts.</p>${card.body}`,
      });
      this.core.cards.showOpenCard(card.id);
      // The app's own notice (INF-765): the captain's click was refused, so
      // it is neither his answer nor the first mate's steer, and it reopens
      // no cap either would.
      void this.core.steer
        .steerInternal(
          card.taskId,
          {
            facts: {
              kind: "validation-question-stale",
              card: card.id,
              reason: error.message,
              ...(card.author === "firstmate" ? { firstmateCard: true as const } : {}),
            },
          },
          { ...SUPERVISOR_STEER, cardId: card.id },
        )
        .catch((caught: unknown) => {
          console.warn("[crew] stale validation notice not delivered:", caught);
        });
      throw new CardChoiceUnavailableError("action-changed");
    }
    // An answer task another card keeps open goes on with its crewmate, while
    // the first mate already has the choice (`DeclaredCloses`).
    const closedAnswer = answered === true;
    const stillAsks = stillAskingOf(answered);
    // The yes waits on the crewmate's lane ahead of the choice, as the
    // whole list it now reads; a yes to a check joins that list (INF-4446).
    if ((allowed || checkYes) && card.taskId) this.core.overrides.allowedNoticed(card.taskId);
    // INF-11899 part G: the first mate's card answered the task's gaps,
    // which its crewmate never saw, so the app tells it what was accepted.
    if (validationDecision && card.author === "firstmate" && card.taskId)
      this.gapsDecidedNotice(card.taskId, card.id);
    const choice: WakeChoice = {
      id: actionId,
      label: chosen.label,
      ...(valueJson !== undefined ? { value: valueJson } : {}),
      ...(answers ? { answers } : {}),
      ...(kept ? { carried: kept.record } : {}),
    };
    // Where no author hears the choice - the app carried it out, or nobody
    // reads it - the first mate is told once, with what went with it, the
    // words typed in the field alone included, so work it files from them
    // can name this card as its source (INF-9547). An answer task's own
    // close carries it on the first mate's closing notice. On the app's own
    // card for a crewmate's ask, what the captain wrote with a button goes
    // to that crewmate instead, beside the outcome its ask hears on its own
    // (`Card.answeredBy`). Two buttons already carry the words to a reader,
    // so the first mate hears only what else went with them: an open-browser
    // or saved sign-in button whose browser is gone at the press tells its
    // crewmate (`withoutCarried`), and a standing yes wakes the first mate
    // with the whole choice once its write is sent (`standingYes`).
    const asker =
      card.author === "host" && card.taskId && cardAnswerer(card) === "crewmate"
        ? card.taskId
        : undefined;
    const written = anythingElseOf(answers) !== undefined;
    const wordsHeardElsewhere =
      (effect?.kind === "open" &&
        effect.target === "browser" &&
        card.taskId !== undefined &&
        card.attachment?.kind === "browser" &&
        card.attachment.taskId === card.taskId &&
        this.browsers.cardBrowserGone(card.taskId, card.attachment) !== undefined) ||
      (effect?.kind === "request_write" &&
        !effect.integration &&
        card.author === "crewmate" &&
        effect.standing !== undefined &&
        captains);
    const tellFirstmate = () => {
      if (closedAnswer) return;
      if (stillAsks && card.taskId) {
        if (!wordsHeardElsewhere)
          this.steerChoice(card.taskId, card, hand, choice, undefined, kept, undefined, stillAsks);
        return;
      }
      if (asker && captains && (kept || written))
        this.steerChoice(asker, card, hand, choice, undefined, kept, true);
      else if (wordsHeardElsewhere) {
        if (!kept) return;
        const { answers: _heard, ...carried } = choice;
        this.carriedOut(card, carried, decisionTaskId);
      } else if (kept || written) this.carriedOut(card, choice, decisionTaskId);
    };
    // Review carefully (INF-562): the captain's care lands on the record
    // first, so its notice waits on the crewmate's lane ahead of the choice
    // that starts it below, the way any choice on its card does.
    if (
      chosen.care &&
      card.taskId &&
      !closedAnswer &&
      this.merges.careFromCard(card, card.taskId, chosen.label, chosen.care)
    )
      void this.merges.reviewFromCard(card, card.taskId, chosen.label, pickTarget());
    // Merge anyway (INF-1137 friction 6): his click passes the checks at
    // the card's version before the merge below runs, so it merges now.
    if (exception && card.taskId && !closedAnswer)
      this.merges.passChecksFromCard(card, exception, chosen.label, anythingElseOf(answers));
    if (chosen.sendDraft && card.taskId && card.offerId && captains) {
      const taskId = card.taskId;
      void this.core.options.sendDraftOnly!(taskId, card.id, card.offerId, chosen.sendDraft)
        .finally(() =>
          this.steerChoice(taskId, card, hand, { ...choice, draftOnly: true }, undefined, kept),
        )
        .catch((caught: unknown) =>
          console.warn("[crew] review-only handoff did not finish:", caught),
        );
      return {};
    }
    // The merge card's click (INF-2744): the one merge effect, whichever
    // pull request it names and whatever it declared follows. Only this
    // chrome click runs it; the declaration granted nothing.
    if (merge) {
      tellFirstmate();
      if (!card.taskId || !captains || queued) return {};
      // A merge sent earlier whose outcome was never read back came along
      // with this approval of its pull request: the click reads it back
      // first, as the kept run does, and sends nothing until it resolves.
      if (standingAuthorization(this.core.options.tasks.get(card.taskId)?.delivery)?.attempt) {
        void this.core.settling.kept.runMergeAuthorization(card.taskId).catch((caught: unknown) => {
          console.warn("[crew] kept merge read-back failed:", caught);
        });
        return {};
      }
      if (merge.review) {
        void this.core.settling.kept
          .requestMerge(card.taskId, merge.review, false, merge.after)
          .catch((caught: unknown) => {
            console.warn("[crew] requested merge failed:", caught);
          });
        return {};
      }
      void this.core.settling.settle.reportCardSettle(
        card.taskId,
        this.merges.mergeModeFor(card.taskId),
        undefined,
        merge.proceedWithOpen,
        merge.after,
      );
      return {};
    }
    if (effect) tellFirstmate();
    switch (effect?.kind) {
      case "settle": {
        // Host-owned teardown: the host runs it instead of steering the
        // crewmate, and reportCardSettle wakes the Firstmate with whatever
        // came back - so the choice still round-trips, just after the work.
        // Every emit boundary refuses a settle without a task; belt and
        // braces here rather than a settle of nothing.
        if (!card.taskId) return {};
        void this.core.settling.settle.reportCardSettle(
          card.taskId,
          "discard",
          effect.confirm,
          effect.proceedWithOpen,
        );
        return {};
      }
      case "request_write": {
        // The declaration sent nothing. Only this chrome click sends the
        // kept write, once; the crewmate hears what came of it once.
        if (hostCard && takenCard) {
          void this.core.integrationAsks
            .answerHostCard(
              hostCard.rowId,
              hostCard.ask,
              takenCard,
              hostCard.choice,
              hostCard.pick,
              hostCard.declined,
            )
            .catch((caught: unknown) => {
              console.warn("[crew] an approval card's outcomes were not delivered:", caught);
            });
          return {};
        }
        if (!card.taskId || !captains) return {};
        const taskId = card.taskId;
        const askId = effect.ask;
        if (effect.integration) {
          // Integration asks can only be answered on the app's own card.
          if (card.author !== "host") return {};
          // A kept github_write's standing yes (docs/forge.md, "A write that asks").
          const standing = effect.standing;
          if (takenCard)
            void this.writeAsks.answerIntegrationCard(
              card.id,
              taskId,
              askId,
              effect.integration,
              takenCard,
              answers,
              effect.pick,
              standing
                ? (sent) => this.standingYes(card, choice, taskId, standing, sent)
                : undefined,
            );
          return {};
        }
        // The standing choice is its own yes, told to the first mate once the
        // send has an outcome, so the wake says how the write ended.
        const covers = card.author === "crewmate" ? effect.standing : undefined;
        this.writeAsks.answerWriteAsk(
          card.id,
          taskId,
          askId,
          covers ? (sent) => this.standingYes(card, choice, taskId, covers, sent) : undefined,
        );
        return {};
      }
      case "open":
        if (effect.target === "browser") {
          // Only a crewmate still there can hear that the card's browser was
          // gone; what else went with the choice went to the first mate.
          const told = closedAnswer ? undefined : withoutCarried(choice);
          return effect.savedSignIn
            ? this.browsers.grantSavedSignInFromCard(card, effect.savedSite, told)
            : this.browsers.openBrowserFromCard(card, told);
        }
        if (card.author === "firstmate" && effect.signIn) {
          this.forgeSignIns.record(effect.signIn, {
            cardId: card.id,
            cardTitle: card.title,
            actionLabel: chosen.label,
          });
        }
        return {
          effect: {
            kind: "open",
            target: effect.target,
            ...(effect.signIn ? { signIn: effect.signIn } : {}),
            ...(effect.make ? { make: effect.make } : {}),
            ...(effect.remove ? { remove: effect.remove } : {}),
            ...(effect.add ? { add: effect.add } : {}),
            ...(effect.addressForm ? { addressForm: effect.addressForm } : {}),
            ...(effect.addFormCan ? { addFormCan: effect.addFormCan } : {}),
            ...(effect.update ? { update: effect.update } : {}),
            ...(effect.ability ? { ability: effect.ability } : {}),
            ...(effect.updateNow ? { updateNow: effect.updateNow } : {}),
            ...(typeof effect.tailscale === "boolean" ? { tailscale: effect.tailscale } : {}),
            ...(effect.privateSite ? { privateSite: effect.privateSite } : {}),
            ...(effect.signInOn ? { signInOn: effect.signInOn } : {}),
            ...(effect.forgeSignInOn ? { forgeSignInOn: effect.forgeSignInOn } : {}),
            ...(effect.addAccount ? { addAccount: effect.addAccount } : {}),
            ...(effect.section ? { section: effect.section } : {}),
            ...(effect.item ? { item: effect.item } : {}),
            ...(effect.readerCommand ? { readerCommand: effect.readerCommand } : {}),
            ...(effect.phone ? { phone: effect.phone } : {}),
          },
        };
      case "host":
        // A run card answers the rows the host kept for the clicked offer, so it takes that card.
        if (effect.op === "answer-run-card") {
          this.answerRunCard(card, effect.arg, answers, source);
          return {};
        }
        return this.core.hostOps.runHostOp(effect, answers);
      default:
        break;
    }
    if (captains && card.taskId && stepCard && !declinesStep) {
      // An ordinary conversational choice closes its offer, just like any
      // card action. The outstanding operation is then offered again so its
      // author can answer on the same card, without completing the action.
      this.core.cards.presentRequiredAction(card.taskId);
      const output = anythingElseOf(answers);
      const carried = chrome?.carried;
      this.replyToCard(
        card.id,
        output ? `${chosen.label}\n\n${output}` : chosen.label,
        carried?.images,
        undefined,
        undefined,
        carried?.files,
        carried?.notes,
        undefined,
        undefined,
        carried?.attachedFiles,
      );
      return {};
    }
    if (cardId.startsWith(FIRSTMATE_CARD_PREFIX)) {
      const wake: TypedWake = {
        facts: {
          kind: "card-choice",
          to: "firstmate",
          source: hand,
          card: {
            id: card.id,
            title: card.title,
            ...(decisionTaskId ? { taskId: decisionTaskId } : {}),
          },
          choice,
          ...(declinesStep && card.taskId
            ? { declinedStep: { waiting: this.waitingSteps(card.taskId) } }
            : {}),
          // A choice the captain's own command made says so (INF-3898 piece 2).
          ...(captains ? throughFact() : {}),
          ...(captains ? this.captainPlace() : {}),
        },
      };
      const hooks = this.core.hooks();
      if (captains && hooks.notifyCaptainChoice) hooks.notifyCaptainChoice(wake, decisionTaskId);
      else hooks.notifyOp(wake, "agent", decisionTaskId);
    } else if (card.taskId && !closedAnswer && card.author === "crewmate" && card.reviewTaskId) {
      // A reviewer's Review finding card (INF-4338's direction D): the
      // choice is the builder's to act on, with no first mate turn between.
      this.reviewChoice(card, card.taskId, hand, choice, kept);
    } else if (card.taskId && !closedAnswer && card.author !== "host") {
      // The action round-trip: a declared choice on a crewmate's card
      // reaches its still-running session as a steering message. A host
      // card's choice with no effect only closes that card. The minus
      // instead keeps it pending.
      this.steerChoice(card.taskId, card, hand, choice, undefined, kept, undefined, stillAsks);
    } else tellFirstmate();
    return {};
  }

  recommendAgain(cardId: string): void {
    this.decisions.recommendAgain(cardId);
  }

  chooseAutomatically(cardId: string): boolean {
    return this.decisions.chooseAutomatically(cardId);
  }

  /**
   * The steps only the captain can do still waiting on this one: a dropped
   * step never clears their wait (docs/required-actions.md).
   */
  private waitingSteps(taskId: string): { key: string; title: string }[] {
    return this.core.options.tasks.graph
      .liveWaiters(taskId)
      .filter((task) => task.delivery?.captainAction)
      .map((task) => ({ key: task.key || task.id, title: task.title }));
  }

  private gapsDecidedNotice(taskId: string, cardId: string): void {
    const answered = (
      this.core.options.tasks.get(taskId)?.delivery?.liveValidation?.permissions ?? []
    ).filter((item) => item.decision?.card === cardId && item.answer);
    const ids = (state: string) =>
      answered.filter((item) => item.state === state).map((item) => item.request.id);
    void this.core.steer
      .steerInternal(
        taskId,
        {
          facts: {
            kind: "validation-gaps-decided",
            card: cardId,
            accepted: ids("approved"),
            held: ids("declined"),
          },
        },
        { ...SUPERVISOR_STEER, cardId },
      )
      .catch((caught: unknown) => {
        console.warn("[crew] gap decision notice not delivered:", caught);
      });
  }

  /**
   * A choice whose author hears nothing of what the card's field sent with
   * it (`choice-attachments.md`): a merge, a discard or an app card's own
   * button the app carried out, or a card nobody reads. The first mate is
   * told once, on a turn of its own, with the words and pictures in it, so
   * work it files from them can name this card as its source.
   */
  private carriedOut(card: Card, choice: WakeChoice, taskId: string | undefined): void {
    const wake: TypedWake = {
      facts: {
        kind: "card-choice",
        to: "firstmate",
        source: "chrome",
        card: { id: card.id, title: card.title, ...(taskId ? { taskId } : {}) },
        choice,
        carriedOut: true,
        ...throughFact(),
        ...this.captainPlace(),
      },
    };
    const hooks = this.core.hooks();
    if (hooks.notifyCaptainChoice) hooks.notifyCaptainChoice(wake, taskId);
    else hooks.notifyOp(wake, "agent", taskId);
  }

  /**
   * Yes, and make it standing beside a crewmate's kept write (docs/forge.md,
   * "A yes that still stands"): the click sent the write, and the first mate
   * hears on a turn of the captain's choice the words to keep as the
   * project's direction, heard from this card. The host keeps nothing of its
   * own: the direction is the first mate's to save, and the captain's to
   * retire where directions are kept.
   */
  private standingYes(
    card: Card,
    choice: WakeChoice,
    taskId: string,
    covers: string,
    sent: WriteAskSent,
  ): void {
    const repoId = this.core.options.tasks.get(taskId)?.repoId;
    if (!repoId) return;
    const name = this.core.options.repos.get(repoId)?.name ?? repoId;
    const wake: TypedWake = {
      facts: {
        kind: "card-choice",
        to: "firstmate",
        source: "chrome",
        card: { id: card.id, title: card.title, taskId },
        choice,
        carriedOut: true,
        standing: { covers, project: { id: repoId, name }, sent: sent.outcome },
        ...throughFact(),
        ...this.captainPlace(),
      },
    };
    const hooks = this.core.hooks();
    if (hooks.notifyCaptainChoice) hooks.notifyCaptainChoice(wake, taskId);
    else hooks.notifyOp(wake, "agent", taskId);
  }

  /**
   * Where the captain input running now came from, for a crewmate's steer
   * (docs/devices.md, "Where the captain is"): nothing outside the captain's
   * own input, or with one computer.
   */
  private captainFrom(): { from?: string } {
    const from = this.core.options.captainPlaces?.inputFrom();
    return from ? { from } : {};
  }

  /** Where the captain input running now came from, for the first mate's `captain_at` line. */
  private captainPlace(): { place?: CaptainInputPlace } {
    const place = this.core.options.captainPlaces?.place();
    return place ? { place } : {};
  }

  private steerChoice(
    taskId: string,
    card: Card,
    source: "chrome" | "frame",
    choice: WakeChoice,
    browserGone?: "stopped" | "quit",
    kept?: KeptCarried,
    carriedOut?: true,
    stillAsks?: CardStillAsking,
  ): void {
    void this.core.steer
      .steerCrewmate(
        taskId,
        {
          facts: {
            kind: "card-choice",
            to: "crewmate",
            source,
            card: { title: card.title, id: card.id },
            // Its pictures ride the steer, kept on the lane row by reference.
            choice: forCrewmate(choice),
            ...(source === "chrome" ? this.captainFrom() : {}),
            ...(browserGone ? { browserGone } : {}),
            ...(carriedOut ? { carriedOut } : {}),
            ...(stillAsks ? { stillAsks } : {}),
          },
        },
        source === "chrome" ? "captain" : "firstmate",
        { via: "card", cardId: card.id, ...keptPictures(kept) },
      )
      .catch((caught: unknown) => {
        const message = caught instanceof Error ? caught.message : String(caught);
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Could not deliver the card choice for "${this.taskTitle(taskId)}": ${message}`,
          taskId,
        });
      });
  }

  /**
   * The crewmate a choice's pictures reach, read before the choice resolves,
   * by the routes `act` takes after it: undefined when they reach only the
   * first mate. `replying` is a step card's choice that goes as a reply.
   */
  private choiceRecipient(
    card: Card,
    chosen: Card["actions"][number],
    replying: boolean,
  ): string | undefined {
    const tasks = this.core.options.tasks;
    // An answer task's choice closes it, and the first mate's notice carries
    // the choice, unless another card keeps the task and its crewmate.
    if (!replying && card.taskId && answerTaskChoice(card, tasks.get(card.taskId), chosen.id))
      return this.core.cards.holdingAnswer(card.taskId, card.id) && chosen.effect?.kind !== "settle"
        ? card.taskId
        : undefined;
    const asker =
      card.author === "host" && card.taskId && cardAnswerer(card) === "crewmate"
        ? card.taskId
        : undefined;
    if (chosen.effect) return asker;
    if (replying) return card.taskId;
    if (card.id.startsWith(FIRSTMATE_CARD_PREFIX) || !card.taskId) return undefined;
    // A reviewer's finding card's choice goes to its builder, open or closed reviewer alike.
    if (card.author === "crewmate" && card.reviewTaskId)
      return tasks.get(card.taskId)?.parentId ?? undefined;
    return card.author !== "host" ? card.taskId : asker;
  }

  /**
   * Refuses a choice carrying attached files (or text files on a step-card reply) when the
   * receiving task's computer cannot take hand-over files, before the card is resolved.
   */
  private refuseChoiceFiles(taskId: string | undefined, count: number): void {
    if (count <= 0) return;
    const task = taskId ? this.core.options.tasks.get(taskId) : undefined;
    if (!task || TaskService.isClosed(task)) return;
    const refused = taskFilesRefusal(this.core, task.id);
    if (refused) throw refused;
  }

  /**
   * The captain's choice on a reviewer's own Review finding card goes to the
   * builder the review reads, with the review history that now holds it;
   * the builder's next report returns to the reviewer (`Reviews.returnToReview`).
   */
  private reviewChoice(
    card: Card,
    reviewId: string,
    source: "chrome" | "frame" | "host",
    choice: WakeChoice,
    kept?: KeptCarried,
  ): void {
    void new ReviewAdvices(this.core).answered(card).catch((caught: unknown) => {
      console.warn("[crew] the advice on an answered finding card did not stop:", caught);
    });
    const review = this.core.options.tasks.get(reviewId);
    const builder = review?.parentId ? this.core.options.tasks.get(review.parentId) : undefined;
    if (!builder || TaskService.isClosed(builder)) return;
    const wake: TypedWake = {
      facts: {
        kind: "review-handoff",
        from: review?.key || reviewId,
        head: review?.delivery?.headSha ?? "the reviewed version",
        // After the review closed, no reviewer reads the answer: the builder
        // delivers a chosen change as a new version.
        stage: review && TaskService.isClosed(review) ? "decided" : "decision",
        excerpt:
          source === "host"
            ? // i18n-exempt: served to the reviewer, never shown to a person
              `The app chose "${choice.label}" on "${card.title}" automatically, under the Decision cards setting; the captain did not pick it.`
            : `The captain chose "${choice.label}" on "${card.title}".${carriedText(forCrewmate(choice).carried)}`,
        history: reviewHistory(this.core.options.tasks, builder),
      },
      once: `review-decision:${card.id}:${card.offerId ?? card.lifecycleId ?? ""}`,
    };
    void this.core.steer
      .steerCrewmate(builder.id, wake, source === "chrome" ? "captain" : "firstmate", {
        via: "card",
        cardId: card.id,
        ...keptPictures(kept),
      })
      .catch((caught: unknown) => {
        const message = caught instanceof Error ? caught.message : String(caught);
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Could not deliver the card choice for "${builder.title}": ${message}`,
          taskId: builder.id,
        });
      });
  }

  // The browser's events reach the card stack here (`homeTaskBrowsers.ts`,
  // `inf:browser:return`); their owner is `CardBrowserClicks`.
  browserReturned(taskId: string, returned: BrowserReturned): void {
    this.browsers.browserReturned(taskId, returned);
  }

  cancelBrowserHandoffs(taskId: string, stillHeld?: TaskBrowserHandle): void {
    this.browsers.cancelBrowserHandoffs(taskId, stillHeld);
  }

  pageUnanswered(taskId: string, unanswered: PageUnanswered): void {
    this.browsers.pageUnanswered(taskId, unanswered);
  }

  browserSlotFree(taskId: string, free: BrowserSlotFree): void {
    this.browsers.browserSlotFree(taskId, free);
  }

  holdReturnWords(taskId: string, words: string | null): void {
    this.browsers.holdReturnWords(taskId, words);
  }

  /**
   * Done on a saved answer whose task another card keeps open (outside
   * #1940): its crewmate hears it with the card that still asks. One that
   * declared its work finished has nothing left to do (`tellCardClosed`).
   */
  tellAnswerDone(card: Card, stillAsks: CardStillAsking): void {
    const record = card.taskId ? this.core.options.tasks.get(card.taskId) : undefined;
    if (!record || TaskService.isClosed(record)) return;
    if (record.delivery?.finishedAt !== undefined) {
      this.core.ladder.finishedRead(record.id, this.core.now());
      return;
    }
    if (!this.core.tasks.has(record.id) && !record.sessionFile) return;
    void this.core.steer
      .steerCrewmate(
        record.id,
        {
          facts: {
            kind: "card-closed",
            card: { id: card.id, title: card.title },
            done: { stillAsks },
          },
        },
        "captain",
        { via: "card", cardId: card.id },
      )
      .catch((caught: unknown) => {
        console.warn("[crew] answer's Done not delivered:", caught);
      });
  }

  /**
   * An ordinary read or duplicate closure on a live task reaches its author
   * through the existing turn path. Only an ordinary read acknowledges its note;
   * `duplicateOf` names the earlier card a duplicate closure repeats.
   */
  tellCardClosed(
    card: Card,
    duplicateOf?: { id: string; title: string },
    /** Words rode the press: the crewmate hears the read with them, even once finished. */
    withWords = false,
  ): void {
    const cardId = card.id;
    const taskId = card.taskId;
    const record = taskId ? this.core.options.tasks.get(taskId) : undefined;
    if (!taskId || !record || TaskService.isClosed(record)) return;
    if (cardEmitter(card.id, taskId) !== "crewmate") return;
    // A crewmate that declared its work finished has nothing left to do
    // (INF-2718): its read is not restarted as a turn - after an update a
    // fresh conversation raised the closed note again (INF-2662) - and the
    // idle ladder hands its close to the first mate once no card of its is
    // up (`IdleLadder.finishedRead`). Words that rode the read wait for its
    // answer: the read and the words reach it in one turn, and the close is
    // asked once that turn ends.
    if (!duplicateOf && !withWords && record.delivery?.finishedAt !== undefined) {
      this.core.ladder.finishedRead(taskId, this.core.now());
      return;
    }
    // A record no crewmate can hear - no live session and none to resume -
    // has nobody to tell; the close stays on the record alone.
    if (!this.core.tasks.has(taskId) && !record.sessionFile) return;
    void this.core.steer
      .steerCrewmate(
        taskId,
        {
          facts: {
            kind: "card-closed",
            card: { id: card.id, title: card.title },
            ...(duplicateOf ? { duplicateOf } : { read: true as const }),
          },
        },
        "captain",
        { via: "card", cardId },
      )
      .catch((caught: unknown) => {
        const message = caught instanceof Error ? caught.message : String(caught);
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Could not deliver your close of "${card.title}" for "${this.taskTitle(taskId)}": ${message}`,
          taskId,
        });
      });
  }
}
