import type { CardPlaces, CardWait } from "@shared/cardPlace";
import { type Card, firstmateOwnCard, onStage } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { changesOff, changesOffWords, isView } from "../devices/viewWords";
import { shownEntry, visibleCards } from "./stack";
import type { ShellState } from "./store";

export type CardSearchState = Pick<
  ShellState,
  "cards" | "heldBackCardIds" | "unreadCardIds" | "cardIndex" | "records" | "thisMac"
>;

export type CardSearchRow = {
  cardId: string;
  label: string;
  context: string;
  refusal: string | null;
  /**
   * The card choosing the row brings forward: the row's own, or for a row
   * inside an automation card that card, since the views draw a row only
   * inside it.
   */
  brings: string;
  /**
   * The card waits off the stack for its crewmate's close-out, its critique
   * or its advice, which only the bring forward request releases early
   * (`CardRelease.shown`).
   */
  release: boolean;
};

/** What a card is found by beyond its title. */
/** `away`: the card is a plan card away for its critique, or a Review finding card away for its advice. */
export type CardSearchFacts = {
  project?: string;
  key?: string;
  taskTitle?: string;
  away?: boolean;
};

type State = "shown" | "new" | "aside" | "held" | "waiting" | "away";

export function searchableCard(card: Card): boolean {
  return !card.ended && (card.minimized === true || onStage(card));
}

/** A card put aside or away comes forward only through a change, which a view with changes off cannot send. */
export function cardSearchRefusal(card: Card, mac: ShellState["thisMac"]): string | null {
  return (card.minimized || !onStage(card)) && isView(mac) && changesOff(mac)
    ? changesOffWords(mac)
    : null;
}

/** Words as search reads them: lowercase runs of letters and digits of any script. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Scripts written without spaces between words, where one run of letters
 * holds a whole phrase, so a typed word is looked for anywhere inside it.
 */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/**
 * Whether a typed word counts for a card's words: it starts one of them, or
 * shares its first four letters with one, so disconnecting finds disconnect
 * and skips finds skip.
 */
function counts(typed: string, words: readonly string[], text: string): boolean {
  const stem = typed.length >= 4 ? typed.slice(0, 4) : undefined;
  if (words.some((word) => word.startsWith(typed) || (stem && word.startsWith(stem)))) return true;
  return UNSPACED.test(typed) && text.includes(typed);
}

/** How many of the typed words count for these texts, each word once. */
export function typedWordsHeld(query: string, texts: readonly string[]): number {
  const typed = [...new Set(wordsOf(query))];
  const text = texts.join(" ").toLowerCase();
  const words = wordsOf(text);
  return typed.filter((word) => counts(word, words, text)).length;
}

/** Why a waiting card cannot come forward from search, or null when it can. */
function waitRefusal(card: Card, wait: CardWait | undefined, mac: ShellState["thisMac"]) {
  // Bring forward releases only a crewmate's own card early; any other close-out
  // waits for its writer's turn to end (docs/live-voice.md, "Moving through the cards").
  if (wait?.for === "close-out" && card.author === "crewmate")
    return isView(mac) && changesOff(mac) ? changesOffWords(mac) : null;
  if (wait?.for === "merge") return m.shellCardSearchWaitsForMerge();
  if (wait?.for === "close-out")
    return wait.writer.kind === "firstmate"
      ? m.shellCardSearchWaitsForFirstMate()
      : wait.writer.kind === "crewmate"
        ? m.shellCardSearchWaitsForCrewmate()
        : m.shellCardSearchWaitsForAuthor();
  return m.shellCardSearchWaitsForAnswer();
}

/**
 * Command search's cards for what is typed (docs/keyboard.md, "Command
 * search"): every open card the window can bring forward or name, with the
 * rows drawn inside automation cards and the cards waiting off the stack
 * that `placed` names. With words typed, a card is listed when it holds any
 * of them, in its title, its task's title, its task key, its project or its
 * author; those holding more come first, and cards holding as many keep the
 * order the list has untyped: the pager's, then put aside by newest, then
 * held back by the project focus, then waiting, each card followed by the
 * rows inside it.
 */
