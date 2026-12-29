import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

/** Idle tasks whose records a window controlling this home opens, and the one the last is part of. */
const TASKS = [
  { id: "chart-harbour", title: "Chart the harbour", goal: "Chart it before the spring tide." },
  { id: "sound-channel", title: "Sound the channel", goal: "Note the depth at each buoy." },
  { id: "survey-coast", title: "Survey the coast", goal: "Chart the coast from the cape." },
  {
    id: "mark-shoals",
    title: "Mark the shoals",
    goal: "Buoy each shoal.",
    parentId: "survey-coast",
  },
] as const;

/** The reads with arguments a record sends. */
export const asked: HomeRead[] = TASKS.map(({ id }) => ["inf:tasks:detail", [id]]);

export default function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    for (const task of TASKS) seedTask(tasks, { ...task, status: "idle" });
  } finally {
    db.close();
  }
}
