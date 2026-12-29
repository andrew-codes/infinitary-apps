import { deliveryForRecord } from "@shared/repos";
import { legacyOwnReceipt } from "./changeProjection";
import { CHANGE_TABLES } from "./changeStore";
import type { AppDatabase } from "./db";
import { TaskStore } from "./taskRecords";

/**
 * The change record's first migration (INF-1868 piece 1; `docs/saved-data-compatibility.md`,
 * "The change record"): the tables, and one change for each open task that
 * carries one, read out of its delivery facts exactly as saved. The facts
 * stay where they were and every reader reads them there; the record is a
 * projection until later pieces key the tools to it.
 */
export function migrateChanges(db: AppDatabase): void {
  db.exec(CHANGE_TABLES);
  const store = new TaskStore(db);
  for (const task of store.list()) store.changes.project(task, [], true);
}

/** A merge may predate the changes table, or belong to work outside a managed project. */
export function migrateStandaloneReceipts(db: AppDatabase): void {
  const store = new TaskStore(db);
  const ids = db
    // i18n-exempt: SQL, never shown to a person
    .prepare(`SELECT t.id FROM tasks t WHERE NOT EXISTS (
    SELECT 1 FROM changes c WHERE c.task_id = t.id AND c.head_branch IS t.branch
  )`)
    .all() as { id: string }[];
  for (const task of store.getMany(ids.map(({ id }) => id))) {
    if (task.delivery?.standaloneReceipt) continue;
    const receipt = legacyOwnReceipt(task);
    if (receipt?.outcome !== "merged") continue;
    store.update(task.id, {
      delivery: {
        ...(task.delivery ?? { mode: deliveryForRecord(task) }),
        standaloneReceipt: { ...receipt, origin: receipt.approved ? "app" : "unknown" },
      },
    });
  }
}
