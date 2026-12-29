import { join } from "node:path";
import Database from "better-sqlite3";
import type { AppDatabase } from "../../src/core/storage/db";
import { LOG_FOLD_FRAMES, limitLogFile } from "../../src/core/storage/logFold";
import { type FoldedLog, type LogFolding, sqliteThread } from "../../src/core/storage/sqliteThread";
import { scratchDir } from "./scratchDirs";

/**
 * A write-ahead log a test folds at the moment it says (INF-17195): the
 * database, its log and the thread that folds are real, and only when a fold
 * runs and when its answer lands is the test's.
 */

/** The smallest page SQLite allows, so a commit of a thousand pages takes a few milliseconds. */
export const LOG_PAGE = 512;

/** Rows a commit changes, each filling a page: a task's note, a board's worth, and a commit past the threshold alone. */
export const LOG_ROWS = { note: 6, board: 350, bulk: LOG_FOLD_FRAMES + 50 };

/** A WAL database of `LOG_ROWS.bulk` rows, and one commit that writes over the first of them. */
export function loggedDatabase(): {
  db: AppDatabase;
  commit: (kind: keyof typeof LOG_ROWS) => void;
} {
  const db = new Database(join(scratchDir("infinitary-held-log-"), "record.db"));
  db.pragma(`page_size = ${LOG_PAGE}`);
  db.pragma("journal_mode = WAL");
  limitLogFile(db);
  db.pragma("synchronous = NORMAL");
  db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
  const insert = db.prepare("INSERT INTO notes (text) VALUES (?)");
  db.transaction(() => {
    for (let row = 0; row < LOG_ROWS.bulk; row++) insert.run("x".repeat(400));
  })();
  const update = db.prepare("UPDATE notes SET text = ? WHERE id <= ?");
  let commits = 0;
  return {
    db,
    commit: (kind) => {
      commits += 1;
      update.run(`${commits}`.padEnd(400, "y"), LOG_ROWS[kind]);
    },
  };
}

export function logOf(db: AppDatabase): FoldedLog {
  const [now] = db.pragma("wal_checkpoint(NOOP)") as { log: number; checkpointed: number }[];
  return { frames: now?.log ?? -1, folded: now?.checkpointed ?? -1 };
}

export const isWhole = (log: FoldedLog) => log.folded === log.frames;

/** Lets every promise already settled run what waits on it. */
export const promisesRun = () => new Promise<void>((resolve) => setImmediate(resolve));

type Asked = {
  path: string;
  from: number;
  left?: FoldedLog;
  resolve: (left: FoldedLog) => void;
  reject: (error: Error) => void;
};

/** The real thread, folding and answering when the test says, one ask after another. */
export class HeldLogThread implements LogFolding {
  asks = 0;
  private readonly asked: Asked[] = [];

  /** The ask next in line: none, one whose fold has not run, or one whose answer has not landed. */
  get next(): "none" | "asked" | "folded" {
    const [next] = this.asked;
    return next ? (next.left ? "folded" : "asked") : "none";
  }

  foldLog(path: string, from: number): Promise<FoldedLog> {
    this.asks += 1;
    return new Promise((resolve, reject) => {
      this.asked.push({ path, from, resolve, reject });
    });
  }

  async fold(): Promise<void> {
    const [next] = this.asked;
    if (next) next.left = await sqliteThread().foldLog(next.path, next.from);
  }

  /**
   * A fold that `commit` lands in the middle of. SQLite settles how far a
   * fold reaches as it begins, so a read held open from before the commit
   * stops this one at the same frame, and it answers the log as it began.
   */
  async foldCrossedBy(db: AppDatabase, commit: () => void): Promise<void> {
    const [next] = this.asked;
    if (!next) return;
    const began = logOf(db);
    if (began.frames < next.from || isWhole(began)) {
      next.left = began;
      commit();
      return;
    }
    const reader = new Database(db.name, { readonly: true });
    reader.exec("BEGIN");
    reader.prepare("SELECT count(*) FROM sqlite_master").get();
    commit();
    await this.fold();
    reader.close();
    next.left = { frames: began.frames, folded: began.frames };
  }

  async end(how: "answer" | "fail"): Promise<void> {
    const next = this.asked.shift();
    if (how === "answer" && next?.left) next.resolve(next.left);
    else next?.reject(new Error("the database thread stopped"));
    await promisesRun();
  }
}
