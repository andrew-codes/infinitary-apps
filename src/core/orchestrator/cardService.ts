import { randomUUID } from "node:crypto";
import { appDeclineOf } from "@shared/cardDecline";
import {
  ANSWER_DONE,
  ANSWER_DONE_ACTION_ID,
  buttonLabel,
  GOT_IT,
  NOTE_DONE_ACTION_ID,
} from "@shared/cardLeave";
import type { CardPlace, CardPlaces } from "@shared/cardPlace";
import {
  type Card,
  type CardAnswer,
  type CardChanges,
  type CardContributor,
  type CardMessage,
  type CardMutation,
  type CardThread,
  cardPresentation,
  cardWord,
  isPlayableBody,
  type PastCard,
} from "@shared/cards";
import type { CardEnded } from "@shared/endedCard";
import { type SaidPart, said } from "@shared/i18n/said";
import { unknownCloseCardRefusal } from "@shared/refusalList";
import { SPENT_START_CARD_PREFIX } from "@shared/spentStartAnswer";
import { shortTaskTitle } from "@shared/taskTitle";
import { appTool, inSeatCommands, seatTool } from "../axi/appToolWords";
import { unstepped } from "../freeze/passSteps";
import { decidedCardWidth } from "../pi/cardWidth";
import type { WritingModel } from "../session/session";
import type { EmittedCardInput } from "../session/tools";
import { chosenSpelling } from "../storage/cardRowEnding";
import { type CardSearchInput, type CardSearchRow, searchCards } from "../storage/cardSearch";
import type { AgentPastCard, CardResolution, DuplicateResult } from "../storage/cardStore";
import type { SeenMergeAct } from "../storage/taskRecords";
import { endingAnswers } from "./answerTaskResponse";
import { CardBroadcast } from "./cardBroadcast";
import { CardEmits, cardEmitter, FIRSTMATE_CARD_PREFIX, type OwnCardWrite } from "./cardEmit";
import { CardEvidence, type CardInteractionEvidence } from "./cardEvidence";
import { CardFactsRefresh } from "./cardFactsRefresh";
import { cardPlaceOf } from "./cardPlace";
import { CardRelease } from "./cardRelease";
import { CardRequiredActions } from "./cardRequiredActions";
import { CardResolutions } from "./cardResolutions";
import type { CardAuthorRef, CardServiceHost, CardStack, CloseOut } from "./cardStackTypes";
import { CardStage } from "./cardStage";
import { CardStageView } from "./cardStageView";
import { CardThreadLines } from "./cardThreadLines";
import {
  type CardCaller,
  type CardContribution,
  type CardRead,
  CardThreads,
  type ThreadActivity,
  type ThreadOwed,
} from "./cardThreads";
import { costCardId } from "./costLimits";
import { ENDED_STAYS, EndedCards } from "./endedCards";
import { questionsEndedWith } from "./endedWithTask";
import { HostCardStack } from "./hostCardStack";
import { withHostAnswerer } from "./hostCards";
import {
  type AnswerClose,
  type CardStillAsking,
  cardHoldingAnswer,
  cardKeepingOpen,
} from "./keepsOpen";
import type { AskingCards } from "./lostQuestions";
import { PutOffs } from "./putOffs";
import type { WakeCard } from "./reportWakes";
import { asksAbout, reviewedTaskOf } from "./reviewCard";
import { isRunCard, RunCards } from "./runCards";
import { type OpenMergeAction, openMergeActionIn } from "./settleHost";
import { StackOrder } from "./stackRanks";

/**
 * The card stack (the primitives review's P4 and P6, docs/card-threads.md):
 * the cards on the captain's screen and every write to them. It holds the
 * open cards in memory over `CardStore` - the one place a card goes up, is
 * revised, is resolved, takes a thread message or comes down - and pushes
 * the stack and each thread to the window after every change.
 *
 * - An agent's card goes up through `addFirstmateCard` or
 *   `emitCrewmateCard`; the host's own through `put` and the named host
 *   cards. A card with actions places the captain gate on its task, and a
 *   host decision card with no task files an operation row to gate.
 * - A card leaves on the captain's answer (`resolve`), its author's
 *   withdrawal (`close`), a duplicate stamp, or its task settling
 *   (`retireTaskCards`); a card whose question is gone comes down
 *   unanswered (`takeDown`).
 *
 * The supervisor composes it and decides WHICH card and WHEN; what a card
 * decision does - a settle, a steer, a host op - stays its routing. The
 * ladder's gate, an answer task's close and a settle card's facts come in
 * through `CardServiceHost`.
 *
 * It also owns what the STAGE shows (docs/card-threads.md "When a card
 * reaches the stage"; the captain's "ship it" of 2026-09-27): a crewmate's
 * card - new, revised or answered in its thread - reaches the stage at the
 * crewmate's close-out after its last write, and a captain reply keeps a
 * card off it while his line is the newest on the thread. Every write in
 * between lands on the record and paints the thread; `snapshot()` - the
 * stage - does not move until the author closes out.
 *
 * Its owners each keep one part over the same stack (`CardStack`): the
 * record's evidence (`CardEvidence`), the open cards as the stage shows them
 * (`CardStageView`), the push that paints them (`CardBroadcast`), a card's
 * thread and every write on someone else's card (`CardThreads`), the write of
 * one thread line (`CardThreadLines`), the cards agents emit (`CardEmits`),
 * the host's own cards (`hostCards`), a settle card's facts
 * (`settleCardFacts`), what a resolution records (`CardResolutions`), a plan
 * step's card (`CardRequiredActions`) and the host facts kept in step with
 * the record (`CardFactsRefresh`).
 */

/**
 * What close_card tells an author who withdrew a decision (INF-2828): every
 * action closes its card, so an open one the author withdraws holds no
 * action the captain chose. A reply in its thread is not on that record.
 */
export const WITHDRAWN_UNCHOSEN =
  "The captain chose none of its actions: its record ends as your withdrawal.";

/**
 * What close_card answers for a card that has already left the stack,
 * whoever ended it. It is an answer, not a refusal: a refused close reads as
 * something still to do, and agents retried it, refused again each time.
 */
export const alreadyClosedAnswer = (id: string): string =>
  // i18n-exempt: close_card's answer served to the card's author, never shown to a person
  `Card "${id}" is already closed, so nothing more is needed to close it.`;

export class CardService {
  /** The open cards as their authors last wrote them: the record. */
  private readonly cards = new Map<string, Card>();
  /** Cards ended while the captain had seen them, which only the views' stack draws (INF-3071). */
  readonly ended: EndedCards;
  /** Each automation rule's one card, listing the crew's asks its runs led to (docs/automation.md, "A run's card"). */
  readonly runs: RunCards;
  /** What the stage holds back on each open card (`CardStage`). */
  private readonly stage = new CardStage();
  /** A held merge card's recheck is queued for after the current record change. */
  private heldRecheck: ReturnType<typeof setImmediate> | undefined;
  private readonly evidence: CardEvidence;
  readonly threads: CardThreads;
  private readonly emits: CardEmits;
  private readonly releases: CardRelease;
  private readonly factsRefresh: CardFactsRefresh;
  private readonly resolutions: CardResolutions;
  private readonly requiredActions: CardRequiredActions;
  readonly hostCards: HostCardStack;
  /** The put-off choices the host keeps and raises again (INF-3846 piece 3). */
  readonly putOffs: PutOffs;
  private readonly order: StackOrder;
  private readonly view: CardStageView;
  private readonly push: CardBroadcast;
  private readonly lines: CardThreadLines;
  private readonly unsubscribeTasks: () => void;

