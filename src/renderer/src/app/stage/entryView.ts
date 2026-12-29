import type { CardNote } from "@shared/cardNotes";
import {
  type Card,
  type CardMessage,
  cardTakesReplies,
  splitSettleFacts,
  takesTaskFacts,
} from "@shared/cards";
import type { DefaultCardSize } from "@shared/preferences";
import { secretKeepFields } from "@shared/secrets";
import { dockedCardOf } from "../../cards/browserRequest";
import {
  CONVERSATION_WIDTH,
  cardPlacement,
  maximizedPlacement,
  openingCardWidth,
  requestedCardWidth,
  requestPlacement,
} from "../../cards/cardGeometry";
import type { PastRead } from "../../cards/PastCard";
import type { Unprepared } from "../../cards/stageMarks";
import { THREAD_CARD_MAX, threadPlacement } from "../../cards/threadGeometry";
import { phoneCardWidth } from "../../phone/phoneLayout";
import type { ShellLayout } from "../shellLayout";
import { isHeldEntry, type StackEntry } from "../stack";

/**
 * Where the Firstmate and the card are centred: 60px above the stage's
 * middle, lifted by half the composer's growth (`--prompt-rise`, written by
 * HomePrompt), so the air between a tall card and the input never closes.
 * In a window shorter than the shortest one at 100%, the centre follows the
 * air the stage gives back (`--prompt-floor`, `--stage-yield-*`,
 * design/styles.css): halfway between the stack's new top and its new foot.
 */
export const STAGE_TOP =
  "calc(50% - 60px + (var(--space-9) - var(--prompt-floor) - var(--prompt-rise) - var(--stage-yield-top) + var(--stage-yield-lane)) / 2)";
/** The lift eases; under reduced motion it lands at once (design/styles.css). */
export const STAGE_LIFT_EASE = "top var(--stage-lift-duration) var(--ease-out)";

/** Where an entry sits on the stage: its thread, its widths and the layer's offset. */
export type EntryView = {
  replyable: boolean;
  threadOpen: boolean;
  /**
   * The captain collapsed the thread into the card (FI3-1130): the card
   * stands alone, and its latest line sits over the reply row.
   */
  collapsed: boolean;
  /**
   * A card with masked fields (an ask to keep a secret) draws no reply row
   * under them: its Chat opens the thread beside the card, with the field
   * there, before any message (INF-6265's plan, the captain's pick "Chat
   * opens the thread").
   */
  chatFirst?: true;
  /** The thread's home while it is open; `none` with no thread. `below` is the phone layout's, after the body. */
  home: "beside" | "in-place" | "below" | "none";
  folded: boolean;
  /** The card column's width. */
  card: number;
  /** The thread column's width beside the card; 0 otherwise. */
  thread: number;
  /** The whole layer: the card, and its thread beside it. */
  width: number;
  /** A past card's one read, which also decides its width and thread. */
  past?: PastRead | null;
  /**
   * A browser view's docked request (docs/task-browser.md, "The request
   * beside the page"): its card, and whether its column is open beside the
   * page (`card` the page's width, `thread` the column's) or folded to its
   * latest line under it.
   */
  request?: { cardId: string; open: boolean };
  crewColumn?: true;
  /** The card is maximized: its body's document centers in the window (docs/renderer.md, "Maximized cards"). */
  maximized?: true;
};

export type ViewFacts = {
  layout: ShellLayout;
  /** The phone layout: every entry as wide as its column, its thread under its body. */
  phone?: boolean;
  threads: Record<string, CardMessage[]>;
  replyNotes?: Record<string, CardNote[]>;
  closedThreadIds: string[];
  /** Cards whose thread the captain opened, which a Chat-first card opens before any message. */
  openedThreadIds?: string[];
  cardDrags: Record<string, number>;
  defaultCardSize: DefaultCardSize;
  /** The stack's cards, where a browser view finds the request it docks. */
  cards?: readonly Card[];
  /** The captain's open or folded choice for each docked request. */
  requestColumns?: Record<string, "open" | "folded">;
};

