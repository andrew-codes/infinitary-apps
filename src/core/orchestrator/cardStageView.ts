import { appDeclineOf, withAppDecline } from "@shared/cardDecline";
import { ANSWER_DONE_LABEL, cardCornerOf, heldAnswerDone, noteDoneOf } from "@shared/cardLeave";
import {
  type Card,
  type CardAsked,
  cardPresentation,
  firstmateOwnCard,
  onStage,
} from "@shared/cards";
import type { SeenMergeAct } from "../storage/taskRecords";
import { cardAskedOf } from "../tasks/taskOrigin";
import { cardEmitter } from "./cardEmit";
import type { CardEvidence } from "./cardEvidence";
import { cardHostMarks } from "./cardProjects";
import type { CardServiceHost } from "./cardStackTypes";
import { type CardStage, stagedVersion } from "./cardStage";
import type { EndedCards } from "./endedCards";
import type { CardStillAsking } from "./keepsOpen";
import { seenMergeOf } from "./sinceSeen";
import type { StackOrder } from "./stackRanks";

/** What the stage's view asks of the stack that composes it. */
export type CardStageViewOps = {
  /** The card an answer task would stay open for once `answered` is answered. */
  holdingAnswer(taskId: string, answered: string): CardStillAsking | undefined;
  scheduleBroadcast(): void;
};

/**
 * The open cards as the stage shows them, in stack order, with the facts
 * drawn on each from the record, and what the captain saw of them
 * (docs/card-threads.md, "When a card reaches the stage"). `CardService`
 * composes it over the same open cards, stage and evidence.
 */
export class CardStageView {
  constructor(
    private readonly host: CardServiceHost,
    private readonly cards: ReadonlyMap<string, Card>,
    private readonly stage: CardStage,
    private readonly evidence: CardEvidence,
    private readonly order: Pick<StackOrder, "sort">,
    private readonly ended: Pick<EndedCards, "noteRead">,
    private readonly ops: CardStageViewOps,
  ) {}

  /**
   * The stage: every open card as the stage shows it - the version on it
   * while its author's newer write waits on a close-out, and a card still
   * waiting on its author carrying what it waits on (`awaiting`), so the
   * window, the notifier, Observe and the tests all read one fact. A card
   * the captain replied under keeps its place (`compareStack`).
   */
  taskSnapshot(): Card[] {
    this.evidence.pruneChanges(); // Task flags need only the shown version and order.
    return this.stagedVersions().map((card) => withAppDecline(card));
  }

  /** Each card's shown version in stack order, as its author wrote it. */
  private stagedVersions(): Card[] {
    return this.order.sort([...this.cards.values()].map((card) => this.stageVersion(card)));
  }

  /**
   * The stage's full presentation, including task, message and seen facts.
   * One task read projection holds it (INF-4464): each card's origin walk
   * reads a task several times, and cards share tasks, so a record is
   * composed once per snapshot rather than on every read.
   */
  snapshot(): Card[] {
    return this.host.tasks.readProjection(() => this.snapshotInProjection());
  }

  private snapshotInProjection(): Card[] {
    const asked = new Map<string, CardAsked | undefined>();
    this.evidence.pruneChanges();
    return this.stagedVersions().map((staged) => {
      const shown = {
        // Corner words and Done belong to the public view, not graph-free task flags;
        // Decline joins after the change marks, which compare the author's versions.
        ...withAppDecline(this.evidence.withChanges(this.onTheStage(staged))),
        ...this.evidence.updateState(staged),
        seen: staged.lifecycleId
          ? this.host.cardStore.lastSeenOffer(staged.id, staged.lifecycleId) !== undefined
          : false,
      };
      const about = this.askedAbout(shown, asked);
      const theirs = this.host.theirMark?.(shown);
      return {
        ...shown,
        ...(about ? { asked: about } : {}),
        ...cardHostMarks(this.host.tasks, shown),
        ...(theirs ? { theirs } : {}),
      };
    });
  }

  /** Accept only the released update actually drawn, never an old lifecycle or prepared successor. */
  seenUpdate(cardId: string, lifecycleId: string, updateId: string): void {
    if (this.ended.noteRead(cardId, lifecycleId, updateId)) return;
    const card = this.cards.get(cardId);
    const shown = card && this.onTheStage(card);
    if (
      !shown ||
      shown.lifecycleId !== lifecycleId ||
      !shown.offerId ||
      !onStage(shown) ||
      shown.minimized
    )
      return;
    if (!this.evidence.noteUpdateSeen(shown, lifecycleId, shown.offerId, updateId)) return;
    this.keepSeenMerge(shown, shown.offerId);
    this.ops.scheduleBroadcast();
  }