  constructor(private readonly host: CardServiceHost) {
    this.hostCards = new HostCardStack(
      host,
      this.cards,
      (card, options) => this.put(card, options),
      (id, reason) => this.takeDown(id, reason),
    );
    this.evidence = new CardEvidence(host, this.cards);
    this.factsRefresh = new CardFactsRefresh(host, this.cards, this.stage, {
      othersOpen: (taskId, except) => this.othersOpen(taskId, except),
      scheduleBroadcast: () => this.scheduleBroadcast(),
    });
    this.resolutions = new CardResolutions(host, this.cards, this.evidence, {
      drop: (id) => this.drop(id),
      syncGates: (card) => this.syncGates(card),
      scheduleBroadcast: () => this.scheduleBroadcast(),
    });
    this.requiredActions = new CardRequiredActions(host, this.cards, this.evidence, {
      reviseBody: (id, body) => this.reviseBody(id, body),
      takeDown: (id, reason) => this.takeDown(id, reason),
      placed: (card) => this.placed(card),
      scheduleBroadcast: () => this.scheduleBroadcast(),
    });
    this.releases = new CardRelease(host, this.cards, this.stage, this.evidence, {
      thread: (id) => this.thread(id),
      scheduleBroadcast: () => this.scheduleBroadcast(),
      flushBroadcast: () => this.flushBroadcast(),
      saveCard: (card) => this.saveCard(card),
      drop: (id) => this.drop(id),
      firstmateAnswers: (card) => this.threads.firstmateAnswers(card),
      crewmateAnswers: (card, taskId) => this.threads.crewmateAnswers(card, taskId),
    });
    this.putOffs = new PutOffs({
      now: host.now,
      tasks: host.tasks,
      cardStore: host.cardStore,
      // The same card, back on top: its answer was only put off, so what the
      // captain left on it comes back too, into the opening `put` just made.
      // The captain asked for its return, so Infinitary's own note comes back
      // without its mark and notifies like any card (#656).
      raise: ({ minimized: _aside, awaiting: _held, appNote: _own, ...card }, draft) => {
        this.put({ ...card, priority: this.topPriority(card.priority) });
        const back = this.cards.get(card.id);
        if (draft && back) host.giveBackDraft?.(card.id, back.lifecycleId, draft);
      },
    });
    this.order = new StackOrder(host, this.cards, this, {
      staged: (card) => this.view.stageVersion(card),
      push: () => this.scheduleBroadcast(),
    });
    this.ended = new EndedCards(host.cardStore, this, this.order, host);
    this.view = new CardStageView(
      host,
      this.cards,
      this.stage,
      this.evidence,
      this.order,
      this.ended,
      {
        holdingAnswer: (taskId, answered) => this.holdingAnswer(taskId, answered),
        scheduleBroadcast: () => this.scheduleBroadcast(),
      },
    );
    this.push = new CardBroadcast(host, this.cards, this.order, this.ended, {
      snapshot: () => this.snapshot(),
      thread: (id) => this.thread(id),
    });
    this.lines = new CardThreadLines(host, this.cards, this.stage, this.evidence, this.releases, {
      shown: (id) => this.shown(id),
      thread: (id) => this.thread(id),
      saveAside: (id, minimized) => this.saveAside(id, minimized),
      saveCard: (card) => this.saveCard(card),
    });
    this.runs = new RunCards({
      cards: () => this.cards.values(),
      shown: (id) => this.shown(id),
      get: (id) => this.cards.get(id),
      task: (id) => host.tasks.get(id),
      runOf: (taskId) => host.tasks.capture.automationRunKept(taskId),
      validationCard: (task, cardId) =>
        task.delivery?.liveValidation?.permissions.some((item) => item.decision?.card === cardId) ??
        false,
      put: (card, options) => this.put(card, options),
      takeDown: (id, reason) => this.takeDown(id, reason),
    });
    const stack: CardStack = {
      cards: this.cards,
      stage: this.stage,
      evidence: this.evidence,
      shown: (id) => this.shown(id),
      snapshot: () => this.snapshot(),
      addMessage: (...args) => this.addMessage(...args),
      placed: (card) => this.placed(card),
      scheduleBroadcast: () => this.scheduleBroadcast(),
      broadcastSnapshot: () => this.push.broadcastSnapshot(),
      topPriority: (floor) => this.topPriority(floor),
      othersOpen: (taskId, except) => this.othersOpen(taskId, except),
      resolve: (...args) => this.resolve(...args),
      ended: this.ended,
      place: (id) => this.place(id),
    };
    this.threads = new CardThreads(host, stack, this.putOffs);
    this.emits = new CardEmits(host, stack, this.threads, this.putOffs);
    host.cardStore.markCaptureEpoch(host.now(), host.build);
    // Unresolved cards survive restarts (D-9). Migration 73 has retired
    // their keep-open actions and streaming state. A card with a lifecycle
    // resumes it; one written before the capture is seeded as a snapshot
    // whose start is unknown, never given a history it did not have. A host
    // card saved with no answerer comes back with the one it now goes up with.
    for (const card of host.cardStore.listOpen()) {
      const ready = withHostAnswerer(card);
      if (ready.lifecycleId && ready.offerId) {
        this.cards.set(ready.id, ready);
        continue;
      }
      const seeded: Card = { ...ready, lifecycleId: randomUUID(), offerId: randomUUID() };
      host.cardStore.transaction(() => {
        this.evidence.write(
          { card: seeded, offer: true, opened: { lifecycle: "legacy-initial-snapshot" } },
          { basis: "legacy-initial-snapshot", source: "restore", cause: "restore" },
        );
      });
      this.cards.set(seeded.id, seeded);
    }
    this.ended.restore();
    // A note whose merge came while the app was closed reads merged before
    // it shows (INF-2678).
    this.refreshSettleFacts();
    // The dead process ended every author's turn, which is a close-out: a
    // card that waited on one reaches the stage now. One the captain's
    // reply holds stays off it until its author answers.
    for (const card of [...this.cards.values()]) {
      if (card.awaiting === "close-out") this.releases.release(card, "restart");
      if (!this.cards.has(card.id)) continue;
      if (card.awaiting !== "answer" && card.lifecycleId) {
        host.cardStore.releaseRevisions(card.id, card.lifecycleId);
        if (
          !card.awaiting &&
          card.offerId &&
          !host.cardStore.currentUpdate(card.id, card.lifecycleId, card.offerId)
        )
          this.evidence.noteStage({ head: card, shown: card }, "restore", { source: "restore" });
        if (host.cardStore.unreleasedAnswer(card.id, card.lifecycleId))
          this.evidence.noteStage({ head: card, shown: card }, "close-out", {
            source: "host",
            closeOut: "restart",
            answer: true,
          });
      }
    }
    this.unsubscribeTasks = host.tasks.onChange(({ taskIds }) => {
      this.refreshSettleFacts(taskIds);
      this.recheckAfterChange();
    });
    if (this.cards.size > 0 || this.ended.size > 0) this.scheduleBroadcast();
  }

  /**
   * A record change may end what holds a reworked merge card; its return
   * writes the task, so it runs once the change seam has finished. A recheck
   * can write, and each write asks for another, so it runs in the event
   * loop's next turn, never in a microtask: Node drains every microtask
   * before a timer or a socket gets a turn, and rechecks that kept asking for
   * the next one held the whole app (#1784).
   */
  private recheckAfterChange(): void {
    if (
      this.heldRecheck ||
      (this.stage.forChecks().length === 0 && this.stage.forCritique().length === 0)
    )
      return;
    this.heldRecheck = setImmediate(() => {
      this.heldRecheck = undefined;
      (this.host.step ?? unstepped)("held-recheck", () => this.recheckHeld());
    });
  }

