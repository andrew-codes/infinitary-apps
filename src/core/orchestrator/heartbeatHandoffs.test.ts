import { expect, it } from "vitest";
import { statementsDuring } from "../../../tests/helpers/statementRuns";
import { seedTask } from "../tasks/seedTask";
import { duePage } from "./heartbeatHandoffs";
import { fixture, HOUR, T0 } from "./standingWork.fixture";
import { FIRST_LOOK_MS } from "./standstill";

// The approved Heartbeat plan requires fair rotation even when a high-impact row stays unresolved.
it("serves every due row before repeating one across all three-row arrival orders and page sizes", () => {
  const f = fixture();
  for (const id of ["failed-starts", "batch-family", "review-notice"])
    seedTask(f.tasks, { id, title: id, status: "idle" });
  for (const id of ["a", "b"])
    seedTask(f.tasks, { id, title: id, status: "idle", blockedBy: ["batch-family"] });
  f.at(FIRST_LOOK_MS);
  const rows = f.read().rows;
  rows.find((row) => row.id === "failed-starts")!.asks.add("request");
  expect(rows.map((row) => [row.id, row.behind.length]).sort()).toEqual([
    ["batch-family", 2],
    ["failed-starts", 0],
    ["review-notice", 0],
  ]);
  for (const first of rows)
    for (const second of rows.filter((row) => row !== first)) {
      const third = rows.find((row) => row !== first && row !== second)!;
      for (const cap of [1, 2, 3]) {
        const arrivals = [first, second, third].map((row) => ({
          row,
          last: undefined as number | undefined,
        }));
        const observed = new Set<string>();
        for (let step = 0; observed.size < 3 && step < 3; step++) {
          const now = f.now() + (step + 1) * FIRST_LOOK_MS;
          const remaining = 3 - observed.size;
          const { page, more } = duePage(arrivals, cap);
          expect(page).toHaveLength(cap);
          expect(more).toBe(3 - cap);
          for (const { row } of page.slice(0, Math.min(remaining, cap)))
            expect(observed.has(row.id)).toBe(false);
          for (const served of page) {
            observed.add(served.row.id);
            served.last = now;
          }
        }
        expect(observed.size).toBe(3);
      }
    }
});

// INF-19716: while no row is due, each minute's tick read what every filed task was built on and
// its stop lines, a stall that grew with the backlog.
it("reads nothing filed task by filed task until a beat's text needs it", () => {
  const f = fixture();
  try {
    seedTask(f.tasks, {
      id: "plan",
      title: "Plan the export",
      status: "completed",
      shape: { kind: "research", deliverable: "answer" },
      createdAt: T0,
    });
    f.merge("plan");
    for (let i = 0; i < 12; i++) {
      const id = `filed-${i}`;
      seedTask(f.tasks, {
        id,
        title: `Export step ${i}`,
        status: "queued",
        startPolicy: "on-request",
        createdAt: T0,
      });
      // Every other task builds the plan's answer, so both counts have work to show.
      if (i % 2) f.tasks.updateFields(id, { basis: "plan" }, "firstmate");
    }
    f.at(HOUR);
    // One at a time: the task list reads its own rows' references in one set, however many.
    const lookups = (read: () => unknown) => {
      const sources = statementsDuring(f.db, read)
        .runs.filter((run) => String(run.args[0]).startsWith("filed-"))
        .map((run) => run.source);
      return {
        builtOn: sources.filter((sql) => /FROM task_references WHERE task_id = \?/.test(sql))
          .length,
        stopLines: sources.filter((sql) => /FROM task_events .*task_events_stop_line/.test(sql))
          .length,
      };
    };
    let beat: ReturnType<typeof f.beat> | undefined;
    expect(lookups(() => (beat = f.beat()))).toEqual({ builtOn: 0, stopLines: 0 });
    let text = "";
    expect(lookups(() => (text = beat!.text())).builtOn).toBe(12);
    expect(text).toContain("under_3_days: 6");
    expect(text).toMatch(/saved_plans_not_built:\s+count: 6/);
  } finally {
    f.db.close();
  }
});
