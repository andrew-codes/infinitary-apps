import type { CardPlace, CardPlaces, OwnCardPlace } from "@shared/cardPlace";
import type { Card } from "@shared/cards";
import {
  type CardsListEntry,
  cardsListLine,
  cardsListText,
  GO_TO_REFUSALS,
  moveRefusedResult,
} from "../prompts/liveVoiceCall";

/**
 * The cards a call's voice can bring up (docs/live-voice/cards-list.md):
 * every open card and every row of an automation card, as the home's one
 * place reader (`inf:cards:places`) places them, with each card's task.
 * A closed or ended card is not one of them.
 */
export type CallCard = {
  id: string;
  title: string;
  /** Its task's title. */
  task?: string;
  /** Its task's key, such as INF-16330. */
  key?: string;
  place: CardPlace;
};

/** The card a go-to brings forward: its id and exact title, as the window and phones find it. */
export type GoToCard = { id: string; title: string };

function placeOf(place: OwnCardPlace): Exclude<CardsListEntry["place"], { inside: string }> {
  if (place.place !== "waiting") return place.place;
  return place.wait.for === "merge"
    ? "waiting-merge"
    : place.wait.for === "answer"
      ? "waiting-answer"
      : "waiting-turn";
}

/**
 * One call's handles: each card gets the next `c<N>` the first time the list
 * names it and keeps it for the whole call, so a handle the voice heard
 * earlier never comes to name another card, even once its card closed.
 */
export class CallCardHandles {
  private readonly byId = new Map<string, string>();
  private readonly byHandle = new Map<string, string>();

  of(id: string): string {
    const known = this.byId.get(id);
    if (known) return known;
    const handle = `c${this.byId.size + 1}`;
    this.byId.set(id, handle);
    this.byHandle.set(handle, id);
    return handle;
  }

  /** The card id a handle names, whatever its case and spacing; none for a handle never given. */
  card(handle: string): string | undefined {
    return this.byHandle.get(handle.trim().toLowerCase());
  }

  /** The handle a card already has, without giving it one. */
  has(id: string): string | undefined {
    return this.byId.get(id);
  }
}

/** An open card: a listed card and where it stands, with no ended card among them. */
type ListedCard = CallCard & { place: Exclude<CardPlace, { place: "ended" }> };

/** The cards a go-to may name: open ones only, so an ended card the stack still draws is left out. */
export function listedCards(cards: readonly CallCard[]): ListedCard[] {
  return cards.flatMap((card) => {
    const place = card.place;
    return place.place === "ended" ? [] : [{ ...card, place }];
  });
}

/** The cards list as the voice reads it, giving each card its handle. */
export function callCardsText(cards: readonly CallCard[], handles: CallCardHandles): string {
  const listed = listedCards(cards);
  // Every card's handle comes before any row names its holder's.
  for (const card of listed) handles.of(card.id);
  return cardsListText(listed.map((card) => entryOf(card, handles)));
}

function entryOf(card: ListedCard, handles: CallCardHandles): CardsListEntry {
  const place = card.place;
  const task = card.task && card.task.trim() !== card.title.trim() ? card.task : undefined;
  return {
    handle: handles.of(card.id),
    title: card.title,
    ...(task ? { task } : {}),
    ...(card.key ? { key: card.key } : {}),
    place: place.place === "inside" ? { inside: handles.of(place.holder) } : placeOf(place),
  };
}

/**
 * The card a go-to naming `handle` brings forward: the open card the handle
 * names, or for a row the automation card that draws it, since the views
 * draw a row only inside that card. Undefined when the handle names no card
 * open now, so nothing moves.
 */
export function goToCard(
  cards: readonly CallCard[],
  handles: CallCardHandles,
  handle: string,
): GoToCard | undefined {
  const id = handles.card(handle);
  if (id === undefined) return undefined;
  const listed = listedCards(cards);
  const named = listed.find((card) => card.id === id);
  const place = named?.place;
  const brought =
    place?.place === "inside" ? listed.find((card) => card.id === place.holder) : named;
  return brought ? { id: brought.id, title: brought.title } : undefined;
}

/**
 * What a go-to comes to: the card to bring forward, or what the voice hears
 * when nothing moves, with the id of the card it was asked to look at again.
 */
export type GoToRun = { card: GoToCard } | { refused: string; looking?: string };

const NONE = /^(none|nothing|no|n\/a|null)?\.?$/i;
const YES = /^(yes|true|same)\.?$/i;

/**
 * A go-to as the voice pressed it. It judges, in typed arguments, which open
 * cards the captain's words fit (`fits`), and gives those words (`asked`). A
 * card comes forward at once only when it is the one that fits and its line on
 * the list holds every word asked. Otherwise the voice hears the line and what
 * it lacks, and the card comes forward only when its next go-to there says it
 * is the very thing asked for (`same`), read only after that look (`looking`).
 *
 * The instructions alone did not hold: Gemini 4 Live brought up the nearest
 * card for all four replayed asks that two cards or none fit. Judging once did
 * not either: asked what the card was not about, Gemini 3.8 Live said
 * "nothing" of a card about something else, and asked to quote the card for
 * each thing named, it gave the title for both sides. So words the captain was
 * not heard saying (`heard`) never bring a card forward at once; a provider
 * that writes out nothing leaves that unchecked.
 *
 * Comparing words decides only whether the voice looks again, never which card
 * was meant. Rows of one automation card count once, since that card comes
 * forward for each of them.
 */