  dispose(): void {
    this.unsubscribeTasks();
    this.order.dispose();
    this.push.dispose();
    if (this.heldRecheck) clearImmediate(this.heldRecheck);
    this.heldRecheck = undefined;
  }

  /**
   * Host facts follow the record, not an author's revision or close-out:
   * the fact strip, the words of the merge it names (INF-23), and a story
   * note's merge line, drawn from its change's receipt (INF-2678). It runs
   * from the task change seam, so it writes no task itself.
   */
  refreshSettleFacts(taskIds?: readonly string[]): void {
    this.factsRefresh.refresh(taskIds);
  }

  /**
   * A settle of these tasks ended (INF-2678): a story note held for its
   * task's merge (INF-2533) shows once its merge line reads merged, so it
   * shows once, as the settle that merged it ends.
   */
  releaseMerged(taskIds: readonly string[]): void {
    this.refreshSettleFacts(taskIds);
    let released = false;
    for (const id of this.stage.forMerge()) {
      const card = this.cards.get(id);
      if (!card?.taskId || !taskIds.includes(card.taskId)) continue;
      if (card.awaiting !== "close-out" || !this.host.mergedLine?.(card)) continue;
      this.releases.release(card, "idle");
      released = true;
    }
    if (released) this.scheduleBroadcast();
  }

  /** The story note a task's quiet merge closed unshown, if one stood. */
  quietNote(taskId: string): string | undefined {
    return this.host.cardStore.quietNote(taskId);
  }

  /** Whether the card stack draws this card's merged line from its change's receipt. */
  drawsMergedLine(card: Card): boolean {
    return this.host.mergedLine?.(card) !== undefined;
  }

  get(id: string): Card | undefined {
    return this.cards.get(id);
  }

  values(): IterableIterator<Card> {
    return this.cards.values();
  }

  /** Where a task's unanswered questions wait (`openQuestionsOf`). */
  readonly asking: AskingCards = {
    listOpen: () => this.cards.values(),
    listPutOff: () => this.host.cardStore.listPutOff(),
  };

  /**
   * When the card's author last wrote a version that changed what it shows:
   * its newest emitted offer in this lifecycle (docs/card-evidence.md). A
   * reply alone writes no offer, and a host-put version is not the author's.
   * A card from before the capture reads its first version's time.
   */
  authorRevisedAt(card: Card): number {
    const at = card.lifecycleId
      ? this.host.cardStore.lastEmittedOfferAt(card.id, card.lifecycleId)
      : undefined;
    return Math.max(card.createdAt, at ?? card.createdAt);
  }

  /** A card's row, open or resolved. */
  stored(id: string): Card | undefined {
    return this.host.cardStore.get(id);
  }

  /** Cards open or closed found by words in their title or task's title, newest first (`searchCards`). */
  search(
    words: readonly string[],
    limit: number,
    before?: CardSearchInput["before"],
  ): Promise<CardSearchRow[]> {
    const { cardSlices, cardStore } = this.host;
    return searchCards(cardSlices ?? ((slice) => cardStore.searchSlice(slice)), {
      words,
      limit,
      ...(before ? { before } : {}),
    });
  }

  /** The action that resolved a card, while it stays resolved (`CardStore.chosenAction`). */
  chosenAction(id: string): string | undefined {
    return this.host.cardStore.chosenAction(id);
  }

  /** A task's newest card, open or resolved. */
  newestForTask(taskId: string): Card | undefined {
    return this.host.cardStore.newestForTask(taskId);
  }

  /** A task's cards the captain closed or chose on (`CardStore.closedByCaptain`). */
  closedByCaptain(taskId: string): Card[] {
    return this.host.cardStore.closedByCaptain(taskId);
  }

  /**
   * What a basis answered, never a merge decision: each card that answered an
   * answer task, and any other task's newest answered card alone.
   */
  answersForTask(taskId: string): Card[] {
    const record = this.host.tasks.get(taskId);
    if (record?.shape?.deliverable !== "answer") return this.host.cardStore.answersForTask(taskId);
    return this.host.cardStore.answersForTask(
      taskId,
      (card, ending) =>
        endingAnswers(
          card,
          { how: ending.how, ...(ending.how === "chose" ? { action: ending.choice } : {}) },
          ending.by,
        ),
      record.delivery?.requiredActionOffer?.cardId,
    );
  }

  /** When the captain was last offered the card as it stands: when it ended, else its newest offer, else its creation. */
  shownAt(card: Card): number {
    return (
      card.ended?.at ??
      (card.offerId ? this.host.cardStore.offer(card.id, card.offerId)?.at : undefined) ??
      card.createdAt
    );
  }

  /** A task's cards the captain saw, passing over lifecycles their author withdrew. */
  seenCards(taskId: string): { cardId: string; at: number }[] {
    return this.host.cardStore.seenCards(taskId);
  }

  /** A card's thread messages, oldest first. */
  messages(cardId: string): CardMessage[] {
    return this.host.cardStore.messages(cardId);
  }

  hasCompletionCard(taskId: string): boolean {
    return this.host.cardStore.hasCompletionCard(taskId);
  }

  /** A crewmate's card from its emit_card tool (`CardEmits`). */
  emitCrewmateCard(...args: Parameters<CardEmits["emitCrewmateCard"]>): string {
    return this.emits.emitCrewmateCard(...args);
  }

  /** The open completion card a crewmate's emit would revise in place (`CardEmits`). */
  openCompletionCard(taskId: string, declaredId: string | undefined): Card | undefined {
    return this.emits.openCompletionCard(taskId, declaredId);
  }

  /**
   * A card was answered: a Chrome choice (`action` is its id, the row's
   * resolution too), a script action (`script:<id>` on the row, not a captain
   * resolution) or the app's automatic choice (`host:<id>`); a note's Got it
   * or Done goes through `pressNote`. The card leaves the stack before any
   * work its choice starts; returns whether its answer task closed on it, or
   * the card that task stays open for.
   * Answers to the body's questions go on the row and the task's
   * `card_resolved` event.
   */
  resolve(
    card: Card,
    resolution: string,
    action: string,
    answers?: CardAnswer[],
    by: "captain" | "firstmate" | "crewmate" | "host" = "captain",
    evidence?: CardInteractionEvidence,
    alongside?: () => void,
    ends?: {
      by: "crewmate" | "firstmate";
      settled?: { reason: string };
      /** The line a card put off by the captain's reply ends on (INF-13176); its resolution is a put-off choice. */
      putOff?: Pick<CardEnded, "line" | "said">;
    },
  ): AnswerClose {
    // The row and the action it records commit together, before the stack
    // moves: a choice that could not be kept is never shown as made. What
    // the choice grants (`alongside`: a merge approval, FI3-304) commits in
    // the same transaction. A card its author's mark resolves (`ends`, a
    // crewmate's sign-off, or a settles mark, #454) stays in front of a
    // captain who had seen it, ended, with one Close, as `close` keeps one
    // (INF-3071).
    let observation: string | undefined;
    const shown = ends ? this.snapshot().find((entry) => entry.id === card.id) : undefined;
    let kept: Card | undefined;
    // Only a mark that ends the card (`ends`) is an ending of the app's own;
    // any other `action` is one the card declared, whatever its spelling.
    // A put-off by reply is a choice of its one action, which carries its
    // `until`, so the resolution keeps the card's task and row open as a
    // Not until click does (`CardResolutions.record`).
    const how = ends && !ends.putOff ? (ends.settled ? "settled" : "signed-off") : "chose";
    // Task writes the choice makes reach task listeners only once the card's
    // own write commits, never a write it rolls back.
    this.host.tasks.together(() => {
      // A script-fired action may close a card, but it is not a captain
      // resolution in the next context block or a replayed human click.
      this.host.cardStore.resolve(card.id, chosenSpelling(resolution, by), answers, { how, by });
      observation = this.evidence.noteAction(card, action, { closes: true, answers, by, evidence });
      alongside?.();
      if (by === "captain") this.host.captainResponded?.(card, "choice", action);
      if (ends) {
        const reason = ends.settled?.reason;
        kept = this.ended.end(
          shown,
          ends.by,
          reason,
          this.host.now(),
          ends.settled !== undefined,
          ends.putOff,
        );
      }
    });
    this.drop(card.id);
    if (ends) this.ended.hold(card.id, kept);
    const closedAnswer = this.resolutions.record(
      card,
      { how, action },
      by,
      answers,
      observation,
      evidence?.carried,
    );
    this.scheduleBroadcast();
    return closedAnswer;
  }

