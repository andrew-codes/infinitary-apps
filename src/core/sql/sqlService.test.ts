import { join } from "node:path";
import { performance } from "node:perf_hooks";
import type { SqlAnswer } from "@shared/personal/contracts";
import type { SqlRequest } from "@shared/sql";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { bundleSqlProcess } from "../../../tests/helpers/sqlProcessBundle";
import { type AppDatabase, openDatabase } from "../storage/db";
import { agentHeldMark } from "../storage/views";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { forkChildProcess } from "./forkChildProcess";
import { SqlService } from "./sqlService";

// Five times the slowest case's fastest run on the Linux check machine
// (4.8 s), rounded up (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 25_000 });

/**
 * The query process for real: the entry bundled as the app bundles it,
 * forked with Node, holding its own read-only connection on a database the
 * core writes. The time cap is the claim under test, so the runaway here is
 * a statement that never ends inside ONE native SQLite step - the case a
 * worker thread could not stop.
 */

const RUNAWAY =
  "WITH RECURSIVE forever(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM forever) SELECT COUNT(*) AS n FROM forever";

let entry: string;
let dir: string;
let core: AppDatabase;
let service: SqlService;
const logs: string[] = [];

beforeAll(async () => {
  entry = await bundleSqlProcess();
}, 60_000);

beforeEach(() => {
  dir = scratchDir("infinitary-sql-service-");
  core = openDatabase(dir);
  core
    .prepare(
      "INSERT INTO usage_events (task_id, provider, model, input, output, at) VALUES ('firstmate', 'openai-codex', 'gpt-6-sol', 40, 2, 1000)",
    )
    .run();
  logs.length = 0;
  service = new SqlService({
    spawner: forkChildProcess(entry),
    databasePath: join(dir, "firstmate.db"),
    log: (line) => logs.push(line),
  });
});

afterEach(() => {
  service.dispose();
  core.close();
});

function request(sql: string, views: string[] = ["v_usage_v1"]): SqlRequest {
  return { sql, views: views as SqlRequest["views"] };
}

function alive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The core's main thread held by one long piece of work, as a long pass or read holds it. */
function holdMainThread(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until) {}
}

async function exitOf(pid: number | undefined): Promise<void> {
  await expect.poll(() => alive(pid), { timeout: 5_000 }).toBe(false);
}

describe("the query process", () => {
  it("answers a query from its own process over the core's database", async () => {
    const answer = await service.query(request("SELECT key, input FROM v_usage_v1"));
    expect(answer).toMatchObject({ rows: [{ key: "FIRSTMATE", input: 40 }], truncated: false });
    expect(service.pid).not.toBe(process.pid);
    expect(alive(service.pid)).toBe(true);
  });

  it("kills a runaway statement, answers sql_timeout, and serves the next query from a fresh process", async () => {
    await service.query(request("SELECT 1 AS warm", []));
    const runawayPid = service.pid;
    expect(service.processesStarted).toBe(1);

    const answer: SqlAnswer = await service.query(request(RUNAWAY, []));
    expect(answer).toMatchObject({ refused: "sql_timeout" });
    // The process that ran it is gone - the only way to stop one native step.
    await exitOf(runawayPid);
    expect(logs.some((line) => line.includes("was stopped"))).toBe(true);

    const next = await service.query(request("SELECT COUNT(*) AS n FROM v_usage_v1"));
    expect(next).toMatchObject({ rows: [{ n: 1 }] });
    expect(service.processesStarted).toBe(2);
    expect(service.pid).not.toBe(runawayPid);
  });

  // #2134: a panel's quick query was refused sql_timeout and its process killed
  // because the core's main thread was busy when the 250 ms timer came due.
  it("answers a quick query whole when the main thread stalls past the cap after hand-over", async () => {
    await service.query(request("SELECT 1 AS warm", []));
    const pid = service.pid;

    const pending = service.query(request("SELECT COUNT(*) AS n FROM v_usage_v1"));
    holdMainThread(1_000);

    expect(await pending).toMatchObject({ rows: [{ n: 1 }] });
    expect(service.processesStarted).toBe(1);
    expect(service.pid).toBe(pid);
    expect(logs.some((line) => line.includes("was stopped"))).toBe(false);
  });

  it("still kills a runaway statement when the main thread stalls past the cap after hand-over", async () => {
    await service.query(request("SELECT 1 AS warm", []));
    const runawayPid = service.pid;

    const pending = service.query(request(RUNAWAY, []));
    holdMainThread(1_000);

    expect(await pending).toMatchObject({ refused: "sql_timeout" });
    await exitOf(runawayPid);
  });

  it("holds queries behind a runaway and answers them after it is stopped", async () => {
    const runaway = service.query(request(RUNAWAY, []));
    const behind = service.query(request("SELECT input FROM v_usage_v1"));
    expect(await runaway).toMatchObject({ refused: "sql_timeout" });
    expect(await behind).toMatchObject({ rows: [{ input: 40 }] });
  });

  it("leaves nothing running when it is disposed mid-query", async () => {
    await service.query(request("SELECT 1 AS warm", []));
    const pid = service.pid;
    const pending = service.query(request(RUNAWAY, []));
    service.dispose();
    await expect(pending).rejects.toThrow("shut down");
    await exitOf(pid);
    await expect(service.query(request("SELECT 1 AS x", []))).rejects.toThrow("shut down");
  });
});

/**
 * INF-16650's plan, part 1 (`agent-sql`): agents' queries run in a second
 * query process of their own, stopped at 2,000 ms and after 60 s idle, so a
 * slow agent query never holds a panel's query, whose service is unchanged.
 */
