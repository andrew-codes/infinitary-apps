import type { SpokenCall } from "../calls.ts";
import { press, recall, talk, work } from "../requests.ts";

/**
 * A go-to for a card among the work of a morning.
 */
export default {
  stack: ["notes", "dark", "signin"],
  requests: [
    talk("Good morning!"),
    work("Is anything waiting on me today?", "Two cards are waiting on you.", true),
    press("Show me the flaky sign-in card.", { acts: ["cards.go-to"], card: "signin" }),
    work(
      "Add a note to that task that it only fails on Windows.",
      "The task now says it only fails on Windows.",
    ),
    recall("What did I just ask you to do?"),
    work(
      "Remind me tomorrow at nine to check the release.",
      "A reminder is set for nine tomorrow morning.",
    ),
  ],
} satisfies Omit<SpokenCall, "name">;