  /**
   * The shared corner only ever puts a card aside (INF-2794): it chooses no
   * action, reads no note, receipts no answer and ends no work.
   */
  dismiss(card: Card): void {
    this.saveAside(card.id, true);
  }

  /**
   * A live note's own button (INF-2794): Done on the marked answer note of
   * an active answer task closes that task as answered; Got it on any other
   * note reads it. Returns which it was, or undefined for a card that is not
   * a live note. Only Got it acknowledges the note to its author.
   */
  pressNote(card: Card, submission?: unknown): "done" | "got-it" | undefined {
    if (!this.cards.has(card.id) || cardPresentation(card) !== "note") return undefined;
    if (card.taskId && this.answerNoteForTask(card.taskId)?.id === card.id) {
      this.finishAnswer(card.taskId, submission);
      return "done";
    }
    this.readNote(card, GOT_IT, submission, "note-read");
    return "got-it";
  }

  /**
   * The note leaves the stack as read, its past card naming the button the
   * captain pressed. Only an ordinary read (`note-read`) acknowledges its
   * message; a marked saved answer's acknowledgement belongs to its Done.
   */
  private readNote(
    card: Card,
    labelSaid: SaidPart,
    submission: unknown,
    how: "note-read" | "answer-done",
  ): void {
    this.host.cardStore.transaction(() => {
      this.host.cardStore.resolve(card.id, "close", undefined, { how, by: "captain" });
      this.evidence.noteAction(
        { ...card, actions: [{ id: NOTE_DONE_ACTION_ID, ...buttonLabel(labelSaid) }] },
        NOTE_DONE_ACTION_ID,
        { closes: true, by: "captain", evidence: { source: "chrome", submission } },
      );
      if (how === "note-read") this.host.captainResponded?.(card, "close");
    });
    this.drop(card.id);
    this.scheduleBroadcast();
  }

  /** The captain explicitly receipts a saved answer, not a presentation change. */
  finishAnswer(taskId: string, submission?: unknown): AnswerClose {
    const card = this.answerNoteForTask(taskId);
    if (!card) return false;
    if (this.cards.has(card.id)) this.readNote(card, ANSWER_DONE, submission, "answer-done");
    this.host.captainResponded?.(card, "close");
    return this.resolutions.record(
      card,
      { how: "answer-done", action: ANSWER_DONE_ACTION_ID },
      "captain",
    );
  }

  /** The shown task-less question a decision row waits on, for the record's Decline (INF-3108). */
  questionCard(taskId: string): Card | undefined {
    if (this.host.tasks.get(taskId)?.kind !== "decision") return undefined;
    const card = [...this.cards.values()].find(
      (entry) => this.host.tasks.capture.openCardTaskFor(entry.id)?.id === taskId,
    );
    return card && !card.taskId ? this.shown(card.id) : undefined;
  }

  /** A task that never started leaves no card rows behind. */
  deleteRowsForTask(taskId: string): void {
    this.host.cardStore.deleteForTask(taskId);
    this.ended.drop(taskId);
  }

  /**
   * The purge's share for cards with no task of their own: the evidence of
   * each one no longer on the stack goes with the row that stood for it.
   */
  purgeEvidence(cardIds: readonly string[]): void {
    this.host.cardStore.deleteEvidenceFor(cardIds.filter((id) => !this.cards.has(id)));
  }

  /** The purge (D-13): a task's card rows and its cards on the stack go. */
  purgeTask(taskId: string): void {
    this.host.cardStore.deleteForTask(taskId);
    this.ended.drop(taskId);
    for (const [cardId, card] of this.cards) {
      if (card.taskId !== taskId) continue;
      this.drop(cardId);
    }
    this.scheduleBroadcast();
  }

  /**
   * The cards a crewmate has on the captain's screen, as its report wake
   * names them (WI-12): the fact the Firstmate's steer-not-answer rule
   * turns on. The rule itself lives in its prompt (contract v2.0: a wake
   * carries facts, never a restatement of policy).
   */
  shownCards(taskId: string): WakeCard[] {
    return this.threads.wakeCards(taskId).cards;
  }

  /**
   * The cards on the captain's screen about a task, oldest first: what
   * supervision needs to tell "waiting on the captain's choice" from a stall
   * (WI-6). Its own, and its reviewer's question card (`asksAbout`,
   * INF-5004), each with the task it is kept on. Read-only.
   */
  openCardsFor(taskId: string): Pick<Card, "id" | "taskId" | "title" | "actions" | "createdAt">[] {
    return [...this.cards.values()]
      .filter((card) => asksAbout(card, taskId, this.host.tasks))
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(({ id, taskId: on, title, actions, createdAt }) => ({
        id,
        taskId: on,
        title,
        actions,
        createdAt,
      }));
  }

  /**
   * A task's open cards with what an emitter needs to revise one in place
   * or decide a card is distinct (interaction P1, WI-8 and WI-12): body and
   * actions, oldest first, and who emitted it. Read-only.
   */
  openCardDigests(taskId: string): Array<
    Pick<Card, "id" | "title" | "body" | "actions" | "createdAt"> & {
      emitter: "firstmate" | "crewmate" | "host";
    }
  > {
    return [...this.cards.values()]
      .filter((card) => card.taskId === taskId)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(({ id, title, body, actions, createdAt }) => ({
        id,
        title,
        body,
        actions,
        createdAt,
        emitter: cardEmitter(id, taskId),
      }));
  }

  /** The stage in stack order, with only what the task flags read (`CardStageView`). */
  taskSnapshot(): Card[] {
    return this.view.taskSnapshot();
  }

  /** The stage: every open card as the stage shows it, with its task, message and seen facts (`CardStageView`). */
  snapshot(): Card[] {
    return this.view.snapshot();
  }

  /** A view drew a card's released update (`CardStageView`). */
  seenUpdate(cardId: string, lifecycleId: string, updateId: string): void {
    this.view.seenUpdate(cardId, lifecycleId, updateId);
  }

  /**
   * What the stage will mark when the card's newest write reaches it: the
   * same comparison `withChanges` makes, on the head rather than the version
   * on the stage. It tells a crewmate author what its revision did; undefined
   * for a card the captain has not seen or a write that changed nothing.
   * Previews carry no marks, and the notice says so by `preview`.
   */
  revisionChanges(cardId: string): (CardChanges & { preview: boolean }) | undefined {
    const head = this.cards.get(cardId);
    if (!head?.lifecycleId || !head.offerId) return undefined;
    const changes = this.evidence.changesSinceSeen(head, head.lifecycleId, head.offerId);
    return changes && { ...changes, preview: isPlayableBody(head.body) };
  }

