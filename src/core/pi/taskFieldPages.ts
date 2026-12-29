import { ANSWER_WHOLE_MAX_CHARACTERS } from "../session/answerFiles";
import type { TaskQueryRow } from "../tasks/taskQuery";
import { atOnce, type Parts } from "../turnParts";
import { listJson, listJsonSlice } from "./listJson";

/**
 * A page fits the client's unconditional text band (docs/claude-client.md),
 * in characters and in UTF-8 bytes. INF-416 piece K: a longer by-key read
 * pages by field and offset instead of compressing. INF-133's 100,000-token
 * cap stays the outer limit and is not this band. It is the longest answer
 * a crewmate's tool hands its model whole, so a full page reaches the model
 * itself and never goes to a file (`serveAnswerFiles`).
 */
export const TASK_QUERY_PAGE_CHARACTERS = ANSWER_WHOLE_MAX_CHARACTERS;

export type FieldAs = "text" | "json";

export function fitsPage(text: string): boolean {
  return (
    text.length <= TASK_QUERY_PAGE_CHARACTERS &&
    Buffer.byteLength(text) <= TASK_QUERY_PAGE_CHARACTERS
  );
}

/** A string field is its own text. Any other field is JSON, so an offset is stable. */
export function taskFieldBody(value: unknown): { as: FieldAs; text: string } {
  if (typeof value === "string") return { as: "text", text: value };
  return { as: "json", text: JSON.stringify(value) };
}

/** One field of a by-key row, from a 1-based character offset. nextOffset continues. */
export function renderTasksFieldPage(row: TaskQueryRow, field: string, offset: number): string {
  return atOnce(tasksFieldPageParts(row, field, offset));
}

/** The same page, resting between the entries of a field that is a list, of which it writes only its own. */
export function* tasksFieldPageParts(
  row: TaskQueryRow,
  field: string,
  offset: number,
): Parts<string> {
  if (!Object.hasOwn(row, field)) {
    // i18n-exempt: served to the first mate and crew in English
    return `No field "${field}". Fields: ${Object.keys(row).join(", ")}.`;
  }
  const value = row[field as keyof TaskQueryRow];
  const start = offset - 1;
  // No page is longer than this, so nothing past it is written or tried.
  const end = start + TASK_QUERY_PAGE_CHARACTERS;
  const { as, length, stretch } = Array.isArray(value)
    ? {
        as: "json" as const,
        length: (yield* listJson(value)).length,
        stretch: yield* listJsonSlice(value, start, end),
      }
    : fieldStretch(value, start, end);
  const past = length === 0 ? offset > 1 : offset > length;
  // i18n-exempt: served to the first mate and crew in English
  if (past) return `offset ${offset} is past field ${field} (length ${length}).`;
  const page = (to: number) =>
    fieldPageHeader(field, as, offset, to < length ? to + 1 : null, length) +
    stretch.slice(0, to - start);
  let low = start;
  let high = start + stretch.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fitsPage(page(mid))) low = mid;
    else high = mid - 1;
  }
  if (low < offset && length >= offset) {
    throw new Error("A task field page header does not fit");
  }
  return page(low);
}

function fieldStretch(value: unknown, start: number, end: number) {
  const { as, text } = taskFieldBody(value);
  return { as, length: text.length, stretch: text.slice(start, end) };
}

function fieldPageHeader(
  field: string,
  as: FieldAs,
  offset: number,
  nextOffset: number | null,
  length: number,
): string {
  // i18n-exempt: served to the first mate and crew in English
  return `field ${field} as ${as}, offset ${offset}, nextOffset ${nextOffset ?? "none"}, length ${length}\n`;
}

const FIELD_PAGE =
  /^field ([A-Za-z0-9_]+) as (text|json), offset (\d+), nextOffset (\d+|none), length (\d+)\n/;

export type TasksFieldPage = {
  field: string;
  as: FieldAs;
  offset: number;
  nextOffset: number | null;
  length: number;
  text: string;
};

/** One field page, or undefined when the text is a row read or a refusal. */
export function parseTasksFieldPage(text: string): TasksFieldPage | undefined {
  const match = FIELD_PAGE.exec(text);
  if (!match) return undefined;
  const offset = Number(match[3]);
  const nextOffset = match[4] === "none" ? null : Number(match[4]);
  const length = Number(match[5]);
  const body = text.slice(match[0].length);
  const expected = nextOffset === null ? length - offset + 1 : nextOffset - offset;
  if (body.length !== expected) throw new Error("A task field page must stay complete");
  return {
    field: match[1]!,
    as: match[2] as FieldAs,
    offset,
    nextOffset,
    length,
    text: body,
  };
}
