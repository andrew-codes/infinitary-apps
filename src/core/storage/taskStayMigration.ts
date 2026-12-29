import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";

/**
 * A task's stay on a computer (docs/saved-data-compatibility.md, "A task's
 * stay"): `task_execution.stay` numbers it and `stay_on` names its computer.
 * Every existing row is in its first numbered stay, on the computer it names,
 * so what the home already kept for it reads as that stay's. A task with no
 * row yet starts at 0 and takes 1 at its first start. `TaskExecutionStore`
 * is the only writer; no published view reads either column. Dropping both
 * columns reverses it.
 */
export function addTaskStays(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  const columns = db.prepare("PRAGMA table_info(task_execution)").all() as { name: string }[];
  if (columns.length === 0) return;
  const fresh = !columns.some((column) => column.name === "stay");
  // i18n-exempt: SQL, never shown to a person
  addColumn(db, "task_execution", "stay", "INTEGER NOT NULL DEFAULT 0");
  // i18n-exempt: SQL, never shown to a person
  addColumn(db, "task_execution", "stay_on", "TEXT");
  // i18n-exempt: SQL, never shown to a person
  if (fresh) db.exec("UPDATE task_execution SET stay = 1, stay_on = device_id WHERE stay = 0");
}
