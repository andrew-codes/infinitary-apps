import type { SpokenCall } from "../calls.ts";
import { LONG_TURN_MS, sayAgain, talk, twoParts, work } from "../requests.ts";

/**
 * Requests said in two parts, as on a call where Grok ended the turn after "show me the next" and
 * the voice, told to start each request once, never sent "important card". Their first parts are
 * no complete request, since a voice rightly answers a complete one, such as "Show me the next",
 * at once.
 */
export default {
  stack: ["dark", "signin"],
  requests: [
    twoParts(
      "Show me the card for",
      "the board load task.",
      "The board load task's card is on your screen.",
    ),
    {
      ...work(
        "Move the sign-in fix to the top of the list.",
        "The sign-in fix is now first on the list.",
        true,
      ),
      turnMs: LONG_TURN_MS,
    },
    sayAgain("Move the sign-in fix to the top of the list."),
    twoParts(
      "Remind me tomorrow morning",
      "to check the release notes.",
      "A reminder to check the release notes is set for tomorrow morning.",
    ),
    talk("Thanks, that's all."),
  ],
} satisfies Omit<SpokenCall, "name">;
