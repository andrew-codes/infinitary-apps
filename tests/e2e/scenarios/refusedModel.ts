import type { Slot } from "../../../src/shared/quota";
import type { Scenario } from "../mockProvider";
import { starterFor } from "../starters";

/** Codex's starter in a slot, under the name a person reads: the id's words, its first in capitals. */
function codexStarter(slot: Slot): { id: string; name: string } {
  const id = starterFor("openai-codex", slot);
  const [family = "", version = "", tier = ""] = id.split("-");
  return {
    id,
    name: `${family.toUpperCase()}-${version} ${tier.charAt(0).toUpperCase()}${tier.slice(1)}`,
  };
}

/** The model the account's plan does not serve, and the one it does. */
export const REFUSED_MODEL = codexStarter("high");
export const SERVED_MODEL = codexStarter("medium");
export const REFUSED_MODEL_MARKER = "refused model journey";
export const REFUSED_MODEL_WORDS = `The '${REFUSED_MODEL.id}' model is not supported when using Codex with a ChatGPT account.`;
export const SERVED_MODEL_ANSWER = "Two tasks are open.";

/**
 * An account whose plan does not serve the first mate's model: every turn
 * with the marker on that model is refused in the same words, as Codex
 * refuses it, and answered on any other.
 */
export const refusedModel: Scenario =
  () =>
  ({ body, isFirstmate, latestUserTail }) => {
    if (!isFirstmate || !latestUserTail.includes(REFUSED_MODEL_MARKER)) return undefined;
    if ((JSON.parse(body) as { model?: string }).model !== REFUSED_MODEL.id)
      return { text: SERVED_MODEL_ANSWER };
    return {
      refusal: {
        status: 400,
        error: { type: "invalid_request_error", message: REFUSED_MODEL_WORDS },
      },
    };
  };
