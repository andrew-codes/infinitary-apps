import { sep } from "node:path";
import type Database from "better-sqlite3";
import { PERSONAL_WORKSPACE_NAME } from "../paths";
import { type SqliteStatement, sqliteThread } from "../storage/sqliteThread";
import { pathsOf } from "./due";
import { type Froms, foreignDataFolder, movedJson, pathRulesOf } from "./pathRules";
import { readMoveRecord } from "./record";

function columns(db: Database.Database, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${JSON.stringify(table)})`).all() as {
    name: string;
  }[];
  return new Set(rows.map((row) => row.name));
}

/**
 * The statements that rewrite one whole-path column: a value that is the
 * older folder or lies inside it, by `fromSep`, the separator of the computer
 * that wrote it. The rest of the path takes this computer's separator.
 */
function rewrites(db: Database.Database, froms: Froms, to: string, fromSep: string) {
  return (table: string, column: string, where = "1"): SqliteStatement[] => {
    if (!columns(db, table).has(column)) return [];
    const sql = `UPDATE ${table} SET ${column} = ? || replace(substr(${column}, length(?) + 1), ?, ?)
       WHERE (${where}) AND (${column} = ? OR substr(${column}, 1, length(?)) = ?)`;
    return froms.map((from) => {
      const prefix = `${from}${fromSep}`;
      return [sql, to, from, fromSep, sep, from, prefix, prefix];
    });
  };
}

function runAll(db: Database.Database, statements: readonly SqliteStatement[]): void {
  for (const [sql, ...params] of statements) db.prepare(sql).run(...params);
}

/**
 * A task's project folder and working copy name this Mac, so a folder move
 * rewrites both for every row. Its conversation file names the computer that
 * holds the conversation: this Mac's when `device_id` is null, and the other
 * computer's otherwise, which stays as it is (INF-416 piece C, finding R8).
 */
function taskFolderRewrites(
  db: Database.Database,
  froms: Froms,
  to: string,
  fromSep: string = sep,
): SqliteStatement[] {
  const rewrite = rewrites(db, froms, to, fromSep);
  // The resume token is on the task's execution row (INF-1296 piece 3), or
  // on the task row of a database from before it.
  const running = columns(db, "task_execution").has("session_file") ? "task_execution" : "tasks";
  const here = columns(db, running).has("device_id") ? "device_id IS NULL" : "1";
  return [
    ...rewrite("tasks", "repo_dir"),
    ...rewrite("tasks", "worktree_dir"),
    ...rewrite(running, "session_file", here),
  ];
}

/**
 * The whole-path columns of the main database (docs/saved-data-compatibility.md,
 * "The one-time move"): a project's folder, a task's project and working
 * copy and a Pi crewmate's session file. A task held on another computer
 * keeps its conversation file, which names that computer's file. Its project
 * folder and working copy name this Mac's, so they are rewritten with every
 * other task's (`taskFolderRewrites`). A home that already moved is repaired
 * the next time it opens (`repairMovedTaskFolders`).
 */
export function rewriteRecordPaths(
  db: Database.Database,
  froms: Froms,
  to: string,
  fromSep: string = sep,
): void {
  const rewrite = rewrites(db, froms, to, fromSep);
  runAll(db, [
    ...rewrite("repos", "path"),
    ...taskFolderRewrites(db, froms, to, fromSep),
    // i18n-exempt: SQL
    ...(columns(db, "plugins").has("source") ? rewrite("plugins", "spec", "source = 'path'") : []),
  ]);
  // Settings hold JSON: the Firstmate's own session file is one.
  // i18n-exempt: SQL
  const settings = db.prepare("SELECT key, value FROM settings").all() as {
    key: string;
    value: string;
  }[];
  // i18n-exempt: SQL
  const write = db.prepare("UPDATE settings SET value = ? WHERE key = ?");
  for (const row of settings) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      continue;
    }
    const moved = JSON.stringify(movedJson(parsed, froms, to, fromSep));
    if (moved !== JSON.stringify(parsed)) write.run(moved, row.key);
  }
}

/** The settings row naming the move whose repair is done, by the time in that move's record. */
const REPAIRED_MOVE = "folder-move-repaired";

/**
 * A home that already moved still names the older folder on a task held
 * elsewhere: that move skipped the row. These statements apply the same
 * rewrite from the move's record. There are none for a folder the person kept
 * or a move that has not committed.
 *
 * The repair reads every task's row, so each move is repaired once: the last
 * statement marks it, in the same transaction. The mark is in the database,
 * not in the move's record, so it stays with the rows it speaks for, and
 * older builds, which refuse a record with a field they do not know, still
 * read the record.
 */
function movedTaskFolderRepair(userDataDir: string, db: Database.Database): SqliteStatement[] {
  const record = readMoveRecord(userDataDir);
  if (record?.state !== "done" && record?.state !== "committed") return [];
  // i18n-exempt: SQL
  const repaired = db.prepare("SELECT value FROM settings WHERE key = ?").pluck();
  const mark = JSON.stringify(record.at);
  if (repaired.get(REPAIRED_MOVE) === mark) return [];
  return [
    ...taskFolderRewrites(db, pathsOf(record.from), record.to),
    [
      // i18n-exempt: SQL
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      REPAIRED_MOVE,
      mark,
    ],
  ];
}

/** Makes the repair (`movedTaskFolderRepair`) on the calling thread. */
export function repairMovedTaskFolders(userDataDir: string, db: Database.Database): void {
  const repair = movedTaskFolderRepair(userDataDir, db);
  if (repair.length > 0) db.transaction(() => runAll(db, repair))();
}

/**
 * Makes the repair on the database thread, for a start: with the record in no
 * cache, reading every task's row held the main thread for about 2 s
 * (INF-17565). Nothing may read a task's folders until it answers. A thread
 * that fails keeps none of it, and the repair is then made here.
 */
export async function repairMovedTaskFoldersOffThread(
  userDataDir: string,
  db: Database.Database,
): Promise<void> {
  const repair = movedTaskFolderRepair(userDataDir, db);
  if (repair.length === 0) return;
  const thread = sqliteThread();
  try {
    const handle = await thread.open(db.name, "");
    try {
      await thread.write(handle, repair);
    } finally {
      await thread.close(handle);
    }
  } catch (error) {
    // i18n-exempt: a log line, never shown to a person
    console.warn(`[start] the moved folders' repair runs on the main thread: ${String(error)}`);
    repairMovedTaskFolders(userDataDir, db);
  }
}

/**
 * A home that moved here from another kind of computer, before the arrive
 * read the old home's paths with that home's rules (#1550), still names the
 * old data folder: its personal workspace, its tasks' working copies and its
 * settings. The next open makes the rewrite the arrive makes now. Projects
 * that landed in a folder named after their whole old path keep it: their
 * records already name that folder. Idempotent: once rewritten, the personal
 * workspace names this computer's form.
 */
export function repairForeignHomePaths(userDataDir: string, db: Database.Database): void {
  if (!columns(db, "repos").has("path")) return;
  // i18n-exempt: SQL
  const personal = db
    .prepare("SELECT path FROM repos WHERE name = ?")
    .get(PERSONAL_WORKSPACE_NAME) as { path: string } | undefined;
  if (!personal) return;
  const from = foreignDataFolder(personal.path);
  if (!from) return;
  const fromSep = pathRulesOf(personal.path).sep;
  db.transaction(() => rewriteRecordPaths(db, [from], userDataDir, fromSep))();
}
