import type { Card } from "@shared/cards";
import { secretKeepFields } from "@shared/secrets";

/**
 * The secret ask card the phone home raised, as the phone journey names it:
 * its title, and the ids of the buttons the phone names its choices by -
 * Save secret is the field's keep, Don't save the decline. The newest ask is
 * the one just raised: an earlier one's card stays listed until the computer
 * has finished keeping its secret, which can be after the phone sent it.
 */
export function secretAskShown(cards: readonly Card[]): {
  title: string | null;
  save: string | null;
  dontSave: string | null;
} {
  const [card] = cards
    .filter((one) => one.id.startsWith("card-secrets-ask-"))
    .toSorted((a, b) => b.createdAt - a.createdAt);
  return {
    title: card?.title ?? null,
    save: (card && secretKeepFields(card)?.pass) ?? null,
    dontSave: card?.actions.find((action) => action.declines)?.id ?? null,
  };
}
