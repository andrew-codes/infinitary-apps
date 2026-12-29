import { z } from "zod";
import type { CardAnswer } from "./cards";

/**
 * Usage's Wrapped numbers (docs/usage.md, "Wrapped"; INF-8916's plan): what a
 * person's crew did over a period, for a picture they may post. The read
 * answers counts and measures only: never a project name, a task title or a
 * card's words. A number nothing in the record feeds is absent, never 0.
 */

export const USAGE_WRAPPED_PERIODS = ["year", "30d", "all"] as const;
export const usageWrappedQuerySchema = z.strictObject({
  period: z.enum(USAGE_WRAPPED_PERIODS),
});
export type UsageWrappedQuery = z.infer<typeof usageWrappedQuerySchema>;

/** What Wrapped opens on: this calendar year. */
export const DEFAULT_USAGE_WRAPPED_QUERY: UsageWrappedQuery = { period: "year" };

/**
 * The longest gap between two of a task's model responses that still counts
 * as work: a longer one counts this much, since the record keeps when a
 * response arrived, never how long the crew worked before it.
 */
export const CREW_GAP_MS = 5 * 60_000;

/** How often an open Wrapped reads its numbers again. */
export const WRAPPED_POLL_MS = 10 * 60_000;

/** The window Peak crew counts the tasks with a model response in. */
export const PEAK_CREW_WINDOW_MS = 5 * 60_000;

export const usageWrappedModelSchema = z.object({
  provider: z.string().nullable(),
  providerName: z.string().nullable(),
  model: z.string(),
  /** The model by the name every surface gives it, or its id. */
  name: z.string(),
  /** Its whole percent of crew time; the models' shares add up to 100. */
  share: z.number().int().min(0).max(100),
});
export type UsageWrappedModel = z.infer<typeof usageWrappedModelSchema>;

export const usageWrappedSchema = z.object({
  query: usageWrappedQuerySchema,
  /** The first local day the period covers; null for all time with nothing recorded. */
  since: z.number().nullable(),
  /** When it was read: today is partial until it ends. */
  at: z.number(),
  /**
   * The first and last local day (YYYY-MM-DD) in the period with a ledger
   * record or a finished task, so a short record can draw its own days;
   * absent when the period has neither.
   */
  firstDay: z.string().optional(),
  lastDay: z.string().optional(),
  /** Tasks finished in the period, by Usage's own rule (`UsageSummary.finished`). */
  finished: z.number().int().positive().optional(),
  /** Changes whose receipt says they merged in the period. */
  merged: z.number().int().positive().optional(),
  /**
   * Cards the captain answered with one of the choices they offered, where
   * one choice was recommended: `kept` took the recommendation as offered,
   * `changed` chose another or changed an answer to one of its questions.
   */
  decisions: z
    .object({
      made: z.number().int().positive(),
      kept: z.number().int().nonnegative(),
      changed: z.number().int().nonnegative(),
    })
    .optional(),
  /** The weekday with the most finished tasks, 0 for Sunday through 6 for Saturday. */
  bestDay: z.number().int().min(0).max(6).optional(),
  /** Every model with recorded crew time, most first. */
  models: z.array(usageWrappedModelSchema),
  /** Tokens across every category any record reported. */
  tokens: z.number().nonnegative().optional(),
  /** Usage's own known estimate in US dollars over the priced records; never repriced. */
  cost: z.number().nonnegative().optional(),
  /** Estimated crew time in milliseconds (`CREW_GAP_MS`). */
  crewMs: z.number().positive().optional(),
  /** The most tasks with a model response in one `PEAK_CREW_WINDOW_MS` window. */
  peakCrew: z.number().int().positive().optional(),
  /** The most days in a row with a finished task. */
  longestRunDays: z.number().int().positive().optional(),
  /** Every local day of the period, oldest first, with how many tasks finished on it. */
  days: z.array(z.object({ date: z.string(), finished: z.number().int().nonnegative() })),
});
export type UsageWrapped = z.infer<typeof usageWrappedSchema>;

/**
 * Why the record process answered no numbers: a read went past its time
 * limit, the process stopped while reading, it could not open the record, or
 * the read met an error.
 */
export const recordRefusalSchema = z.enum(["slow", "stopped", "unopened", "failed"]);
export type RecordRefusal = z.infer<typeof recordRefusalSchema>;

/** Why this home's last Wrapped read of a period answered nothing; null once one was read since, or when none failed. */
export const usageWrappedRefusalSchema = z.object({ reason: recordRefusalSchema.nullable() });
export type UsageWrappedRefusal = z.infer<typeof usageWrappedRefusalSchema>;

/**
 * Whole percents of `values` that add up to 100: each takes its floor, and
 * the points left go to the largest remainders, ties to the earlier value.
 * Empty when nothing is above zero.
 */
export function wholeShares(values: readonly number[]): number[] {
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  if (total <= 0) return [];
  const exact = values.map((value) => (Math.max(0, value) / total) * 100);
  const shares = exact.map(Math.floor);
  const left = 100 - shares.reduce((sum, share) => sum + share, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (let point = 0; point < left; point++) {
    const at = order[point % order.length];
    if (at) shares[at.index] = (shares[at.index] ?? 0) + 1;
  }
  return shares;
}

/**
 * Whether the captain's choice kept what the card recommended: true when
 * they took its recommended action and changed none of its questions'
 * proposed options, false when they chose another or changed one, and null
 * when the choice is not a decision for this count - not one of the card's
 * own actions, or a card that recommended none. An answer counts as changed
 * when the captain wrote words of their own, or picked away from an option
 * a question proposed (`proposed`, the body's questions that marked an
 * option recommended or arrived with one picked: `proposedQuestions`); a
 * staged preview's settings, a question left to its default, a typed field
 * and a pick on a question that proposed nothing never do.
 */
export function keptRecommendation(choice: {
  action: string;
  actions: readonly { id: string; default?: boolean }[];
  answers?: readonly CardAnswer[];
  proposed: ReadonlySet<string>;
}): boolean | null {
  if (!choice.actions.some((action) => action.id === choice.action)) return null;
  const recommended = choice.actions.find((action) => action.default === true);
  if (!recommended) return null;
  if (recommended.id !== choice.action) return false;
  return !(choice.answers ?? []).some(
    (answer) =>
      answer.written !== undefined ||
      (answer.changed &&
        answer.json !== true &&
        answer.skipped !== true &&
        choice.proposed.has(answer.name) &&
        (answer.labels ?? []).some((label) => label !== "")),
  );
}

/** The most entries in a row above zero. */
export function longestRun(counts: readonly number[]): number {
  let longest = 0;
  let run = 0;
  for (const count of counts) {
    run = count > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}