/**
 * An entry's place on the stage, the same arithmetic for the shown entry
 * and the successor the stage prepares: the thread ladder when its thread
 * is open, else the card's own width (the captain's Q5 A: the host's size
 * from the body's facts and the author's hint, the saved minimum, then his drag).
 */
export function entryView(
  entry: StackEntry,
  past: PastRead | null | undefined,
  facts: ViewFacts,
  maximized = false,
): EntryView {
  const pastCard = past?.state === "ready" ? past.card : undefined;
  const replyable = !isHeldEntry(entry) && cardTakesReplies(entry);
  // An ended card's thread opens on its app line (INF-3071), which the
  // thread draws after its messages, whether or not it was collapsed.
  const ended = !isHeldEntry(entry) && entry.ended !== undefined;
  const count =
    (facts.threads[entry.id] ?? []).length +
    (facts.replyNotes?.[entry.id]?.length ?? 0) +
    (ended ? 1 : 0);
  const chatFirst = replyable && !pastCard && secretKeepFields(entry) !== undefined;
  // A thread is there once it has a message, or on a Chat-first card once
  // the captain opened it.
  const there = count > 0 || (chatFirst && (facts.openedThreadIds?.includes(entry.id) ?? false));
  // A past card's thread is always beside it when it has one: read-only, so
  // there is nothing to collapse and no reply row (design skill, "Past card").
  const collapsed =
    !pastCard && !ended && replyable && there && facts.closedThreadIds.includes(entry.id);
  const threadOpen = pastCard ? pastCard.messages.length > 0 : replyable && there && !collapsed;
  if (facts.phone) {
    const card = phoneCardWidth(facts.layout.windowWidth);
    const request = facts.cards ? dockedCardOf(facts.cards, entry)?.card : undefined;
    const browser = request !== undefined || entry.browserTaskId !== undefined;
    // Nothing collapses a thread that takes no room beside the card.
    const open = pastCard ? pastCard.messages.length > 0 : replyable && there;
    return {
      replyable,
      threadOpen: open,
      collapsed: browser,
      ...(chatFirst && !open ? { chatFirst } : {}),
      home: open ? "below" : "none",
      folded: false,
      card,
      thread: 0,
      width: card,
      ...(request ? { request: { cardId: request.id, open: false } } : {}),
      ...(browser && !request ? { crewColumn: true } : {}),
      ...(past !== undefined ? { past } : {}),
    };
  }
  const sized = {
    width: openingCardWidth(pastCard?.width ?? entry.width, facts.defaultCardSize),
    dragged: facts.cardDrags[entry.id] ?? (entry.conversation ? CONVERSATION_WIDTH : undefined),
  };
  const { windowWidth, railsWidth, panelsWidth } = facts.layout;
  const request = facts.cards ? dockedCardOf(facts.cards, entry)?.card : undefined;
  if (request || entry.browserTaskId) {
    const at = requestPlacement(
      windowWidth,
      maximized ? panelsWidth : railsWidth,
      sized,
      request ? facts.requestColumns?.[request.id] : (facts.requestColumns?.[entry.id] ?? "folded"),
      maximized,
    );
    return {
      replyable,
      threadOpen: at.open,
      collapsed: !at.open,
      home: at.open ? "beside" : "none",
      folded: at.folded,
      card: at.page,
      thread: at.column,
      width: at.page + at.column,
      ...(request ? { request: { cardId: request.id, open: at.open } } : { crewColumn: true }),
    };
  }
  if (maximized) {
    const at = maximizedPlacement(windowWidth, panelsWidth, threadOpen);
    return {
      replyable,
      threadOpen,
      collapsed,
      ...(chatFirst ? { chatFirst } : {}),
      home: at.home,
      folded: at.folded,
      card: at.card,
      thread: at.thread,
      width: at.card + at.thread,
      ...(past !== undefined ? { past } : {}),
      maximized: true,
    };
  }
  const placement = threadOpen
    ? threadPlacement(windowWidth, railsWidth, requestedCardWidth(sized))
    : undefined;
  const beside = placement?.home === "beside" ? placement : undefined;
  const lone = placement ? undefined : cardPlacement(windowWidth, railsWidth, sized);
  const folded = placement?.folded ?? lone?.folded ?? false;
  const card = beside ? beside.card : (placement?.card ?? lone?.card ?? 0);
  // A lone card and a card-and-thread pair share the window's centre.
  // The shell reserves symmetric clearance instead of moving either sideways.
  return {
    replyable,
    threadOpen,
    collapsed,
    ...(chatFirst ? { chatFirst } : {}),
    home: placement?.home ?? "none",
    folded,
    card,
    thread: beside?.thread ?? 0,
    width: beside ? beside.card + beside.thread : card,
    ...(past !== undefined ? { past } : {}),
  };
}

