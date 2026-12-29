import type { CardPlaces } from "@shared/cardPlace";
import type { Card } from "@shared/cards";
import { useEffect, useState } from "react";

/**
 * Where every open card stands, with the rows automation cards draw, read
 * from the home while `active` and again whenever the window's cards change;
 * undefined until the home answers, or when it cannot, and the reader then
 * has only the window's own cards.
 */
export function useCardPlaces(active: boolean, cards: readonly Card[]): CardPlaces | undefined {
  const [placed, setPlaced] = useState<CardPlaces | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: places change when the window's cards do, so a new list reads them again
  useEffect(() => {
    if (!active) return;
    let current = true;
    window.infinitary.cards.places().then(
      (read) => {
        if (current) setPlaced(read);
      },
      () => {
        if (current) setPlaced(undefined);
      },
    );
    return () => {
      current = false;
    };
  }, [active, cards]);
  return active ? placed : undefined;
}
