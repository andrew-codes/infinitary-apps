import type { CreditsHeld } from "../../src/core/quota/creditsSwitch";

/** A vault whose Keep going on credits switch reads as given, with no credits learned from a refusal. */
export function switchedOn(on: (accountId: string) => boolean): CreditsHeld {
  return { servesOnCredits: on, learnedCredits: () => undefined };
}
