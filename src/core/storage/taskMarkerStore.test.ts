import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { openDatabase } from "./db";
import { migration as addTaskMarkers } from "./migration-steps/task-markers";
import { MIGRATIONS } from "./migrations";

/**
 * The task_markers table (INF-16593's approved plan, part task-markers): one
 * migration adds it to an existing record, one row per task and marker, an
 * index that seeks a marker to its tasks, and nothing left behind when a
 * task's row goes.
 */
describe("the task markers table", () => {
  it("is added to a record saved before it, whose tasks carry no markers until one is set", () => {
    const dir = scratchDir("infinitary-task-markers-migration-");
    const old = openDatabase(dir, MIGRATIONS.indexOf(addTaskMarkers));
    const table = "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'task_markers'";
    expect(old.prepare(table).all()).toEqual([]);
    const before = new TaskService({ db: old, strict: true });
    seedTask(before, { id: "aaaa0001", title: "Count long presses once", status: "queued" });
    expect(before.markersOf("aaaa0001")).toEqual([]);
    old.close();

    const db = openDatabase(dir);
    try {
      const tasks = new TaskService({ db, strict: true });
      expect(tasks.get("aaaa0001")?.title).toBe("Count long presses once");
      expect(tasks.markersOf("aaaa0001")).toEqual([]);
      tasks.replaceMarkers("aaaa0001", ["item:2065"], "crewmate");
      expect(tasks.markersOf("aaaa0001")).toEqual(["item:2065"]);
      expect(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE tbl_name = 'task_markers' AND type = 'index' AND name NOT LIKE 'sqlite_%'",
          )
          .all(),
      ).toEqual([{ name: "task_markers_marker" }]);
    } finally {
      db.close();
    }
  });

  it("keeps one row per task and marker, seeking a marker through its own index", () => {
    const db = freshDatabase();
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, { id: "aaaa0001", title: "Count long presses once", status: "queued" });
    tasks.replaceMarkers("aaaa0001", ["item:2065", "item:2065", "sweep:2026-12"], "crewmate");
    expect(tasks.markersOf("aaaa0001")).toEqual(["item:2065", "sweep:2026-12"]);

    const plan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT task_id FROM task_markers WHERE marker >= ? AND marker < ?",
      )
      .all("item:", "item:\x7f") as { detail: string }[];
    expect(plan.map((row) => row.detail).join("\n")).toContain("task_markers_marker");
  });

  it("drops a task's markers with its row, and every marker with the purge", () => {
    const db = freshDatabase();
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, { id: "aaaa0001", title: "Count long presses once", status: "queued" });
    seedTask(tasks, { id: "bbbb0002", title: "Count every press once", status: "queued" });
    tasks.replaceMarkers("aaaa0001", ["item:2065"], "crewmate");
    tasks.replaceMarkers("bbbb0002", ["item:2066"], "firstmate");

    tasks.archive.discardFailedSpawn("aaaa0001");
    const rows = () => db.prepare("SELECT task_id, marker FROM task_markers").all();
    expect(rows()).toEqual([{ task_id: "bbbb0002", marker: "item:2066" }]);
    tasks.archive.purge();
    expect(rows()).toEqual([]);
  });
});
