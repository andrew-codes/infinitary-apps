import type { SpokenCall } from "../calls.ts";
import { LOOKUP_STACK, LOOSE_ASKS } from "../lookups.ts";
import { lookup } from "../requests.ts";

/**
 * Asks to bring up cards of a stack of about fifty by loose words (`../lookups.ts`).
 */
export default {
  ...LOOKUP_STACK,
  requests: LOOSE_ASKS.map(lookup),
} satisfies Omit<SpokenCall, "name">;
