import type { CardThread } from "@shared/cards";
import type { ShellGet } from "./store";

/**
 * Asks for a card's thread, by a read or by a reply that answers with it, and
 * applies the answer unless a push replaced the thread while it was out: each
 * copy is the whole thread and a line written after the answer comes by push,
 * so that push is newer and the answer would take its line away again.
 */
export async function askThread(
  get: ShellGet,
  cardId: string,
  ask: () => Promise<CardThread>,
): Promise<void> {
  const threadAtAsk = get().threads[cardId];
  const thread = await ask();
  if (get().threads[cardId] === threadAtAsk) get().applyThread(thread.cardId, thread.messages);
}
