import type { CardPlace, CardWriter, OwnCardPlace } from "@shared/cardPlace";
import { type Card, onStage } from "@shared/cards";
import type { CardEnded } from "@shared/endedCard";
import type { StageHold } from "./cardStage";

/**
 * A card's own place as the stage stages it, from its saved wait and what
 * the stage holds on it (`StageHold`): the same facts the views' stack
 * draws from (`stagedVersion`, `visibleCards`).
 */
export function ownPlace(card: Card, hold: StageHold): OwnCardPlace {
  if (!onStage(card)) {
    // A story note's merge wait is a close-out wait the author's close-out
    // does not end (`CardRelease.release`), so it is read first.
    if (hold.forMerge) return { place: "waiting", wait: { for: "merge" } };
    if (card.awaiting === "answer") return { place: "waiting", wait: { for: "answer" } };
    return { place: "waiting", wait: { for: "close-out", writer: writerOf(card, hold) } };
  }
  if (card.minimized || hold.aside) return { place: "aside" };
  return { place: "on_stack" };
}

/** The writer whose close-out releases the card: another writer's, else its author's. */
function writerOf(card: Card, hold: StageHold): CardWriter {
  if (hold.writer === "firstmate") return { kind: "firstmate" };
  if (hold.writer?.startsWith("crewmate:"))
    return { kind: "crewmate", taskId: hold.writer.slice("crewmate:".length) };
  if (card.author === "firstmate") return { kind: "firstmate" };
  if (card.author === "crewmate" && card.taskId) return { kind: "crewmate", taskId: card.taskId };
  return { kind: "author" };
}

/** What the card service knows that a place is read from. */
export type PlaceReads = {
  /** The open card under its id. */
  open(id: string): Card | undefined;
  hold(card: Card): StageHold;
  /** The open automation card that draws this one as a row (`RunCards.showing`). */
  holder(id: string): string | undefined;
  /** How a card still drawn until the captain closes it ended (`EndedCards`). */
  ended(id: string): Pick<CardEnded, "by"> | undefined;
};

/**
 * Where a card stands for the captain: a row takes its holder's place,
 * since the views draw it only inside that card (`EndedCards.stack`).
 * Undefined for a card that is neither open nor ended.
 */
export function cardPlaceOf(id: string, reads: PlaceReads): CardPlace | undefined {
  const card = reads.open(id);
  if (!card) {
    const ended = reads.ended(id);
    if (!ended) return undefined;
    return ended.by === "host" ? { place: "ended", withTask: true } : { place: "ended" };
  }
  const holderId = reads.holder(id);
  const holder = holderId ? reads.open(holderId) : undefined;
  if (holderId && holder)
    return { place: "inside", holder: holderId, holderPlace: ownPlace(holder, reads.hold(holder)) };
  return ownPlace(card, reads.hold(card));
}
