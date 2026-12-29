/**
 * Who has this window's microphone
 * (docs/live-voice/who-has-the-microphone.md): a call, dictation or a card's capture, and never two of them.
 * A call or dictation takes it from a card at once, inside its own claim, so
 * the card's microphone is closed before the call's opens; a card takes it
 * from nobody and asks again once it is free.
 */
export type VoiceUser = "call" | "dictation";
export type MicrophoneUser = VoiceUser | "card";

export class Microphone {
  /** Every claim not yet let go; all of them the same user's. */
  private readonly claims = new Set<{ user: MicrophoneUser; lose?: (to: VoiceUser) => void }>();
  private readonly listeners = new Set<() => void>();

  get user(): MicrophoneUser | null {
    const [claim] = this.claims;
    return claim?.user ?? null;
  }

  /** A call or dictation takes the microphone; null while the other of the two has it. */
  claim(user: VoiceUser): (() => void) | null {
    const has = this.user;
    if (has !== null && has !== "card" && has !== user) return null;
    if (has === "card") {
      const lost = [...this.claims];
      this.claims.clear();
      for (const claim of lost) claim.lose?.(user);
    }
    return this.hold({ user });
  }

  /** A card's capture takes a free microphone; `lose` closes it when a call or dictation takes over. */
  claimForCard(lose: (to: VoiceUser) => void): (() => void) | null {
    return this.user === null ? this.hold({ user: "card", lose }) : null;
  }

  /** Hears each time the microphone comes free. */
  onFree(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private hold(claim: { user: MicrophoneUser; lose?: (to: VoiceUser) => void }): () => void {
    this.claims.add(claim);
    return () => {
      if (!this.claims.delete(claim) || this.claims.size > 0) return;
      for (const listener of [...this.listeners]) listener();
    };
  }
}

export const microphone = new Microphone();
