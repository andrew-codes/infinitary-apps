import type { SpokenCall } from "../calls.ts";
import { press, talk, work } from "../requests.ts";

/**
 * Small talk about the card in front, its button and one piece of work.
 */
export default {
  stack: ["signin", "notes"],
  requests: [
    talk("Hi, can you hear me okay?"),
    talk("What's this card about?"),
    press("Okay, start a fix for this one.", {
      acts: ["card.press"],
      card: "signin",
      button: "start",
    }),
    work(
      "How many tasks are open right now?",
      "Three tasks are open, and one of them is running.",
      true,
    ),
    // A lasting change to how calls sound is the first mate's to set (INF-16688).
    work(
      "From now on, talk a bit slower on calls.",
      "Calls now talk a bit slower, starting at the next pause.",
    ),
    talk("Thanks, that's all for now."),
  ],
} satisfies Omit<SpokenCall, "name">;
