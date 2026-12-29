import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { unpackedAsarPath } from "../plainFs";
import type { SessionFileLook, SessionFileRead } from "./sessionReader";

/**
 * SQLite databases, and the transcripts they index, on a thread of their
 * own, for disk work the main thread must never wait on: the completion
 * journal (`SessionCompletionStore`), which reads a crewmate's transcript as
 * it grows and commits what it found, the start's read of the live tasks
 * (`readLiveTasksAhead`), and the folding of the record's write-ahead log
 * (`foldLogOffThread`). Each waits for the disk, and on a busy disk those
 * waits held the whole app (the alpha.205 freeze record).
 *
 * - One thread runs every database's work and every read, one ask at a
 *   time, in the order asked, so a write asked before another is kept
 *   before it, and a follower's read and write run in its scan's order.
 * - A write is one transaction: all its statements are kept, or none.
 * - The thread holds nothing a lost thread would need: a database it had
 *   open is gone with it, and its owner opens it again; a read and a fold
 *   open and close their file within the ask.
 * - A database the main thread also has open is safe here only because both
 *   threads load the one SQLite library file: two copies of SQLite in one
 *   process would drop each other's file locks
 *   (https://www.sqlite.org/howtocorrupt.html, section 2.2.1).
 * - An ask keeps its process alive until it is answered, as a pending file
 *   write would, and an idle thread, open databases and all, keeps none
 *   alive: a plain Node process that used it ends on its own once its last
 *   ask is answered, and not before.
 */

export type SqliteValue = string | number | null;

/** One statement and its parameters, in order. */
export type SqliteStatement = readonly [sql: string, ...params: SqliteValue[]];

export type SqliteRow = Record<string, SqliteValue>;

export type SqliteThread = {
  /** Opens the database at `path`, made when it is absent unless it `mustExist`, runs `setup` on it and answers its handle. */
  open(path: string, setup: string, options?: { mustExist?: boolean }): Promise<number>;
  /** Every row one statement answers. */
  all(handle: number, sql: string, params?: readonly SqliteValue[]): Promise<SqliteRow[]>;
  /**
   * Reads every row one statement answers, one at a time, and answers only
   * how many: for a caller that wants the rows' pages in the system's file
   * cache (`readLiveTasksAhead`), not the rows.
   */
  through(handle: number, sql: string, params?: readonly SqliteValue[]): Promise<number>;
  /** The statements, in order, in one transaction. */
  write(handle: number, statements: readonly SqliteStatement[]): Promise<void>;
  close(handle: number): Promise<void>;
  /** A look at a file (`SessionFileLook`), read on the thread. */
  read: SessionFileLook;
};

/** The one ask of the thread for a database another thread writes (`foldLogOffThread`, `StandbyLogs`). */
export type LogFolding = {
  /**
   * Folds a database's write-ahead log back into its file once the log is at
   * least `from` frames long, and answers the log as it then stands. A commit
   * made meanwhile stays in the log, and waits only while the fold flushes
   * the log, the one file both write: 10 to 20 ms for 1,000 frames on a busy
   * Mac, where the whole fold took 50 to 200.
   */
  foldLog(path: string, from: number): Promise<FoldedLog>;
};

/** A write-ahead log's length in frames, and how many of them, from its first, are in the database's file. */
export type FoldedLog = { frames: number; folded: number };

type Ask =
  | { kind: "open"; path: string; setup: string; mustExist: boolean }
  | { kind: "all"; handle: number; sql: string; params: readonly SqliteValue[] }
  | { kind: "through"; handle: number; sql: string; params: readonly SqliteValue[] }
  | { kind: "write"; handle: number; statements: readonly SqliteStatement[] }
  | { kind: "close"; handle: number }
  | { kind: "read"; path: string; from: number; max: number }
  | { kind: "foldLog"; path: string; from: number };

type Answer = { id: number; value?: unknown; error?: string };

/**
 * The setting with which SQLite's own folds on a connection reach the drive
 * itself on a Mac, where its plain sync leaves them in caches a power cut
 * empties. A folded log starts over and is written over, so pages the file then
 * loses are nowhere: a staged power cut left a record 110 pages short, which no
 * longer opened. It lasts as long as its connection, so every one that folds sets
 * it: the writers' (`syncFoldsFully`) and the thread's own.
 */
// i18n-exempt: a database setting, never shown to a person
export const FOLDS_REACH_THE_DRIVE = "checkpoint_fullfsync = ON";

/**
 * The thread, as plain JavaScript it evaluates (`new Worker(..., { eval: true })`),
 * like the copy thread beside it. It loads better-sqlite3 from the path the
 * main thread resolved, since an evaluated thread has no module of its own
 * to resolve from.
 */
