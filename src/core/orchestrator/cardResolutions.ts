import { type CardResolved, withdrawsAsk } from "@shared/cardLeave";
import type { Card, CardAnswer, ChoiceCarriedRecord } from "@shared/cards";
import { said } from "@shared/i18n/said";
import { type CardRowEnding, declaredChoice, readsNote } from "../storage/cardRowEnding";
import type { CardResolution, DuplicateResult, ResolutionHead } from "../storage/cardStore";
import type { CardEvidence } from "./cardEvidence";
import type { CardServiceHost } from "./cardStackTypes";
import type { AnswerClose } from "./keepsOpen";

/**
 * What a card's resolution does and records: its task's `card_resolved`, the
 * close of a decision or answer task it answered, a duplicate stamp, and the
 * reads of the captain's resolutions (`CardService`).
 */
export class CardResolutions {
  constructor(
    private readonly host: CardServiceHost,
    private readonly cards: Map<string, Card>,
    private readonly evidence: CardEvidence,
    private readonly seams: {
      drop: (id: string) => void;
      syncGates: (card: Card) => void;
      scheduleBroadcast: () => void;
    },
  ) {}

  /**
   * The captain confirmed a card repeats an earlier one (WI-14,
   * flag_duplicate): the label is stamped write-once, and a duplicate still
   * on the stack closes with resolution `duplicate` and one feed line. No
   * card and no setting: the label is data for the duplicate metric.
   */
  flagDuplicate(
    input: { cardId: string; duplicateOf: string; note: string },
    within?: () => void,
  ): DuplicateResult {
    const open = this.cards.get(input.cardId);
    let observation: string | undefined;
    const result = this.host.tasks.together(() => {
      const result = this.host.cardStore.flagDuplicate(input);
      if (result.status === "flagged" && open) {
        this.host.cardStore.resolve(open.id, "duplicate", undefined, {
          how: "duplicate",
          by: "firstmate",
        });
        // The Firstmate's tool stamps the label the captain confirmed.
        observation = this.evidence.noteExit(open, "firstmate", "tool", {
          reason: "duplicate",
          duplicateOf: input.duplicateOf,
          ...(input.note.trim() ? { note: input.note.trim() } : {}),
        });
        within?.();
      }
      return result;
    });
    if (result.status !== "flagged") return result;
    if (open) {
      this.seams.drop(open.id);
      this.record(open, { how: "duplicate", action: "closed" }, "captain", undefined, observation);
      this.seams.scheduleBroadcast();
    }
    this.host.broadcastEvent({
      type: "firstmate_note",
      text: `Closed "${result.card.title}" as a duplicate of "${result.original.title}".`,
    });
    return result;
  }

  /**
   * An explicit card resolution (P1): its task hears `card_resolved`,
   * and a decision task the Firstmate raised without a task closes with it -
   * answered on a choice, Done, sign-off or settle, superseded when its
   * author withdrew the card or the captain confirmed it a duplicate. Which
   * of these it was is `resolved.how`, never the action's spelling: a
   * declared id may equal one of the app's own ending names (INF-1898).
   *
   * On an ANSWER task the captain's choice is also the CLOSE (Task B,
   * captain F2 A): the card was the deliverable, and answering it closes
   * the row `done/answered`, unless its crewmate declared the card
   * `continues` (INF-1226) or another card on the task still asks
   * (`cardHoldingAnswer`). Explicit Done also receipts a marked saved
   * answer. The corner never ends work: aside and saved-answer reads send
   * no author notification. Only an ordinary read or duplicate closure
   * reaches the live author, through the separate `tellCardClosed` path;
   * only the ordinary read acknowledges its note.
   * Returns whether it closed, because the click's ordinary round-trip to a
   * still-running crewmate has nowhere to go once the task is closed, or the
   * card it stays open for, which that crewmate is told.
   * `observation` is the card evidence's record of the same resolution,
   * which the task's event names as that occurrence (its alias on
   * the unified timeline, docs/task-record.md).
   */
  private directionRetention:
    | ((cardId: string, resolved: CardResolved, actor: string, offerId?: string) => boolean)
    | undefined;

  setDirectionRetention(
    retains?: (cardId: string, resolved: CardResolved, actor: string, offerId?: string) => boolean,
  ): void {
    this.directionRetention = retains;
  }

  private answeredListener: ((card: Card, said: string | undefined) => void) | undefined;

  /**
   * Hears each card the captain or its author answered, with the chosen button's words when the answer was a choice:
   * its card links close voting (docs/card-links.md, "Update, decide and end"). A withdrawal and a put-off answer
   * nothing, so it hears neither.
   */
  setAnsweredListener(listener?: (card: Card, said: string | undefined) => void): void {
    this.answeredListener = listener;
  }

