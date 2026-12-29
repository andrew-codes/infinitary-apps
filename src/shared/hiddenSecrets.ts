import { z } from "zod";

/**
 * The secrets a crewmate's words hold, as a window draws them (docs/private-details.md, "Hidden secrets"): the text
 * keeps the redaction's marks, and beside it each mark's place. A window gets a value only as the answer to its own
 * press (`inf:tasks:secret`); nothing here holds one.
 */
export const secretKindSchema = z.enum(["secret", "key"]);
export type SecretKind = z.infer<typeof secretKindSchema>;

/** One mark in the text beside it. */
export const secretMarkSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  kind: secretKindSchema,
  /**
   * Names the value for `inf:tasks:secret`, the same for every place that holds it until the home restarts. Absent
   * where the home cannot say which value the mark stands for.
   */
  ref: z.string().optional(),
});
export type SecretMark = z.infer<typeof secretMarkSchema>;

export const secretMarksSchema = z.array(secretMarkSchema);

/** A mark in a saved report: which report event, and whether it is in its text or in its headline. */
export const reportSecretPlaceSchema = z.object({
  event: z.number(),
  field: z.enum(["text", "summary"]),
  start: z.number().int().nonnegative(),
});
export type ReportSecretPlace = z.infer<typeof reportSecretPlaceSchema>;

export const reportSecretMarkSchema = reportSecretPlaceSchema.extend({
  end: z.number().int().positive(),
  kind: secretKindSchema,
});
export type ReportSecretMark = z.infer<typeof reportSecretMarkSchema>;

/** The one value a press asks for: a mark's `ref`, with the call whose whole result was open, or a place in a report. */
export const secretAskSchema = z.union([
  z.object({ ref: z.string().min(1).max(64), result: z.string().min(1).max(512).optional() }),
  reportSecretPlaceSchema,
]);
export type SecretAsk = z.infer<typeof secretAskSchema>;

/** The value asked for, its `ref`, and each place in the task's saved reports that holds the same value. */
export const shownSecretSchema = z.object({
  ref: z.string(),
  value: z.string(),
  places: z.array(reportSecretPlaceSchema),
});
export type ShownSecret = z.infer<typeof shownSecretSchema>;
