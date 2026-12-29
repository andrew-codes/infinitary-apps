import { addColumn } from "../addColumn";
import type { AppDatabase } from "../db";
import type { Migration } from "../migration";

/**
 * The first mate's last declared wait on a heartbeat row, as JSON on that row's look
 * (docs/saved-data/heartbeat-answers.md). Null on every other `inbox_once` row and every look
 * saved before it. `HeartbeatLooks` is the only writer; no published view reads it. Dropping the
 * column reverses it.
 */
export function addHeartbeatAnswers(db: AppDatabase): void {
  addColumn(db, "inbox_once", "answer", "TEXT");
}

export const migration: Migration = addHeartbeatAnswers;