export function weighGoTo(
  cards: readonly CallCard[],
  handles: CallCardHandles,
  press: { card?: string; fits?: string; asked?: string; same?: string },
  call: { heard?: string | undefined; looking?: string | undefined } = {},
): GoToRun {
  const said = (press.card ?? "").trim();
  const named = goToCard(cards, handles, said);
  const own = listedCards(cards).find((card) => card.id === handles.card(said));
  if (!named || !own)
    return { refused: moveRefusedResult(GO_TO_REFUSALS.noHandle(said.slice(0, 40))) };
  // Gemini 3.8 Live answers a look with `same` alone; the look already weighed `fits`.
  const answered = call.looking === own.id && press.same !== undefined;
  if (press.fits === undefined && !answered) return { refused: GO_TO_REFUSALS.notWeighed };
  const fits = press.fits?.trim() ?? said;
  if (NONE.test(fits)) return { refused: GO_TO_REFUSALS.noneFits(own.title) };
  const brought = new Map([[named.id, own.title]]);
  for (const handle of handlesIn(cards, handles, fits)) {
    const card = goToCard(cards, handles, handle);
    if (card && !brought.has(card.id))
      brought.set(card.id, titleOf(cards, handles, handle) ?? card.title);
  }
  if (brought.size > 1) return { refused: GO_TO_REFUSALS.severalFit([...brought.values()]) };
  if (answered) {
    if (YES.test(press.same?.trim() ?? "")) return { card: named };
    return { refused: GO_TO_REFUSALS.noneFits(own.title) };
  }
  const line = cardsListLine(entryOf(own, handles));
  const asked = wordsOf(press.asked ?? "");
  const unsaid = lacking(line, asked);
  const ownWords = call.heard === undefined || lacking(call.heard, asked).length === 0;
  if (asked.length > 0 && unsaid.length === 0 && ownWords) return { card: named };
  const quoted = unsaid.length > 0 && ownWords ? press.asked?.trim().slice(0, 120) : undefined;
  return { refused: GO_TO_REFUSALS.lookAgain(line, quoted, unsaid.slice(0, 8)), looking: own.id };
}

/** Letters and digits split, since the Gemini voices write INF-15733 as INF15733. */
const wordsOf = (text: string) => [
  ...new Set(text.toLowerCase().match(/[\p{L}\p{M}]+|\p{N}+/gu) ?? []),
];

/** The words `text` does not hold, as whole words whatever their case. */
function lacking(text: string, words: readonly string[]): string[] {
  const held = new Set(wordsOf(text));
  return words.filter((word) => !held.has(word));
}

/**
 * The handles `fits` names, in its order: written as handles, or as cards'
 * whole titles, which Gemini 3.8 Live gives instead. Each title found is
 * blanked, longest first, so no word or shorter title inside it counts again.
 */
function handlesIn(cards: readonly CallCard[], handles: CallCardHandles, fits: string): string[] {
  const found: { at: number; handle: string }[] = [];
  let left = fits;
  for (const { id, title } of listedCards(cards).sort((a, b) => b.title.length - a.title.length)) {
    const handle = handles.has(id);
    const at = title && handle ? left.indexOf(title) : -1;
    if (!handle || at < 0) continue;
    found.push({ at, handle });
    left = left.slice(0, at) + " ".repeat(title.length) + left.slice(at + title.length);
  }
  for (const word of left.matchAll(/[^|,\s]+/g)) found.push({ at: word.index, handle: word[0] });
  return found.sort((a, b) => a.at - b.at).map((one) => one.handle);
}

/** The title a handle's own card has, a row's rather than its automation card's. */
function titleOf(
  cards: readonly CallCard[],
  handles: CallCardHandles,
  handle: string,
): string | undefined {
  const id = handles.card(handle);
  return listedCards(cards).find((card) => card.id === id)?.title;
}

/**
 * The home's cards for a call: each open card and row where the home's one
 * place reader places it (`CardService.places`), with its task's title and key.
 */
export function homeCallCards(input: {
  places(): CardPlaces;
  card(cardId: string): Card | undefined;
  task(taskId: string): { title: string; key: string } | undefined;
}): () => CallCard[] {
  return () => {
    const { places, rows } = input.places();
    const rowById = new Map(rows.map((row) => [row.id, row]));
    return places.flatMap(({ id, place }) => {
      if (place.place === "ended") return [];
      const card = rowById.get(id) ?? input.card(id);
      if (!card) return [];
      const task = card.taskId ? input.task(card.taskId) : undefined;
      return [
        {
          id,
          title: card.title,
          ...(task?.title ? { task: task.title } : {}),
          ...(task?.key ? { key: task.key } : {}),
          place,
        },
      ];
    });
  };
}
