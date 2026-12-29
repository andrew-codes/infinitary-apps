import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";

/**
 * The runbook a rule comes with (docs/automation.md, "Rules a runbook
 * brings"): the id it serves under and, for a rule its folder brings, the
 * rule file's key; null on every other rule. The Heartbeat runbook's rule
 * was known by its reserved id alone before this, so that one row is marked
 * brought by the Heartbeat runbook as its `heartbeat` key, keeping its id,
 * runs, state and place. `ScheduleStore` is the only writer; no published
 * view reads the table. Dropping the two columns reverses it.
 */
export function addRunbookRuleColumns(db: AppDatabase): void {
  addColumn(db, "schedules", "runbook_id", "TEXT");
  addColumn(db, "schedules", "runbook_key", "TEXT");
  db.prepare(
    // i18n-exempt: SQL, never shown to a person
    "UPDATE schedules SET runbook_id = 'heartbeat', runbook_key = 'heartbeat' WHERE id = 'heartbeat' AND runbook_id IS NULL",
  ).run();
}