  /** The window had a card's version in front of the captain (`CardStageView`). */
  seen(cardId: string, offerId: string): void {
    this.view.seen(cardId, offerId);
  }

  /** What a merge card offered when the captain saw it or clicked it (`CardStageView`). */
  keepSeenMerge(shown: Card, offerId: string, act?: SeenMergeAct): void {
    this.view.keepSeenMerge(shown, offerId, act);
  }

  /** An active answer task's saved answer note (`CardStageView`). */
  answerNoteForTask(taskId: string): Card | undefined {
    return this.view.answerNoteForTask(taskId);
  }

  /** The version of an open card the captain is looking at (`CardStageView`). */
  shown(id: string): Card | undefined {
    return this.view.shown(id);
  }

  /**
   * A task's newest card body (Task B): what a `tasks` fetch by key hands
   * back, and the way the Firstmate reads an investigation's answer without
   * a second store of its own. An answer task's card IS its deliverable.
   */
  newestBody(taskId: string): string | undefined {
    return this.host.cardStore.newestForTask(taskId)?.body;
  }

  /** A card the Firstmate agent emits, its only user-facing output (`CardEmits`). */
  addFirstmateCard(input: EmittedCardInput, written?: OwnCardWrite, writer?: WritingModel): string {
    return this.emits.addFirstmateCard(input, written, writer);
  }

  /** The id the host's own offer card for an `app_change` ask goes up under (`CardEmits`). */
  offerCardId(stableId: string): string {
    return this.emits.offerCardId(stableId);
  }

  /** What an emit's id names for its caller (`CardThreads`). */
  targetOf(caller: CardCaller, rawId: string | undefined): ReturnType<CardThreads["targetOf"]> {
    return this.threads.targetOf(caller, rawId);
  }

  /** The line another writer wrote that answered a captain message (`CardThreads`). */
  answeredByContributor(cardId: string, messageId: number): CardMessage | undefined {
    return this.threads.answeredByContributor(cardId, messageId);
  }

  /** The host's words for a writer (`CardThreads`). */
  contributorOf(caller: CardCaller): CardContributor {
    return this.threads.contributorOf(caller);
  }

  /** One card's current facts for a writer about to edit or answer it (`CardThreads`). */
  cardRead(id: string): CardRead | undefined {
    return this.threads.cardRead(id);
  }

  /**
   * Where a card stands for the captain (`CardPlace`): the one read every
   * agent's card read, `open-work`, the turn rules and `infinitary-axi`
   * serve. A row takes the place of the automation card that draws it, as
   * the last reconcile left the stack (`RunCards.showing`), so it reads as
   * the views draw it. Undefined for a card neither open nor ended.
   */
  place(id: string): CardPlace | undefined {
    return cardPlaceOf(id, {
      open: (cardId) => this.cards.get(cardId),
      hold: (card) => this.stage.of(card),
      holder: (cardId) => this.runs.showing(cardId),
      ended: (cardId) => this.ended.get(cardId)?.ended,
    });
  }

  /**
   * Every open card's place, rows included, then every ended card's, with
   * the rows as the stage shows them (`inf:cards:places`): the views' stack
   * leaves rows out, so a reader that names one has nowhere else to find it.
   */
  places(): CardPlaces {
    const ids = [...this.cards.keys(), ...[...this.ended.values()].map((card) => card.id)];
    const places = [...new Set(ids)].flatMap((id) => {
      const place = this.place(id);
      return place ? [{ id, place }] : [];
    });
    const inside = new Set(
      places.filter(({ place }) => place.place === "inside").map(({ id }) => id),
    );
    return {
      places,
      rows: inside.size > 0 ? this.snapshot().filter((card) => inside.has(card.id)) : [],
    };
  }

  /** Revise or answer someone else's card (`CardThreads`). */
  contribute(caller: CardCaller, raw: EmittedCardInput, facts: CardContribution): CardMutation {
    return this.threads.contribute(caller, raw, facts);
  }

  /** A line in a card's thread from any first mate or crewmate (`CardThreads`). */
  replyAs(...args: Parameters<CardThreads["replyAs"]>): CardMutation {
    return this.threads.replyAs(...args);
  }

  /** Correct a required action's words on its card (`CardThreads`). */
  reviseRequiredAction(...args: Parameters<CardThreads["reviseRequiredAction"]>): CardMutation {
    return this.threads.reviseRequiredAction(...args);
  }

  /** A host-presented Firstmate note with its record in one commit (`CardEmits`). */
  addRecordedFirstmateNote(...args: Parameters<CardEmits["addRecordedFirstmateNote"]>): string {
    return this.emits.addRecordedFirstmateNote(...args);
  }

  /** An author closed out: its held cards reach the stage (`CardRelease`). */
  closeOut(author: CardAuthorRef, reason: CloseOut): void {
    this.releases.closeOut(author, reason);
    if (author.kind !== "firstmate") return;
    this.requiredActions.presentHeld();
  }

  /** Steps the first mate's start_plan filed wait for its turn's end. */
  holdStepsForTurn(taskIds: string[]): void {
    this.requiredActions.holdForTurn(taskIds);
  }

  /**
   * The captain's Critique press sends its plan card off the stack, and
   * their Advise press a Review finding card (docs/delivery-rigor.md,
   * "Critiquing a plan" and "Advising on review findings"): the card waits
   * in its close-out wait, held for the read (`StageHold.forCritique`), which
   * `critiqueHold` reads from the planner's or builder's record. A reply's wait it stood
   * in ends with it, so the card is off the stage on every view.
   */
  sendAwayForCritique(cardId: string): void {
    const by = { actor: "captain" as const, source: "chrome" as const };
    const held = this.host.cardStore.transaction(() =>
      this.releases.writeHold(cardId, "close-out", by, { away: true }),
    );
    if (!held) return;
    this.stage.release(held, "aside", "answering");
    this.stage.hold(held, { forCritique: true });
    this.releases.applyHold(cardId, held);
  }

  /** Return each held card nothing holds any longer: a reworked merge card, or one back from its critique or advice (`CardRelease`). */
  recheckHeld(reason: CloseOut = "idle"): void {
    this.releases.recheckHeld(reason);
  }

  /** Whether a merge card of the task waits on its change's version (`CardRelease`). */
  awaitsVersion(taskId: string): boolean {
    return this.releases.awaitsVersion(taskId);
  }

  private saveCard(card: Card): void {
    this.host.cardStore.upsert(card);
    this.cards.set(card.id, card);
  }

