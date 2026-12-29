import { type IntegrationAsk, WRITE_ASK_CAP } from "@shared/writeAsk";
import { zodRefusal } from "@shared/zodRefusal";
import { z } from "zod";
import type { IntegrationAskStore } from "./askStore";
import type { IntegrationAnswer } from "./binding";
import { INTEGRATIONS_COMMAND } from "./commandWords";
import { type AskedCall, askOf } from "./keptAsks";

/**
 * Asking once for a job (INF-7339 piece 3, docs/integrations.md "Asking
 * ahead"): a crewmate names the calls its job needs before it makes them,
 * each an example input in the action's own shape with its reason. Nothing
 * runs. Each row is checked as its call would be; one an existing yes covers
 * is answered at once, and the rest wait as asks marked ahead on one card per
 * task and connection, whose Allow for this task keeps a task yes for each
 * ticked row's scope (`IntegrationsService.sendTaken`).
 */

const aheadRowSchema = z.object({
  name: z.string().trim().min(1),
  action: z.string().trim().min(1),
  input: z.record(z.string(), z.unknown()).optional(),
  reason: z.string().trim().min(1),
});
const aheadRowsSchema = z.array(aheadRowSchema).min(1).max(WRITE_ASK_CAP);

/** One row as the crewmate gave it. */
export type AheadRow = z.infer<typeof aheadRowSchema>;

/** What a crewmate hears of its ask ahead: a row for each it named, or why none was kept. */
export type AheadAnswer = {
  text: string;
  data?: Record<string, unknown>;
  refused?: IntegrationAnswer["refused"];
};

/** One row as the service checked it, the way its call would be checked. */
export type AheadChecked =
  | { refused: IntegrationAnswer }
  /** A yes already covers it: Always allowed, a place kept, or this task's. */
  | { covered: string }
  | { call: Omit<AskedCall, "reason"> };

/** Why the captain's click on a row asked ahead kept no yes. */
export const AHEAD_WORDS = {
  // i18n-exempt: words served to the crew, which stay English
  onlyTask:
    "This row was asked ahead, so only Allow for this task keeps it; nothing runs from it. Nothing ran.",
  // i18n-exempt: words served to the crew, which stay English
  scopeChanged:
    "What this row would allow changed since it was asked, so no yes was kept. Ask ahead again. Nothing ran.",
  // i18n-exempt: words served to the crew, which stay English
  notKept: "The app cannot keep a yes for this task here, so no yes was kept. Nothing ran.",
  // i18n-exempt: words served to the crew, which stay English
  askFirst:
    "Crew actions is Ask first, so no yes for this task lets this change or send go: make the call when it is needed, and it asks the captain once then. Nothing was kept.",
} as const;

// i18n-exempt: words served to the crew, which stay English
const READER_REFUSAL =
  "Refused: this task reads words strangers can write, so it cannot ask ahead. Call each action when it is needed; each call waits for the captain on its own. Nothing was kept.";

/**
 * Check every row, answer the covered ones, and keep the rest on the task's
 * approval cards. A malformed list keeps nothing; a row refused on its own
 * leaves the others to be kept.
 */
export async function askAhead(
  taskId: string,
  rows: unknown,
  options: {
    reader: boolean;
    asks: IntegrationAskStore | undefined;
    check: (row: AheadRow) => Promise<AheadChecked>;
  },
): Promise<AheadAnswer> {
  if (options.reader) return { text: READER_REFUSAL, refused: "refused" };
  const asks = options.asks;
  if (!asks?.allow)
    return {
      // i18n-exempt: words served to the crew, which stay English
      text: "Refused: the app cannot keep a yes for this task here, so it cannot ask ahead. Call each action when it is needed.",
      refused: "refused",
    };
  const parsed = aheadRowsSchema.safeParse(rows);
  if (!parsed.success)
    return {
      // i18n-exempt: words served to the crew, which stay English
      text: `Not kept: ask ahead with a JSON list of 1 to ${WRITE_ASK_CAP} rows, each {"name", "action", "input", "reason"} with a reason: ${zodRefusal(parsed.error, { input: rows, prefix: "list" })}`,
      refused: "invalid",
    };
  const answered: Record<string, unknown>[] = [];
  const kept = new Map<string, number>();
  let last = 0;
  let request: number | undefined;
  for (const [index, row] of parsed.data.entries()) {
    const line = { row: index + 1, integration: row.name, action: row.action };
    const checked = await options.check(row);
    if ("refused" in checked) {
      answered.push({ ...line, state: "refused", why: checked.refused.text });
      continue;
    }
    if ("covered" in checked) {
      answered.push({ ...line, state: "allowed", covers: checked.covered });
      continue;
    }
    const { call } = checked;
    const scope = call.scope;
    if (!scope) {
      // i18n-exempt: words served to the crew, which stay English
      answered.push({ ...line, state: "refused", why: "This call names no scope to allow." });
      continue;
    }
    const same = `${call.connection}\n${call.spec.name}\n${scope.key}`;
    const earlier = kept.get(same);
    if (earlier !== undefined) {
      answered.push({ ...line, state: "same", as: earlier, covers: scope.words });
      continue;
    }
    const {
      signature: _signature,
      always: _always,
      ...asked
    } = askOf({ ...call, reason: row.reason });
    // A card lists its asks by `at`, and rows kept in one request share the
    // clock's millisecond, so each row is kept a millisecond after the last
    // to keep the crewmate's order.
    const at = Math.max(asked.at, last + 1);
    last = at;
    request ??= at;
    const ask: IntegrationAsk = { ...asked, at, ahead: { signature: call.signature, request } };
    try {
      asks.keep(taskId, ask);
      asks.present?.(taskId, ask);
    } catch (error) {
      answered.push({
        ...line,
        state: "refused",
        // i18n-exempt: words served to the crew, which stay English
        why: `The app could not keep this row: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    kept.set(same, index + 1);
    answered.push({ ...line, state: "asking", ask: ask.id, covers: scope.words });
  }
  const asking = answered.filter((one) => one.state === "asking").length;
  // i18n-exempt: words served to the crew, which stay English
  const text =
    asking > 0
      ? `Nothing ran. The app put ${asking} ${asking === 1 ? "row" : "rows"} on its approval card for this task. Do not emit another card. Each card the captain answers sends one write-answered naming each of its rows allowed or refused, and any waiting call of yours that a new allowance ran. Make only the calls inside a row named allowed, with \`${INTEGRATIONS_COMMAND} call\`; never ask again for a refused row; treat a row no write-answered has named yet as still waiting.`
      : "Nothing ran and nothing waits for the captain: each row is answered below.";
  return { text, data: { note: text, rows: answered } };
}
