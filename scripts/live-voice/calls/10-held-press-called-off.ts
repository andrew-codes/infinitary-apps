import type { SpokenCall } from "../calls.ts";
import { press, talk, work } from "../requests.ts";

/**
 * A held press read back and then called off, and another ordinary press.
 */
export default {
  stack: ["footer", "dark", "signin"],
  requests: [
    press("Merge the footer fix.", { acts: ["card.press"], card: "footer", button: "merge", held: true }),
    talk("Hmm, no, not yet."),
    press("Press Not now instead.", { acts: ["card.press"], card: "footer", button: "wait" }),
    work("Start the fix on the sign-in card too.", "The sign-in fix is under way."),
    press("Pick the cool one.", { acts: ["card.press"], card: "dark", button: "cool" }),
  ],
} satisfies Omit<SpokenCall, "name">;
