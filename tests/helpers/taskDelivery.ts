import type { AppDatabase } from "../../src/core/storage/db";
import { timelineEventIdentity } from "../../src/core/storage/taskEventStore";
import type { TaskDelivery } from "../../src/core/storage/taskRecords";
import type { TaskService } from "../../src/core/tasks/taskService";
import type { DeliveryObservation, TaskWriter } from "../../src/core/tasks/taskWriter";
import { TIMELINE_CAP } from "../../src/core/tasks/timelineCompaction";

/**
 * Deliberate fixture injection of saved facts, including older mixed records.
 * Product code cannot call this private transactional primitive: it uses
 * the evidence, permission, validation and execution operations instead.
 * Keeping fixture injection explicit avoids granting the product a broad writer.
 *
 * The write takes the database's write lock before it reads (`BEGIN
 * IMMEDIATE`), because a journey may age a fact in a running app's database
 * (`e2e-writer-ok`, docs/e2e-contracts.md "One writer once the app runs").
 * A transaction that reads first and writes second is refused at once, with no
 * busy wait, whenever the app holds the write lock at that moment: an alpha's
 * check-refresh journey failed with "database is locked" that way. Taking the
 * lock first waits out the app's write instead. Inside an open transaction it
 * is a savepoint, as before.
 */
export function seedDelivery(
  tasks: TaskService,
  id: string,
  saved: Partial<TaskDelivery>,
  event?: DeliveryObservation,
): void {
  const { writer } = tasks as unknown as { writer: TaskWriter };
  writer.db.transaction(() => writer.writeDeliveryRecords(id, saved, event)).immediate();
}

/** One crewmate progress line to seed. */
export type ProgressLine = { taskId: string; at: number; text: string };

/** The rows `seedProgressLines` writes: a progress line holds no data and no ref, and stays off the feed. */
const PROGRESS_ROWS = `INSERT INTO task_events
  (id, task_id, at, actor, kind, text, data_json, ref, feed, identity)
  SELECT value ->> 0, value ->> 1, value ->> 2, 'crewmate', 'progress', value ->> 3, NULL, NULL, 0, value ->> 4
  FROM json_each(?)`;

/**
 * A crewmate's progress lines in one write, leaving the rows the one writer
 * leaves when it adds each (`TaskWriter.addEvent`), which
 * `taskDelivery.test.ts` holds it to. A progress line concerns no other task,
 * so its event is its only row, and one statement writes them all: the writer
 * compiles two statements and writes each row twice, which made a seed of a
 * long record's 900,000 lines take six minutes on a slow Linux runner.
 *
 * Lines that would take a timeline past its cap go through the writer one by
 * one, since it folds the timeline there. It leaves out what `noteProgress`
 * does around each line: reading the task's whole record and stamping its
 * update time.
 */
export function seedProgressLines(tasks: TaskService, lines: readonly ProgressLine[]): void {
  const { writer } = tasks as unknown as { writer: TaskWriter };
  writer.write(() => {
    if (foldsATimeline(writer.db, lines)) {
      for (const line of lines)
        writer.addEvent({ ...line, actor: "crewmate", kind: "progress", feed: false });
      return;
    }
    const last = writer.db
      .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'task_events'")
      .pluck()
      .get() as number | undefined;
    const rows = lines.map(({ taskId, at, text }, index) => {
      const id = (last ?? 0) + 1 + index;
      return [id, taskId, at, text, timelineEventIdentity({ id, taskId })];
    });
    writer.db.prepare(PROGRESS_ROWS).run(JSON.stringify(rows));
    for (const { taskId } of lines) writer.touch(taskId);
  })();
}

/** Whether one of these lines would take its task's timeline past the cap. */
function foldsATimeline(db: AppDatabase, lines: readonly ProgressLine[]): boolean {
  const added = new Map<string, number>();
  for (const { taskId } of lines) added.set(taskId, (added.get(taskId) ?? 0) + 1);
  const held = db.prepare("SELECT COUNT(*) FROM task_events WHERE task_id = ?").pluck();
  return [...added].some(([taskId, count]) => (held.get(taskId) as number) + count > TIMELINE_CAP);
}
