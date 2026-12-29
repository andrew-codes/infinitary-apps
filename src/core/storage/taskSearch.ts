import { foldForSearch } from "@shared/searchText";
import type { TaskMatchPlace } from "@shared/taskMatch";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import { noteTaskSearchDamage } from "./taskSearchFile";
import {
  partWords,
  TASK_SEARCH_SOURCES,
  TASK_SEARCH_WEIGHTS,
  type TaskSearchSource,
} from "./taskSearchParts";
import { rewriteWords, searchPhrases, TASK_SEARCH_TOKENIZER } from "./taskSearchWords";

/**
 * A found task's match on a list row: where the words matched, the reference
 * that place has (a report's event id, a card's id, a captain's message's
 * id), and outside the title a snippet of its words. `marked` says the saved
 * words carried an unsafe data reader's marks; the main process fences the
 * snippet and drops it (docs/agents-reach.md, "An unsafe data reader").
 */
export type TaskMatch = { in: TaskMatchPlace; ref?: string; snippet?: string; marked?: true };

const PLACE: Record<TaskSearchSource, TaskMatchPlace> = {
  title: "title",
  goal: "goal",
  report: "report",
  card: "card",
  closing: "card",
  // i18n-exempt: a match's place, served to a model, which stays English
  answer: "card answer",
  // i18n-exempt: a match's place, served to a model, which stays English
  message: "captain's message",
  // i18n-exempt: a match's place, served to a model, which stays English
  reply: "thread reply",
};

/** A snippet's most characters, its ellipses included. */
export const TASK_MATCH_SNIPPET_CHARS = 200;
/** How much of a snippet comes before the first matched word. */
const SNIPPET_LEAD = 60;
/**
 * The same on a row a person reads, which draws the snippet on one line cut
 * at the row's end: that line must reach the matched word.
 */
const ROW_SNIPPET_LEAD = 16;

/** A word match: the task, its best part and that part's weighted score, and how many words it holds. */
export type RankedTask = {
  id: string;
  key: string;
  createdAt: number;
  held: number;
  score: number;
  source: TaskSearchSource;
  ref: string;
};

/**
 * Tasks holding the search's words, best first: more of the words first,
 * then by the strongest match - the best bm25 score one of their parts gets
 * for one search word, times that part's source weight - then newer first and
 * by key. `filter` is the caller's SQL over `tasks t` with its parameters.
 */
