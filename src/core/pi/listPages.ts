import { setImmediate as nextTurn } from "node:timers/promises";
import type { ReviewWindow } from "@shared/reviewWindow";
import { tasksListPrintsWhole } from "../axi/appToolAnswers";
import { TASK_AXI_COMMAND } from "../axi/appToolRegistry";
import {
  TASK_QUERY_DEFAULT_LIMIT,
  type TaskListRow,
  type TaskQueryRow,
  taskListRow,
} from "../tasks/taskQuery";
import type { TaskWindowSummary } from "../tasks/taskWindow";
import { listNext } from "./taskEntryPages";
import { fitsPage } from "./taskFieldPages";
import { packWindowPage, renderWindowTasks, windowRowThatFits } from "./windowPages";

/** A list that stops short ends by naming the read that continues its one cut. */
// i18n-exempt: served to the crew in English
export const morePagesLine = (next: string) => `More: read with next "${next}" for the next page.`;
export const MORE_PAGES = /\nMore: read with next "[^"]*" for the next page\.$/;
export const LIST_NOTE =
  // i18n-exempt: served to the crew in English
  "This list does not fit one read. Narrow it with status, text, parent or a smaller limit.";

export function resultHeading(count: number, total: number): string {
  // i18n-exempt: served to the crew in English
  return `${count} of ${total} matching task${total === 1 ? "" : "s"}:\n`;
}

export function tasksListText(result: { rows: readonly TaskQueryRow[]; total: number }): string {
  // i18n-exempt: served to the crew in English
  if (result.rows.length === 0) return "No tasks match.";
  const rows: TaskListRow[] = result.rows.map(taskListRow);
  return resultHeading(rows.length, result.total) + JSON.stringify(rows, null, 2);
}

/**
 * Where a page showing the first `count` of its rows leaves its cut: past the
 * ids it consumed, not past as many ids as it shows, since a task gone since
 * the cut was taken shows no row, and counting rows would show the row after
 * it twice.
 */
function cutAfter(
  order: readonly string[],
  skip: number,
  read: number,
  rows: readonly TaskQueryRow[],
  count: number,
): number {
  const last = rows[count - 1];
  return count === rows.length || !last ? skip + read : order.indexOf(last.task_id, skip) + 1;
}

/**
 * The most bytes a text search's page takes at the default limit or a smaller
 * one. A runtime keeps only the start and end of a longer tool answer, about
 * 9.8 KB of it, so rows in the cut middle would be missed (INF-9156), and each
 * found row's snippet takes a page of 30 past that.
 */
const SEARCH_PAGE_BYTES = 8_000;

/**
 * A text search's page: as many whole rows as fit, and a More line naming the
 * rest's `next`. A caller that asked for more rows than the default takes a
 * longer answer, up to both bands a crewmate reads it through, as a review
 * window's page is (`fitsWindowPage`): the list's own, and the shell's once
 * the command shapes it.
 */
export async function searchListPage(
  cut: { id: string; order: string[] },
  skip: number,
  read: number,
  rows: readonly TaskQueryRow[],
  limit: number,
): Promise<string> {
  const fits =
    limit > TASK_QUERY_DEFAULT_LIMIT
      ? (text: string) => fitsPage(text) && tasksListPrintsWhole(TASK_AXI_COMMAND, text)
      : (text: string) => Buffer.byteLength(text) <= SEARCH_PAGE_BYTES;
  const draw = (count: number) => {
    const text = tasksListText({ rows: rows.slice(0, count), total: cut.order.length });
    const after = cutAfter(cut.order, skip, read, rows, count);
    return cut.order.length > after ? `${text}\n${morePagesLine(listNext(cut.id, after))}` : text;
  };
  return (await packWindowPage(rows.length, draw, fits)).text;
}

/**
 * One page of a review window's kept cut from `skip`: as many whole rows
 * as fit (`packWindowPage`), and a More line naming the rest's `next`.
 */
export async function windowListPage(
  cut: { id: string; order: string[]; filters: { text?: string } },
  skip: number,
  read: number,
  rows: readonly TaskQueryRow[],
  window: ReviewWindow,
  summary?: TaskWindowSummary,
): Promise<string> {
  const searched = Boolean(cut.filters.text?.trim());
  const draw = (count: number, shown: readonly unknown[]) => {
    const after = cutAfter(cut.order, skip, read, rows, count);
    return renderWindowTasks({
      window,
      ...(searched ? { searched } : {}),
      total: cut.order.length,
      from: skip,
      rows: shown,
      ...(summary ? { summary } : {}),
      ...(cut.order.length > after ? { more: morePagesLine(listNext(cut.id, after)) } : {}),
    });
  };
  const fitted: unknown[] = [];
  for (const row of rows) {
    await nextTurn();
    fitted.push(windowRowThatFits(row, (alone) => draw(1, [alone])));
  }
  const page = await packWindowPage(fitted.length, (count) => draw(count, fitted.slice(0, count)));
  return page.text;
}
