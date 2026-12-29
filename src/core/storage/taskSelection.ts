import { foldForSearch } from "@shared/searchText";
import { taskStatusSchema } from "@shared/tasks";
import type { TaskQueryInput } from "../tasks/taskQuery";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import { everyTask } from "./taskInvariants";
import { markerSelectionClause } from "./taskMarkerStore";
import {
  type RankedTask,
  rankTasks,
  substringMatch,
  type TaskMatch,
  typedKey,
  wordMatch,
  wordTier,
} from "./taskSearch";
import { searchPhrases } from "./taskSearchWords";

/**
 * The compact selection for `tasks`; bodies are loaded only for its page.
 * A text search also answers where each page row's words matched.
 */
export type TaskSelection = {
  ids: string[];
  total: number;
  order?: string[];
  matches?: Record<string, TaskMatch>;
};
export type TaskSelectionInput = Pick<
  TaskQueryInput,
  "status" | "text" | "side_effect" | "snapshot" | "since" | "until" | "marker" | "marker_prefix"
> & {
  projectId?: string;
  parentId?: string;
  limit: number;
  skip: number;
};

/**
 * The window's search of earlier work (`TaskProtocol.search`): the typed
 * text as typed (the search trims and folds it), the start of the board's
 * window and how many to answer.
 */
export type ClosedTaskSearchInput = { text: string; recentFrom: number; limit: number };
/** The ids it found, in the search's order, and where each matched; the views are composed from these alone. */
export type ClosedTaskSearch = { ids: string[]; matches: Record<string, TaskMatch> };

const registered = new WeakSet<AppDatabase>();
export function registerTaskSearch(db: AppDatabase): void {
  if (registered.has(db)) return;
  db.function("task_search_fold", { deterministic: true }, (value: string) => foldForSearch(value));
  registered.add(db);
}

const STATUS_ORDER = { active: 0, open: 1, done: 2, dropped: 3 };
type Match = {
  id: string;
  status: keyof typeof STATUS_ORDER;
  priority: number;
  updated_at: number;
  created_at: number;
  seq: number;
};

/**
 * The fewest rows a text search answers while word matches are left: today's
 * matches fill the page up to its limit, and word matches follow until the
 * page holds this many (INF-8383).
 */
export const TASK_SEARCH_MIN_ROWS = 10;

/** The caller's project, parent, status and side-effect filters as SQL over `tasks` aliased `alias`. */
function filterSql(
  input: TaskSelectionInput,
  alias: string,
): { where: string[]; params: (string | number)[] } {
  const statuses =
    input.status === "live"
      ? ["open", "active"]
      : input.status === "closed"
        ? ["done", "dropped"]
        : input.status
          ? [input.status]
          : taskStatusSchema.options;
  // i18n-exempt: SQL, never shown to a person
  const where = [`${alias}status IN (SELECT value FROM json_each(?))`];
  const params: (string | number)[] = [JSON.stringify(statuses)];
  if (input.projectId) {
    // `+` keeps a window on the selection index's time range: left to choose,
    // SQLite takes the project's own index and reads each of its task rows.
    where.push(`${input.since === undefined ? "" : "+"}${alias}project_id = ?`);
    params.push(input.projectId);
  }
  if (input.parentId) {
    where.push(`${alias}parent_id = ?`);
    params.push(input.parentId);
  }
  if (input.side_effect !== undefined) {
    where.push(
      // i18n-exempt: SQL, never shown to a person
      `${alias}id ${input.side_effect ? "IN" : "NOT IN"} (SELECT task_id FROM task_placement_requests WHERE json_type(value_json, '$.side_effect') = 'true')`,
    );
  }
  if (input.since !== undefined) {
    where.push(`${alias}updated_at >= ?`);
    params.push(input.since);
  }
  if (input.until !== undefined) {
    where.push(`${alias}updated_at <= ?`);
    params.push(input.until);
  }
  if (input.marker !== undefined || input.marker_prefix !== undefined) {
    const clause = markerSelectionClause(
      input.marker !== undefined ? { marker: input.marker } : { prefix: input.marker_prefix ?? "" },
      alias,
    );
    where.push(clause.sql);
    params.push(...clause.params);
  }
  return { where, params };
}

/**
 * Seek the requested status partitions and return only matching rows, never
 * full task bodies. With text, the order is a typed key first, then every
 * task whose title or goal holds the folded text, in the list's own order,
 * then the tasks the word index finds (`rankTasks`), so a word search never
 * loses a task the substring finds (docs/task-record.md, "Searching the
 * record by its words").
 */