  /**
   * Where a card's work came from, for its line under the title (INF-1610,
   * INF-2326): the origin its task's graph leads to
   * (`TaskService.capture.originAbout`), through the task it names or the task it
   * was raised on. A first mate card is its own (INF-2714): only the record
   * filed for it speaks, never the task its buttons act on. `known` holds
   * each task's answer for one snapshot.
   */
  private askedAbout(card: Card, known: Map<string, CardAsked | undefined>): CardAsked | undefined {
    const filed = (): string | undefined => this.host.tasks.capture.taskForCard(card.id)?.id;
    const answer = firstmateOwnCard(card);
    const own = answer ? filed() : undefined;
    const taskId = answer ? (own !== card.taskId ? own : undefined) : (card.taskId ?? filed());
    if (!taskId) return undefined;
    if (!known.has(taskId))
      known.set(taskId, cardAskedOf(this.host.tasks.capture.originAbout(taskId)));
    return known.get(taskId);
  }

  /**
   * The window had a card's version in front of the captain: on the stage,
   * the window visible and focused. Recorded once per offer as its `seen`
   * observation - what the card's next revision is compared with. A report
   * about a version the stage no longer shows is stale and changes nothing.
   */
  seen(cardId: string, offerId: string): void {
    const card = this.cards.get(cardId);
    const shown = card && this.onTheStage(card);
    if (!shown?.lifecycleId || shown.offerId !== offerId || !onStage(shown)) return;
    this.evidence.noteSeen(shown, shown.lifecycleId, offerId);
    this.keepSeenMerge(shown, offerId);
  }

  /**
   * A merge card of the task's own change keeps what it offered, which a
   * later merge card hands its crewmate and labels its summary with
   * (INF-3715, `sinceSeen.ts`): on every sighting report, older or current,
   * and on the captain's own click (`act`), which replaces a sighting of the
   * same version. The one writer of `TaskDelivery.seenMerge`.
   */
  keepSeenMerge(shown: Card, offerId: string, act?: SeenMergeAct): void {
    if (shown.author !== "crewmate" || !shown.taskId) return;
    const seenMerge = seenMergeOf(
      shown.id,
      offerId,
      this.host.tasks.get(shown.taskId)?.delivery,
      this.host.now(),
      act,
    );
    if (seenMerge) this.host.tasks.delivery.recordChangeEvidence(shown.taskId, { seenMerge });
  }

  /**
   * The card as the stage shows it: the version on it while a newer write
   * waits, under the head's own hold (what it awaits, where it was sent),
   * and still aside while its author's answer to that waits on its turn end.
   */
  private onTheStage(card: Card): Card {
    const shown = this.stageVersion(card);
    const kind = cardPresentation(shown);
    const record = card.taskId ? this.host.tasks.get(card.taskId) : undefined;
    const answer = record && this.answerNoteForTask(record.id)?.id === shown.id;
    const held = answer && this.ops.holdingAnswer(record.id, shown.id) !== undefined;
    const noteDone = held ? heldAnswerDone() : noteDoneOf(record?.key, answer === true);
    return {
      ...shown,
      corner:
        kind === "decision" && !appDeclineOf(shown) ? cardCornerOf("note") : cardCornerOf(kind),
      ...(kind === "note" ? { noteDone } : {}),
      // A phone from before every note had its button still draws Done here.
      ...(answer
        ? {
            answerDone: {
              taskId: record.id,
              label: ANSWER_DONE_LABEL,
              restWords: noteDone.restWords,
            },
          }
        : {}),
    };
  }

  /** Saved note eligibility survives reading it, a restart and the author leaving. */
  answerNoteForTask(taskId: string): Card | undefined {
    const record = this.host.tasks.get(taskId);
    if (
      record?.status !== "active" ||
      record.kind !== "work" ||
      record.shape?.deliverable !== "answer"
    )
      return;
    const head = this.host.cardStore.newestHeadForTask(taskId, "crewmate");
    return head?.answering &&
      head.actions === 0 &&
      !head.continues &&
      head.awaiting === undefined &&
      head.status === "ready" &&
      cardEmitter(head.id, taskId) === "crewmate"
      ? this.host.cardStore.get(head.id)
      : undefined;
  }

  stageVersion(card: Card): Card {
    return stagedVersion(card, this.stage.of(card));
  }

  /**
   * The version of an open card the captain is looking at: the stage's,
   * which is what a click on it chose from.
   */
  shown(id: string): Card | undefined {
    const card = this.cards.get(id);
    return card && withAppDecline(this.onTheStage(card));
  }
}
