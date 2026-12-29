import { type Card, compareStack, onStage, withoutMergeClosesLine } from "@shared/cards";
import {
  type CardEnded,
  endedCloseOf,
  endedCornerOf,
  endedLineOf,
  settledLineOf,
} from "@shared/endedCard";
import { withoutPlanStepsPanel } from "@shared/planStepsInBody";
import type { CardStore } from "../storage/cardStore";
import type { TaskService } from "../tasks/taskService";
import type { StackOrder } from "./stackRanks";

/**
 * What `close_card` adds when the captain had seen the card (INF-3071): it
 * stays in front of them, ended, with the reason the author gave.
 */
export const ENDED_STAYS =
  "The captain had seen it, so it stays on their screen marked ended, with your reason, until they close it.";

/**
 * Cards that ended while the captain had seen them, as the stage last showed
 * them, with how they ended: by their author (INF-3071), or a question by its
 * task's close (INF-18590). The record closed each one when it ended: nothing
 * reads them but the stack the views draw (`CardService.stack`), until the
 * captain closes one. Saved on the resolved row (`CardStore.markEnded`), so a
 * restart keeps them. This class is the one writer.
 */
export class EndedCards {
  private readonly cards = new Map<string, Card>();

  constructor(
    private readonly store: Pick<CardStore, "markEnded" | "listEnded">,
    /** The open stack: its snapshot and its push. */
    private readonly open: {
      snapshot(): Card[];
      scheduleBroadcast(): void;
      /** The open cards a run card lists in their place (`RunCards`). */
      runCardRows?(): ReadonlySet<string>;
      /** An open card with what only the views draw on it, such as its author's own story (`TheirStories`). */
      drawn?(card: Card): Card;
    },
    /** The stack's order; by card priority and age alone when absent (`compareStack`). */
    private readonly order?: Pick<StackOrder, "sort">,
    /** What a captain's Close answers when the card stands in for a closing note. */
    private readonly host?: {
      tasks: Pick<TaskService, "together">;
      captainResponded?: (card: Card, how: "close") => unknown;
    },
  ) {}

  /** The ended cards a restart finds: only resolved rows, so none is back on the stack. */
  restore(): void {
    for (const { card, ended } of this.store.listEnded())
      this.cards.set(card.id, { ...card, ended });
  }

  get size(): number {
    return this.cards.size;
  }

  has(id: string): boolean {
    return this.cards.has(id);
  }

  get(id: string): Card | undefined {
    return this.cards.get(id);
  }

  /**
   * The card as its author ends it: kept, ended, when the stage shows it and
   * the captain has seen it in this lifecycle; undefined for one they never
   * saw or put aside, which leaves as before. Saved in the caller's write.
   * A card the captain's reply settled (`settled`, #454) says so in its line;
   * one it put off (`putOff`, INF-13176) says what brings it back.
   */
  end(
    shown: Card | undefined,
    by: "crewmate" | "firstmate",
    reason: string | undefined,
    at: number,
    settled = false,
    putOff?: Pick<CardEnded, "line" | "said">,
  ): Card | undefined {
    const why = reason?.trim();
    const line = putOff ?? (settled && why ? settledLineOf(why) : endedLineOf(by, why));
    return this.keep(shown, { by, ...(why ? { reason: why } : {}), at, ...line });
  }

  /**
   * A question its task's close took down before the captain answered it:
   * kept by the same rule, with the line that says what ended it.
   */
  endWithTask(
    shown: Card | undefined,
    at: number,
    line: Pick<CardEnded, "line" | "said">,
  ): Card | undefined {
    return this.keep(shown, { by: "host", at, ...line });
  }

  private keep(shown: Card | undefined, ended: CardEnded): Card | undefined {
    const kept =
      shown?.seen && onStage(shown) && !shown.minimized ? { ...shown, ended } : undefined;
    if (shown) this.store.markEnded(shown.id, kept?.ended);
    return kept;
  }

  /** The card stands in for its task's closing note, which would have answered the captain's message (`answering`). */
  standIn(id: string, answering: boolean): void {
    const card = this.cards.get(id);
    if (!card?.ended) return;
    const ended = {
      ...card.ended,
      note: true as const,
      ...(answering ? { answers: true as const } : {}),
    };
    this.store.markEnded(id, ended);
    this.cards.set(id, { ...card, ended });
    this.open.scheduleBroadcast();
  }