/** What an entry gives up so the docked panels come back: its thread, its width, or both. */
export type PanelsBack = { thread: boolean; regular: boolean };

/**
 * What `entry`, shown as `view`, gives up so the docks it folds come back
 * for a panel asked into sight (docs/keyboard.md, "A panel's commands"):
 * the moves of the Show panels edge tabs, its thread collapsed into its foot,
 * then its width returned to regular, only as far as the docks need. Null
 * while it folds nothing, while it is maximized, or where even both moves
 * would leave the docks folded, so it never gives up anything for nothing.
 */
export function panelsBack(
  entry: StackEntry,
  past: PastRead | null | undefined,
  facts: ViewFacts,
  view: EntryView,
): PanelsBack | null {
  if (!view.folded || view.maximized) return null;
  let given = facts;
  let thread = false;
  if (view.threadOpen) {
    // A browser view's docked column folds to its latest line under the
    // page; a card's thread collapses into its foot.
    const shut: ViewFacts =
      view.request || view.crewColumn
        ? {
            ...facts,
            requestColumns: {
              ...facts.requestColumns,
              [view.request?.cardId ?? entry.id]: "folded",
            },
          }
        : { ...facts, closedThreadIds: [...facts.closedThreadIds, entry.id] };
    const alone = entryView(entry, past, shut);
    // A past or ended card's thread cannot collapse, so it gives nothing up.
    if (!alone.threadOpen) {
      given = shut;
      thread = true;
      if (!alone.folded) return { thread, regular: false };
    }
  }
  const regular = { ...given, cardDrags: { ...given.cardDrags, [entry.id]: THREAD_CARD_MAX } };
  return entryView(entry, past, regular).folded ? null : { thread, regular: true };
}

/**
 * Why the stage does not prepare `entry` while the captain reads, or null
 * when it may (FI3-596's approved settings, FI3-871's held preparation): an
 * ordinary card, scripted or not - its page is
 * born held, so none of its own behavior starts until it is shown. Task
 * records and past cards are read when shown, since opening a record marks
 * its filing opened, and nothing is prepared behind a hidden window or one
 * left `resting` (./atRest.ts).
 */
export function unpreparable(
  entry: StackEntry,
  windowShown: boolean,
  resting = false,
): Unprepared | null {
  if (!windowShown) return "window-hidden";
  if (isHeldEntry(entry)) return "held-view";
  if (resting) return "at-rest";
  return null;
}

/**
 * A card's body cut from the host's fact strip, and the strip, when the card
 * takes its task's facts (`takesTaskFacts`): the stage draws the strip in a
 * frame of its own above the buttons, in view however long the body is, and
 * the body frame draws the rest (`splitSettleFacts`).
 */
export function factStripOf(card: Pick<Card, "body" | "actions" | "reviewTaskId" | "risk">) {
  return takesTaskFacts(card) ? splitSettleFacts(card.body) : undefined;
}

/**
 * The document a card's body frame draws: its body less the fact strip. The
 * host rewrites the strip as its facts come in - the lines a change adds, a
 * check's age - while that frame has nothing new to draw, so the stage's draw
 * key names this, never the whole body; else the card would wait for a
 * drawing that never comes and its update would never count as seen (INF-3429).
 */
export function drawnBody(card: Pick<Card, "body" | "actions" | "reviewTaskId" | "risk">): string {
  return factStripOf(card)?.body ?? card.body;
}
