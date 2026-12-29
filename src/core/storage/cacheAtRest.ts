import { ownInterval, type Repeat } from "../restClock";
import type { AppDatabase } from "./db";

/** How often the record is looked at for new writes, in milliseconds. */
export const CACHE_REST_CHECK_MS = 30_000;

/** Looks in a row that must see no new write before the cache goes back. */
export const CACHE_REST_QUIET_CHECKS = 2;

export type CacheAtRestOptions = {
  checkMs?: number;
  quietChecks?: number;
  /** Frees the connection's unused cache pages; SQLite's `shrink_memory` by default. */
  giveBack?: () => void;
  log?: (line: string) => void;
  /** The clock the looks run on; the app passes the rest clock's. */
  repeat?: Repeat;
};

/**
 * Gives the record connection's page cache back once the record has gone
 * quiet, and leaves it alone while work runs.
 *
 * `openCheckedDatabase` asks for a 128 MiB cache so housekeeping and board
 * reads keep their pages hot while work runs. SQLite never returns those
 * pages by itself, so without this look a long-used home keeps the whole
 * cache filled at rest.
 * `shrink_memory` frees only the pages, not the setting: the next reads
 * refill from the system's file cache and may grow it back to 128 MiB.
 *
 * Writes are the sign of work: every task turn, card and housekeeping pass
 * writes through this one connection (the app's sole writer), and
 * `total_changes()` counts them for this connection alone. Reads by
 * themselves are not counted, so a window reading the board at rest refills
 * only the pages it reads, and the cache is given back once per quiet
 * stretch, never again until a new write has come and gone.
 *
 * Returns the stop for core disposal.
 */
export function giveCacheBackAtRest(db: AppDatabase, options: CacheAtRestOptions = {}): () => void {
  const checkMs = options.checkMs ?? CACHE_REST_CHECK_MS;
  const quietChecks = options.quietChecks ?? CACHE_REST_QUIET_CHECKS;
  const giveBack = options.giveBack ?? (() => db.pragma("shrink_memory"));
  // i18n-exempt: SQL, never shown to a person
  const changes = db.prepare("SELECT total_changes()").pluck();
  let seen = changes.get() as number;
  let quiet = 0;
  // The pages the open and the start read count as a stretch of their own,
  // so a start followed by no write at all still gives them back.
  let givenBack = false;
  const repeat = options.repeat ?? ownInterval;
  const stop = repeat(checkMs, () => {
    if (!db.open) {
      stop();
      return;
    }
    // A transaction still open is work in the middle of happening.
    if (db.inTransaction) return;
    const now = changes.get() as number;
    if (now !== seen) {
      seen = now;
      quiet = 0;
      givenBack = false;
      return;
    }
    quiet += 1;
    if (givenBack || quiet < quietChecks) return;
    try {
      giveBack();
    } catch (error) {
      // better-sqlite3 refuses a pragma while another statement is still
      // walking its rows: that read is under way, so the next look tries
      // again. Anything else is a real fault.
      if (error instanceof TypeError && /busy executing a query/.test(error.message)) return;
      throw error;
    }
    givenBack = true;
    // i18n-exempt: a log line, never shown to a person
    options.log?.(
      `[storage] gave the record's page cache back after ${Math.round((quiet * checkMs) / 1000)} s without writes`,
    );
  });
  return stop;
}
