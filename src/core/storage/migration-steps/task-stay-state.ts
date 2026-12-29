import { addColumn } from "../addColumn";
import type { AppDatabase } from "../db";
import type { Migration } from "../migration";

/**
 * Where a task's stay stands (docs/saved-data/task-stay-state.md;
 * docs/helper/stay-holder.md): `task_execution.stay_state` is `ending`
 * or `ended`, null while the stay is open, `stay_taker` names what took an ending stay, and
 * `move_ending_json` keeps the task's last move's one ending. Every row
 * already there reads as open with no ending. `TaskExecutionStore` is the
 * only writer; no published view reads them. The partial index holds only
 * the few stays taken now, which a launch looks up by taker. Dropping the
 * index and then the three columns reverses it.
 */
export function addTaskStayStates(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  const columns = db.prepare("PRAGMA table_info(task_execution)").all() as { name: string }[];
  if (columns.length === 0) return;
  // i18n-exempt: SQL, never shown to a person
  addColumn(db, "task_execution", "stay_state", "TEXT");
  // i18n-exempt: SQL, never shown to a person
  addColumn(db, "task_execution", "stay_taker", "TEXT");
  // i18n-exempt: SQL, never shown to a person
  addColumn(db, "task_execution", "move_ending_json", "TEXT");
  // i18n-exempt: SQL, never shown to a person
  db.exec(
    "CREATE INDEX IF NOT EXISTS task_execution_taken ON task_execution (stay_taker) WHERE stay_state = 'ending'",
  );
}

export const migration: Migration = addTaskStayStates;
