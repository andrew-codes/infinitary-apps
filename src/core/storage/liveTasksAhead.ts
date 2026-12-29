import { RECEIPTS_OF_TASKS } from "./changeStore";
import type { AppDatabase } from "./db";
import { sqliteThread } from "./sqliteThread";
import { EVIDENCE_OF_TASKS, PERMISSIONS_OF_TASKS } from "./taskDeliveryStore";
import { EXECUTION_OF_TASKS } from "./taskExecutionStore";
import { POLICIES_OF_TASKS } from "./taskPolicyStore";
import { recordsOfTasks } from "./taskRecords";
import { REFERENCES_OF_TASKS } from "./taskReferenceStore";

/** What a list of tasks reads for its records (`TaskStore.build`), each given the ids as one JSON list. */
export const RECORDS_AHEAD = [
  recordsOfTasks("task_records"),
  REFERENCES_OF_TASKS,
  POLICIES_OF_TASKS,
  EXECUTION_OF_TASKS,
  EVIDENCE_OF_TASKS,
  PERMISSIONS_OF_TASKS,
  RECEIPTS_OF_TASKS,
];

/**
 * Reads every open and active task's rows on the database thread before the
 * start's first lists of them, so those lists find the pages in the system's
 * file cache. On a record of 1,600 live tasks whose pages were in no cache,
 * as after the computer restarts, the lists held the main thread for 0.4 to
 * 0.6 s each (INF-17504). Reading them there in short turns does not bound
 * that: one task's pages took up to 0.3 s on a busy disk.
 */
export async function readLiveTasksAhead(db: AppDatabase): Promise<void> {
  const thread = sqliteThread();
  // i18n-exempt: SQL, never shown to a person
  const handle = await thread.open(db.name, "PRAGMA query_only = ON");
  try {
    // i18n-exempt: SQL, never shown to a person
    const live = await thread.all(handle, "SELECT id FROM tasks WHERE status IN (?, ?)", [
      "open",
      "active",
    ]);
    const ids = JSON.stringify(live.map((row) => row.id));
    for (const sql of RECORDS_AHEAD) await thread.through(handle, sql, [ids]);
  } finally {
    await thread.close(handle);
  }
}