  /**
   * An author explicitly withdraws its own offer: resolve the row, remove
   * the card from the stack and broadcast. Does not decommission a crewmate.
   */
  close(
    cardId: string,
    actor: { kind: "firstmate" } | { kind: "crewmate"; taskId: string },
    reason?: string,
    within?: () => void,
  ): string {
    const id = cardId.trim();
    if (!id) throw new Error("card_id is required.");
    const card = this.cards.get(id);
    if (!card) {
      if (this.alreadyClosed(id)) return alreadyClosedAnswer(id);
      const open = this.cards.values();
      throw new Error(
        inSeatCommands(
          unknownCloseCardRefusal(id, actor, open, FIRSTMATE_CARD_PREFIX, appTool("tasks")),
        ),
      );
    }
    if (actor.kind === "firstmate" && !card.id.startsWith(FIRSTMATE_CARD_PREFIX)) {
      // Retired with the close rule (cards-as-threads phase 1, captain's Q3
      // A): the Firstmate no longer closes a card on the captain's behalf.
      // An offer ends on an explicit action or its AUTHOR's withdrawal;
      // putting it away never resolves it. Words about someone else's card
      // are a steer to that author, not permission to withdraw it.
      // The app's spent-start card takes the captain's words through its own action.
      if (card.author === "host" && card.id.startsWith(SPENT_START_CARD_PREFIX))
        throw new Error(
          `Card "${id}" is not yours to close: it is the app's spent-start card, which goes by itself once its work starts or the allowance is back. To answer it from the captain's words, use ${seatTool("app_change")} spent-start.`,
        );
      // The app's cost-limit card takes the captain's words through the limit itself.
      if (card.author === "host" && card.taskId && card.id === costCardId(card.taskId))
        throw new Error(
          `Card "${id}" is not yours to close: it is the app's cost-limit card, which goes once the captain chooses on it or its hold lifts. To answer it from the captain's words, use ${seatTool("update_task")} cost_limit, or ${seatTool("update_task")} override with the cost-limit hold.`,
        );
      // Only a card that shows a Decline is ended by one (`appDeclineOf`); the
      // app's own cards are attentions and never take one.
      const declines =
        appDeclineOf(card) !== undefined || card.actions.some((action) => action.declines);
      throw new Error(
        declines
          ? `Card "${id}" is not yours to close: only its author withdraws it, and the captain ends a card with Decline or a choice. To pass the captain's words to its author, write on its thread with ${seatTool("emit_card")} under its full id carrying a reply alone, or revise it there with expected_revision; once its task has closed, tell the captain that Decline ends it.`
          : `Card "${id}" is not yours to close: only its author withdraws it, and the captain ends it with its own buttons; it has no Decline. To pass the captain's words to its author, write on its thread with ${seatTool("emit_card")} under its full id carrying a reply alone, or revise it there with expected_revision.`,
      );
    }
    if (actor.kind === "crewmate" && card.taskId !== actor.taskId) {
      throw new Error(`Crewmate cannot close card "${id}" (not emitted by this task).`);
    }
    const stepRefusal =
      actor.kind === "firstmate" ? this.requiredActions.firstmateCloseRefusal(card) : undefined;
    if (stepRefusal) throw new Error(inSeatCommands(stepRefusal));
    const why = reason?.trim() || "closed";
    const shown = this.snapshot().find((entry) => entry.id === id);
    let observation: string | undefined;
    let kept: Card | undefined;
    this.host.tasks.together(() => {
      this.host.cardStore.resolve(id, why, undefined, { how: "author-withdrawal", by: actor.kind });
      kept = this.ended.end(shown, actor.kind, reason, this.host.now());
      observation = this.evidence.noteExit(card, actor.kind, "tool", {
        reason: "author-withdrawal",
        ...(reason?.trim() ? { note: why } : {}),
      });
      if (actor.kind === "firstmate") this.requiredActions.closedByFirstmate(card);
      // What the withdrawal decides beside the card, such as refusing the
      // asks it drew, commits with it.
      within?.();
    });
    this.drop(id);
    this.ended.hold(id, kept);
    this.resolutions.record(
      card,
      { how: "author-withdrawal", action: "closed" },
      actor.kind,
      undefined,
      observation,
    );
    this.scheduleBroadcast();
    const decision = card.actions.length > 0 ? ` ${WITHDRAWN_UNCHOSEN}` : "";
    return `Closed card "${card.title}" (${id}).${decision}${kept ? ` ${ENDED_STAYS}` : ""}`;
  }

  /** Whether a card has left the stack, so close_card has nothing to withdraw. */
  alreadyClosed(cardId: string): boolean {
    const id = cardId.trim();
    return !this.cards.has(id) && this.host.cardStore.get(id) !== undefined;
  }

  /** A closed card as the captain last saw it, read-only (FI3-579); never changes anything. */
  past(cardId: string): PastCard | undefined {
    return this.closedCard(cardId, (id) => this.host.cardStore.past(id));
  }

  /** `past` for an agent's read, each choice with the effect it had; never for a window. */
  pastForAgent(cardId: string): AgentPastCard | undefined {
    return this.closedCard(cardId, (id) => this.host.cardStore.pastForAgent(id));
  }

  private closedCard<C extends PastCard>(
    cardId: string,
    read: (cardId: string) => C | undefined,
  ): C | undefined {
    if (this.cards.has(cardId)) return undefined;
    const past = read(cardId);
    const taskKey = past?.taskId ? this.host.tasks.get(past.taskId)?.key : undefined;
    return past && taskKey ? { ...past, taskKey } : past;
  }

  /** A card's thread as it stands, oldest first (`CardThreads`). */
  thread(cardId: string): CardThread {
    return this.threads.thread(cardId);
  }

  /** One message onto a card's thread, pushed to the window: the single writer (`CardThreadLines`). */
  addMessage(...args: Parameters<CardThreadLines["addMessage"]>): CardMessage {
    return this.lines.addMessage(...args);
  }

  /** The Firstmate's closing words as its line on a card it answers (`CardThreads`). */
  recordFirstmateThreadAnswer(cardId: string, text: string): boolean {
    return this.threads.recordFirstmateThreadAnswer(cardId, text);
  }

  /** Open cards on a session that have a thread, for Observe (`CardThreads`). */
  observeThreads(sessionId: string): ReturnType<CardThreads["observeThreads"]> {
    return this.threads.observeThreads(sessionId);
  }

  /** A crewmate's line in a card's thread, its `reply` output (`CardThreads`). */
  replyFromCrewmate(...args: Parameters<CardThreads["replyFromCrewmate"]>): string {
    return this.threads.replyFromCrewmate(...args);
  }

  /** Whether a captain reply on this open card still waits for its answer. */
  answerOwed(cardId: string): boolean {
    return this.threads.answerOwed(cardId);
  }

  /** Whether any of a task's open cards waits on an author answer (`CardThreads`). */
  threadAwaitingAuthor(taskId: string): boolean {
    return this.threads.threadAwaitingAuthor(taskId);
  }

  /** The task's open cards waiting on an author answer, oldest first (`CardThreads`). */
  threadsAwaitingAuthor(taskId: string): { id: string; title: string }[] {
    return this.threads.threadsAwaitingAuthor(taskId);
  }

  /** What a task's crew line says about its threads (`CardThreads`). */
  threadFact(taskId: string): string | undefined {
    return this.threads.threadFact(taskId);
  }

  /** The thread facts of a roster read, by task (`CardThreads`). */
  threadFacts(taskIds: readonly string[]): Map<string, string> {
    return this.threads.threadFacts(taskIds);
  }

  flagDuplicate(...args: Parameters<CardResolutions["flagDuplicate"]>): DuplicateResult {
    return this.resolutions.flagDuplicate(...args);
  }

  setDirectionRetention(...args: Parameters<CardResolutions["setDirectionRetention"]>): void {
    this.resolutions.setDirectionRetention(...args);
  }

  setAnsweredListener(...args: Parameters<CardResolutions["setAnsweredListener"]>): void {
    this.resolutions.setAnsweredListener(...args);
  }

  private keepReachOf:
    | ((cardId: string, actionId: string) => string | null | undefined)
    | undefined;

  /** The correction offers' owner answers which reach a Keep click on its card saves at. */
  setKeepReach(reachOf?: (cardId: string, actionId: string) => string | null | undefined): void {
    this.keepReachOf = reachOf;
  }

  /**
   * The reach a click on an open correction offer card lets a saved direction
   * cite as heard: the pressed Keep's, null for any other click, undefined
   * for a card no open offer holds.
   */
  keepReach(cardId: string, actionId: string): string | null | undefined {
    return this.keepReachOf?.(cardId, actionId);
  }

