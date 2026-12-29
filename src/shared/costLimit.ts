import { z } from "zod";
import { formatUsd as formatMoney } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";

/**
 * The per-task cost limit (docs/usage.md, "The cost limit"; INF-3112's
 * plan): an amount in estimated US dollars, the same estimate Settings →
 * Usage shows, past which a task asks the captain before it spends more.
 * It counts the task and everything under it, its parts and its review
 * included. The first explicit answer wins, read live: the task itself, the nearest
 * task above it, its project, then the app.
 */

/**
 * The app's limit until the captain changes it: the captain's choice on
 * INF-3112's plan, drawn from the captain's own ledger (about 22 asks a
 * week at their volume, 29% of task spend past it).
 */
export const COST_LIMIT_DEFAULT_USD = 50;

/** A limit at one place: an amount in estimated dollars, or no limit at all. */
export const costLimitSchema = z.union([
  z.strictObject({ usd: z.number().positive().finite() }),
  z.strictObject({ none: z.literal(true) }),
]);
export type CostLimit = z.infer<typeof costLimitSchema>;

/** Where the limit a task follows was set. */
export type CostLimitSource = "task" | "project" | "app";

export const DEFAULT_COST_LIMIT: CostLimit = { usd: COST_LIMIT_DEFAULT_USD };

export function effectiveCostLimit(levels: {
  task?: CostLimit | null | undefined;
  project?: CostLimit | null | undefined;
  app: CostLimit;
}): { limit: CostLimit; source: CostLimitSource } {
  if (levels.task) return { limit: levels.task, source: "task" };
  if (levels.project) return { limit: levels.project, source: "project" };
  return { limit: levels.app, source: "app" };
}

export function limitUsd(limit: CostLimit): number | null {
  return "usd" in limit ? limit.usd : null;
}

/**
 * A dollar amount as a card says it: whole dollars when it is one, cents
 * otherwise ("$50", "$51.37").
 */
export function formatUsd(usd: number): string {
  return formatMoney(Math.round(usd * 100) / 100);
}

/**
 * The limit Allow more sets: the limit raised by `step`, as many times as
 * it takes to sit above what the task has already spent, so the task can
 * spend at least `step` more before it asks again and the amount stays a
 * round multiple the captain recognises ($50 → $100 → $150).
 */
export function raisedLimit(limit: number, step: number, spent: number): number {
  let next = limit + step;
  while (next <= spent) next += step;
  return next;
}

export function costHoldTitle(handle: string, limit: number): string {
  return `${handle} passed its ${formatUsd(limit)} limit`;
}

/** How far back the app's row counts the tasks its limit would have asked about. */
export const RECENT_COST_DAYS = 30;

/**
 * The app's own limit as Settings → Intelligence shows it, with the live
 * fact beside it: of the task families that spent anything in the last
 * `days`, how many spent past the limit and so would have asked.
 */
export const appCostLimitViewSchema = z.object({
  limit: costLimitSchema,
  recent: z.object({
    asked: z.number().int().nonnegative(),
    tasks: z.number().int().nonnegative(),
    days: z.number().int().positive(),
  }),
});
export type AppCostLimitView = z.infer<typeof appCostLimitViewSchema>;

/** A task record's live family spend and the effective limit it follows. */
export const taskCostViewSchema = z.object({
  usd: z.number().nonnegative(),
  unpriced: z.number().int().nonnegative(),
  limit: costLimitSchema,
  source: z.enum(["task", "project", "app"]),
});
export type TaskCostView = z.infer<typeof taskCostViewSchema>;

/** The record states what its estimate counts, never presenting unpriced work as free. */
export function taskCostWords(cost: TaskCostView): { amount: string; detail: string } {
  const spent = formatUsd(cost.usd);
  const detail = SPEND_DETAIL[cost.source]();
  return {
    amount:
      "usd" in cost.limit
        ? m.cardRecordSpendOfLimit({ spent, limit: formatUsd(cost.limit.usd) })
        : m.cardRecordSpendNoLimit({ spent }),
    detail: cost.unpriced
      ? `${detail} · ${m.cardRecordSpendUnpriced({ responses: cost.unpriced })}`
      : detail,
  };
}

const SPEND_DETAIL: Record<CostLimitSource, () => string> = {
  app: m.cardRecordSpendDetailApp,
  project: m.cardRecordSpendDetailProject,
  task: m.cardRecordSpendDetailTask,
};

/** The project-settings trail names the cost choice that actually changed. */
export function projectCostChange(
  before: CostLimit | null | undefined,
  after: CostLimit | null | undefined,
): string[] {
  if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) return [];
  return [
    `cost limit ${!after ? "follows the app" : "usd" in after ? formatUsd(after.usd) : "off"}`,
  ];
}
