import type { SpokenCall } from "../calls.ts";
import { HANDLE_ASKS, LOOKUP_STACK } from "../lookups.ts";
import { lookup } from "../requests.ts";

/**
 * Asks to bring up cards of a stack of about fifty by a task key or a pull request number
 * (`../lookups.ts`).
 */
export default {
  ...LOOKUP_STACK,
  requests: HANDLE_ASKS.map(lookup),
} satisfies Omit<SpokenCall, "name">;
