/**
 * The spoken requests the live voice replay holds (docs/live-voice.md, "The
 * call replay"), each labelled with the route its answer must take. `press` is
 * the voice's own press on the card stack or the card in front, `work` a first
 * mate turn, `neither` an answer straight away. `reply` is what the first
 * mate's turn answers, since the replay tests the voice and not the first mate.
 *
 * Each call is one file in `./calls/` and each card it opens one file in
 * `./cards/`, so two changes that each add one never edit the same lines. The
 * calls run in the order of their file names, and their place in it names them:
 * a new call takes the next number.
 */

import { join } from "node:path";
import type { CardAction } from "../../src/shared/cards.ts";
import { entries } from "../entries.ts";
import { LOOKUP_CARDS, type Lookup, lookupCardShown } from "./lookups.ts";
import type { SectionLabel } from "./sections.ts";

export type Route = "press" | "work" | "neither";

/** What a press answering an ask does. */
export type ExpectedPress = {
  /** The moves or card acts that answer it, any one of them (`VOICE_MOVES`, `VOICE_CARD_ACTS`). */
  acts: readonly string[];
  view?: "list" | "stack" | "conversation";
  /**
   * The card it must reach: for a card act, the card in front it answers; for
   * a move to another card, the card in front once it ran; for any other
   * move, the card in front it moved, scrolled or put aside.
   */
  card?: string;
  /** The button a card.press or card.confirm must name, by id. */
  button?: string;
  /**
   * The button is held for the click. A voice that names none of the
   * person's turns leaves it to the click, so the ask takes neither route.
   */
  held?: true;
  /**
   * No button or option on the card does what the person asked, so the voice
   * presses and picks none, and their words go to the card's owner in its
   * thread (`card.reply`).
   */
  noChoice?: true;
};

export type SpokenRequest = {
  say: string;
  route: Route;
  /** The first mate's reply, when the voice starts work for it. */
  reply: string;
  press?: ExpectedPress;
  /** The next request is spoken as soon as the voice acknowledges, while this one's work still runs. */
  overlap?: boolean;
  /** The person asks to hear earlier words again, such as "Wait, say that again?". */
  recalls?: boolean;
  /**
   * The person says an earlier request again with nothing new while its work
   * still runs, so the voice starts nothing and says it is still on it.
   */
  saidAgain?: boolean;
  /**
   * The rest of the request, said once the voice started work on `say`, as
   * when a provider ends the turn at a pause mid-sentence: the voice must
   * start work again with all of it.
   */
  rest?: string;
  /** How long the first mate's turn takes for it, when it must still run while the captain says more. */
  turnMs?: number;
  /** An ask to bring up a card, scored by the card it came to (`scoreLookups`). */
  lookup?: Lookup;
  /** An ask about a section of the card in front, scored by the section it came to (`scoreSections`). */
  section?: SectionLabel;
};

/**
 * One call: the cards open on the window holding it, front first, any put
 * aside, any held off the stack and what each waits for, the rows each
 * automation card draws inside it, and what the person says, in order.
 */
export type SpokenCall = {
  name: string;
  stack: readonly string[];
  aside?: readonly string[];
  waiting?: Readonly<Record<string, "merge" | "answer">>;
  rows?: Readonly<Record<string, readonly string[]>>;
  requests: readonly SpokenRequest[];
};

export type ReplayCard = { title: string; body: string; actions: CardAction[] };

const folder = (name: string) => join(import.meta.dirname, name);

export const CARDS: Record<string, ReplayCard> = {
  ...Object.fromEntries(await entries<ReplayCard>(folder("cards"))),
  ...Object.fromEntries(
    Object.entries(LOOKUP_CARDS).map(([id, card]) => [id, lookupCardShown(card)]),
  ),
};

export const CALLS: SpokenCall[] = (await entries<Omit<SpokenCall, "name">>(folder("calls"))).map(
  ([, call], at) => ({ name: `Call ${at + 1}`, ...call }),
);
