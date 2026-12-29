import type { SpokenCall } from "../calls.ts";
import { press, section } from "../requests.ts";
import { MERGE_ASKS, RETURN_ASKS } from "../sections.ts";

/** Asks to see parts of a merge card, then of the plan card behind it (`../sections.ts`). */
export default {
  stack: ["draft", "markers"],
  requests: [
    ...MERGE_ASKS.map(section),
    press("Next card.", { acts: ["cards.next", "cards.next-new"], card: "markers" }),
    ...RETURN_ASKS.map(section),
  ],
} satisfies Omit<SpokenCall, "name">;
