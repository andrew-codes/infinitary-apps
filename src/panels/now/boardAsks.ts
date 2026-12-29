import type {
  PanelReleaseFact,
  PanelTaskAsk,
  PanelTaskAsks,
  PanelTaskBoard,
  PanelTaskRow,
} from "@infinitary/contracts";
import { foldForSearch, nowGroupOf, taskStatusLabel, taskStatusOf } from "@infinitary/ui";
import {
  type BoardFilter,
  type BoardPage,
  boardMatches,
  clampPage,
  tileWordOf,
} from "./boardTiles";
import * as m from "./messages.generated";

/**
 * The task board's Your asks view (docs/task-board.md, "Your asks"; the
 * design skill's `components/now/TaskBoard`): each of your messages that
 * started work, newest first, ten a page, with its own work's tasks as
 * list rows. Pure, so the board (./cards/board.tsx) draws it and a unit
 * test reads it.
 *
 * Open work keeps a line of its own; done work folds into one "N done"
 * line, except a merged task not yet in your app, which keeps its own
 * line until it is.
 */

/** How many asks a page of Your asks holds. */
export const ASKS_PAGE = 10;

/** One line under an ask: a task, or the fold its done work sits in. */
export type AskLine =
  | {
      kind: "task";
      /** The line's handle within the page: an ask's id and its task's. */
      id: string;
      task: PanelTaskRow;
      word: string;
      /** Its status and reason in words, as a list row reads them. */
      status: string;
      /** Where a merged or landed task stands in a release, in words; "" when nothing is known. */
      release: string;
      /** Whether it is a done task the open fold shows. */
      folded: boolean;
    }
  | {
      kind: "done";
      id: string;
      askId: string;
      count: number;
      open: boolean;
      /** What the closed fold names: the one task's key and title, or every key. */
      keys: string;
    };

export type AskRow = {
  ask: PanelTaskAsk;
  /** Its words as drawn: ending in an ellipsis where the home cut them. */
  words: string;
  /** Its work the board can draw, open or done. */
  tasks: PanelTaskRow[];
  /** How many of `tasks` are done, folded or on a line of their own. */
  done: number;
  lines: AskLine[];
};

/** The order open work reads in under an ask: what waits on you first, then work moving, then the backlog. */
const LANE_ORDER: Record<string, number> = { waiting: 0, working: 1, queued: 2, backlog: 3 };

/** Whether a task's change is not in your app yet: a build fact whose build lacks it. */
function awaitingEffect(fact: PanelReleaseFact | undefined): boolean {
  return fact?.kind === "build" && !fact.holds;
}

/** A release fact in the words a task line carries after its status. */
export function releaseWordsOf(fact: PanelReleaseFact | undefined): string {
  if (!fact) return "";
  if (fact.kind === "tag") {
    return fact.tag === null
      ? m.nowPanelBoardReleaseNone()
      : m.nowPanelBoardReleaseTag({ tag: fact.tag });
  }
  if (!fact.holds) return m.nowPanelBoardReleaseNotInApp({ version: fact.version });
  return fact.lacking.length > 0
    ? m.nowPanelBoardReleaseNotOn({ names: fact.lacking.join(", ") })
    : m.nowPanelBoardReleaseInApp();
}

function found(text: string, query: string): boolean {
  return foldForSearch(text).includes(query);
}

/**
 * The asks Your asks lists, newest first: an ask stays while one of its
 * tasks passes the project chip and the tag, and Find's words keep it when
 * they are in its words or in the key or title of a task that passes.
 * `open` names the asks whose done fold is open.
 */
export function boardAsksOf(
  read: PanelTaskAsks,
  board: PanelTaskBoard,
  filter: BoardFilter,
  open: ReadonlySet<string> = new Set(),
): AskRow[] {
  const byId = new Map<string, PanelTaskRow>();
  for (const task of read.tasks) byId.set(task.id, task);
  for (const task of board.tasks) byId.set(task.id, task);
  const query = foldForSearch(filter.query.trim());
  const rows: AskRow[] = [];
  for (const ask of [...read.asks].sort((a, b) => b.at - a.at)) {
    const tasks = ask.taskIds
      .map((id) => byId.get(id))
      .filter((task): task is PanelTaskRow => task !== undefined && task.status !== "dropped");
    // The chip and the tag keep an ask while one of its tasks passes them;
    // Find's words keep it when they are in its words or such a task matches.
    const unfound = { ...filter, query: "" };
    if (!tasks.some((task) => boardMatches(task, unfound))) continue;
    if (query && !found(ask.words, query) && !tasks.some((task) => boardMatches(task, filter))) {
      continue;
    }
    const own: PanelTaskRow[] = [];
    const doneTasks: PanelTaskRow[] = [];
    for (const task of tasks) {
      const group = nowGroupOf(task);
      if (group !== "landed" || awaitingEffect(read.releases[task.id])) own.push(task);
      else doneTasks.push(task);
    }
    own.sort(
      (a, b) =>
        (LANE_ORDER[nowGroupOf(a) ?? ""] ?? 4) - (LANE_ORDER[nowGroupOf(b) ?? ""] ?? 4) ||
        a.createdAt - b.createdAt,
    );
    doneTasks.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
    const line = (task: PanelTaskRow, folded: boolean): AskLine => ({
      kind: "task",
      id: `${ask.id}:${task.id}`,
      task,
      word: tileWordOf(task, null),
      status: taskStatusLabel(taskStatusOf(task)),
      release: releaseWordsOf(read.releases[task.id]),
      folded,
    });
    const lines = own.map((task) => line(task, false));
    if (doneTasks.length > 0) {
      const opened = open.has(ask.id);
      lines.push({
        kind: "done",
        id: `${ask.id}:done`,
        askId: ask.id,
        count: doneTasks.length,
        open: opened,
        keys:
          doneTasks.length === 1
            ? `${doneTasks[0]?.key} ${doneTasks[0]?.title}`
            : doneTasks.map((task) => task.key).join(", "),
      });
      if (opened) lines.push(...doneTasks.map((task) => line(task, true)));
    }
    const done = tasks.filter((task) => task.status === "done").length;
    rows.push({ ask, words: ask.cut ? `${ask.words}…` : ask.words, tasks, done, lines });
  }
  return rows;
}

/** One page of Your asks: the rows shown, with a lane's page facts. */
export type AskPage = Omit<BoardPage, "tiles"> & { rows: AskRow[] };

/** A page of asks, clamped as a lane's page is: a list that shrank shows its last page. */
export function askPageOf(rows: readonly AskRow[], page: number, size = ASKS_PAGE): AskPage {
  const total = rows.length;
  const at = clampPage(page, total, size);
  const slice = rows.slice(at * size, at * size + size);
  return {
    rows: slice,
    page: at,
    pages: Math.max(1, Math.ceil(total / size)),
    first: total === 0 ? 0 : at * size + 1,
    last: at * size + slice.length,
    total,
  };
}

/** The lines a page draws, in order: what ↑ ↓ Home End walk. */
export function askLinesOf(page: AskPage): AskLine[] {
  return page.rows.flatMap((row) => row.lines);
}
