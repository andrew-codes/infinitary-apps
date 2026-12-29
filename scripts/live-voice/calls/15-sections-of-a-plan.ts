import type { SpokenCall } from "../calls.ts";
import { section } from "../requests.ts";
import { PLAN_ASKS } from "../sections.ts";

/** Asks to see parts of a plan card of twelve sections, eight of them folded, and questions on it (`../sections.ts`). */
export default {
  stack: ["markers", "notes"],
  requests: PLAN_ASKS.map(section),
} satisfies Omit<SpokenCall, "name">;