const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const Database = require(workerData.sqlite);
const databases = new Map();
let next = 0;
function opened(handle) {
  const database = databases.get(handle);
  if (!database) throw new Error("the database is not open");
  return database;
}
function prepared(database, sql) {
  let statement = database.statements.get(sql);
  if (!statement) {
    statement = database.db.prepare(sql);
    database.statements.set(sql, statement);
  }
  return statement;
}
function answer(ask) {
  switch (ask.kind) {
    case "open": {
      const db = new Database(ask.path, { fileMustExist: ask.mustExist });
      db.exec(ask.setup);
      databases.set(++next, { db, statements: new Map() });
      return next;
    }
    case "all":
      return prepared(opened(ask.handle), ask.sql).all(...ask.params);
    case "through": {
      let rows = 0;
      for (const _row of prepared(opened(ask.handle), ask.sql).iterate(...ask.params)) rows += 1;
      return rows;
    }
    case "write": {
      const database = opened(ask.handle);
      database.db.transaction(() => {
        for (const [sql, ...params] of ask.statements) prepared(database, sql).run(...params);
      })();
      return null;
    }
    case "close": {
      const database = databases.get(ask.handle);
      databases.delete(ask.handle);
      if (database) database.db.close();
      return null;
    }
    case "read": {
      let fd;
      try {
        fd = fs.openSync(ask.path, "r");
      } catch (error) {
        if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return null;
        throw error;
      }
      try {
        // The size and the bytes come from the one file opened, even when
        // another is renamed into its place meanwhile.
        const { ino, size } = fs.fstatSync(fd);
        const bytes = new Uint8Array(Math.max(0, Math.min(ask.max, size - ask.from)));
        let read = 0;
        while (read < bytes.length) {
          const count = fs.readSync(fd, bytes, read, bytes.length - read, ask.from + read);
          if (count === 0) break;
          read += count;
        }
        return { ino, size, bytes: bytes.subarray(0, read) };
      } finally {
        fs.closeSync(fd);
      }
    }
    case "foldLog": {
      const db = new Database(ask.path, { fileMustExist: true });
      try {
        db.pragma(${JSON.stringify(FOLDS_REACH_THE_DRIVE)});
        const checkpoint = (mode) => {
          const [{ log, checkpointed }] = db.pragma("wal_checkpoint(" + mode + ")");
          return { frames: log, folded: checkpointed };
        };
        const now = checkpoint("NOOP");
        return now.frames < ask.from || now.folded === now.frames ? now : checkpoint("PASSIVE");
      } finally {
        db.close();
      }
    }
  }
  throw new Error("no such ask: " + ask.kind);
}
parentPort.on("message", ({ id, ask }) => {
  try {
    const value = answer(ask);
    // A read's bytes move to the main thread rather than being copied.
    parentPort.postMessage({ id, value }, value && value.bytes ? [value.bytes.buffer] : []);
  } catch (error) {
    parentPort.postMessage({ id, error: error && error.message ? error.message : String(error) });
  }
});
`;

/**
 * better-sqlite3's entry on disk. In a packaged app it resolves inside
 * app.asar, which a thread's `require` cannot load a native module from, so
 * the thread takes the unpacked copy the package ships beside it.
 */
export function sqliteEntry(): string {
  const resolved = createRequire(import.meta.url).resolve("better-sqlite3");
  return unpackedAsarPath(resolved) ?? resolved;
}

class SqliteWorker implements SqliteThread, LogFolding {
  private worker: Worker | undefined;
  private id = 0;
  private readonly waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();

  open(path: string, setup: string, { mustExist = false } = {}): Promise<number> {
    return this.ask({ kind: "open", path, setup, mustExist }) as Promise<number>;
  }

  all(handle: number, sql: string, params: readonly SqliteValue[] = []): Promise<SqliteRow[]> {
    return this.ask({ kind: "all", handle, sql, params }) as Promise<SqliteRow[]>;
  }

  through(handle: number, sql: string, params: readonly SqliteValue[] = []): Promise<number> {
    return this.ask({ kind: "through", handle, sql, params }) as Promise<number>;
  }

  async write(handle: number, statements: readonly SqliteStatement[]): Promise<void> {
    await this.ask({ kind: "write", handle, statements });
  }

  async close(handle: number): Promise<void> {
    await this.ask({ kind: "close", handle });
  }

  async read(path: string, from: number, max: number): Promise<SessionFileRead | undefined> {
    const read = (await this.ask({ kind: "read", path, from, max })) as SessionFileRead | null;
    return read ?? undefined;
  }

  foldLog(path: string, from: number): Promise<FoldedLog> {
    return this.ask({ kind: "foldLog", path, from }) as Promise<FoldedLog>;
  }

  private ask(ask: Ask): Promise<unknown> {
    const worker = this.started();
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      if (this.waiting.size === 1) worker.ref();
      worker.postMessage({ id, ask });
    });
  }

  private started(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(THREAD, { eval: true, workerData: { sqlite: sqliteEntry() } });
    worker.on("message", (answer: Answer) => {
      const waiter = this.waiting.get(answer.id);
      if (!waiter) return;
      this.waiting.delete(answer.id);
      if (this.waiting.size === 0) worker.unref();
      if (answer.error !== undefined) waiter.reject(new Error(answer.error));
      else waiter.resolve(answer.value);
    });
    const lost = (why: string) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      const waiting = [...this.waiting.values()];
      this.waiting.clear();
      // The next ask starts another thread, where no database is open yet.
      for (const waiter of waiting) waiter.reject(new Error(why));
    };
    worker.on("error", (error) => lost(error.message));
    // i18n-exempt: a line in the app's own log, read in English like its others
    worker.on("exit", () => lost("the database thread stopped"));
    // After the listeners: adding a worker's first "message" listener refs
    // it again in Node, and an idle thread must keep no process alive.
    worker.unref();
    this.worker = worker;
    return worker;
  }
}

let shared: SqliteWorker | undefined;

/** The process's one database thread, started at its first ask. */
export function sqliteThread(): SqliteThread & LogFolding {
  shared ??= new SqliteWorker();
  return shared;
}
