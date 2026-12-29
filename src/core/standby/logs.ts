import type Database from "better-sqlite3";
import type { AppDatabase } from "../storage/db";
import { FOLDS_IN_A_ROW, LOG_FOLD_FRAMES } from "../storage/logFold";
import { type LogFolding, sqliteThread } from "../storage/sqliteThread";
import { pinRead } from "./pinnedCopy";
import { readWal, type WalPlace } from "./wal";

/** A database of the record whose changes cross as pages: its place in the record and its writer here. */
export type PagesDatabase = { path: string; connection: () => AppDatabase | null };

/** What the commits since the last read wrote: each page's latest image, and the database's size in pages after them. */
export type PagesChange = { pageSize: number; dbPages: number; pages: Map<number, Buffer> };

export type StandbyLogsHost = {
  /** A database's file, by its path in the record. */
  abs: (path: string) => string;
  /** Asks for a read of every log soon: a fold has ended. */
  readSoon: () => void;
  log: (line: string) => void;
  /** Folds the logs back: the process's database thread unless a test stands in. */
  thread?: LogFolding;
};

type Log = {
  /** Where the last read stopped; null before the first, and while there is no log. */
  place: WalPlace | null;
  connection: AppDatabase | null;
  /** The connection's own threshold, which it gets back. */
  threshold: number;
  /** Whether the log may begin again: every frame of it was read and is folded. */
  mayRestart: boolean;
  /** Pages read since the last fold began. */
  since: number;
  /** Folds that may still follow the last one, once writes overtook it. */
  foldsLeft: number;
  /** Whether the thread failed the last fold, so the next runs on this one. */
  foldHere: boolean;
  /** While the log is being folded, the read held open at the end the fold may reach. */
  end: Database.Database | null;
};

/**
 * Reads the write-ahead logs of the databases a standby stream sends as
 * pages, and folds them back. SQLite, or the record's own looks
 * (`foldLogOffThread`), would fold a log at any moment and it would begin
 * again at the next write, and frames not yet read would be lost; so the
 * folding is taken over here, and a log is folded only as far as it was
 * read, once `LOG_FOLD_FRAMES` pages gathered.
 *
 * The database thread folds it, so the home's main thread waits for no disk.
 * A read of the database, begun in the turn that read the log to its end and
 * held open until the fold ends, keeps every later frame to be read: SQLite
 * folds no frame past an open read's end, and begins no log again under one.
 */
export class StandbyLogs {
  private readonly logs = new Map<string, Log>();

  constructor(private readonly host: StandbyLogsHost) {}

  /**
   * Reads one database's log from where the last read stopped to its end,
   * and gives `keep` what it found. The place moves on only once `keep` says
   * the pages are kept: a change lost here would leave the copies a gap.
   * Without `keep` it only finds the log's end. Answers false for a log that
   * began again with frames not yet read, which are lost.
   */
  read(db: PagesDatabase, keep: ((change: PagesChange) => boolean) | null): boolean {
    const log = this.taken(db);
    const wal = `${this.host.abs(db.path)}-wal`;
    // How much of it is folded is not known yet, and a fold the record's looks asked for may still be under way: a fold of its own tells, however short the log is.
    if (!log.place) log.foldsLeft = FOLDS_IN_A_ROW;
    const want = keep ? "pages" : "end";
    let reading = readWal(wal, log.place, want);
    if (reading.kind === "restarted") {
      if (keep && !(log.mayRestart && reading.place)) return false;
      log.mayRestart = false;
      reading = readWal(wal, null, want);
    }
    if (reading.kind !== "frames") {
      log.place = null;
      return true;
    }
    const { place, pages, written, dbPages } = reading;
    if (written > 0 && keep && !keep({ pageSize: place.pageSize, dbPages, pages })) return true;
    log.place = place;
    if (written > 0) log.mayRestart = false;
    log.since += written;
    this.foldIfDue(db.path, log);
    return true;
  }

  /** The next read of each log finds its end anew. */
  forgetPlaces(): void {
    for (const log of this.logs.values()) log.place = null;
  }

