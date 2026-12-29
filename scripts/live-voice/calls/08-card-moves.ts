import type { SpokenCall } from "../calls.ts";
import { press, talk, work } from "../requests.ts";

/**
 * Spoken card moves, scrolling and putting aside, and an ask about a card that is not in front,
 * which belongs to work.
 */
export default {
  stack: ["notes", "dark", "signin", "footer"],
  requests: [
    press("Show my cards as a list.", { acts: ["cards.view"], view: "list" }),
    press("Show the conversation.", { acts: ["cards.view"], view: "conversation" }),
    press("Back to the stack.", { acts: ["cards.view"], view: "stack" }),
    press("Next card, please.", { acts: ["cards.next", "cards.next-new"], card: "dark" }),
    press("Go back one.", { acts: ["cards.previous"], card: "notes" }),
    press("Scroll down a little.", { acts: ["message.scroll-card-down"], card: "notes" }),
    press("Put this one aside for now.", { acts: ["cards.minimize"], card: "notes" }),
    press("Bring back the cards I put aside.", { acts: ["cards.minimize-all"] }),
    press("Show me the footer card.", { acts: ["cards.go-to"], card: "footer" }),
    talk("What does this one say?"),
    work("Who reviewed the footer fix?", "A reviewer passed the footer fix this morning."),
  ],
} satisfies Omit<SpokenCall, "name">;