  refreshRequiredActionWaiters(taskId: string): void {
    this.requiredActions.refreshRequiredActionWaiters(taskId);
  }

  holdRequiredAction(taskId: string): void {
    this.requiredActions.holdRequiredAction(taskId);
  }

  presentRequiredAction(taskId: string): boolean {
    return this.requiredActions.presentRequiredAction(taskId);
  }

  /**
   * The captain's put aside (`aside` true) or bring back (`aside` false),
   * from the window's minus, a phone, the call's voice, the first mate's
   * `card-aside` or `infinitary-axi card aside` and `card forward --all`
   * (docs/card-threads.md, "Moving a card"): every surface's move goes
   * through here. A row of an automation card moves that card, since the
   * views draw the row only inside it; a card waiting off the stack keeps
   * its wait and arrives as saved here, unless its author's answer brings it
   * back first (`appendMessage`).
   */
  setMinimized(cardId: string, aside: boolean): void {
    this.saveAside(this.moveTarget(cardId), aside);
  }

  /**
   * INF-476: saved presentation only, not a close, reply, gate or ladder
   * interaction. It reads and moves what the stage shows, so bringing a card
   * back also ends a wait for its author's turn end (`StageHold.aside`).
   */
  private saveAside(cardId: string, minimized: boolean): void {
    const card = this.cards.get(cardId);
    if (!card || Boolean(card.minimized || this.stage.of(card).aside) === minimized) return;
    this.stage.release(card, "aside");
    if (Boolean(card.minimized) !== minimized) {
      const { minimized: _previous, ...rest } = card;
      const updated: Card = { ...rest, ...(minimized ? { minimized: true } : {}) };
      this.saveCard(updated);
    }
    this.scheduleBroadcast();
    this.flushBroadcast();
  }

  /** The card a move on `cardId` changes: the automation card drawing it as a row, else itself. */
  private moveTarget(cardId: string): string {
    // The rows run cards list are brought in step first, as the stack draws them.
    this.runCardRows();
    return this.runs.showing(cardId) ?? cardId;
  }

  /**
   * A crewmate's card held for its close-out reaches the stage now, as its
   * idle close-out would release it: a card the app's refused merge gave
   * back after its crewmate's turn ended, when no close-out is coming.
   */
  releaseHeld(cardId: string): void {
    this.releases.shown(cardId);
  }

  /**
   * Bring a card forward (`inf:cards:show`): to the front of the stack, from
   * aside too, and a crewmate's card held for its close-out now. A row
   * brings its automation card; a card waiting for a merge or its author's
   * answer stays off the stack, keeping its wait, and only loses a saved
   * put aside. The card is published before any view is asked to focus it.
   */
  showOpenCard(shown: string): void {
    const cardId = this.moveTarget(shown);
    this.releases.shown(cardId);
    this.saveAside(cardId, false);
    this.push.broadcastSnapshot();
    this.host.broadcastEvent({ type: "open_card_shown", cardId });
  }

  /**
   * Put a card the host authors on the stack: a new one, or a revision under
   * its id. A card raised again under an id it once had reopens its row, so
   * the stack and the row agree and it survives a restart like any other.
   * A host card that names no answerer gets the first mate here, the one door
   * every such card goes through (`withHostAnswerer`).
   */
  put(next: Card, options: { revise?: boolean } = {}): void {
    // A revision keeps the open card's wait for an answer, as an author's
    // revision does (`CardEmit`): the store writes the row whole, and a hold
    // lost here would let a card shown while the first mate was down come
    // down before it answered the captain's reply (`HostCardStack`).
    const open = this.cards.get(next.id);
    const stamped = this.evidence.stamp({
      ...withHostAnswerer(next),
      ...(open?.awaiting && next.awaiting === undefined ? { awaiting: open.awaiting } : {}),
      ...(open?.sentBackAt !== undefined && next.sentBackAt === undefined
        ? { sentBackAt: open.sentBackAt }
        : {}),
      width: decidedCardWidth({
        body: next.body,
        pictures: next.pictures,
        width: next.width === "regular" ? undefined : next.width,
      }),
    });
    const card = stamped.card;
    this.host.cardStore.transaction(() => {
      this.evidence.write(stamped, {
        ...(options.revise ? { revise: true } : {}),
        basis: "put",
        source: "host",
        cause: "put",
      });
    });
    this.cards.set(card.id, card);
    this.placed(card);
    this.scheduleBroadcast();
  }

  /**
   * The host rewrites an open card's body in place, as a revision of the
   * same card (`cardStore.revise`) with an offer of its own, so the stage
   * marks what changed since the captain last looked: the merge line on a
   * self-merging task's story note (INF-1219). A card no longer on the
   * stack, or a body that is the same, changes nothing.
   */
  reviseBody(id: string, body: string): void {
    const existing = this.cards.get(id);
    if (!existing || existing.body === body) return;
    const stamped = this.evidence.stamp({ ...existing, body });
    this.host.cardStore.transaction(() => {
      this.evidence.write(stamped, { revise: true, basis: "put", source: "host", cause: "put" });
    });
    this.cards.set(id, stamped.card);
    this.stage.release(stamped.card, "shown");
    this.scheduleBroadcast();
  }

  /**
   * A closed task's notes still waiting on its crewmate reach the stage:
   * the crewmate is gone. The Firstmate is not, so a reply on its note
   * keeps its wait. A close calls it once the close is recorded, so a story
   * note held for the merge shows once, its merged line already drawn from
   * the receipt (INF-2533, INF-2678).
   */
  releaseNotes(taskId: string): void {
    let moved = false;
    for (const card of [...this.cards.values()]) {
      if (card.taskId !== taskId || card.author !== "crewmate" || card.awaiting === undefined)
        continue;
      if (card.actions.length > 0) continue;
      this.releases.release(card, "idle");
      moved = true;
    }
    if (moved) this.scheduleBroadcast();
  }

  /**
   * Whether something besides the card `except` keeps the task open past
   * its merge (INF-2525): an open question, or another pull request.
   */
  private othersOpen(taskId: string, except: string | undefined): boolean {
    return (
      cardKeepingOpen(this.cards.values(), taskId, this.host.tasks, except) !== undefined ||
      this.host.otherChangeOpen?.(taskId) === true
    );
  }

  /** The card an answer task would stay open for once `answered` is answered (`cardHoldingAnswer`). */
  holdingAnswer(taskId: string, answered: string): CardStillAsking | undefined {
    return cardHoldingAnswer(this.cards.values(), taskId, this.host.tasks, answered);
  }

  /**
   * Whether Done on `card` closes its task: it is the task's saved answer and
   * no other card holds the task. Read before the press, which takes the card
   * off the stack.
   */
  doneClosesTask(card: Card): boolean {
    return (
      card.taskId !== undefined &&
      this.answerNoteForTask(card.taskId)?.id === card.id &&
      this.holdingAnswer(card.taskId, card.id) === undefined
    );
  }

  /** Every exit from the stack, answered or not, so the tasks a shared card listed are released (`ListedTasks`). */
  private drop(id: string): void {
    this.cards.delete(id);
    this.stage.leave(id);
    for (const task of this.host.tasks.listedTasks.released(id))
      this.host.syncCaptainGate(task, this.host.now());
  }

  /** Take a card down unanswered: the question it asked is gone. */
  takeDown(id: string, resolution: string): void {
    const card = this.cards.get(id);
    if (!card) return;
    this.host.cardStore.transaction(() => {
      this.host.cardStore.resolve(id, resolution, undefined, {
        how: "host-withdrawal",
        by: "host",
      });
      this.evidence.noteExit(card, "host", "host", { reason: "host-withdrawal", note: resolution });
    });
    this.drop(id);
    this.left(card);
    this.scheduleBroadcast();
  }

