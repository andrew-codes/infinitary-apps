import { z } from "zod";
import { isCustomApiProvider } from "./customApi.ts";
import { slotSchema } from "./modelSlots.ts";
import { BEDROCK_PROVIDER_ID } from "./providers.ts";

/**
 * Check for new models (INF-8664's approved plan, part 3;
 * docs/model-lists.md, "Checking one account now"): one account's model
 * list read now, on the person's press, sending no model turn.
 */

/**
 * How one account's check ended, as the row says it:
 * - `checked`: the read ran and its answer is in the lists;
 * - `busy`: the account's sign-in is being updated (a sign-in, sign-out or
 *   renewal of its store, or Antigravity's sign-in), so the read waits for
 *   the next allowance reading;
 * - `signed-out`, `timed-out`, `missing` (the provider's program is not on
 *   the computer): why the read could not answer;
 * - `failed`: any other answer, which keeps the lists as they were;
 * - `none`: nothing to check - the account is gone, paused, or its provider
 *   has no free read (Bedrock, custom connections).
 */
export const MODEL_CHECK_OUTCOMES = [
  "checked",
  "busy",
  "signed-out",
  "timed-out",
  "missing",
  "failed",
  "none",
] as const;
export type ModelCheckOutcome = (typeof MODEL_CHECK_OUTCOMES)[number];

/**
 * The program whose version decides an account's list: Codex leaves out
 * every model a newer client needs, and Claude Code lists only the models
 * the installed version knows.
 */
export const MODEL_CHECK_CLIENTS = ["codex", "claude-code"] as const;
export type ModelCheckClient = (typeof MODEL_CHECK_CLIENTS)[number];

/**
 * What a check that read an account's model list found (docs/model-lists.md,
 * "Checking one account now"):
 * - `clientVersion`: the version of `client` the list was asked as; an
 *   answer with no `client` is an older home's, which named Codex alone;
 * - `newModels`: each model of the account's provider that carries the
 *   Models board's "new" mark once the read is in the lists, with the levels
 *   it takes; empty when none does, and absent from an older home;
 * - `catalogAt`: when the model catalog Infinitary runs from was published,
 *   since a model it does not define cannot run, however the account offers it;
 * - `cannotRun`: models a Codex account's own list offers that this
 *   catalog does not define, present only when that list was read;
 * - `failsWithChatGpt`: models a Codex account's list offers that the
 *   catalog leaves out on purpose, since they always fail for a ChatGPT
 *   account, so a newer catalog will not bring them.
 */
export const modelCheckListSchema = z.object({
  client: z.enum(MODEL_CHECK_CLIENTS).optional(),
  clientVersion: z.string().max(40).optional(),
  newModels: z
    .array(
      z.object({
        id: z.string().max(200),
        name: z.string().max(200).optional(),
        slots: z.array(slotSchema).max(4),
      }),
    )
    .max(200)
    .optional(),
  catalogAt: z.number().optional(),
  cannotRun: z
    .array(z.object({ id: z.string().max(200), name: z.string().max(200).optional() }))
    .max(200)
    .optional(),
  failsWithChatGpt: z
    .array(z.object({ id: z.string().max(200), name: z.string().max(200).optional() }))
    .max(200)
    .optional(),
});
export type ModelCheckList = z.infer<typeof modelCheckListSchema>;

export const modelCheckSchema = z.object({
  outcome: z.enum(MODEL_CHECK_OUTCOMES),
  /** Only on a `checked` answer. */
  list: modelCheckListSchema.optional(),
});
export type ModelCheck = z.infer<typeof modelCheckSchema>;

/**
 * Whether a provider's accounts can be checked with no send the person
 * approves: Bedrock's check sends a request per model, which AWS may bill,
 * and a custom connection's listing sends the person's key to their server.
 */
export function checksModelsFree(providerId: string): boolean {
  return providerId !== BEDROCK_PROVIDER_ID && !isCustomApiProvider(providerId);
}
