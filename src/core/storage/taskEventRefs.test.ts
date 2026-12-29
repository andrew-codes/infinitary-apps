import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { type AppDatabase, openDatabase } from "./db";
import { TaskEventStore } from "./taskEventStore";

// INF-2059 (the captain: "every several seconds it freezes for a few
// seconds"): each lookup of the tasks a message attached to walked every
// task event. Exercise the store's own statements on reopened saved data
// and read SQLite's chosen access path, never the source text.
function statementOf(db: AppDatabase, read: () => unknown): string {
  const prepare = vi.spyOn(db, "prepare");
  try {
    read();
    const sql = prepare.mock.calls.at(-1)?.[0];
    if (typeof sql !== "string") throw new Error("The read prepared no statement.");
    return sql;
  } finally {
    prepare.mockRestore();
  }
}

it("seeks a message's and a card's tasks by kind and ref on saved data opened again", () => {
  const dir = scratchDir("infinitary-task-event-refs-");
  const before = openDatabase(dir);
  const tasks = new TaskService({ db: before, now: () => 1000 });
  seedTask(tasks, { id: "panels", title: "Build personal panels", status: "running" });
  seedTask(tasks, { id: "meter", title: "Fix the meter", status: "running" });
  tasks.capture.openAsk({ id: "m1", text: "build the personal panels" });
  tasks.capture.attachAsk("m1", "panels", "tool:spawn_crewmate");
  tasks.capture.attachAsk("m1", "meter", "tool:steer_crewmate");
  tasks.note("panels", "Started the panels.", { news: false });
  // Saved data from a build without the index.
  before.exec("DROP INDEX IF EXISTS task_events_ref");
  before.close();

  const db = openDatabase(dir);
  try {
    const events = new TaskEventStore(db);
    // The store compiles each of these reads once per database (INF-4464),
    // so each statement is caught on its first read.
    const statements = [
      statementOf(db, () => events.taskIdsWithRef("ask", "m1")),
      statementOf(db, () => events.latestTaskForRef("ask", "m1")),
    ];
    expect(events.taskIdsWithRef("ask", "m1").sort()).toEqual(["meter", "panels"]);
    expect(events.latestTaskForRef("ask", "m1")).toBe("meter");
    const plans = statements.map((sql) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("ask", "m1") as { detail: string }[])
        .map((row) => row.detail)
        .join("; "),
    );
    for (const plan of plans)
      expect(plan).toMatch(/SEARCH task_events USING INDEX task_events_ref \(kind=\? AND ref=\?\)/);
  } finally {
    db.close();
  }
});

// INF-2070: the board names what replaced each dropped row it shows, and
// found a stronger-model move by reading the row's whole timeline. The moves
// are read through the same index, so the read grows with the moves alone.
it("seeks every stronger-model move by kind and ref on saved data opened again", () => {
  const dir = scratchDir("infinitary-task-event-escalations-");
  const before = openDatabase(dir);
  const tasks = new TaskService({ db: before, now: () => 1000 });
  for (const id of ["first", "second", "third"])
    seedTask(tasks, { id, title: `Attempt ${id}`, status: "running" });
  tasks.turns.recordEscalation({
    from: { id: "first", key: "first" },
    to: { id: "second", key: "second" },
    attempt: 1,
    tier: "premium",
  });
  tasks.turns.recordEscalation({
    from: { id: "second", key: "second" },
    to: { id: "third", key: "third" },
    attempt: 2,
    tier: "premium",
  });
  tasks.note("first", "Checked the meter.", { news: false });
  before.exec("DROP INDEX IF EXISTS task_events_ref");
  before.close();

  const db = openDatabase(dir);
  try {
    const events = new TaskEventStore(db);
    expect(events.escalatedTo()).toEqual(
      new Map([
        ["first", "second"],
        ["second", "third"],
      ]),
    );
    const sql = statementOf(db, () => events.escalatedTo());
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("escalated") as { detail: string }[])
      .map((row) => row.detail)
      .join("; ");
    expect(plan).toMatch(/SEARCH task_events USING INDEX task_events_ref \(kind=\? AND ref>\?\)/);
  } finally {
    db.close();
  }
});

// INF-17271: which messages wait on a requested answer is one task's
// question, and it read every message in the record: 6,751 of them for a
// task that has at most 14, up to 8.8 seconds when they were not in memory.
it("seeks the messages waiting on a requested answer by their task alone on saved data opened again", () => {
  const dir = scratchDir("infinitary-task-event-requests-");
  const before = openDatabase(dir);
  const tasks = new TaskService({ db: before, now: () => 1000 });
  seedTask(tasks, { id: "panels", title: "Build personal panels", status: "running" });
  seedTask(tasks, { id: "meter", title: "Fix the meter", status: "running" });
  for (const [id, text, task, request] of [
    ["m1", "when will the panels be ready?", "panels", "ready-by"],
    ["m2", "and which panel comes first?", "panels", "ready-by"],
    ["m3", "do panels work offline?", "panels", "offline"],
    ["m4", "is the meter fixed?", "meter", "ready-by"],
  ] as const) {
    tasks.capture.openAsk({ id, text });
    tasks.capture.tieRequest(id, task, request);
  }
  before.close();

  const db = openDatabase(dir);
  try {
    const events = new TaskEventStore(db);
    const sql = statementOf(db, () => events.requestAsks("panels", "ready-by"));
    expect(events.requestAsks("panels", "ready-by")).toEqual(["m1", "m2"]);
    const plan = (
      db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("panels", "ready-by") as { detail: string }[]
    )
      .map((row) => row.detail)
      .join("; ");
    expect(plan).toMatch(
      /SEARCH events USING INDEX task_events_task_kind_at \(task_id=\? AND kind=\?\)/,
    );
  } finally {
    db.close();
  }
});