  /** Every log is folded as it was before its first read here. */
  giveBack(): void {
    for (const log of this.logs.values()) {
      log.end?.close();
      log.end = null;
      try {
        log.connection?.pragma(`wal_autocheckpoint = ${log.threshold}`);
      } catch {
        // A closed writer takes nothing back.
      }
    }
    this.logs.clear();
  }

  /** The log's own state, its folding taken over from whoever has its database open now. */
  private taken(db: PagesDatabase): Log {
    let log = this.logs.get(db.path);
    if (!log) {
      log = {
        place: null,
        connection: null,
        threshold: LOG_FOLD_FRAMES,
        mayRestart: false,
        since: 0,
        foldsLeft: 0,
        foldHere: false,
        end: null,
      };
      this.logs.set(db.path, log);
    }
    const connection = db.connection();
    if (!connection || connection === log.connection) return log;
    try {
      const threshold = Number(connection.pragma("wal_autocheckpoint", { simple: true }));
      connection.pragma("wal_autocheckpoint = 0");
      log.threshold = threshold || LOG_FOLD_FRAMES;
      log.connection = connection;
    } catch {
      // A closed connection writes nothing more.
    }
    return log;
  }

  private foldIfDue(path: string, log: Log): void {
    const { foldsLeft } = log;
    log.foldsLeft = 0;
    if (!log.connection || log.end) return;
    if (log.since >= LOG_FOLD_FRAMES) {
      if (log.foldHere) this.foldHere(path, log, log.connection);
      else this.foldOnThread(path, log, log.connection, FOLDS_IN_A_ROW - 1);
    } else if (log.since > 0 && foldsLeft > 0)
      this.foldOnThread(path, log, log.connection, foldsLeft - 1);
  }

  private foldOnThread(path: string, log: Log, connection: AppDatabase, foldsLeft: number): void {
    const abs = this.host.abs(path);
    let end: Database.Database | undefined;
    try {
      end = pinRead(abs);
      // Asked once the read has begun: a read of a log folded whole holds nothing back, and such a log may begin again at once.
      log.mayRestart = isWhole(connection, "NOOP");
    } catch (error) {
      end?.close();
      this.failed(path, error);
      return;
    }
    log.since = 0;
    if (log.mayRestart) {
      end.close();
      return;
    }
    log.end = end;
    const ended = () => {
      if (log.end !== end) return false;
      log.end = null;
      try {
        // Asked of SQLite, since a thread lost after its fold answers nothing. All of it folded is all of it read: no fold passed the read that ends here.
        log.mayRestart = isWhole(connection, "NOOP");
      } catch (error) {
        this.failed(path, error);
      }
      end.close();
      this.host.readSoon();
      return true;
    };
    (this.host.thread ?? sqliteThread()).foldLog(abs, 0).then(
      () => {
        if (ended()) log.foldsLeft = foldsLeft;
      },
      (error: unknown) => {
        this.failed(path, error);
        if (!ended() || log.mayRestart) return;
        log.foldHere = true;
        log.since = LOG_FOLD_FRAMES;
      },
    );
  }

  /** Folds a log in the turn that read it to its end, so nothing is written between the two. */
  private foldHere(path: string, log: Log, connection: AppDatabase): void {
    try {
      log.mayRestart = isWhole(connection, "PASSIVE");
      log.since = 0;
      log.foldHere = false;
    } catch (error) {
      this.failed(path, error);
    }
  }

  private failed(path: string, error: unknown): void {
    // i18n-exempt: a developer log line.
    this.host.log(`could not fold ${path}'s log back: ${String(error)}`);
  }
}

/** Whether every frame of the log is in the database's file, once this checkpoint ran. */
function isWhole(connection: AppDatabase, mode: "NOOP" | "PASSIVE"): boolean {
  const [now] = connection.pragma(`wal_checkpoint(${mode})`) as {
    log: number;
    checkpointed: number;
  }[];
  return now !== undefined && now.log === now.checkpointed;
}
