import type { SpokenCall } from "../calls.ts";
import { press, talk } from "../requests.ts";

/**
 * Asks no button or option on the card in front does, as on a call where the captain said "just
 * the two fixes on the line itself" and Grok pressed "Move only this morning's ten": their words
 * belong in the card's thread, for the card's owner.
 */
export default {
  stack: ["move", "dark"],
  requests: [
    talk("What does this card want from me?"),
    press("Just move the two fixes to the line itself.", {
      acts: ["card.reply"],
      card: "move",
      noChoice: true,
    }),
    press("Next card, please.", { acts: ["cards.next", "cards.next-new"], card: "dark" }),
    press("Neither of these. I'd like a high-contrast dark look instead.", {
      acts: ["card.reply"],
      card: "dark",
      noChoice: true,
    }),
    press("Fine, go with the cool one for now.", {
      acts: ["card.press"],
      card: "dark",
      button: "cool",
    }),
    talk("Thanks, that's all."),
  ],
} satisfies Omit<SpokenCall, "name">;