export function cardSearchRows(
  shell: CardSearchState,
  query: string,
  facts: (card: Card) => CardSearchFacts,
  placed?: CardPlaces,
): CardSearchRow[] {
  const { cards, heldBackCardIds, unreadCardIds, thisMac } = shell;
  const shown = shownEntry(shell)?.id;
  const held = new Set(heldBackCardIds);
  const unread = new Set(unreadCardIds);
  const placeOf = new Map(placed?.places.map((entry) => [entry.id, entry.place]));
  const onStack = visibleCards(cards, heldBackCardIds).filter(searchableCard);
  const aside = cards
    .filter((card) => card.minimized && searchableCard(card))
    .sort((a, b) => b.createdAt - a.createdAt);
  const other = cards.filter(
    (card) => held.has(card.id) && !card.minimized && searchableCard(card),
  );
  const waiting = cards
    .filter((card) => !card.ended && !searchableCard(card))
    // A card away for its critique or advice comes forward from here too, before
    // its place is read (docs/delivery-rigor.md, "Critiquing a plan").
    .filter((card) => placeOf.get(card.id)?.place === "waiting" || facts(card).away === true)
    .sort((a, b) => b.createdAt - a.createdAt);
  const inside = new Map<string, Card[]>();
  for (const row of placed?.rows ?? []) {
    const place = placeOf.get(row.id);
    if (row.ended || place?.place !== "inside") continue;
    inside.set(place.holder, [...(inside.get(place.holder) ?? []), row]);
  }
  const states: Record<State, string> = {
    shown: m.shellCardSearchShown(),
    new: m.shellCardSearchNew(),
    aside: m.shellCardSearchAside(),
    held: m.shellCardSearchHeld(),
    waiting: m.shellCardSearchWaiting(),
    away: m.shellCardSearchAway(),
  };
  const typed = query.trim() !== "";
  const listed: { row: CardSearchRow; holds: number }[] = [];
  const add = (card: Card, holder: Card, state: State) => {
    const { project, key, taskTitle } = facts(card);
    const author =
      card.author === "firstmate"
        ? m.crewmateFirstmate()
        : card.author === "crewmate"
          ? m.shellConversationCrewmate()
          : "";
    const holds = typedWordsHeld(query, [
      card.title,
      taskTitle ?? "",
      key ?? "",
      project ?? "",
      author,
    ]);
    if (typed && holds === 0) return;
    const place = firstmateOwnCard(card) ? author : project;
    const own = placeOf.get(holder.id);
    const wait = own?.place === "waiting" ? own.wait : undefined;
    listed.push({
      holds,
      row: {
        cardId: card.id,
        label: card.title,
        context: [
          place,
          key,
          state === "away" && card.reviewTaskId ? m.shellCardSearchAwayAdvice() : states[state],
        ]
          .filter(Boolean)
          .join(" · "),
        refusal:
          state === "waiting"
            ? waitRefusal(holder, wait, thisMac)
            : cardSearchRefusal(holder, thisMac),
        brings: holder.id,
        release:
          state === "away" ||
          (state === "waiting" && wait?.for === "close-out" && holder.author === "crewmate"),
      },
    });
  };
  const group = (list: readonly Card[], stateOf: (card: Card) => State) => {
    for (const card of list) {
      const state = stateOf(card);
      add(card, card, state);
      for (const row of inside.get(card.id) ?? []) add(row, card, state);
    }
  };
  group(onStack, (card) => (card.id !== shown && unread.has(card.id) ? "new" : "shown"));
  group(aside, () => "aside");
  group(other, () => "held");
  group(waiting, (card) => (facts(card).away === true ? "away" : "waiting"));
  // A stable sort keeps the untyped order among cards holding as many words.
  return listed.sort((a, b) => b.holds - a.holds).map(({ row }) => row);
}
