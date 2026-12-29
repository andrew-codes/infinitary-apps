import {
  assembleTasksReads,
  parseTasksFieldPage,
  parseTasksQueryText,
} from "../../src/core/pi/taskTools";
import type { TaskQueryRow } from "../../src/core/tasks/taskQuery";

/**
 * INF-416 piece K and INF-8684 fix 3: a by-key read that fits is indented JSON
 * when its only fields over 1,000 characters are the ones the overview keeps
 * (resolution, plan_parts, a closing offer's card_words). A read with a longer
 * field of any other kind is an overview naming the fields still to read; those
 * field reads are separate reads. The first mate's overview also names the fields
 * it shortened or left out, and says no empty field (`shortOverview`).
 * The retired $ref / $text format is refused.
 */
export function readTaskQueryText(text: string): TaskQueryRow[] {
  return parseTasksQueryText(text).rows;
}

/** The index read plus every field page, as the complete rows. */
export function readPagedTaskQuery(reads: string[]): TaskQueryRow[] {
  return assembleTasksReads(reads);
}

/** Every field a by-key read names instead of showing whole, each one `field` read away. */
export function namedFields(text: string): string[] {
  const { omitted, shortened } = parseTasksQueryText(text);
  return [...omitted.map(({ field }) => field), ...shortened];
}

/** The row as the first mate's reads give it back: its fields with nothing in them are left out. */
export function filledFields(row: TaskQueryRow): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).filter(
      ([field, value]) =>
        (field === "first_tag" && value === null) ||
        !["null", '""', "[]", "{}"].includes(JSON.stringify(value)),
    ),
  );
}

export async function pageTaskField(
  run: (args: { key: string; field: string; offset: number }) => Promise<{ text: string }>,
  key: string,
  field: string,
): Promise<string[]> {
  const pages: string[] = [];
  let offset = 1;
  while (true) {
    const page = await run({ key, field, offset });
    pages.push(page.text);
    const parsed = parseTasksFieldPage(page.text);
    if (!parsed?.nextOffset) return pages;
    offset = parsed.nextOffset;
  }
}
