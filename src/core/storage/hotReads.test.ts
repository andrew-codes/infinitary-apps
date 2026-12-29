import Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { mergeApproval } from "../../../tests/helpers/mergeApproval";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { statementsDuring } from "../../../tests/helpers/statementRuns";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { automationRulesOf } from "../automationViews";
import { Scheduler } from "../orchestrator/scheduler";
import { TASK_CLOSED_EVENT, TASK_EVENTS_ID, withTaskEvents } from "../orchestrator/taskEvents";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { setPendingQueryIndexes } from "./indexReadiness";
import { ScheduleStore } from "./scheduleStore";
import { TaskEventStore } from "./taskEventStore";

function seekPlans<T>(db: Database.Database, table: string, read: () => T) {
  const { result, runs } = statementsDuring(db, read);
  return {
    result,
    plans: runs
      .filter(
        ({ source, method }) =>
          (method === "get" || method === "all") &&
          [`FROM ${table} `, `JOIN ${table} `].some((read) => source.includes(read)),
      )
      .map(({ source: sql, args }) =>
        (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map(
          ({ detail }) => detail,
        ),
      ),
  };
}

// INF-8155: the repeated Automation list needs one timestamp, not the rule's run history.
it("reads the last recorded fire without sorting or loading the run bodies", () => {
  const db = freshDatabase();
  try {
    const store = new ScheduleStore(db);
    const now = Date.parse("2026-12-01T12:00:00Z");
    const scheduler = new Scheduler({
      store,
      now: () => now,
      notify: () => {},
      broadcastEvent: () => {},
    });
    const rule = scheduler.create(
      { kind: "every", minutes: 30 },
      "Review new project issues",
      true,
    );
    const noRuns = scheduler.create({ kind: "every", minutes: 30 }, "Summarize open reviews", true);
    const lastRecorded = now + 25_000;
    for (const [plannedAt, firedAt] of [
      [now, now + 30_000],
      [now + 1_000, lastRecorded],
    ] as const) {
      store.recordFire(
        {
          scheduleId: rule.id,
          revision: rule.revision,
          plannedAt,
          firedAt,
          catchUp: false,
          missed: 0,
          prompt: rule.prompt,
        },
        { state: "enabled", nextFire: now + 1_800_000 },
        now,
        () => null,
      );
    }
    const { result, plans } = seekPlans(db, "schedule_runs", () =>
      automationRulesOf({ scheduler }),
    );
    expect(result.map(({ id, lastFired }) => [id, lastFired])).toEqual([
      [rule.id, lastRecorded],
      [noRuns.id, null],
    ]);
    expect(plans).toEqual(
      Array.from({ length: 2 }, () => [
        expect.stringMatching(/^SEARCH schedule_runs USING COVERING INDEX .* \(schedule_id=\?\)$/),
      ]),
    );
  } finally {
    db.close();
  }
});

// INF-11576: the minute tick's waiting runs and a first mate turn's served inbox
// rows must seek their runs, not read every kept run and its prompt.
it("seeks waiting runs and a served inbox row's run through their own indexes", () => {
  const db = freshDatabase();
  try {
    const store = new ScheduleStore(db);
    const now = Date.parse("2026-12-01T12:00:00Z");
    const scheduler = new Scheduler({
      store,
      now: () => now,
      notify: () => {},
      broadcastEvent: () => {},
    });
    const rule = scheduler.create(
      { kind: "every", minutes: 30 },
      "Review new project issues",
      true,
    );
    const fire = (plannedAt: number, inboxId: number): number => {
      let runId = 0;
      store.recordFire(
        {
          scheduleId: rule.id,
          revision: rule.revision,
          plannedAt,
          firedAt: plannedAt + 400,
          catchUp: false,
          missed: 0,
          prompt: rule.prompt,
        },
        { state: "enabled", nextFire: plannedAt + 1_800_000 },
        now,
        (id) => {
          runId = id;
          return inboxId;
        },
      );
      return runId;
    };
    const handled = fire(now - 1_800_000, 41);
    store.settle(handled, { delivery: "handled", at: now - 1_700_000, tasks: [], cards: [] });
    const waiting = fire(now, 42);
    const { result, plans } = seekPlans(db, "schedule_runs", () => [
      store.waiting().map(({ id }) => id),
      store.waiting(rule.id).map(({ id }) => id),
      store.runByInbox(41)?.id,
      store.runByInbox(42)?.id,
      // A served captain message carries no run.
      store.runByInbox(43),
    ]);
    expect(result).toEqual([[waiting], [waiting], handled, waiting, undefined]);
    expect(plans).toEqual([
      ["SCAN schedule_runs USING INDEX schedule_runs_waiting", "USE TEMP B-TREE FOR ORDER BY"],
      ["SEARCH schedule_runs USING INDEX schedule_runs_waiting (schedule_id=?)"],
      ...Array.from({ length: 3 }, () => [
        "SEARCH schedule_runs USING INDEX schedule_runs_inbox (inbox_id=?)",
      ]),
    ]);
  } finally {
    db.close();
  }
});

// INF-8155: idle reconcile must seek stop lines, not walk an on-request task's timeline.
it("checks for a captain stop through only the stop-line index", () => {
  const db = freshDatabase();
  try {
    const at = Date.parse("2026-12-01T12:00:00Z");
    const tasks = new TaskService({ db, now: () => at });
    const events = new TaskEventStore(db);
    const task = seedTask(tasks, {
      id: "release-notes",
      title: "Review the release notes",
      status: "queued",
      startPolicy: "on-request",
    });
    const idleRead = () => [
      tasks.starts.stoppedByCaptain(task),
      tasks.starts.latestStopAt(task.id),
    ];
    const { result, plans } = seekPlans(db, "task_events", idleRead);
    expect(result).toEqual([false, undefined]);
    expect(plans).toEqual(
      Array.from({ length: 2 }, () => [
        "SEARCH task_events USING INDEX task_events_stop_line (task_id=?)",
      ]),
    );
    tasks.starts.declareCaptainStop(task.id, "firstmate");
    tasks.note(task.id, "Reviewed the release draft.", { actor: "crewmate", news: false });
    expect(idleRead()).toEqual([true, at]);
    events.insert({
      taskId: task.id,
      at,
      actor: "firstmate",
      kind: "status",
      text: "The start failed; try again on request.",
      data: { startPolicy: "on-request" },
    });
    expect(idleRead()).toEqual([false, at]);
  } finally {
    db.close();
  }
});

// INF-16413: the idle pass reads every live task's start go each minute, so
// it seeks the go lines alone, never every note and status line of the task.
it("reads a task's start go through only the start-go index", () => {
  const db = freshDatabase();
  try {
    const at = Date.parse("2026-12-01T12:00:00Z");
    const tasks = new TaskService({ db, now: () => at });
    const task = seedTask(tasks, {
      id: "release-notes",
      title: "Review the release notes",
      status: "queued",
      startPolicy: "on-request",
    });
    tasks.note(task.id, "Reviewed the release draft.", { actor: "crewmate", news: false });
    const { result, plans } = seekPlans(db, "task_events", () => tasks.starts.goAt(task.id));
    expect(result).toBeUndefined();
    expect(plans.flat().filter((detail) => detail.includes("task_events"))).toEqual([
      "SEARCH task_events USING INDEX task_events_start_go (task_id=?)",
    ]);
    tasks.starts.recordGo(task.id, "captain", { text: "You started it." }, true);
    expect(tasks.starts.goAt(task.id)).toBe(at);
  } finally {
    db.close();
  }
});

// INF-16759: the hold rules read each changed task's rules, and a presentation
// pass changes every live task in one turn; compiling the read each time added
// about 40 ms to the start's busiest turn on a record the captain's size
// (tests/e2e/main-thread-freeze.spec.ts).
it("reads each task's hold rules again with no statement compiled again", async () => {
  const db = freshDatabase();
  try {
    const at = Date.parse("2026-12-01T12:00:00Z");
    const tasks = new TaskService({ db, now: () => at });
    const held = seedTask(tasks, {
      id: "release-notes",
      title: "Review the release notes",
      status: "idle",
    });
    const run = seedTask(tasks, {
      id: "windows-run",
      title: "Run the alpha on Windows",
      status: "running",
    });
    const scheduler = new Scheduler({
      store: new ScheduleStore(db),
      now: () => at,
      notify: () => {},
      broadcastEvent: () => {},
      events: withTaskEvents(tasks),
    });
    const rule = scheduler.create(
      {
        kind: "event",
        integration: TASK_EVENTS_ID,
        event: TASK_CLOSED_EVENT,
        filter: { task: run.key || run.id },
      },
      "The Windows run of the alpha finished.",
      false,
      undefined,
      undefined,
      { task: held.id },
    );
    await scheduler.settled();
    const read = () =>
      [scheduler.linked(held.id), scheduler.linked(run.id), scheduler.linked()].map((rules) =>
        rules.map(({ id }) => id),
      );
    expect(read()).toEqual([[rule.id], [], [rule.id]]);
    const prepare = vi.spyOn(Database.prototype, "prepare");
    const again = read();
    const compiled = prepare.mock.calls.map(([sql]) => sql);
    prepare.mockRestore();
    expect(compiled).toEqual([]);
    expect(again).toEqual([[rule.id], [], [rule.id]]);
  } finally {
    db.close();
  }
});

// INF-19667: the minute pass looks for approved versions once for each open card, and each look read
// every version of the project: 27 due in one turn held the main thread about 93 ms on a record of
// 13,420 versions. INF-17151's independent review: while the index waits to be built after an
// update, a look must still not search every change once for each commit, 0.6 s for 256 commits in a
// project of 15,000 changes.
it.each([
  {
    when: "by their commits alone",
    waiting: [],
    steps: [
      "SEARCH v USING COVERING INDEX change_versions_head (head=?)",
      expect.stringMatching(/^SEARCH c USING INDEX \S+ \(id=\?\)$/),
    ],
  },
  {
    when: "in one pass over the project's versions while the index waits to be built",
    waiting: ["change_versions_head"],
    steps: [
      "SEARCH c USING INDEX changes_handle (repo_id=?)",
      expect.stringMatching(/^SEARCH v .*\(change_id=\?\)$/),
    ],
  },
])("finds the approved versions under a change $when", ({ waiting, steps }) => {
  const db = freshDatabase();
  try {
    setPendingQueryIndexes(db, waiting);
    const tasks = new TaskService({ db, strict: true });
    seedProject(db, { id: "meter", name: "meter", path: scratchDir("infinitary-approved-under-") });
    const approved = "4f2a9c1d".repeat(5);
    for (const id of ["exports", "totals"])
      seedTask(tasks, {
        id,
        title: `Add the ${id}`,
        status: "idle",
        repoId: "meter",
        branch: `inf/${id}`,
        worktreeDir: scratchDir(`infinitary-approved-${id}-`),
      });
    seedDelivery(tasks, "exports", {
      headSha: approved,
      mergeAuthorization: mergeApproval("meter", [approved]),
    });
    const under = ["9".repeat(40), approved, "a".repeat(40)];
    const { result, plans } = seekPlans(db, "change_versions", () =>
      tasks.graph.approvedAmong({ id: "totals", repoId: "meter" }, under),
    );
    expect(result).toEqual([{ head: approved }]);
    expect(plans.map((plan) => plan.filter((step) => /^(SCAN|SEARCH) [cv] /.test(step)))).toEqual([
      steps,
    ]);
  } finally {
    db.close();
  }
});

// INF-17160: a merge card's redraw also asks for the approved versions a rebase may have replayed
// under the change, on the main thread of a record that keeps thousands of merged tasks.
it("finds the project's approved versions through its live tasks and its last closed ones alone", () => {
  const db = freshDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    seedProject(db, {
      id: "meter",
      name: "meter",
      path: scratchDir("infinitary-approved-beside-"),
    });
    const versions = {
      invoices: "1b7e4d20".repeat(5),
      exports: "4f2a9c1d".repeat(5),
      totals: "c05d83fa".repeat(5),
    };
    const seedApproved = (id: keyof typeof versions, createdAt: number) => {
      seedTask(tasks, {
        id,
        title: `Add the ${id}`,
        status: "idle",
        repoId: "meter",
        branch: `inf/${id}`,
        worktreeDir: scratchDir(`infinitary-approved-${id}-`),
        createdAt,
      });
      seedDelivery(tasks, id, {
        headSha: versions[id],
        mergeAuthorization: mergeApproval("meter", [versions[id]]),
      });
    };
    seedApproved("invoices", 1_000);
    seedApproved("exports", 1_000);
    tasks.close("invoices", { status: "done", reason: "merged", actor: "host" });
    const change = { id: "totals", repoId: "meter", startedAt: null, createdAt: 2_000 };
    seedApproved("totals", change.createdAt);
    const { result, plans } = seekPlans(db, "tasks t CROSS JOIN task_permissions", () => [
      tasks.graph.approvedBeside(change, 256),
      tasks.graph.approvedBeside(change, 1),
      tasks.graph.approvedBeside({ ...change, startedAt: Date.now() + 60_000 }, 256),
    ]);
    expect(result).toEqual([
      [{ head: versions.exports }, { head: versions.invoices }],
      [{ head: versions.exports }],
      [{ head: versions.exports }],
    ]);
    // Each reading asks for the live tasks, then the closed ones, and never walks a whole table.
    expect(plans).toEqual(
      [1, 2, 3].flatMap(() =>
        ["tasks_status (status=?)", "tasks_closed_at (closed_at>?)"].map((index) => [
          `SEARCH t USING INDEX ${index}`,
          expect.stringMatching(/^SEARCH p USING INDEX \S+ \(task_id=\?\)$/),
        ]),
      ),
    );
  } finally {
    db.close();
  }
});
