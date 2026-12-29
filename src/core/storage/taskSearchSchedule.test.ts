import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { openDatabase } from "./db";
import { migration as pluginListing } from "./migration-steps/plugin-listing";
import { MIGRATIONS } from "./migrations";
import { scheduleTaskSearchIndex } from "./taskSearchIndex";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

// The review of INF-16648 set limits on how long the main process's writes may
// wait while the index fills. On a copy of a real record, steps with no rest
// between them passed those limits in 6 of 10 fills and refills.
it("rests after each step as long as the step took, at most the idle wait, so the record's lock is free between steps", async () => {
  const db = freshDatabase();
  const tasks = new TaskService({ db });
  const index = tasks.searchIndex;
  if (!index) throw new Error("the record has no word index");
  seedTask(tasks, { id: "harbour", title: "Chart the harbour", status: "running" });
  index.empty();
  // An ordinary step, a long one, and one a busy computer held for 4 s.
  const lengths = [10, 300, 4_000, 10];
  const steps: { from: number; to: number }[] = [];
  const cancel = scheduleTaskSearchIndex(index, {
    idleMs: 1_000,
    reader: {
      available: true,
      // The fill never moves here, so the index always has more to do.
      indexStep: async () => {
        const from = performance.now();
        await new Promise((resolve) => setTimeout(resolve, lengths[steps.length] ?? 10));
        steps.push({ from, to: performance.now() });
        return true;
      },
    },
  });
  try {
    await vi.advanceTimersByTimeAsync(5_700);
    const rests = steps.slice(1).map((step, at) => step.from - (steps[at]?.to ?? 0));
    expect(rests.slice(0, 3)).toEqual([10, 300, 1_000]);
  } finally {
    cancel();
    db.close();
  }
});

// INF-16648: while this change waited, main took numbers 195 to 197, so a record main opened held
// this step's old number as another step's, and would have kept no word index for good.
it("makes the word index on a record that main's newest step, number 197, already ran on", async () => {
  vi.useRealTimers();
  const dir = scratchDir("task-search-after-main");
  const older = openDatabase(dir, 197);
  expect(MIGRATIONS[197 - 1]).toBe(pluginListing);
  expect(
    older.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'task_search%'").all(),
  ).toEqual([]);
  const before = new TaskService({ db: older });
  seedTask(before, { id: "harbour", title: "Chart the harbour", status: "running" });
  before.turns.recordReport("harbour", { text: "The sandbar moved west.", summary: "Charted" });
  older.close();

  const db = openDatabase(dir);
  try {
    const tasks = new TaskService({ db });
    while (tasks.searchIndex?.step()) {}
    expect(tasks.select({ text: "sandbar", limit: 10, skip: 0 }).ids).toEqual(["harbour"]);
  } finally {
    db.close();
  }
});
