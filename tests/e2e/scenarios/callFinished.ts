import { TAKEN_BACK_OPENING } from "../../../src/core/orchestrator/captainWakes";
import type { Scenario } from "../mockProvider";
import { latestServedTurn } from "../providerRequest";

/** A request said in two parts on a call: the provider ended the turn at the pause. */
export const CALL_FIRST_PART = "Show me the next.";
export const CALL_WHOLE = "Show me the next important card.";
export const CALL_WHOLE_REPLY = "The next important card is in front of you.";

/** Two requests said one after the other on a call, the second before the first was answered. */
export const CALL_NAME = "Name it North Harbour";
export const CALL_NAME_MORE = "and tell the crew";
export const CALL_NAME_REPLY = "It is North Harbour, and the crew knows.";

/**
 * A spoken request finished after a pause (docs/live-voice.md, "The
 * bridge"): the first mate's turn for its first part is held until the
 * journey lets it go (`releaseThreadAnswer`), so the whole request replaces a
 * message a turn holds. The turn that reads the whole request answers it;
 * nothing came of the first part, so no undo turn follows. The live steer
 * telling the turn its first part was taken back quotes the whole request
 * as the replacement, so only the captain's own segment counts as reading it.
 */
export const callFinished: Scenario = answersTheLast(CALL_FIRST_PART, CALL_WHOLE, CALL_WHOLE_REPLY);

/** The two requests, held and answered the same way: both stand, and one answer covers them. */
export const callNamed: Scenario = answersTheLast(CALL_NAME, CALL_NAME_MORE, CALL_NAME_REPLY);

/** Holds the turn that reads `first` alone until the journey lets it go, and answers the one that reads `last`. */
function answersTheLast(first: string, last: string, reply: string): Scenario {
  return () => (request) => {
    if (!request.isFirstmate || !request.wantsStream || request.hasToolResults) return undefined;
    const turn = latestServedTurn(request.body);
    const says = (words: string) =>
      turn?.segments.some(
        (segment) =>
          segment.kind === "user" &&
          !segment.body.includes(TAKEN_BACK_OPENING) &&
          segment.body.includes(words),
      ) ?? false;
    if (says(last)) return { text: reply };
    if (says(first)) return { threadHeld: [] };
    return undefined;
  };
}
