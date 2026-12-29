import type { Card, CardThread } from "@shared/cards";
import { unstepped } from "../freeze/passSteps";
import type { CardServiceHost } from "./cardStackTypes";
import type { EndedCards } from "./endedCards";
import type { StackOrder } from "./stackRanks";

/** What the push asks of the stack that composes it. */
export type CardBroadcastOps = {
  /** The stage's full presentation (`CardStageView`). */
  snapshot(): Card[];
  thread(cardId: string): CardThread;
};

/**
 * The stack's push to the views: coalesced over a short timer, with each
 * thread whose card changed its offer, and the word that the stack's
 * presentation moved. `CardService` composes it over the same open cards.
 */
export class CardBroadcast {
  private presentation = "";
  private readonly threadOffers = new Map<string, string | undefined>();
  private broadcastTimer: ReturnType<typeof setTimeout> | undefined;
  private presentationCheck: ReturnType<typeof setImmediate> | undefined;

  constructor(
    private readonly host: CardServiceHost,
    private readonly cards: ReadonlyMap<string, Card>,
    private readonly order: Pick<StackOrder, "pushedNow">,
    private readonly ended: Pick<EndedCards, "stack" | "has">,
    private readonly ops: CardBroadcastOps,
  ) {}

  dispose(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = undefined;
    if (this.presentationCheck) clearImmediate(this.presentationCheck);
    this.presentationCheck = undefined;
  }

  /** Flush before task delivery, rather than relying on relative timers. */
  flushBroadcast(): void {
    if (!this.broadcastTimer) return;
    clearTimeout(this.broadcastTimer);
    this.broadcastTimer = undefined;
    this.broadcastSnapshot();
  }

  broadcastSnapshot(): void {
    const snapshot = this.ended.stack();
    this.host.broadcastCards(snapshot);
    this.order.pushedNow();
    for (const card of snapshot) {
      if (this.threadOffers.get(card.id) === card.offerId) continue;
      this.threadOffers.set(card.id, card.offerId);
      if (this.host.cardStore.threadStat(card.id))
        this.host.broadcastThread?.(this.ops.thread(card.id));
    }
    for (const id of this.threadOffers.keys())
      if (!this.cards.has(id) && !this.ended.has(id)) this.threadOffers.delete(id);
  }

  scheduleBroadcast(): void {
    this.comparePresentation();
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(
      () => (this.host.step ?? unstepped)("card-broadcast", () => this.flushBroadcast()),
      60,
    );
  }

  /**
   * Whether the stack's presentation moved, read once the current turn's
   * changes are in rather than once per change. Node drains every
   * microtask after one I/O callback, so a check watch pass whose readings
   * landed in one turn rebuilt every open card once per reading: 27
   * readings on a record with 34 open cards held the main thread about a
   * quarter of a second (INF-6958). An immediate runs before the board's
   * coalescing timer, so the board push still sees this turn's mark.
   */
  private comparePresentation(): void {
    if (this.presentationCheck) return;
    this.presentationCheck = setImmediate(() =>
      (this.host.step ?? unstepped)("card-presentation", () => {
        this.presentationCheck = undefined;
        const presentation = JSON.stringify(this.ops.snapshot());
        if (presentation === this.presentation) return;
        this.presentation = presentation;
        this.host.presentationChanged?.();
      }),
    );
  }
}
