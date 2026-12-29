import { readCardsAgain } from "./cardsReadAgain";
import { useShellStore } from "./store";

/**
 * A card held off the stack - a crewmate's card waiting for its close-out,
 * or a card away for its critique or advice - brought forward through the
 * request every surface's bring forward sends: the home shows it now and
 * tells the window to focus it, which the window does again once it has
 * read the card back, should the home's word arrive first. False when the
 * home refused it or kept it waiting.
 */
export async function bringForwardHeld(cardId: string): Promise<boolean> {
  try {
    await window.infinitary.cards.show(cardId);
  } catch {
    return false;
  }
  const get = useShellStore.getState;
  if (get().focusCard(cardId)) return true;
  await readCardsAgain(get);
  return get().focusCard(cardId);
}
