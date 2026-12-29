import { fieldsRefusal } from "../../forge/answerFields";
import type { HostReading } from "../answerWatch";
import type { IntegrationEventFilter } from "../binding";

/**
 * A forge's watch (docs/integrations.md, "A watch"): the rule names one GET
 * path of the host's REST API and, optionally, the fields each answer
 * keeps, and the host reads it through the sign-in's own look
 * (`readForLook`), which spends no task's or the first mate's calls. On
 * GitHub an unchanged answer is a conditional read GitHub does not count
 * (`conditionalGets`).
 */

export const forgeWatchFilters: readonly IntegrationEventFilter[] = [
  // i18n-exempt: the agents' English label; Settings shows the catalog's words for it
  { name: "path", label: "Path", required: true },
  // i18n-exempt: the agents' English label; Settings shows the catalog's words for it
  { name: "fields", label: "Fields" },
];

/** The path the read action is checked with, and the fields the look keeps. */
export type ForgeWatchRead = {
  action: "read";
  input: { path: string };
  fields: { fields?: string[] };
};

/** A rule's filter as the read it names, or words saying why it names none. */
export function forgeWatchRead(
  filter: Record<string, string> | undefined,
): ForgeWatchRead | string {
  const path = filter?.path?.trim() ?? "";
  // i18n-exempt: served to the first mate in English
  if (!path) return "Name the path to read, such as /repos/owner/name/issues?state=open.";
  // i18n-exempt: served to the first mate in English
  if (path.length > 2048) return "path is at most 2,048 characters.";
  const named = filter?.fields?.trim();
  const fields = named
    ? named
        .split(",")
        .map((field) => field.trim())
        .filter((field) => field !== "")
    : undefined;
  const refused = fields && fieldsRefusal(fields);
  // i18n-exempt: strips a sentence from the first mate's English refusal
  if (refused) return refused.replace(" Nothing was read.", "");
  return { action: "read", input: { path }, fields: fields ? { fields } : {} };
}

/** The gateway's answer as `readForLook` renders it (`gatewayAnswer`). */
type Envelope = {
  status?: unknown;
  rateLimit?: { remaining?: unknown; resetAt?: unknown; limit?: unknown } | null;
  nearLimit?: unknown;
  pollIntervalSeconds?: unknown;
  body?: unknown;
};

const positive = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

/**
 * One rendered answer as the text a watch compares and what the host said
 * of its limits. A host's rate-limit refusal never reaches here: the look's
 * read throws it as the wait every look on the connection keeps
 * (`ForgeAllowanceSpent`, held by `LookHolds`). Any other answer past 299
 * is a failed look.
 */
export function forgeWatchAnswer(
  rendered: string,
  place: string,
  now: number,
): { text: string; reading: HostReading } {
  let answer: Envelope;
  try {
    answer = JSON.parse(rendered) as Envelope;
  } catch {
    throw new Error(`${place} answered something that is not JSON.`);
  }
  const status = typeof answer.status === "number" ? answer.status : 0;
  const remaining =
    typeof answer.rateLimit?.remaining === "number" ? answer.rateLimit.remaining : undefined;
  const reset =
    typeof answer.rateLimit?.resetAt === "string" ? Date.parse(answer.rateLimit.resetAt) : NaN;
  const resetAt = Number.isFinite(reset) ? reset : undefined;
  if (status < 200 || status >= 300)
    throw new Error(`${place} answered ${status || "nothing"} to the watched read.`);
  const poll = positive(answer.pollIntervalSeconds);
  const limit = positive(answer.rateLimit?.limit);
  return {
    text: JSON.stringify(answer.body ?? null),
    reading: {
      ...(remaining !== undefined ? { remaining } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(answer.nearLimit === true ? { low: true as const } : {}),
      ...(resetAt !== undefined ? { resetAt } : {}),
      ...(poll !== undefined ? { waitUntil: now + poll * 1000 } : {}),
    },
  };
}