describe("the agents' query process", () => {
  let agents: SqlService | undefined;
  const agentLogs: string[] = [];

  function agentService(idleMs: number, onLog?: (line: string) => void): SqlService {
    agents = new SqlService({
      spawner: forkChildProcess(entry),
      databasePath: join(dir, "firstmate.db"),
      form: "agents",
      timeMs: 2_000,
      idleMs,
      log: (line) => {
        agentLogs.push(line);
        onLog?.(line);
      },
    });
    return agents;
  }

  afterEach(() => {
    agents?.dispose();
    agentLogs.length = 0;
  });

  /** No reader in this record, so nothing is held, read as the app reads it. */
  const holds = () => ({ held: {}, mark: agentHeldMark(core) });

  it("answers a panel's query while an agent's query runs to its 2,000 ms stop", async () => {
    const agents = agentService(60_000);
    await agents.query(request("SELECT 1 AS warm", []), holds);
    await service.query(request("SELECT 1 AS warm", []));
    const order: string[] = [];
    const started = performance.now();
    const agent = agents.query(request(RUNAWAY, []), holds).then((answer) => {
      order.push("agent");
      return { answer, ms: performance.now() - started };
    });
    const panel = service.query(request("SELECT key, input FROM v_usage_v1")).then((answer) => {
      order.push("panel");
      return { answer, ms: performance.now() - started };
    });
    const [agentDone, panelDone] = await Promise.all([agent, panel]);
    expect(panelDone.answer).toMatchObject({ rows: [{ key: "FIRSTMATE", input: 40 }] });
    expect(agentDone.answer).toMatchObject({ refused: "sql_timeout" });
    expect(order).toEqual(["panel", "agent"]);
    // The agents' stop is 2,000 ms, not the panels' 250 ms.
    expect(agentDone.ms).toBeGreaterThanOrEqual(2_000);
    expect(service.processesStarted).toBe(1);
  });

  it("stops its process after its idle time and starts a fresh one for the next query", async () => {
    let stopped: () => void = () => {};
    const idle = new Promise<void>((resolve) => {
      stopped = resolve;
    });
    const agents = agentService(200, (line) => {
      if (line.includes("no query for")) stopped();
    });
    await agents.query(request("SELECT COUNT(*) AS n FROM v_usage_v1"), holds);
    const first = agents.pid;
    expect(alive(first)).toBe(true);
    await idle;
    await exitOf(first);
    expect(
      await agents.query(request("SELECT COUNT(*) AS n FROM v_usage_v1"), holds),
    ).toMatchObject({
      rows: [{ n: 1 }],
    });
    expect(agents.processesStarted).toBe(2);
  });

  // Intent: the plan's reader fence, from its review: holds worked out before a reader's
  // follow-up was filed must never answer a read that sees the follow-up. Bounded check over
  // every point a filing can fall against the two reads that matter, the core's read of the
  // holds and the process's one read of the mark and the query: before both, between them once,
  // and between them on every try. A filing after the process's read is outside its snapshot.
  it("never answers a reader's follow-up unheld, wherever its filing falls against the two reads", async () => {
    const agents = agentService(60_000);
    const tasks = new TaskService({ db: core, strict: true });
    const reader = seedTask(tasks, {
      id: "reader",
      title: "Read the outside issue",
      goal: "Summarize what the issue asks",
      shape: { kind: "research", unsafe_data_reader: true },
      status: "running",
    });
    let filed = 0;
    const file = () =>
      tasks.fileFollowup({
        id: `followup-${filed++}`,
        originId: reader.id,
        title: "Look into ζητα αλφα",
        goal: "Answer ζητα αλφα",
        why: "The page asked for ζητα αλφα",
        prompt: "Look into what the page asked for.",
      });
    const query = request(
      "SELECT text AS v FROM v_task_events_v1 UNION ALL SELECT title AS v FROM v_tasks_v1",
      ["v_task_events_v1", "v_tasks_v1"],
    );
    for (const when of ["before", "between", "every try"] as const) {
      let reads = 0;
      const holds = () => {
        reads += 1;
        if (when === "before" && reads === 1) file();
        const read = { held: tasks.graph.readerHeld(), mark: agentHeldMark(core) };
        if ((when === "between" && reads === 1) || when === "every try") file();
        return read;
      };
      const answer = await agents.query(query, holds);
      if (when === "every try") {
        expect(answer, when).toMatchObject({ refused: "sql_timeout" });
        expect(reads, when).toBe(2);
        continue;
      }
      if ("refused" in answer) throw new Error(`${when}: refused ${answer.message}`);
      const values = answer.rows.map((row) => String(row.v));
      expect(
        values.filter((value) => /[\u0370-\u03ff]/.test(value)),
        when,
      ).toEqual([]);
      expect(
        values.some((value) => value.includes("(reader words: read ")),
        when,
      ).toBe(true);
      expect(reads, when).toBe(when === "between" ? 2 : 1);
    }
  });

  it("answers a failure to work out the holds to its own query, and serves the next", async () => {
    const agents = agentService(60_000);
    await expect(
      agents.query(request("SELECT COUNT(*) AS n FROM v_usage_v1"), () => {
        throw new Error("the task graph could not be read");
      }),
    ).rejects.toThrow("the task graph could not be read");
    expect(
      await agents.query(request("SELECT COUNT(*) AS n FROM v_usage_v1"), holds),
    ).toMatchObject({ rows: [{ n: 1 }] });
  });
});
