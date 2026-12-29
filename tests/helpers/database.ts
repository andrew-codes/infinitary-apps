import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { openInMemoryDatabase } from "@core/storage/db";
import { registerViewFunctions } from "@core/storage/views";
import Database from "better-sqlite3";
import { MIGRATED_DATABASE_FILE } from "./migratedDatabaseFile";
import { watchStatements } from "./statementRuns";

let migrated: Buffer | undefined;

// Built while this module loads, so the first file of a run pays for the
// migrations outside every case's time limit, as later files read the image.
// The real openInMemoryDatabase builds it: a test's mock of that calls
// freshDatabase, which the test cannot reach until this module has loaded.
// Only Vitest has the mocker importActual reads. A journey or script loads this
// module outside it, with the run's file name too when a test starts it, and
// its first freshDatabase builds the image instead.
const runFile = process.env[MIGRATED_DATABASE_FILE];
if (runFile && !existsSync(runFile) && "__vitest_mocker__" in globalThis) {
  const { vi } = await import("vitest");
  const real = await vi.importActual<typeof import("@core/storage/db")>("@core/storage/db");
  runImage(real.openInMemoryDatabase);
}

/** The run's migrated image, built and left for the run's other files when none has yet. */
function runImage(open: typeof openInMemoryDatabase): Buffer {
  const file = process.env[MIGRATED_DATABASE_FILE];
  if (file && existsSync(file)) return readFileSync(file);
  const template = open();
  try {
    const image = template.serialize();
    if (file) {
      // Workers may each build the first image at once; the rename keeps a
      // reader from ever opening a half-written one.
      const own = `${file}.${process.pid}`;
      writeFileSync(own, image);
      renameSync(own, file);
    }
    return image;
  } finally {
    template.close();
  }
}

/**
 * The image as migrated at this file's first use, which may be on a faked
 * clock: the scratch project's `created_at` is the only time the migrations
 * write.
 */
function onThisClock(image: Buffer): Buffer {
  const db = new Database(image);
  try {
    db.prepare("UPDATE projects SET created_at = ?").run(Date.now());
    return db.serialize();
  } finally {
    db.close();
  }
}

/**
 * A fresh real SQLite connection for non-migration integration tests. Only the
 * empty migrated image is shared, never a connection or a test's writes.
 * Migration/backfill tests must continue to call openInMemoryDatabase directly.
 * A test that mocks openInMemoryDatabase with this passes the real one as
 * `open`, since the mocked one would call back here for its image.
 */
export function freshDatabase(open = openInMemoryDatabase): Database.Database {
  migrated ??= onThisClock(runImage(open));
  const db = new Database(migrated);
  // SQLite serialization carries schema/data, not connection-local functions.
  // Keep published views readable just as on openInMemoryDatabase's connection.
  registerViewFunctions(db);
  return db;
}

/**
 * Marks a migrated database as saved by a newer version: one migration past
 * the newest this build applied. Refusal tests read the head from the
 * database itself, so adding the next real migration never turns their
 * "future" version into an ordinary one.
 */
export function recordNewerMigration(db: Database.Database): void {
  const { newest } = db.prepare("SELECT MAX(version) AS newest FROM schema_migrations").get() as {
    newest: number;
  };
  db.prepare("INSERT INTO schema_migrations (version) VALUES (?)").run(newest + 1);
}

/** How many rows the reads in `read` took from the database, counted where SQLite hands them over. */
export function rowsRead(db: Database.Database, read: () => void): number {
  let rows = 0;
  // Keep the probe in this already loaded helper. A prepare in a new module
  // makes the statement census parse its source map inside the caller’s JSON counter.
  const restore = watchStatements(db.prepare("SELECT 1"), (run) => {
    rows += run.rows.length;
  });
  try {
    read();
    return rows;
  } finally {
    restore();
  }
}
