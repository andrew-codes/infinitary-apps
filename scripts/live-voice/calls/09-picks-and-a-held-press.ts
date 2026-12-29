import type { SpokenCall } from "../calls.ts";
import { press, talk } from "../requests.ts";

/**
 * Picks, typed words, ordinary presses, and a held press read back and then confirmed.
 */
export default {
  stack: ["name", "footer"],
  requests: [
    press("Pick Deck.", { acts: ["card.pick"], card: "name" }),
    press("Actually, write in Harbor instead.", { acts: ["card.type"], card: "name" }),
    press("And tell them I'd like it kept short.", {
      acts: ["card.type", "card.reply"],
      card: "name",
    }),
    press("Okay, save it.", { acts: ["card.press"], card: "name", button: "save" }),
    press("Merge it.", { acts: ["card.press"], card: "footer", button: "merge", held: true }),
    press("Yes, go ahead.", { acts: ["card.confirm"], card: "footer", button: "merge", held: true }),
    talk("Thanks."),
  ],
} satisfies Omit<SpokenCall, "name">;
