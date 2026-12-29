import type { Card } from "./cards";

/**
 * A card's version as the voice reads and names it back on a press, the
 * form `infinitary-axi card show` prints: the offer and the opening it was
 * read at, so the home presses, and the window moves to a section of, only
 * the card version the voice was told.
 */
export function cardVersionOf(card: Pick<Card, "offerId" | "lifecycleId">): string | undefined {
  if (!card.offerId && !card.lifecycleId) return undefined;
  return `${card.offerId ?? ""}/${card.lifecycleId ?? ""}`;
}
