import { said, saidLine } from "@shared/i18n/said";
import { resolveFirstmateCardId } from "../pi/cardTool";
import { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";

/**
 * A standing direction that applies to the task's project, by its `d:` id or
 * a start of it, or why there is none: its whole id, and its words only when
 * the task's crew may read them.
 */
export type LineKeepDirection = (
  taskId: string,
  id: string,
) => { ok: true; id: string; words?: string } | { ok: false; text: string };

/**
 * Whether the captain kept a task on this computer's line (`WorkShape.line_kept`):
 * a keep holds only on the computer it was made on, so a task moved since is offered again there.
 */
export function keptOn(
  tasks: Pick<TaskService, "get">,
): (taskId: string, computerId: string | null) => boolean {
  return (taskId, computerId) => {
    const keep = tasks.get(taskId)?.shape?.line_kept;
    return keep !== undefined && keep.on === computerId;
  };
}

/** `stay_from` for a task whose crewmate's report says its next steps need its computer. */
export const KEEP_FROM_REPORT = "report";

/** How much of a direction's words its feed line quotes. */
const DIRECTION_QUOTE_CHARS = 160;

/**
 * move_task's `stay_from` (docs/heavy-runs.md, "A keep"): the captain's
 * choice on a card, a standing direction, or its crewmate's report that its
 * next steps need the computer it is on, keeps the task where its run
 * waits. The host records which task was kept and on which computer, and
 * writes one feed line; it judges none of the card's, the direction's or the
 * report's words, which are the first mate's to read. Moves nothing.
 */
export function keepInLine(
  cards: Pick<CardService, "stored">,
  tasks: Pick<TaskService, "get" | "resolve" | "placement" | "lastReportEntries">,
  direction: LineKeepDirection | undefined,
  taskId: string,
  from: string,
): { ok: boolean; text: string } {
  const record = tasks.get(taskId) ?? tasks.resolve(taskId);
  // i18n-exempt: tool answers served to the first mate
  if (!record) return { ok: false, text: `Not kept: there is no task ${taskId}.` };
  const handle = record.key || record.id;
  // i18n-exempt: a tool answer served to the first mate
  if (TaskService.isClosed(record)) return { ok: false, text: `Not kept: ${handle} is closed.` };
  const named = from.trim();
  let source: string;
  let line: ReturnType<typeof saidLine>;
  if (named.startsWith("d:")) {
    const found = direction?.(record.id, named) ?? {
      ok: false as const,
      // i18n-exempt: a tool answer served to the first mate
      text: "The standing directions cannot be read here.",
    };
    // i18n-exempt: a tool answer served to the first mate
    if (!found.ok) return { ok: false, text: `Not kept: ${found.text}` };
    source = `d:${found.id}`;
    const words =
      found.words !== undefined && found.words.length > DIRECTION_QUOTE_CHARS
        ? `${found.words.slice(0, DIRECTION_QUOTE_CHARS - 1).trimEnd()}…`
        : found.words;
    // A First mate only direction's words stay out of the crew-readable
    // timeline: its line is the card keep's, which quotes nothing.
    line = saidLine(
      words === undefined
        ? said("feedLineKeptOnCard")
        : said("feedLineKeptByDirection", { direction: words }),
    );
  } else if (named === KEEP_FROM_REPORT) {
    const report = tasks.lastReportEntries(record.id).at(-1);
    // i18n-exempt: a tool answer served to the first mate
    if (!report) return { ok: false, text: `Not kept: ${handle} has no report.` };
    source = `${KEEP_FROM_REPORT}:${report.eventId}`;
    line = saidLine(said("feedLineKeptByReport"));
  } else {
    // The id the first mate gave emit_card, or the card's full id.
    const card = [named, resolveFirstmateCardId(named)].find((id) => cards.stored(id));
    // i18n-exempt: a tool answer served to the first mate
    if (!card) return { ok: false, text: `Not kept: there is no card ${named}.` };
    source = card;
    line = saidLine(said("feedLineKeptOnCard"));
  }
  const on = record.deviceId ?? null;
  tasks.placement.keepInLine(record.id, { on, from: source }, line);
  return {
    ok: true,
    // i18n-exempt: a tool answer served to the first mate
    text: `Kept ${handle} where it waits, from ${source}. Later line waits on its computer leave it off the move card until it closes; a move the captain asks for still goes.`,
  };
}
