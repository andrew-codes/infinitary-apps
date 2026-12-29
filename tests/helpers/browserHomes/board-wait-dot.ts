import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";

/** What the board-wait-dot test's story reads back: each task's title. */
type Input = { origin: string; asked: string; filed: string };

/**
 * Two programs held in Backlog by the origin, each with one part: one the
 * captain asked for, and one a crewmate filed while working on the origin,
 * whose wait the board styles apart. A program's finished parts lead its wait:
 * Backlog's own name says the status, so no status word does.
 */
export default function seed(userDataDir: string, { origin, asked, filed }: Input): void {
  const db = openDatabase(userDataDir);
  const shape = { kind: "research" as const, program: { script: "return null;", bound: 1 } };
  try {
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, { id: "origin", title: origin, status: "queued" });
    seedTask(tasks, {
      id: "asked",
      title: asked,
      status: "queued",
      startPolicy: "on-request",
      shape,
    });
    tasks.fileFollowup({
      id: "filed",
      originId: "origin",
      title: filed,
      goal: filed,
      why: "The export stops when the disk fills up.",
      prompt: "",
      shape,
    });
    for (const id of ["asked", "filed"]) {
      seedTask(tasks, {
        id: `${id}-part`,
        title: `Read the notes for ${id}`,
        parentId: id,
        status: "queued",
        startPolicy: "on-request",
      });
      tasks.graph.link("origin", id, "blocks", "firstmate");
    }
  } finally {
    db.close();
  }
}
