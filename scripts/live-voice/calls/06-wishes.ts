import type { SpokenCall } from "../calls.ts";
import { talk, work } from "../requests.ts";

/**
 * Wishes rather than requests, the kind a voice once acknowledged by narrating a hand-off to
 * itself ("Letting me note your consolidation hope").
 */
export default {
  stack: ["notes"],
  requests: [
    talk("Hey, got a minute?"),
    work(
      "I really hope we can consolidate all these voice call tasks into one.",
      "I'll fold the voice call tasks into one once the running ones finish.",
    ),
    work(
      "And I'd like release notes kept to two lines from now on.",
      "From now on, release notes stay at two lines.",
    ),
    talk("Great, that's all."),
  ],
} satisfies Omit<SpokenCall, "name">;
