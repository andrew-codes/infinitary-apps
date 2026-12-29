import { BOARD_RECENT_MS } from "@shared/tasks";
import { expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { watchStatements } from "../../tests/helpers/statementRuns";
import { startCore } from "./index";
import { CrewWatch } from "./orchestrator/crewWatch";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { openDatabase } from "./storage/db";
import { RECORDS_AHEAD } from "./storage/liveTasksAhead";
import { sqliteThread } from "./storage/sqliteThread";
import { recordsOfTasks } from "./storage/taskRecords";
import { seedTask } from "./tasks/seedTask";
import { TaskProtocol } from "./tasks/taskProtocol";
import { TaskService } from "./tasks/taskService";

vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// INF-17504: a start whose record is in no cache waits for its open and
// active tasks' pages on the database thread, so that read must have ended
// before the start first lists those tasks on the main thread.
it("a start has read its live tasks ahead before it first lists them", async () => {
  const home = scratchDir("infinitary-live-tasks-start-");
  const saved = openDatabase(home);
  const tasks = new TaskService({ db: saved, strict: true });
  seedTask(tasks, { id: "gauge", title: "Read the harbour gauge", status: "idle" });
  seedTask(tasks, { id: "tides", title: "Plot the tide table", status: "queued" });
  const order: ("read ahead" | "listed")[] = [];
  const thread = sqliteThread();
  const through = thread.through.bind(thread);
  vi.spyOn(thread, "through").mockImplementation(async (...ask) => {
    const rows = await through(...ask);
    // The start's other reads ahead, for its idle sweep and first board, leave the live tasks' records out.
    const [, sql, params] = ask;
    if (RECORDS_AHEAD.includes(sql) && String(params?.[0]).includes("gauge"))
      order.push("read ahead");
    return rows;
  });
  const restore = watchStatements(saved.prepare("SELECT 1"), ({ source }) => {
    if (source === recordsOfTasks("task_records")) order.push("listed");
  });
  saved.close();
  vi.stubEnv("PI_OFFLINE", "1");
  quotaFixture("infinitary-live-tasks-quota-");
  try {
    const core = await startCore(fakeHost(home, true).host);
    try {
      expect(order).toContain("read ahead");
      expect(order).toContain("listed");
      expect(order.lastIndexOf("read ahead")).toBeLessThan(order.indexOf("listed"));
    } finally {
      await core.dispose();
      await catalogRefreshesSettled();
    }
  } finally {
    restore();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
  }
}, 60_000);

/** The statements that read one task's own rows, which a closed task's are read with too. */
const TASK_ROWS =
  /FROM (task_records|task_references|task_policies|task_execution|task_delivery_evidence|task_permissions)\b/;

// INF-17647: the start's idle sweep and the first board also read closed
// tasks - those live work waits on or was asked about, and the week's with
// what they link to - so each of those must be read on the database thread
// before the main thread first reads it.
it("a start has read the closed tasks its idle sweep and its first board read ahead of them", async () => {
  const home = scratchDir("infinitary-start-reads-");
  const saved = openDatabase(home);
  let at = Date.now() - 2 * BOARD_RECENT_MS;
  const tasks = new TaskService({ db: saved, strict: true, now: () => at });
  const closed = (id: string, options: { kind?: "decision"; parentId?: string } = {}) => {
    tasks.create({ id, title: `Survey ${id}`, prompt: "Survey it", repoId: null, ...options });
    return () => tasks.close(id, { status: "done", reason: "answered", actor: "captain" });
  };
  const closeSurvey = closed("survey");
  closed("soundings", { parentId: "survey" })();
  closeSurvey();
  closed("question", { kind: "decision" })();
  closed("origin")();
  closed("almanac")();
  // The part closed this week, the work it belongs to before.
  const closeRegatta = closed("regatta");
  const closeTides = closed("tides", { parentId: "regatta" });
  const old = at;
  at = Date.now() - 1_000;
  closeTides();
  at = old;
  closeRegatta();
  at = Date.now() - 1_000;
  seedTask(tasks, {
    id: "gauge",
    title: "Read the harbour gauge",
    status: "queued",
    startPolicy: "on-request",
    // It starts once a tag holds the merges of what it waits on, so the sweep reads those.
    shape: { kind: "chore", side_effect: true, side_effect_moment: "tag" },
  });
  tasks.graph.link("survey", "gauge", "blocks", "firstmate");
  tasks.graph.link("question", "gauge", "related", "firstmate");
  tasks.graph.link("tides", "origin", "discovered-from", "firstmate");
  tasks.graph.link("almanac", "tides", "related", "firstmate");
  const closedIds = ["survey", "soundings", "question", "origin", "almanac", "regatta", "tides"];

  const ahead = new Set<string>();
  const thread = sqliteThread();
  const through = thread.through.bind(thread);
  vi.spyOn(thread, "through").mockImplementation(async (handle, sql, params) => {
    const rows = await through(handle, sql, params);
    if (sql === recordsOfTasks("task_records"))
      for (const id of JSON.parse(String(params?.[0]))) ahead.add(id);
    return rows;
  });
  const read: { id: string; by: "sweep" | "board"; ahead: boolean }[] = [];
  let by: "sweep" | "board" | undefined;
  const restore = watchStatements(saved.prepare("SELECT 1"), ({ source, args }) => {
    if (!by || !TASK_ROWS.test(source)) return;
    for (const id of closedIds)
      if (args.some((arg) => String(arg).includes(id))) read.push({ id, by, ahead: ahead.has(id) });
  });
  const during = <T extends object>(owner: T, name: keyof T & string, as: typeof by) => {
    const real = owner[name] as (...args: unknown[]) => Promise<unknown>;
    vi.spyOn(owner, name as never).mockImplementation(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      by = as;
      try {
        return await real.apply(this, args);
      } finally {
        by = undefined;
      }
    } as never);
  };
  during(CrewWatch.prototype, "reconcileIdleInTurns", "sweep");
  during(TaskProtocol.prototype, "boardRead", "board");
  saved.close();
  vi.stubEnv("PI_OFFLINE", "1");
  vi.stubEnv("INFINITARY_QUOTA_FIXTURE_DIR", quotaFixture("infinitary-start-reads-quota-"));
  try {
    const core = await startCore(fakeHost(home, true).host);
    try {
      const board = await core.dispatch("inf:tasks:board", []);
      expect(board.tasks.map((task) => task.id).sort()).toEqual(["gauge", "regatta", "tides"]);
      const readBy = (name: typeof by) =>
        new Set(read.filter((each) => each.by === name).map((each) => each.id));
      expect(readBy("sweep")).toEqual(new Set(["survey", "soundings", "question"]));
      expect(readBy("board")).toEqual(new Set(["origin", "almanac", "regatta", "tides"]));
      expect(read.filter((each) => !each.ahead)).toEqual([]);
    } finally {
      await core.dispose();
      await catalogRefreshesSettled();
    }
  } finally {
    restore();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
}, 60_000);
