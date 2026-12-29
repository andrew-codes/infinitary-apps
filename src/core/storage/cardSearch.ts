import type { Card } from "@shared/cards";
import { foldForSearch } from "@shared/searchText";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import { registerTaskSearch } from "./taskSelection";

/** One card the first mate's card search found (`searchCards`). */
export type CardSearchRow = {
  id: string;
  author: Card["author"];
  title: string;
  createdAt: number;
  taskId?: string;
  taskKey?: string;
  taskTitle?: string;
  /** When it closed; absent while it is open. */
  closedAt?: number;
};

/**
 * What one search asks: at most `limit` cards holding every word. `before`
 * is the last row of the page before, so a card that arrives between pages
 * shifts nothing.
 */
export type CardSearchInput = {
  words: readonly string[];
  limit: number;
  before?: { at: number; id: string };
};

/** One read of a search: the cards whose rowid is past `after`, `span` rowids of them. */
export type CardSearchSlice = CardSearchInput & { after: number; span: number };
/** The slice's newest matches, and where the next slice starts, or null after the last card. */
export type CardSearchSliceAnswer = { rows: CardSearchRow[]; next: number | null };
/** Where slices are read: the record process, or the caller's own where the host has none. */
export type CardSliceRead = (
  slice: CardSearchSlice,
) => CardSearchSliceAnswer | Promise<CardSearchSliceAnswer>;

/**
 * How many rowids one slice reads. A title sits in a row beside its card's
 * body, so on a record not yet in the system's cache every card read waits
 * for the disk: 16,670 cards took 3 to 5 seconds, 2,000 of them about half a
 * second. The record process answers one read at a time and gives each a
 * limit (`RECORD_READER_TIMEOUTS.answerMs`), so a whole search in one read
 * would hold back the starts and task searches waiting behind it.
 */
const SLICE_SPAN = 2_000;

/**
 * Cards open or closed whose title or task's title holds every word, newest
 * first, as the first mate's card search reads them. A slice answers its own
 * newest `limit` matches, so the newest `limit` of all the slices are the
 * newest of the whole record.
 */
export async function searchCards(
  read: CardSliceRead,
  input: CardSearchInput,
  span = SLICE_SPAN,
): Promise<CardSearchRow[]> {
  const found: CardSearchRow[] = [];
  let after: number | null = 0;
  while (after !== null) {
    const slice: CardSearchSliceAnswer = await read({ ...input, after, span });
    found.push(...slice.rows);
    after = slice.next;
  }
  return found.sort(newestFirst).slice(0, input.limit);
}

/** The slices' own order. SQLite compares ids by their UTF-8 bytes, which a string comparison here would not. */
function newestFirst(a: CardSearchRow, b: CardSearchRow): number {
  return b.createdAt - a.createdAt || Buffer.compare(Buffer.from(b.id), Buffer.from(a.id));
}

/** Reads one slice of a search. Words compare folded and by substring, as task search does (`foldForSearch`). */
export function selectCardSlice(db: AppDatabase, slice: CardSearchSlice): CardSearchSliceAnswer {
  const folded = slice.words.map((word) => foldForSearch(word)).filter((word) => word.length > 0);
  if (folded.length === 0) return { rows: [], next: null };
  registerTaskSearch(db);
  const { before, after } = slice;
  const through = after + slice.span;
  const rows = prepared(
    db,
    // One statement for any count of words, so it is planned once: a card
    // stays when no word misses both its title and its task's title.
    // i18n-exempt: SQL, never shown
    `SELECT c.id, c.task_id, c.author, c.title, c.created_at, c.resolved_at, t.key AS task_key, t.title AS task_title
     FROM cards AS c LEFT JOIN tasks AS t ON t.id = c.task_id
     WHERE c.rowid > ? AND c.rowid <= ?
     AND NOT EXISTS (
       SELECT 1 FROM json_each(?) AS w
       WHERE instr(task_search_fold(c.title), w.value) = 0
         AND instr(task_search_fold(COALESCE(t.title, '')), w.value) = 0
     )
     AND (? IS NULL OR c.created_at < ? OR (c.created_at = ? AND c.id < ?))
     ORDER BY c.created_at DESC, c.id DESC LIMIT ?`,
  ).all(
    after,
    through,
    JSON.stringify(folded),
    before?.at ?? null,
    before?.at ?? null,
    before?.at ?? null,
    before?.id ?? null,
    slice.limit,
  ) as {
    id: string;
    task_id: string | null;
    author: Card["author"];
    title: string;
    created_at: number;
    resolved_at: number | null;
    task_key: string | null;
    task_title: string | null;
  }[];
  // i18n-exempt: SQL, never shown
  const { last } = prepared(db, "SELECT MAX(rowid) AS last FROM cards").get() as {
    last: number | null;
  };
  return {
    rows: rows.map((row) => ({
      id: row.id,
      author: row.author,
      title: row.title,
      createdAt: row.created_at,
      ...(row.task_id ? { taskId: row.task_id } : {}),
      ...(row.task_key ? { taskKey: row.task_key } : {}),
      ...(row.task_title ? { taskTitle: row.task_title } : {}),
      ...(row.resolved_at !== null ? { closedAt: row.resolved_at } : {}),
    })),
    next: last !== null && through < last ? through : null,
  };
}