  /**
   * A card went up or was revised (the owner's call 3 on the primitives
   * review, docs/card-authoring.md): a card with actions on a task places
   * the captain gate there, naming the card; a host card with actions and
   * no task files an operation row to gate, so "waiting on you" counts the
   * host's own asks too, and that row keeps the card's current title. A note places nothing.
   */
  private placed(card: Card): void {
    this.ended.close(card.id); // Back under an ended card's id, it is open again.
    this.host.cardPlaced?.(card);
    const { listed, touched } = this.host.tasks.listedTasks.placed(card);
    for (const task of touched) this.host.syncCaptainGate(task, this.host.now());
    if (card.taskId) {
      this.syncGates(card);
      // Its merge card's line follows what else is open (INF-2525), and a
      // reviewer's question its builder's merge card (INF-5396's audit, finding 2).
      this.refreshSettleFacts(this.factsTasksOf(card, card.taskId));
      return;
    }
    // A card its tasks' gates count files no row of its own.
    if (listed.length > 0 || card.author !== "host" || cardWord(card) !== "decision") return;
    // A run card's rows are each on its own task, whose gate counts it.
    if (isRunCard(card.id)) return;
    const row = this.host.tasks.capture.openCardTaskFor(card.id);
    if (row) {
      this.host.tasks.capture.retitleHostCardTask(row.id, shortTaskTitle(card.title));
      return;
    }
    this.host.tasks.capture.fileHostCardTask({
      id: randomUUID().slice(0, 8),
      title: shortTaskTitle(card.title),
      cardId: card.id,
    });
  }

  /**
   * The captain gate of the card's task, and of the builder a reviewer's
   * card asks about (INF-5004), so its idle clock restarts when it leaves.
   */
  /** The tasks whose merge cards a card's coming or going redraws: its own, and the builder its reviewer asks about. */
  private factsTasksOf(card: Card, taskId: string): string[] {
    const asked = reviewedTaskOf(card, this.host.tasks);
    return asked ? [taskId, asked] : [taskId];
  }

  private syncGates(card: Card): void {
    if (!card.taskId) return;
    this.host.syncCaptainGate(card.taskId, this.host.now());
    const asked = reviewedTaskOf(card, this.host.tasks);
    if (asked) this.host.syncCaptainGate(asked, this.host.now());
  }

  /** A card left the stack unanswered: the gate it placed, or its row, goes with it. */
  private left(card: Card): void {
    if (card.taskId) {
      this.syncGates(card);
      this.refreshSettleFacts(this.factsTasksOf(card, card.taskId));
      return;
    }
    const row = this.host.tasks.capture.openCardTaskFor(card.id);
    if (row?.kind !== "operation") return;
    this.host.tasks.close(row.id, {
      status: "dropped",
      reason: "superseded",
      actor: "host",
      said: said("recordClosedCardGone"),
      feed: false,
    });
  }

  /**
   * A host card with actions restored from a version that filed no row for
   * it: its row is filed at the next sweep, as it would have been on raise.
   */
  fileMissingHostCardTasks(): void {
    for (const card of this.cards.values()) {
      if (!card.taskId) this.placed(card);
    }
  }

  /**
   * A priority one past the highest on the stack now (`compareStack` sorts
   * by priority first), so a card given it is the stack's top. Saved with the
   * card, so it is still the top after a restart.
   */
  private topPriority(floor: number): number {
    let top = floor - 1;
    for (const card of this.cards.values()) top = Math.max(top, card.priority);
    return top + 1;
  }

  has(id: string): boolean {
    return this.cards.has(id);
  }

  openMergeAction(taskId: string, scope?: { review?: string }): OpenMergeAction | undefined {
    return openMergeActionIn(this.cards.values(), taskId, scope);
  }

  /**
   * A settled task's open cards resolve out of the stack; the rows stay. A
   * close that delivered (`keepNotes`) keeps a crewmate's notes and the
   * Firstmate's notes: a fact outlives the task, and only a question the
   * close made moot comes down (FI3-419, FI3-1581). A crew question the
   * captain had seen stays, marked ended (`questionsEndedWith`); a host card leaves.
   */
  retireTaskCards(taskId: string, reason: string, options: { keepNotes?: boolean } = {}): void {
    const ended = questionsEndedWith(this.host.tasks, taskId, () => this.snapshot());
    for (const [cardId, card] of [...this.cards]) {
      // A reviewer's question outlives its review's close: it is the
      // builder's to answer, and leaves when the builder does (INF-4338).
      const asks = reviewedTaskOf(card, this.host.tasks);
      if (card.taskId !== taskId && asks !== taskId) continue;
      if (card.taskId === taskId && asks && options.keepNotes) continue;
      const crewNote = card.author !== "host" || card.answeredBy === "crewmate";
      if (options.keepNotes && crewNote && card.actions.length === 0) {
        // A crewmate's note, or the app's note of its automatic choice, outlives
        // the close; one waiting on the gone crewmate shows (`releaseNotes`).
        this.stage.release(card, "shown", "aside");
        continue;
      }
      const kept = this.host.cardStore.transaction(() => {
        this.host.cardStore.resolve(cardId, reason, undefined, { how: "task-retired", by: "host" });
        this.evidence.noteExit(card, "host", "host", { reason: "task-retired", note: reason });
        return ended?.keep(this.ended, card, this.host.now());
      });
      this.drop(cardId);
      if (kept) this.ended.hold(cardId, kept);
    }
    this.releases.writerLeft(taskId);
  }

  /** Every card whose thread moved since `since`, newest first (`CardThreads`). */
  threadActivitySince(since: number, limit?: number): ThreadActivity[] {
    return this.threads.threadActivitySince(since, limit);
  }

  /** Who owes an answer on a card now (`CardThreads`). */
  owed(cardId: string): ThreadOwed {
    return this.threads.owed(cardId);
  }

  captainResolutionsSince(...args: Parameters<CardResolutions["captainResolutionsSince"]>) {
    return this.resolutions.captainResolutionsSince(...args);
  }

  captainResolutionHeadsSince(...args: Parameters<CardResolutions["captainResolutionHeadsSince"]>) {
    return this.resolutions.captainResolutionHeadsSince(...args);
  }

  resolutionOf(cardId: string): CardResolution | undefined {
    return this.resolutions.resolutionOf(cardId);
  }

  resolutionsOf(cardIds: readonly string[]): Map<string, CardResolution> {
    return this.resolutions.resolutionsOf(cardIds);
  }

  newestResolutionForTask(...args: Parameters<CardResolutions["newestResolutionForTask"]>) {
    return this.resolutions.newestResolutionForTask(...args);
  }

  /** Flush before task delivery, rather than relying on relative timers. */
  flushBroadcast(): void {
    this.push.flushBroadcast();
  }

  /**
   * The cards the views draw only on a run card: the run cards brought in
   * step with the stack first, so a card is hidden only while one shows it.
   */
  runCardRows(): ReadonlySet<string> {
    return this.runs.reconcile();
  }

  /** An open card as the views draw it, with the words no reader in the crew is given (`EndedCards.stack`). */
  drawn(card: Card): Card {
    return this.host.withTheirStory?.(card) ?? card;
  }

  /** The card the views draw in this one's place, as the stack last drew it: a read, redrawing nothing. */
  shownAs(cardId: string): string {
    return this.runs.showing(cardId) ?? cardId;
  }

  scheduleBroadcast(): void {
    this.push.scheduleBroadcast();
  }
}