  record(
    card: Card,
    resolved: CardResolved,
    by: "captain" | "firstmate" | "crewmate" | "host" = "captain",
    answers?: CardAnswer[],
    observation?: string,
    carried?: ChoiceCarriedRecord,
  ): AnswerClose {
    const tasks = this.host.tasks;
    const { how, action } = resolved;
    const chosen = how === "chose" ? card.actions.find((entry) => entry.id === action) : undefined;
    if (!withdrawsAsk(how) && chosen?.until === undefined)
      this.answeredListener?.(card, chosen?.label);
    const event = {
      cardId: card.id,
      title: card.title,
      action,
      how,
      actor: by,
      ...(answers ? { answers } : {}),
      ...(observation ? { observation } : {}),
      ...(carried ? { carried } : {}),
    };
    let closedAnswer: AnswerClose = false;
    if (card.taskId && tasks.get(card.taskId)?.delivery?.captainAction) {
      // The required-action card's own Not now (`requiredActionCard.ts`).
      if (how === "chose" && action === "defer") tasks.delivery.deferCaptainAction(card.taskId);
      tasks.capture.recordCardResolved(card.taskId, event);
      return false;
    }
    // A put-off choice (INF-3846 piece 3) answers nothing yet: the host
    // keeps the card, so its task stays as it is and its row stays open.
    // Read from the chosen action itself, as `answerTaskResponse` reads it.
    const putOff =
      how === "chose" &&
      card.actions.some((entry) => entry.id === action && entry.until !== undefined);
    if (card.taskId && tasks.get(card.taskId)) {
      tasks.capture.recordCardResolved(card.taskId, event);
      // This explicit resolution resynchronizes the captain gate, with
      // the action as its timeline reason. A real gate change restarts the
      // idle clock; putting a card aside never enters this path.
      this.seams.syncGates(card);
      if (!putOff) closedAnswer = this.host.closeAnsweredTask(card, resolved, by, carried);
    }
    const row = tasks.capture.openCardTaskFor(card.id);
    if (!row || putOff) return closedAnswer;
    if (this.directionRetention?.(card.id, resolved, by, card.offerId)) {
      tasks.placement.setGate(row.id, null, said("recordStatusDirectionSaving"));
      return closedAnswer;
    }
    // A host card's row is the host's bookkeeping: its close is not news.
    const quiet = row.kind === "operation" ? { feed: false as const } : {};
    if (withdrawsAsk(how)) {
      tasks.close(row.id, {
        status: "dropped",
        reason: "superseded",
        actor: by,
        said: said("recordClosedWithdrawn"),
        ...quiet,
      });
    } else {
      const label = card.actions.find((entry) => entry.id === action)?.label ?? action;
      tasks.close(row.id, {
        status: "done",
        reason: "answered",
        actor: by,
        said: said("recordClosedChose", { label }),
        ...quiet,
      });
    }
    this.host.broadcastCrewCounts();
    return closedAnswer;
  }

  /**
   * The cards the captain resolved since `since`, newest first, at most
   * `limit`: Got it or Done on a note, or their choice of one of the card's
   * own actions. Everything else that resolves a card - an emitter's
   * close_card reason, a duplicate stamp, a settled task retiring its cards -
   * is the app or an agent, not the captain, whatever its row's spelling.
   */
  captainResolutionsSince(since: number, limit: number): CardResolution[] {
    return this.captainResolutionHeadsSince(since)
      .slice(0, limit)
      .flatMap(({ cardId }) => this.resolutionOf(cardId) ?? []);
  }

  /**
   * The captain's resolutions since `since`, newest first, each without its
   * card's words: the one selection `captainResolutionsSince` reads too.
   * `resolutionOf` reads one whole for a reader that shows it.
   */
  captainResolutionHeadsSince(since: number): ResolutionHead[] {
    return this.host.cardStore
      .resolutionHeadsSince(since)
      .filter(({ ending, actions }) => byCaptain(ending, actions));
  }

  /** One resolved card whole, words and closing offer included. */
  resolutionOf(cardId: string): CardResolution | undefined {
    return this.host.cardStore.resolutionOf(cardId);
  }

  /** `resolutionOf` of each of these cards in one pass; a card with none is absent. */
  resolutionsOf(cardIds: readonly string[]): Map<string, CardResolution> {
    return this.host.cardStore.resolutionsOf(cardIds);
  }

  /**
   * Persisted closing offer and submitted answers for a single task read;
   * with `cardId`, only that card's; `app` takes the app's choice too, never a consent's reader.
   */
  newestResolutionForTask(taskId: string, cardId?: string, app = false) {
    return this.host.cardStore.resolvedSince(
      0,
      1,
      ({ card, offer, ending }) =>
        (cardId === undefined || card.id === cardId) &&
        byCaptain(ending, offer?.actions ?? card.actions, app),
      taskId,
    )[0];
  }
}

/**
 * The captain's Got it or Done on a note, or their choice of one of
 * `actions`; with `app`, the app's choice too. Never an agent's choice or an
 * ending of the app's, whatever its row's spelling (`rowEnding`).
 */
function byCaptain(ending: CardRowEnding, actions: Card["actions"], app = false): boolean {
  return (
    readsNote(ending) ||
    declaredChoice(ending, actions, app ? ["captain", "host"] : ["captain"]) !== undefined
  );
}
