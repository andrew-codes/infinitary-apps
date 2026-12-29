import { dirname, join } from "node:path";
import { TASK_SEARCH_FILE, taskSearchFilesIn } from "../paths";
import { removeAll } from "../removeWhole";
import type { AppDatabase } from "./db";
import { TASK_SEARCH_TOKENIZER } from "./taskSearchWords";

/** The shape of the index file's tables: the next start makes a file of any other again. */
const TASK_SEARCH_FILE_VERSION = 1;

/**
 * Attach the index's file to a connection on the record, as `words`, and make
 * its tables when they are missing; a record in memory keeps it in memory. A
 * read-only connection attaches the file as another connection, the `writer` beside it, made it.
 *
 * `task_search_parts` names each FTS5 row's task, source and reference and a
 * digest of its words, for the FTS5 table keeps no copy of them.
 * `task_search_later` holds the parts of a long task its step left for later,
 * and `task_search_fill` the record the rows are of, the fill's place in it
 * (null once every task is in), the last queued change taken in, and the rows
 * written since the index was last emptied beside those it holds.
 */
export function attachTaskSearch(db: AppDatabase, writer?: AppDatabase): void {
  attach(db);
  if (writer) writers.set(db, writer);
  if (!db.readonly) makeTables(db);
}

/** The connection that writes the index beside a read-only one, which cannot mark the damage it meets. */
const writers = new WeakMap<AppDatabase, AppDatabase>();

function attached(db: AppDatabase): boolean {
  return (db.pragma("database_list") as { name: string }[]).some(({ name }) => name === "words");
}

function attach(db: AppDatabase): void {
  if (attached(db)) return;
  const file = db.memory ? ":memory:" : join(dirname(db.name), TASK_SEARCH_FILE);
  // i18n-exempt: SQL, never shown to a person
  db.prepare("ATTACH ? AS words").run(file);
}

const versionOf = (db: AppDatabase) => db.pragma("words.user_version", { simple: true });

/**
 * Whether `caught` says the index's file is damaged, marking it for the next
 * start if so by taking the version off its first page. SQLite finds damage
 * only on the page it reads, so any read or write of the index may be the
 * first to meet it. The file is not deleted then: the main process and the
 * record process both hold it open, and either would go on with a file the
 * other no longer sees.
 */
export function noteTaskSearchDamage(db: AppDatabase, caught: unknown): boolean {
  const code = String((caught as { code?: unknown } | undefined)?.code);
  if (!/^SQLITE_(NOTADB|CORRUPT)/.test(code)) return false;
  try {
    // i18n-exempt: SQL, never shown to a person
    (writers.get(db) ?? db).pragma("words.user_version = 0");
  } catch {
    // A first page damaged too needs no mark: the next start cannot open the file.
  }
  return true;
}

/** Whether the file holds tables of another shape, or was marked as damaged. */
export function taskSearchUnusable(db: AppDatabase): boolean {
  attach(db);
  const holds = (db.pragma("words.page_count", { simple: true }) as number) > 0;
  return holds && versionOf(db) !== TASK_SEARCH_FILE_VERSION;
}

/**
 * Delete the index's file, which holds nothing the record does not. For a
 * start of the main process alone, before the record process opens the file.
 */
export function deleteTaskSearchFile(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  if (attached(db)) db.exec("DETACH words");
  if (db.memory) return;
  // i18n-exempt: a developer log line
  for (const path of taskSearchFilesIn(dirname(db.name)))
    if (!removeAll(path)) throw new Error(`could not delete ${path}`);
}

function makeTables(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  db.pragma("words.journal_mode = WAL");
  if (versionOf(db) === TASK_SEARCH_FILE_VERSION) return;
  db.transaction(() => {
    // i18n-exempt: SQL, never shown to a person
    db.exec(`
      CREATE TABLE words.task_search_parts (
        id INTEGER PRIMARY KEY,
        task_id TEXT NOT NULL,
        source TEXT NOT NULL,
        ref TEXT NOT NULL,
        digest TEXT NOT NULL,
        UNIQUE (source, ref)
      );
      CREATE INDEX words.task_search_parts_task ON task_search_parts (task_id);
      CREATE VIRTUAL TABLE words.task_search USING fts5 (
        words, content = '', contentless_delete = 1, tokenize = "${TASK_SEARCH_TOKENIZER}"
      );
      CREATE TABLE words.task_search_later (
        kind TEXT NOT NULL,
        ref TEXT NOT NULL,
        PRIMARY KEY (kind, ref)
      ) WITHOUT ROWID;
      CREATE TABLE words.task_search_fill (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        generation TEXT NOT NULL,
        after_rowid INTEGER,
        taken INTEGER NOT NULL DEFAULT 0,
        written INTEGER NOT NULL DEFAULT 0,
        live INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO words.task_search_fill (id, generation) VALUES (1, '');
      PRAGMA words.user_version = ${TASK_SEARCH_FILE_VERSION};
    `);
  })();
}