export function selectTasks(db: AppDatabase, input: TaskSelectionInput): TaskSelection {
  registerTaskSearch(db);
  const { where, params } = filterSql(input, "");
  // Only this read carries the selection index's term: a word search's join
  // offered it could walk every task of a status instead of seeking its finds.
  where.push(everyTask());
  const needle = input.text?.trim();
  if (needle) {
    where.push(
      // i18n-exempt: SQL, never shown to a person
      "(instr(task_search_fold(title), ?) > 0 OR instr(task_search_fold(COALESCE(goal, '')), ?) > 0)",
    );
    params.push(foldForSearch(needle), foldForSearch(needle));
  }
  const matches = prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    `SELECT id, status, priority, updated_at, created_at, seq FROM task_records WHERE ${where.join(" AND ")}`,
  ).all(...params) as Match[];
  // Ordering these compact matches in the reader avoids a SQLite temporary
  // sort of the wide record projection; page, total and kept order share this read.
  // A review window reads newest first, as a person reads back over a week.
  matches.sort(
    input.since !== undefined
      ? (a, b) => b.updated_at - a.updated_at || a.created_at - b.created_at || a.seq - b.seq
      : (a, b) =>
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          a.priority - b.priority ||
          b.updated_at - a.updated_at ||
          a.created_at - b.created_at ||
          a.seq - b.seq,
  );
  if (!needle) {
    const ids = matches.slice(input.skip, input.skip + input.limit).map((row) => row.id);
    return {
      ids,
      total: matches.length,
      ...(input.snapshot && matches.length > ids.length
        ? { order: matches.map((row) => row.id) }
        : {}),
    };
  }
  const filter = filterSql(input, "t.");
  const key = typedKey(db, needle, filter);
  const today = matches.map((row) => row.id).filter((id) => id !== key);
  const first = key ? [key, ...today] : today;
  const ranked = wordTier(db, () => rankTasks(db, needle, filter, new Set(first)), []);
  const order = [...first, ...ranked.map((task) => task.id)];
  const length = Math.min(input.limit, Math.max(TASK_SEARCH_MIN_ROWS, first.length - input.skip));
  const ids = order.slice(input.skip, input.skip + length);
  const rankedById = new Map(ranked.map((task) => [task.id, task]));
  const folded = foldForSearch(needle);
  const found: Record<string, TaskMatch> = {};
  for (const id of ids) {
    const word = rankedById.get(id);
    const match =
      id === key
        ? ({ in: "key" } as const)
        : word
          ? wordTier(db, () => wordMatch(db, word, needle), undefined)
          : substringMatch(db, id, folded);
    if (match) found[id] = match;
  }
  return {
    ids,
    total: order.length,
    matches: found,
    ...(input.snapshot && order.length > ids.length ? { order } : {}),
  };
}

/**
 * The matches of a later page of a kept text search's order: each task's
 * place found again as the first page found it, the typed key, then the
 * title and goal, then its best part.
 */
export function matchTasks(
  db: AppDatabase,
  input: { ids: string[]; text: string },
): Record<string, TaskMatch> {
  registerTaskSearch(db);
  const needle = input.text.trim();
  const found: Record<string, TaskMatch> = {};
  if (!needle || input.ids.length === 0) return found;
  const wanted = {
    // i18n-exempt: SQL, never shown to a person
    where: ["t.id IN (SELECT value FROM json_each(?))"],
    params: [JSON.stringify(input.ids)],
  };
  const key = typedKey(db, needle, wanted);
  const folded = foldForSearch(needle);
  const rest = new Set(input.ids.filter((id) => id !== key));
  if (key) found[key] = { in: "key" };
  const ranked = new Map(
    wordTier(db, () => rankTasks(db, needle, wanted, new Set()), []).map((task) => [task.id, task]),
  );
  for (const id of rest) {
    const word = ranked.get(id);
    const match =
      substringMatch(db, id, folded) ??
      (word ? wordTier(db, () => wordMatch(db, word, needle), undefined) : undefined);
    if (match) found[id] = match;
  }
  return found;
}

type ClosedMatch = {
  id: string;
  key: string | null;
  closed_at: number | null;
  created_at: number;
  seq: number;
};

/** Closed work the board does not list, as SQL over rows aliased `alias`; its one parameter is `recentFrom`. */
function closedSql(alias: string): string {
  // i18n-exempt: SQL, never shown to a person
  return `${alias}status IN ('done', 'dropped')
    AND (${alias}status = 'dropped' OR ${alias}kind <> 'work' OR COALESCE(${alias}closed_at, 0) < ?)`;
}

