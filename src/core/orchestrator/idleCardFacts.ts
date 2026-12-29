import { type CardPlace, keepsCaptainTurn, shownToCaptain } from "@shared/cardPlace";
import { type Card, cardWord, mergeHeldOn } from "@shared/cards";
import { cardEmitter } from "./cardIds";
import { asksAbout } from "./reviewCard";

/** Open is a lifecycle fact, not a witness that the captain has something to answer. */
export function idleCardFacts(
  cards: Iterable<Card>,
  placeOf: (id: string) => CardPlace | undefined,
  tasks: Parameters<typeof asksAbout>[2],
  taskId: string,
  decisionRef: string | undefined,
  waiting: boolean,
  finished: boolean,
  /** The card its Critique or Advise press sent away, which keeps the captain's turn as a card up does. */
  away?: string,
) {
  let decision = false;
  let asks = false;
  let any = false;
  let own = false;
  let aside = false;
  let shown = false;
  for (const card of cards) {
    const named = decisionRef === card.id;
    const about = asksAbout(card, taskId, tasks);
    if (!named && !about) continue;
    const holdsDecision = named || cardWord(card) === "decision";
    const crew = about && cardEmitter(card.id, card.taskId ?? taskId) === "crewmate";
    const place = placeOf(card.id);
    const sentAway = card.id === away;
    if (!keepsCaptainTurn(place) && !sentAway) continue;
    any = true;
    decision ||= holdsDecision;
    asks ||= holdsDecision && !mergeHeldOn(card);
    own ||= crew;
    if (holdsDecision || waiting || (finished && crew)) {
      // A card away for its critique or advice comes back by itself, never one he put aside.
      if (sentAway || shownToCaptain(place)) shown = true;
      else aside = true;
    }
  }
  return { decision, asks, any, own, aside: aside && !shown };
}
