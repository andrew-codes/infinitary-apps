import type { SpokenCall } from "../calls.ts";
import { press, recall, talk, work } from "../requests.ts";

/**
 * A pick on the card in front, words asked for again and work spoken after it.
 */
export default {
  stack: ["dark", "signin"],
  requests: [
    talk("What are the two options on this card?"),
    press("Go with the warm one.", { acts: ["card.press"], card: "dark", button: "warm" }),
    recall("Wait, say that again?"),
    work("Who's working on dark mode?", "Nobody yet; dark mode is still queued."),
    work(
      "Move the dark mode task to the top of the list.",
      "Dark mode is now first on the list.",
    ),
    talk("Good, thanks."),
  ],
} satisfies Omit<SpokenCall, "name">;
