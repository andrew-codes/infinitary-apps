import type { AppDatabase } from "@core/storage/db";
import { seedTask } from "@core/tasks/seedTask";
import { TaskService } from "@core/tasks/taskService";
import type { TaskWriter } from "@core/tasks/taskWriter";
import { TIMELINE_CAP } from "@core/tasks/timelineCompaction";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { freshDatabase } from "./database";
import { type ProgressLine, seedProgressLines } from "./taskDelivery";

const NOW = Date.parse("2026-12-28T12:00:00Z");
/** The second id holds characters an event's identity encodes. */
const TASKS = ["history-1", "history/2 é", "history-3"];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Every table's rows once `write` has added its lines to a record of three tasks. */
function recordAfter(write: (tasks: TaskService) => void) {
  const db = freshDatabase();
  try {
    const tasks = new TaskService({ db, now: () => NOW });
    for (const id of TASKS) seedTask(tasks, { id, title: `Task ${id}`, status: "completed" });
    // The newest event goes, so the next id is no longer one past the largest.
    db.prepare("DELETE FROM task_events WHERE id = (SELECT MAX(id) FROM task_events)").run();
    write(tasks);
    return rowsOf(db);
  } finally {
    db.close();
  }
}

/** Every table but `task_search_record`, which holds a random id of the database's own. */
function rowsOf(db: AppDatabase) {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'task_search_record' ORDER BY name",
    )
    .pluck()
    .all() as string[];
  return Object.fromEntries(
    tables.map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
}

const lines = (count: number, taskOf: (index: number) => string): ProgressLine[] =>
  Array.from({ length: count }, (_, index) => ({
    taskId: taskOf(index),
    at: NOW - count + index,
    text: `Checked part ${index} of the "change".`,
  }));

/** The same lines through the one writer, one by one. */
const addEach = (tasks: TaskService, added: readonly ProgressLine[]) => {
  const { writer } = tasks as unknown as { writer: TaskWriter };
  writer.write(() => {
    for (const line of added)
      writer.addEvent({ ...line, actor: "crewmate", kind: "progress", feed: false });
  })();
};

it.each([
  { spread: "over every task", added: lines(60, (index) => TASKS[index % 3] as string) },
  { spread: "past one timeline's cap", added: lines(TIMELINE_CAP + 40, () => "history-3") },
])("seeds progress lines $spread as the writer adds each", ({ added }) => {
  const inTwo = (write: (tasks: TaskService, part: readonly ProgressLine[]) => void) =>
    recordAfter((tasks) => {
      const half = Math.ceil(added.length / 2);
      write(tasks, added.slice(0, half));
      write(tasks, added.slice(half));
    });
  const seeded = inTwo(seedProgressLines);
  expect(seeded).toEqual(inTwo(addEach));
  const kinds = (seeded.task_events as { kind: string }[]).map((event) => event.kind);
  expect(kinds.includes("compacted")).toBe(added.length > TIMELINE_CAP);
});
