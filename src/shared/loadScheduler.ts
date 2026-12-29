import { z } from "zod";

/**
 * Turning a computer's System resource scheduler on or off, as the first
 * mate's computer answers it (`inf:devices:set-scheduler`, docs/heavy-runs.md,
 * "When the scheduler is off"). Turning it off while runs wait in its line is
 * refused as `waiting`, naming how many, until the request says to start
 * them (`startWaiting`), so Settings asks first. `unknown` is a computer not
 * on the list or one that runs no work; `unreadable` is a switch file that
 * could not be read, which nothing writes over.
 */
export const schedulerAnswerSchema = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({
    ok: z.literal(false),
    refused: z.literal("waiting"),
    waiting: z.number().int().positive(),
  }),
  z.strictObject({ ok: z.literal(false), refused: z.enum(["unknown", "unreadable"]) }),
]);
export type SchedulerAnswer = z.infer<typeof schedulerAnswerSchema>;
