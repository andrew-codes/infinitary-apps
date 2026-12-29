import type { CallAsk, SharedCall } from "@shared/callShare";

/**
 * The one owner of which page of this program holds the call on now
 * (docs/live-voice/one-call-in-every-page.md). The page whose microphone
 * and speaker carry the call tells how it stands (`tell`); every other page
 * hears it (`inf:call:shared`) and draws it, and what such a page asks -
 * mute, hold the microphone open, end, the card it shows - goes to the
 * holder alone (`inf:call:asked`). A holder that goes leaves no call drawn
 * anywhere. Electron stays behind `CallShareDeps`, so the rules run without
 * a window (./overlayCall.bounded.test.ts).
 */
export type CallShareDeps<P> = {
  /** The pages a call is drawn in now: every app window, the overlay's panel included. */
  pages(): readonly P[];
  /** Tells a page the call another page holds, or null once none does. */
  show(page: P, call: SharedCall | null): void;
  /** Passes an ask on to a page: the one holding the call, or for a voice move or browser hand-off the one naming its card. */
  ask(page: P, ask: CallAsk): void;
};

export class CallShare<P> {
  private holder: P | null = null;
  private call: SharedCall | null = null;
  /** The page that named its card to the holder, and still does: the overlay while it is open. */
  private naming: P | null = null;
  private readonly listeners = new Set<(on: boolean) => void>();

  constructor(private readonly deps: CallShareDeps<P>) {}

  /** Hears whether a call is on in some page, at each change: the mute key is held only then. */
  onChange(listener: (on: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The call `page` should draw: the one another page holds, never its own. */
  shownTo(page: P): SharedCall | null {
    return this.holder === null || this.holder === page ? null : this.call;
  }

  get on(): boolean {
    return this.call !== null;
  }

  /**
   * A page tells how its call stands, or that it holds none. One call is
   * on at a time, so a page that tells of a call becomes its holder.
   */
  tell(page: P, call: SharedCall | null): void {
    if (call === null) {
      if (this.holder !== page) return;
      this.letGo();
      return;
    }
    const wasOn = this.on;
    this.holder = page;
    this.call = call;
    this.showAll();
    if (!wasOn) for (const listener of this.listeners) listener(true);
  }

  /**
   * A page that does not hold the call asks the holder; the holder itself
   * acts on its own call and asks nothing here, but for a voice move or
   * browser hand-off, which it passes to the page naming its card. Answers whether a page heard it.
   */
  ask(page: P | null, ask: CallAsk): boolean {
    const holder = this.holder;
    if (ask.kind === "move" || ask.kind === "browser") {
      if (holder === null || holder !== page) return false;
      // The voice was told the naming page's card is in front, so that page's cards move.
      // A page that stopped naming before the holder heard so leaves the holder's own in front.
      this.deps.ask(this.naming ?? holder, ask);
      return true;
    }
    if (holder === null || holder === page) return false;
    if (ask.kind === "card") this.naming = page;
    if (ask.kind === "card-back") {
      if (this.naming !== page) return false;
      this.naming = null;
    }
    this.deps.ask(holder, ask);
    return true;
  }

  /**
   * A page went: closed, loaded another page, or the overlay hid. Its call
   * is no longer drawn anywhere, and a card it named is no longer in front.
   */
  gone(page: P): void {
    if (this.naming === page) {
      this.naming = null;
      if (this.holder !== null && this.holder !== page)
        this.deps.ask(this.holder, { kind: "card-back" });
    }
    if (this.holder === page) this.letGo();
  }

  private letGo(): void {
    const page = this.holder;
    this.holder = null;
    this.call = null;
    this.naming = null;
    for (const each of this.deps.pages()) if (each !== page) this.deps.show(each, null);
    for (const listener of this.listeners) listener(false);
  }

  private showAll(): void {
    for (const page of this.deps.pages()) if (page !== this.holder) this.deps.show(page, this.call);
  }
}
