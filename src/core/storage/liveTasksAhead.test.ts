import { afterEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { statementsDuring, watchStatements } from "../../../tests/helpers/statementRuns";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { openDatabase } from "./db";
import { KeptTaskRecords } from "./keptTaskRecords";
import { readLiveTasksAhead } from "./liveTasksAhead";
import { sqliteThread } from "./sqliteThread";
import { recordsOfTasks } from "./taskRecords";

afterEach(() => vi.restoreAllMocks());

// INF-17504: the start's first lists of open and active tasks hold the main
// thread under 50 ms at a time, also when the system's file cache holds none
// of the record's pages. So the main thread waits for no page itself: the
// database thread has read every row those lists ask for.
it("reads the rows of the start's first task lists on the database thread, before them", async () => {
  const db = openDatabase(scratchDir("infinitary-live-tasks-ahead-"));
  try {
    const seeded = new TaskService({ db, strict: true });
    seedTask(seeded, { id: "tides", title: "Plot the tide table", status: "queued" });
    seedTask(seeded, { id: "gauge", title: "Read the harbour gauge", status: "running" });
    seedTask(seeded, { id: "chart", title: "Draw the depth chart", status: "idle" });
    seedTask(seeded, { id: "buoys", title: "Count the buoys", status: "cancelled" });
    const live = ["tides", "gauge", "chart"];

    const through = vi.spyOn(sqliteThread(), "through");
    const onMainThread: string[] = [];
    const restore = watchStatements(db.prepare("SELECT 1"), (run) => onMainThread.push(run.source));
    try {
      await readLiveTasksAhead(db);
    } finally {
      restore();
    }
    expect(onMainThread).toEqual([]);

    const ahead = new Map<string, { ids: string[]; rows: number }>();
    for (const [index, [, sql, params]] of through.mock.calls.entries())
      ahead.set(sql, {
        ids: JSON.parse(String(params?.[0])),
        rows: await through.mock.results[index]?.value,
      });
    expect(ahead.get(recordsOfTasks("task_records"))?.rows).toBe(3);

    // A start lists from an empty kept copy (docs/task-record.md, "The kept copy").
    const started = new TaskService({ db, strict: true });
    KeptTaskRecords.of(db).forgetAll();
    const { result: listed, runs } = statementsDuring(db, () => started.listLive());
    expect(listed.map((task) => task.id).sort()).toEqual([...live].sort());
    const asked = runs
      .map(({ source, args }) => ({
        source,
        ids: live.filter((id) => args.some((arg) => String(arg).includes(id))),
      }))
      .filter(({ ids }) => ids.length > 0);
    expect(asked.length).toBeGreaterThan(0);
    for (const { source, ids } of asked)
      expect(ahead.get(source)?.ids, source).toEqual(expect.arrayContaining(ids));
  } finally {
    db.close();
  }
});
