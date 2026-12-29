import type { AppDatabase } from "../storage/db";
import type { TaskStore } from "../storage/taskRecords";

/**
 * The rows a by-key read of a task decodes (`toRow`, src/core/tasks/taskQuery.ts):
 * the task's own history, cards and card evidence, the reports its brief
 * names by event id, and, of the tasks beside it, the notes its title and
 * its yeses are traced through.
 */
// i18n-exempt: SQL, never shown to a person
const TASK_ROWS = [
  "SELECT * FROM task_events WHERE task_id = ?",
  "SELECT * FROM cards WHERE task_id = ?",
  "SELECT * FROM card_observations WHERE task_id = ?",
  `SELECT named.* FROM task_events AS briefed,
     json_each(CASE WHEN json_valid(briefed.data_json) THEN briefed.data_json END, '$.reports') AS report
     JOIN task_events AS named ON named.id = json_extract(report.value, '$.event')
   WHERE briefed.task_id = ? AND briefed.kind = 'briefed'`,
];

// i18n-exempt: SQL, never shown to a person
const BESIDE = `SELECT id FROM tasks WHERE parent_id = @id
  UNION SELECT parent_id FROM tasks WHERE id = @id AND parent_id IS NOT NULL
  UNION SELECT to_id FROM task_links WHERE from_id = @id
  UNION SELECT from_id FROM task_links WHERE to_id = @id`;

// i18n-exempt: SQL, never shown to a person
const NOTES_BESIDE = `SELECT * FROM task_events
  WHERE task_id IN (SELECT value FROM json_each(?)) AND kind = 'note'`;

/**
 * Reads what a by-key read of the task will read, so the OS holds those
 * pages before the core reads the same rows. A task no one read for a while
 * is only on disk, and each wait for the disk would hold the main thread.
 * The core reads its rows again itself, so a row missed here costs a wait,
 * never a wrong answer.
 */
export function warmTaskRows(db: AppDatabase, store: TaskStore, taskId: string): void {
  for (const sql of TASK_ROWS) db.prepare(sql).raw().all(taskId);
  const beside = db.prepare(BESIDE).pluck().all({ id: taskId }) as string[];
  store.getMany([taskId, ...beside]);
  db.prepare(NOTES_BESIDE).raw().all(JSON.stringify(beside));
}
