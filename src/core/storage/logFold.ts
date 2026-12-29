import { ownInterval, REST_STEP_MS, type Repeat } from "../restClock";
import type { AppDatabase } from "./db";
import {
  FOLDS_REACH_THE_DRIVE,
  type FoldedLog,
  type LogFolding,
  sqliteThread,
} from "./sqliteThread";

/** How long a log is, in frames, before it is folded back: SQLite's own threshold. */
export const LOG_FOLD_FRAMES = 1_000;

/**
 * How long the record's log is, in frames, when a commit on the main thread
 * folds it after all: 64 MB at SQLite's usual 4 KiB page, so a log the
 * thread never catches up with still ends.
 */
export const LOG_LIMIT_FRAMES = 16_000;

/** Folds in a row at most that writes overtook, so writes that never pause leave the thread to its other work. */
export const FOLDS_IN_A_ROW = 6;

/**
 * Has this writer cut the log's file back to `LOG_LIMIT_FRAMES` pages, 64 MB
 * at SQLite's usual page, when it starts over a longer log. SQLite otherwise
 * keeps the file at the longest the log ever was, through a crash and a
 * restart too.
 *
 * Only a runaway log is cut: an ordinary log passes `LOG_FOLD_FRAMES` before
 * its fold, and cutting the file there made the next commits past it grow the
 * file again, which stalled saves on the main thread on a busy disk.
 *
 * A limit, not a truncating checkpoint: SQLite cuts only what follows the
 * first commit of the new log, whose every older frame is already in the
 * database's file, so the cut waits for no reader and for no fold. A
 * truncating checkpoint holds writers off while it folds and waits for every
 * reader, and it empties the log at a moment of its own, which `StandbyLogs`
 * must take for frames lost unread and answer with a new full copy.
 */
export function limitLogFile(db: AppDatabase): void {
  const pageSize = Number(db.pragma("page_size", { simple: true }));
  db.pragma(`journal_size_limit = ${LOG_LIMIT_FRAMES * pageSize}`);
}

/**
 * Has this writer's own folds reach the drive (`FOLDS_REACH_THE_DRIVE`): those it
 * makes at `LOG_LIMIT_FRAMES` and when it closes. It covers the header of a log
 * that starts over too: one full sync inside that log's first commit, 6 ms at
 * the middle on a Mac at rest, and on a busy one 10 at the middle and 59 at most.
 */
export function syncFoldsFully(db: AppDatabase): void {
  db.pragma(FOLDS_REACH_THE_DRIVE);
}

export type LogFoldOptions = {
  /** The clock the looks run on; the app passes the rest clock's. */
  repeat?: Repeat;
  thread?: LogFolding;
  log?: (line: string) => void;
};

/**
 * Folds the record's write-ahead log back into its file on the database
 * thread. SQLite would do it inside the commit that finds the log
 * `LOG_FOLD_FRAMES` long, so about every thousandth page written, one
 * ordinary write of the record copied them all into the file and waited for
 * the disk, on the main thread.
 *
 * - A look that finds new writes asks the thread, which folds only a log of
 *   that same length, so a page written again and again still reaches the
 *   file about once a fold.
 * - SQLite starts a log over at the first write that finds all of it folded,
 *   so a fold that a write overtook is followed at once by another.
 * - SQLite's own fold stays as the limit: at `LOG_LIMIT_FRAMES`, and at its
 *   own threshold again from a fold that fails until one that does not, and
 *   once the looks stop.
 * - While copies are kept on other computers, their stream sets SQLite's
 *   threshold to 0 and has the log folded once it has read every frame
 *   (`StandbyLogs`), so the looks leave such a log alone.
 *
 * One connection folding while another writes needs SQLite 3.51.3 or later:
 * an earlier one can lose the write (https://www.sqlite.org/wal.html, "The
 * WAL-Reset Bug").
 *
 * Returns the stop, which resolves once a fold under way has ended.
 */
export function foldLogOffThread(
  db: AppDatabase,
  options: LogFoldOptions = {},
): () => Promise<void> {
  const thread = options.thread ?? sqliteThread();
  // i18n-exempt: SQL, never shown to a person
  const changes = db.prepare("SELECT total_changes()").pluck();
  const setThreshold = (frames: number) => db.pragma(`wal_autocheckpoint = ${frames}`);
  let stopped = false;
  let failing = false;
  /** The writes there were when a fold was last asked for. */
  let seen: number | undefined;
  let folding: Promise<void> | undefined;

  const ours = () => !stopped && db.open && db.pragma("wal_autocheckpoint", { simple: true }) !== 0;

  const fold = async () => {
    for (let asked = 0; asked < FOLDS_IN_A_ROW && ours(); asked++) {
      const written = changes.get() as number;
      seen = written;
      let left: FoldedLog;
      try {
        left = await thread.foldLog(db.name, LOG_FOLD_FRAMES);
      } catch (error) {
        if (!ours()) return;
        setThreshold(LOG_FOLD_FRAMES);
        // i18n-exempt: a log line, never shown to a person
        if (!failing) options.log?.(`[storage] the record folds its own log back: ${error}`);
        failing = true;
        return;
      }
      if (!ours()) return;
      setThreshold(LOG_LIMIT_FRAMES);
      failing = false;
      const readerHolds = left.folded < left.frames;
      if (left.frames < LOG_FOLD_FRAMES || readerHolds || changes.get() === written) return;
    }
  };
  const look = () => {
    if (folding || !ours() || changes.get() === seen) return;
    folding = fold().finally(() => {
      folding = undefined;
    });
  };
  if (ours()) setThreshold(LOG_LIMIT_FRAMES);
  const stopLooks = (options.repeat ?? ownInterval)(REST_STEP_MS, look);
  look();
  return async () => {
    stopLooks();
    if (ours()) setThreshold(LOG_FOLD_FRAMES);
    stopped = true;
    await folding;
  };
}