export function rankTasks(
  db: AppDatabase,
  typed: string,
  filter: { where: string[]; params: unknown[] },
  except: ReadonlySet<string>,
): RankedTask[] {
  const phrases = searchPhrases(typed);
  if (phrases.length === 0) return [];
  // i18n-exempt: SQL, never shown to a person
  const weight = `CASE p.source ${TASK_SEARCH_SOURCES.map((source) => `WHEN '${source}' THEN ${TASK_SEARCH_WEIGHTS[source]}`).join(" ")} ELSE 1 END`;
  // FTS5's bm25 is lower for a better match and answers only in the query that
  // matches the table, so a materialized step scores each part first.
  // i18n-exempt: SQL, never shown to a person
  const sql = `WITH matched AS MATERIALIZED (SELECT rowid AS id, bm25(task_search) AS b FROM task_search WHERE task_search MATCH ?)
    SELECT p.task_id AS id, p.source AS source, p.ref AS ref, MAX(-matched.b * ${weight}) AS score,
      t.key AS key, t.created_at AS createdAt
    FROM matched JOIN task_search_parts p ON p.id = matched.id JOIN tasks t ON t.id = p.task_id
    ${filter.where.length ? `WHERE ${filter.where.join(" AND ")}` : ""}
    GROUP BY p.task_id`;
  const found = new Map<string, RankedTask>();
  for (const phrase of phrases) {
    const rows = prepared(db, sql).all(phrase, ...filter.params) as Omit<RankedTask, "held">[];
    for (const row of rows) {
      if (except.has(row.id)) continue;
      const kept = found.get(row.id);
      if (!kept) {
        found.set(row.id, { ...row, held: 1 });
        continue;
      }
      kept.held += 1;
      if (row.score > kept.score)
        Object.assign(kept, { score: row.score, source: row.source, ref: row.ref });
    }
  }
  return [...found.values()].sort(
    (a, b) =>
      b.held - a.held ||
      b.score - a.score ||
      b.createdAt - a.createdAt ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

let lastWordFailure: string | undefined;

/**
 * A read of the word tier, or `fallback` when it fails: the search still
 * answers today's key, title and goal finds. A failure is logged once until
 * a different one comes, and a damaged index file is marked for the next start.
 */
export function wordTier<T>(db: AppDatabase, read: () => T, fallback: T): T {
  try {
    return read();
  } catch (caught) {
    noteTaskSearchDamage(db, caught);
    const line = `[tasks] the word search failed, so it answers title and goal finds alone: ${String(caught)}`;
    if (line !== lastWordFailure) console.warn(line);
    lastWordFailure = line;
    return fallback;
  }
}

/**
 * Runs of spaces as one space and line breaks kept, so the words of two
 * lines, such as two answers, never read as one; a cut longer than the
 * snippet's room ended short. `forRow` cuts it for a person's row: close
 * before the match, and never from an earlier line.
 */
function snippetAround(words: string, at: number, forRow: boolean): string {
  let start = Math.max(0, at - (forRow ? ROW_SNIPPET_LEAD : SNIPPET_LEAD));
  if (forRow) start = Math.max(start, words.lastIndexOf("\n", at - 1) + 1);
  // The word the cut falls in is dropped only where a space ends it before
  // the match: a Chinese or Japanese sentence has none, and a long path may not.
  if (start > 0 && /\S/.test(words[start - 1] ?? ""))
    start += /^\S*\s+/.exec(words.slice(start, at))?.[0].length ?? 0;
  // A cut between a surrogate pair leaves half a character.
  if (/^[\uDC00-\uDFFF]/.test(words.slice(start, start + 1))) start += 1;
  const lead = words.slice(start);
  const room = TASK_MATCH_SNIPPET_CHARS - (start > 0 ? 1 : 0);
  const flat = lead
    .slice(0, room * 4)
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    .trim();
  const body =
    flat.length > room
      ? `${[...flat]
          .slice(0, room - 1)
          .join("")
          .trimEnd()}…`
      : flat;
  const cut = start > 0 ? `…${body}` : body;
  return [...cut].length > TASK_MATCH_SNIPPET_CHARS
    ? [...cut].slice(0, TASK_MATCH_SNIPPET_CHARS).join("")
    : cut;
}

let snippetDb: AppDatabase | undefined;

/**
 * Where in `words` the search's words first match, as FTS5's own tokenizer
 * reads them: the words go through the same rules into a table of a private
 * in-memory database, and `highlight` marks the matches. The index keeps no
 * copy of the words, so its own `snippet()` has none to cut from. The record
 * process opens the record with `query_only`, which refuses even writes to
 * its temporary schema, so the table cannot live on the record's connection.
 * The private database comes from the record connection's own constructor, so
 * this module loads no native binding: helper bundles that reach it through
 * `taskSelection` load none either.
 */
function firstMatch(record: AppDatabase, words: string, typed: string): number {
  const phrases = searchPhrases(typed);
  if (phrases.length === 0) return 0;
  if (!snippetDb) {
    snippetDb = new (record.constructor as new (path: string) => AppDatabase)(":memory:");
    snippetDb.exec(
      // i18n-exempt: SQL, never shown to a person
      `CREATE VIRTUAL TABLE task_search_snippet USING fts5 (words, tokenize = "${TASK_SEARCH_TOKENIZER}")`,
    );
  }
  const db = snippetDb;
  const rewritten = rewriteWords(words, true);
  try {
    // i18n-exempt: SQL, never shown to a person
    prepared(db, "INSERT INTO task_search_snippet (rowid, words) VALUES (1, ?)").run(
      rewritten.text,
    );
    const row = prepared(
      db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT highlight(task_search_snippet, 0, char(1), char(2)) AS marked FROM task_search_snippet WHERE task_search_snippet MATCH ?",
    ).get(phrases.join(" OR ")) as { marked: string } | undefined;
    const at = row?.marked.indexOf("\u0001") ?? -1;
    return at < 0 ? 0 : (rewritten.origin[at] ?? 0);
  } finally {
    // i18n-exempt: SQL, never shown to a person
    prepared(db, "DELETE FROM task_search_snippet").run();
  }
}

/** The match of a task a word search found: its best part, re-read from its row, with a snippet. */
export function wordMatch(
  db: AppDatabase,
  ranked: RankedTask,
  typed: string,
  forRow = false,
): TaskMatch | undefined {
  const part = partWords(db, ranked.source, ranked.ref, ranked.id);
  if (!part) return undefined;
  const ref =
    ranked.source === "report" || ranked.source === "message"
      ? part.ref
      : ranked.source === "title" || ranked.source === "goal"
        ? undefined
        : part.cardId;
  return {
    in: PLACE[ranked.source],
    ...(ref ? { ref } : {}),
    ...(ranked.source === "title"
      ? {}
      : { snippet: snippetAround(part.words, firstMatch(db, part.words, typed), forRow) }),
    ...(part.marked ? { marked: true as const } : {}),
  };
}

/** The match of a task today's title and goal substring found: the title, else its goal around the words. */
export function substringMatch(
  db: AppDatabase,
  taskId: string,
  needle: string,
  forRow = false,
): TaskMatch | undefined {
  const title = partWords(db, "title", taskId, taskId);
  if (title && foldForSearch(title.words).includes(needle))
    return { in: "title", ...(title.marked ? { marked: true as const } : {}) };
  const goal = partWords(db, "goal", taskId, taskId);
  if (!goal) return undefined;
  const at = foldForSearch(goal.words).indexOf(needle);
  if (at < 0) return undefined;
  return {
    in: "goal",
    snippet: snippetAround(goal.words, at, forRow),
    ...(goal.marked ? { marked: true as const } : {}),
  };
}

/** The task a typed key names, when the text is one. */
export function typedKey(
  db: AppDatabase,
  typed: string,
  filter: { where: string[]; params: unknown[] },
): string | undefined {
  const key = typed.trim().toUpperCase();
  if (!/^[A-Z0-9]+-\d+$/.test(key)) return undefined;
  const row = prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    `SELECT t.id FROM tasks t WHERE t.key = ?${filter.where.length ? ` AND ${filter.where.join(" AND ")}` : ""}`,
  ).get(key, ...filter.params) as { id: string } | undefined;
  return row?.id;
}
