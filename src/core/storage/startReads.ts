import type { AppDatabase } from "./db";
import { LATEST_CHOSEN } from "./decisionStore";
import { WOKEN_NAMES } from "./inboxStore";
import { RECORDS_AHEAD } from "./liveTasksAhead";
import { TAGS_CARRIED } from "./projectTagStore";
import { type SqliteValue, sqliteThread } from "./sqliteThread";
import { NEWEST_REPORTS, stopLinesOf } from "./taskEventStore";
import { LINKS_WITH_BLOCKERS, LINKS_WITH_CLOSED_BLOCKERS } from "./taskLinkStore";
import { LIVE_OR_CLOSED_SINCE } from "./taskRecords";

/** How many tasks one ask reads: the thread takes what others ask of it between two. */
const PAGE = 200;

/** The tasks whose links run into these, given as one JSON list, as each relation below takes them. */
// i18n-exempt: SQL, never shown to a person
const LINKED_FROM =
  "SELECT DISTINCT l.from_id AS id FROM json_each(?) a JOIN task_links l ON l.to_id = a.value";
/** The tasks these tasks' links run to. */
// i18n-exempt: SQL, never shown to a person
const LINKED_TO =
  "SELECT DISTINCT l.to_id AS id FROM json_each(?) a JOIN task_links l ON l.from_id = a.value";
/** Every task above these. */
// i18n-exempt: SQL, never shown to a person
const PARENTS = `WITH RECURSIVE above(id) AS (
    SELECT t.parent_id FROM json_each(?) a JOIN tasks t ON t.id = a.value WHERE t.parent_id IS NOT NULL
    UNION
    SELECT t.parent_id FROM above a JOIN tasks t ON t.id = a.id WHERE t.parent_id IS NOT NULL
  )
  SELECT id FROM above`;
/** Every task under these. */
// i18n-exempt: SQL, never shown to a person
const PARTS = `WITH RECURSIVE under(id) AS (
    SELECT t.id FROM json_each(?) a JOIN tasks t ON t.parent_id = a.value
    UNION
    SELECT t.id FROM under u JOIN tasks t ON t.parent_id = u.id
  )
  SELECT id FROM under`;

export type StartReads = {
  /** Settles once the idle sweep's rows are read, or that read failed or was stopped. */
  sweep: Promise<void>;
  /** The same for the rows of the board's first full read, which are read after the sweep's. */
  board: Promise<void>;
  /** Asks for nothing more, and settles once the thread has closed its copy of the record. */
  stop: () => Promise<void>;
};

/**
 * Reads on the database thread what the start's idle sweep and the board's
 * first full read read beside the live tasks (`readLiveTasksAhead`): the
 * links, the closed tasks at their other end, and the closed work the board
 * shows since `boardSince`. Each finds its rows' pages in the system's file
 * cache then, also after the computer restarts, when it holds none of them.
 * Without this, the sweep held the main thread 0.6 s on a record of 1,600
 * live tasks then, and one turn of the board's read 0.5 s (INF-17647).
 */
export function startReadsAhead(db: AppDatabase, boardSince: number): StartReads {
  const thread = sqliteThread();
  // i18n-exempt: SQL, never shown to a person
  const opened = thread.open(db.name, "PRAGMA query_only = ON");
  const read = new Set<string>();
  let stopped = false;

  const idsOf = async (sql: string, params: readonly SqliteValue[]): Promise<string[]> => {
    const record = await opened;
    return stopped ? [] : (await thread.all(record, sql, params)).map((row) => String(row.id));
  };
  const through = async (sql: string, params: readonly SqliteValue[]) => {
    const record = await opened;
    if (!stopped) await thread.through(record, sql, params);
  };
  const eachPage = async (ids: readonly string[], statements: readonly string[]) => {
    for (let at = 0; at < ids.length; at += PAGE) {
      const page = JSON.stringify(ids.slice(at, at + PAGE));
      for (const sql of statements) await through(sql, [page]);
    }
  };
  const records = async (ids: readonly string[]) => {
    const unread = ids.filter((id) => !read.has(id));
    for (const id of unread) read.add(id);
    await eachPage(unread, RECORDS_AHEAD);
  };
  const recordsBeside = async (relation: string, ids: readonly string[]): Promise<string[]> => {
    const beside = await idsOf(relation, [JSON.stringify(ids)]);
    await records(beside);
    return beside;
  };

  const readSweep = async () => {
    // i18n-exempt: SQL, never shown to a person
    const live = await idsOf("SELECT id FROM tasks WHERE status IN ('open', 'active')", []);
    for (const id of live) read.add(id);
    const asked = JSON.stringify(live);
    await through(LINKS_WITH_BLOCKERS, [asked, asked]);
    // What work waits on, the merges of its parts, the questions about it, and the work it is a part of.
    await recordsBeside(PARTS, await recordsBeside(LINKED_FROM, live));
    await recordsBeside(PARENTS, live);
    await eachPage(live, [stopLinesOf(db)]);
    // i18n-exempt: SQL, never shown to a person
    const started = await idsOf("SELECT id FROM tasks WHERE status = 'active'", []);
    await eachPage(started, [NEWEST_REPORTS, LATEST_CHOSEN]);
    // The wakes about an account, which stand under no task's ref.
    await through(WOKEN_NAMES, ["", "", ""]);
  };
  const readBoard = async () => {
    const shown = await idsOf(LIVE_OR_CLOSED_SINCE, [boardSince]);
    await records(shown);
    // i18n-exempt: SQL, never shown to a person
    await eachPage(shown, [
      "SELECT * FROM task_tags WHERE task_id IN (SELECT value FROM json_each(?))",
    ]);
    await through(TAGS_CARRIED, []);
    const asked = JSON.stringify(shown);
    await through(LINKS_WITH_CLOSED_BLOCKERS, [asked, asked]);
    for (const relation of [LINKED_FROM, LINKED_TO, PARENTS]) await recordsBeside(relation, shown);
    await recordsBeside(PARTS, [...read]);
  };

  // A failed read costs only its head start: what was to find the rows read reads them itself.
  const failed = (error: unknown) =>
    console.warn(`[start] could not read the record ahead: ${String(error)}`);
  const sweep = readSweep().catch(failed);
  const board = sweep.then(readBoard).catch(failed);
  const closed = board.then(async () => thread.close(await opened)).catch(() => {});
  return {
    sweep,
    board,
    stop: () => {
      stopped = true;
      return closed;
    },
  };
}
