import { open } from "node:fs/promises";
import type { Statement } from "better-sqlite3";
import type { AppDatabase } from "./db";

/**
 * Puts what the app saved in its databases on the disk, for an answer that
 * says it is saved (docs/architecture.md, "An answer waits for the disk").
 *
 * SQLite answers a commit once the write-ahead log's new pages are with the
 * system, which can keep them in memory for many seconds: a crash of the app
 * loses none of them, and a power cut all of them. Having SQLite sync each
 * commit held the main thread 8 ms a turn on a Mac at rest and 45 ms at the
 * worst hundredth, so the log is synced here in the thread pool, and the
 * answers wait for it. A commit waits too when it begins while a sync writes
 * the log's pages out, though not while the drive's cache empties; the same
 * section has how long saves were held.
 *
 * - One sync of a database runs at a time. An answer waits for the first that
 *   began after its change was committed, and every answer waiting then shares it.
 * - An answer waits for every change committed before it, not only its own:
 *   asked again, a change already made answers from one an earlier ask left.
 * - `handle.sync` empties the drive's own cache on a Mac too (libuv's
 *   `F_FULLFSYNC`), which SQLite's plain sync does not.
 * - SQLite's file locks sit on the database and its `-shm` file, never on the
 *   log, so closing this handle drops none of them
 *   (https://www.sqlite.org/howtocorrupt.html, section 2.2).
 */
export class OnDisk {
  private readonly logs = new WeakMap<AppDatabase, DatabaseLog>();

  /** `databases` names each writer's open connection now; null for one not open. */
  constructor(private readonly databases: () => readonly (AppDatabase | null)[]) {}

  /** Resolves once every change committed before this call is on the disk; rejects when the disk refuses. */
  readonly saved = async (): Promise<void> => {
    await Promise.all(this.databases().map((db) => db && this.logOf(db).saved()));
  };

  private logOf(db: AppDatabase): DatabaseLog {
    let log = this.logs.get(db);
    if (!log) {
      log = new DatabaseLog(db);
      this.logs.set(db, log);
    }
    return log;
  }
}

class DatabaseLog {
  /**
   * The changes on the disk, in the connection's own count. Below any count
   * until the first sync here, which also covers what a crashed run left.
   */
  private onDisk = -1;
  private syncing: Promise<void> | undefined;
  private count: Statement | undefined;

  constructor(private readonly db: AppDatabase) {}

  private changes(): number {
    // i18n-exempt: SQL, never shown to a person
    this.count ??= this.db.prepare("SELECT total_changes()").pluck();
    return this.count.get() as number;
  }

  async saved(): Promise<void> {
    if (this.db.memory || !this.db.open) return;
    const mine = this.changes();
    // Closing the last connection folds the log into the database's file, syncs that and deletes the log.
    while (this.db.open && this.onDisk < mine) {
      this.syncing ??= this.sync().finally(() => {
        this.syncing = undefined;
      });
      await this.syncing;
    }
  }

  private async sync(): Promise<void> {
    const covers = this.changes();
    try {
      const log = await open(`${this.db.name}-wal`, "r+");
      try {
        await log.sync();
      } finally {
        await log.close();
      }
    } catch (error) {
      // A record closed meanwhile has no log left to sync.
      if (this.db.open) throw notOnDisk(error);
    }
    this.onDisk = covers;
  }
}

function notOnDisk(cause: unknown): Error {
  console.warn(`[storage] the disk did not confirm a save: ${String(cause)}`);
  return new Error(
    // i18n-exempt: served to the crew and the first mate in English
    "The disk did not confirm the app's newest saves, so a power cut could undo them. If this call changed something, the change is made: read the record before you make it again.",
    { cause },
  );
}
