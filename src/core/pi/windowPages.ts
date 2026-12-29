import { setImmediate as nextTurn } from "node:timers/promises";
import { type ReviewWindow, reviewWindowWords, WINDOW_SEARCH_ORDER } from "@shared/reviewWindow";
import { windowPagePrintsWhole } from "../axi/appToolAnswers";
import { TASK_AXI_COMMAND } from "../axi/appToolRegistry";
import { ANSWER_WHOLE_MAX_CHARACTERS } from "../session/answerFiles";
import type { TaskQueryRow } from "../tasks/taskQuery";
import type { TaskWindowSummary } from "../tasks/taskWindow";

/**
 * A review window's pages (docs/axi-commands.md, "Reading a review window"):
 * each page holds as many whole items as fit both bands a crewmate reads it
 * through, so no page is cut or goes to a file and no item is split between
 * pages: the typed tool's whole answer, in characters and UTF-8 bytes, and
 * the shell's, which is smaller, as the command prints the page shaped.
 */
export const WINDOW_PAGE_CHARACTERS = ANSWER_WHOLE_MAX_CHARACTERS;

export function fitsWindowPage(text: string): boolean {
  if (text.length > WINDOW_PAGE_CHARACTERS || Buffer.byteLength(text) > WINDOW_PAGE_CHARACTERS)
    return false;
  return windowPagePrintsWhole(TASK_AXI_COMMAND, text);
}

/**
 * The most leading items whose page fits, at least one: `render(count)`
 * draws the page of the first `count`. Pages grow with their items, so the
 * largest count that fits is found by halving, each page tried in a turn of
 * its own, since a draw prints its rows both ways a crewmate reads them.
 */
export async function packWindowPage(
  count: number,
  render: (count: number) => string,
  fits: (text: string) => boolean = fitsWindowPage,
): Promise<{ count: number; text: string }> {
  if (count === 0) return { count: 0, text: render(0) };
  let low = 1;
  let high = count;
  while (low < high) {
    await nextTurn();
    const mid = Math.ceil((low + high) / 2);
    if (fits(render(mid))) low = mid;
    else high = mid - 1;
  }
  await nextTurn();
  return { count: low, text: render(low) };
}

/**
 * A row that cannot fit a page alone keeps its key and names each long
 * field, longest first, with the by-key read that gives it whole.
 */
export function windowRowThatFits(row: TaskQueryRow, around: (row: unknown) => string): unknown {
  if (fitsWindowPage(around(row))) return row;
  const kept: Record<string, unknown> = { ...row };
  const omitted: string[] = [];
  const fields = Object.keys(row)
    .filter((field) => field !== "key" && field !== "task_id")
    .sort((a, b) => JSON.stringify(kept[b]).length - JSON.stringify(kept[a]).length);
  for (const field of fields) {
    if (fitsWindowPage(around({ ...kept, omitted }))) break;
    omitted.push(
      // i18n-exempt: served to the crew in English
      `${field} (${JSON.stringify(kept[field]).length} characters): read tasks with key ${row.key} and field ${field}`,
    );
    delete kept[field];
  }
  return { ...kept, omitted };
}

/**
 * A window page of tasks: the window, the summary on its first page, then its
 * rows. A window searched with text orders its rows as a text search does
 * (`selectTasks`), so its heading says that order instead of newest first.
 */
export function renderWindowTasks(input: {
  window: ReviewWindow;
  searched?: boolean;
  total: number;
  from: number;
  rows: readonly unknown[];
  summary?: TaskWindowSummary;
  more?: string;
}): string {
  const { since, until } = reviewWindowWords(input.window);
  const shown =
    input.rows.length === 0
      ? ""
      : // i18n-exempt: served to the crew in English
        `, rows ${input.from + 1} to ${input.from + input.rows.length}`;
  return [
    // i18n-exempt: served to the crew in English
    `${input.total} task${input.total === 1 ? "" : "s"} updated from ${since} to ${until}${shown}, ${input.searched ? WINDOW_SEARCH_ORDER : "newest first"}:`,
    ...(input.summary ? [`summary: ${JSON.stringify(input.summary, null, 2)}`] : []),
    JSON.stringify(input.rows, null, 2),
    ...(input.more ? [input.more] : []),
  ].join("\n");
}
