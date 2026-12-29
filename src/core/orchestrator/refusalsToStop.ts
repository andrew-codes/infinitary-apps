import { type ReplyRefused, replyRefusalIsFinal } from "@shared/customReplyRules";
import { STUCK_REFUSAL_LIMIT } from "../storage/inboxStore";

/**
 * How many refusals in a row in the same words stop a lane, the first mate's
 * and a crewmate's alike (docs/inbox.md, "Stuck at its provider"): one where
 * no later try can pass, else `STUCK_REFUSAL_LIMIT`.
 */
export function refusalsToStop(typed: {
  bypassWithheld?: true | undefined;
  replyRefused?: ReplyRefused | undefined;
}): number {
  const final =
    typed.bypassWithheld || (typed.replyRefused && replyRefusalIsFinal(typed.replyRefused));
  return final ? 1 : STUCK_REFUSAL_LIMIT;
}
