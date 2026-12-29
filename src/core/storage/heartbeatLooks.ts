import type { AppDatabase } from "./db";
import { prepared } from "./statements";

/** What the first mate declared when it let a heartbeat row wait, in its own words. */
export type DeclaredWait = {
  at: number;
  /** The other way it weighed. */
  weighed: string;
  why: string;
  /** When it asked to see the row again, if sooner than its standing time doubles. */
  again?: number;
};

const inspectionKey = (row?: string) =>
  row === undefined ? "heartbeat-inspection" : `heartbeat-inspection:${row}`;

/**
 * When a heartbeat showed each row, and what the first mate declared about it: the looks in the
 * inbox's `inbox_once` table (docs/saved-data/heartbeat-answers.md). Reached as `inbox.looks`.
 */
export class HeartbeatLooks {
  constructor(private readonly db: AppDatabase) {}

  /**
   * A repeatable inspection uses one delivery stamp per cause across restarts, not one row per
   * beat: a heartbeat row's own look, or with `row` a task's look on that row.
   */
  noteInspection(ref: string, at: number, row?: string): void {
    prepared(
      this.db,
      // i18n-exempt: SQL, never displayed
      "INSERT INTO inbox_once (ref, once_key, at) VALUES (?, ?, ?) ON CONFLICT(ref, once_key) DO UPDATE SET at = max(at, excluded.at)",
    ).run(ref, inspectionKey(row), at);
  }

  inspectionAt(ref: string, row?: string): number | undefined {
    const look = prepared(
      this.db,
      // i18n-exempt: SQL reads an inspection timestamp, never displayed
      "SELECT at FROM inbox_once WHERE ref = ? AND once_key = ?",
    ).get(ref, inspectionKey(row)) as { at: number } | undefined;
    return look?.at;
  }

  /** The newest of a task's looks, on whichever rows. */
  lastInspection(ref: string): number | undefined {
    const look = prepared(
      this.db,
      // i18n-exempt: SQL reads an inspection timestamp, never displayed
      "SELECT MAX(at) AS at FROM inbox_once WHERE ref = ? AND substr(once_key, 1, ?) = ?",
    ).get(ref, inspectionKey("").length, inspectionKey("")) as { at: number | null };
    return look.at ?? undefined;
  }

  /** Saves the first mate's declared wait beside the row's look; false when the row was never shown. */
  noteWait(row: string, wait: DeclaredWait): boolean {
    return (
      prepared(
        this.db,
        // i18n-exempt: SQL, never displayed
        "UPDATE inbox_once SET answer = ? WHERE ref = ? AND once_key = ?",
      ).run(JSON.stringify(wait), row, inspectionKey()).changes > 0
    );
  }

  waitOn(row: string): DeclaredWait | undefined {
    const look = prepared(
      this.db,
      // i18n-exempt: SQL, never displayed
      "SELECT answer FROM inbox_once WHERE ref = ? AND once_key = ?",
    ).get(row, inspectionKey()) as { answer: string | null } | undefined;
    return look?.answer ? (JSON.parse(look.answer) as DeclaredWait) : undefined;
  }
}