/**
 * For each found task whose best part is a title holding only some of the
 * words, its best part outside the title: the row draws the title already,
 * so its line says where the rest of the words are.
 */
function besideTitle(
  db: AppDatabase,
  typed: string,
  found: readonly RankedTask[],
  words: number,
): Map<string, RankedTask> {
  const titled = found.filter((task) => task.source === "title").map((task) => task.id);
  if (titled.length === 0) return new Map();
  const within = (parts: string) =>
    rankTasks(
      db,
      typed,
      {
        // i18n-exempt: SQL, never shown to a person
        where: ["t.id IN (SELECT value FROM json_each(?))", parts],
        params: [JSON.stringify(titled)],
      },
      new Set(),
    );
  const whole = new Set(
    // i18n-exempt: SQL, never shown to a person
    within("p.source = 'title'").flatMap((task) => (task.held === words ? [task.id] : [])),
  );
  return new Map(
    // i18n-exempt: SQL, never shown to a person
    within("p.source <> 'title'").flatMap((task) =>
      whole.has(task.id) ? [] : [[task.id, task] as const],
    ),
  );
}

/**
 * Closed work the board does not list - dropped work of any age, any work
 * closed before `recentFrom`, and a question, decision or operation closed
 * within the window - at most `limit`, in `selectTasks`' order: a typed key,
 * then every task whose key, title, short name or goal holds the folded text,
 * newest closed first, then the tasks the word index finds. A person reads the
 * answer whole, with no next page, so tasks holding every word fill it up to
 * the limit, and tasks holding only some of them come only until it has
 * TASK_SEARCH_MIN_ROWS. Only ids and matches leave this read: the record
 * process answers the window's searches with it, off the main thread
 * (docs/task-record.md).
 */
export function selectClosedTasks(db: AppDatabase, input: ClosedTaskSearchInput): ClosedTaskSearch {
  const typed = input.text.trim();
  const needle = foldForSearch(typed);
  if (!needle) return { ids: [], matches: {} };
  registerTaskSearch(db);
  const held = prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    `SELECT id, key, closed_at, created_at, seq FROM task_records
     WHERE ${closedSql("")}
       AND (instr(task_search_fold(COALESCE(key, '')), ?) > 0
         OR instr(task_search_fold(title), ?) > 0
         OR instr(task_search_fold(COALESCE(short_title, '')), ?) > 0
         OR instr(task_search_fold(COALESCE(goal, '')), ?) > 0)`,
  ).all(input.recentFrom, needle, needle, needle, needle) as ClosedMatch[];
  // Sorting the compact matches here keeps SQLite from a temporary sort.
  held.sort(
    (a, b) =>
      (b.closed_at ?? 0) - (a.closed_at ?? 0) || a.created_at - b.created_at || a.seq - b.seq,
  );
  const filter = { where: [closedSql("t.")], params: [input.recentFrom] };
  const key = typedKey(db, typed, filter);
  const today = held.map((row) => row.id).filter((id) => id !== key);
  const first = (key ? [key, ...today] : today).slice(0, input.limit);
  const ranked =
    first.length < input.limit
      ? wordTier(db, () => rankTasks(db, typed, filter, new Set(first)), [])
      : [];
  const words = searchPhrases(typed).length;
  const whole = ranked.filter((task) => task.held === words).length;
  const room = Math.min(input.limit, Math.max(TASK_SEARCH_MIN_ROWS, first.length + whole));
  const added = ranked.slice(0, Math.max(0, room - first.length));
  const matches: Record<string, TaskMatch> = {};
  const keyHolds = new Set(
    held.filter((row) => foldForSearch(row.key ?? "").includes(needle)).map((row) => row.id),
  );
  for (const id of first) {
    const match = keyHolds.has(id)
      ? ({ in: "key" } as const)
      : substringMatch(db, id, needle, true);
    if (match) matches[id] = match;
  }
  const shown = wordTier(
    db,
    () => besideTitle(db, typed, added, words),
    new Map<string, RankedTask>(),
  );
  for (const task of added) {
    const part = shown.get(task.id) ?? task;
    const match = wordTier(db, () => wordMatch(db, part, typed, true), undefined);
    if (match) matches[task.id] = match;
  }
  return { ids: [...first, ...added.map((task) => task.id)], matches };
}