  /** A view drew the ending of a card standing in for a closing note; false for any other update, or one already read. */
  noteRead(id: string, lifecycleId: string, updateId: string): boolean {
    const card = this.cards.get(id);
    if (!card?.ended?.note || card.ended.read || card.lifecycleId !== lifecycleId) return false;
    if (updateId !== endingUpdate(card.ended)) return false;
    const ended = { ...card.ended, read: true as const };
    this.store.markEnded(id, ended);
    this.cards.set(id, { ...card, ended });
    this.open.scheduleBroadcast();
    return true;
  }

  /** The cards standing in for a closing note that answers the captain's message, each shaped as the note it stands in for. */
  answers(): Card[] {
    return [...this.cards.values()].flatMap((card) =>
      card.ended?.answers ? [{ ...card, answering: true, actions: [] }] : [],
    );
  }

  hold(id: string, kept: Card | undefined): void {
    if (kept) this.cards.set(id, kept);
    else this.cards.delete(id);
    this.open.scheduleBroadcast();
  }

  /**
   * The stack the views draw, and only they: the stage's snapshot, which
   * every reader in the crew reads, less the cards a run card lists, with
   * what only the views draw (`open.drawn`), and the ended cards in their
   * places.
   */
  stack(): Card[] {
    const rows = this.open.runCardRows?.();
    const snapshot = this.open.snapshot();
    const listed = rows?.size ? snapshot.filter((card) => !rows.has(card.id)) : snapshot;
    const open = listed.map((card) => this.open.drawn?.(card) ?? card);
    if (this.cards.size === 0) return open;
    const all = [...open, ...[...this.cards.values()].map(endedView)];
    return this.order ? this.order.sort(all) : all.sort(compareStack);
  }

  /** The ended cards as they ended, for the order the stack draws them in. */
  values(): IterableIterator<Card> {
    return this.cards.values();
  }

  /**
   * The captain closes an ended card: it leaves the stack and tells nobody,
   * since the record closed it when it ended. A card put back on
   * the stack under the same id leaves the ended ones the same way
   * (`CardService.placed`). False for a card that is not ended.
   */
  close(id: string): boolean {
    if (!this.cards.delete(id)) return false;
    this.store.markEnded(id, undefined);
    this.open.scheduleBroadcast();
    return true;
  }

  /** The captain presses Close on an ended card; one in a closing note's place answers its message, as Got it does. */
  closedByCaptain(id: string): boolean {
    const answer = this.answers().find((card) => card.id === id);
    const close = () => {
      if (!this.close(id)) return false;
      if (answer) this.host?.captainResponded?.(answer, "close");
      return true;
    };
    return this.host ? this.host.tasks.together(close) : close();
  }

  /** A task's ended cards leave the stack with its rows. */
  drop(taskId: string): void {
    for (const [id, card] of this.cards) if (card.taskId === taskId) this.close(id);
  }
}

/**
 * An ended card as the stack draws it: as the captain last saw it, with no
 * actions, no hold, update or merge parts to act on, no line saying what a
 * merge would do, no steps of a plan to do, and one Close, as a note's button
 * and in the corner. What its Close answers stays the core's own. The ending
 * of one standing in for a closing note is an update to read, as the note was;
 * any other ended card has nothing new on it.
 */
function endedView(card: Card): Card {
  const {
    awaiting: _awaiting,
    sentBackAt: _sentBackAt,
    minimized: _minimized,
    changes: _changes,
    answerDone: _answerDone,
    requiredActions: _requiredActions,
    afterMerge: _afterMerge,
    currentUpdateId: _currentUpdateId,
    currentUpdateSeen: _currentUpdateSeen,
    ended,
    ...rest
  } = card;
  return {
    ...rest,
    ...(ended ? { ended: drawnEnding(ended) } : {}),
    ...(ended?.note
      ? { currentUpdateId: endingUpdate(ended), currentUpdateSeen: ended.read === true }
      : { currentUpdateSeen: true }),
    body: withoutPlanStepsPanel(withoutMergeClosesLine(rest.body)),
    actions: [],
    corner: endedCornerOf(),
    noteDone: endedCloseOf(),
    seen: true,
  };
}

function drawnEnding({ answers: _answers, read: _read, ...ended }: CardEnded): CardEnded {
  return ended;
}

/** The ending's own update id, which no update released before it carries. */
const endingUpdate = (ended: CardEnded): string => `ended-${ended.at}`;
