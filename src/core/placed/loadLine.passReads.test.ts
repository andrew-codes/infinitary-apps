import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-16412: with a hundred or more heavy runs waiting and every waiting run's
// claim held, a pass of the line reads each task's facts a fixed number of
// times, never once per held claim or per run. Each read is a task-record read
// on the home, and reading once per held claim held the core's main thread for
// tens of milliseconds a pass (INF-16226's alpha.241 stalls).
// INF-17248: the list of tasks moving off the computer is read once a pass, not
// once per waiting task, which held the thread for up to 618 ms on alpha.255
// when every held claim asked again together.

/** The Mac mini's line on 2026-12-22: 139 waiting runs of 85 tasks, by how many runs each task had waiting. */
const TASKS_BY_RUNS = [
  { runs: 1, tasks: 47 },
  { runs: 2, tasks: 24 },
  { runs: 3, tasks: 12 },
  { runs: 4, tasks: 2 },
];
const MIB = 1024 ** 2;
/** That line's most common declarations, in processors and MiB. */
const DECLARATIONS = [
  { cpu: 2, memoryBytes: 2048 * MIB },
  { cpu: 2, memoryBytes: 3072 * MIB },
  { cpu: 2, memoryBytes: 15360 * MIB },
  { cpu: 2, memoryBytes: 6144 * MIB },
  { cpu: 4, memoryBytes: 4096 * MIB },
];
/** A reading of that Mac mini while its line was blocked: 14 processors, 64 GiB, about 0.9 GB free. */
const reading: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 2.4 / 14 },
  memory: {
    totalBytes: 64 * 1024 ** 3,
    freeBytes: 512 * MIB,
    availableBytes: 900 * MIB,
    memoryPressure: "normal",
  },
};
const STARTED = "Tue Dec 22 00:12:40 2026";
const wall = Date.parse("2026-12-22T01:04:11-08:00");

const lines: { line: LoadLine; wrappers: AbortController }[] = [];
afterEach(() => {
  for (const { line, wrappers } of lines.splice(0)) {
    // The wrappers stop asking first, so no held claim asks a closed line again.
    wrappers.abort();
    line.dispose();
  }
});

/** Each run's group as the Mac lists it: its wrapper (the caller) under a crewmate shell, and the leader under the wrapper. */
function groupRows(pid: number, residentKib: number): string {
  return `  ${pid - 1}  4210  4210 0:00.02  2800 ${STARTED}
${pid}  ${pid - 1}  ${pid} 0:00.03  ${residentKib} ${STARTED}
`;
}

type Reads = {
  priority: Map<string, number>;
  overridden: Map<string, number>;
};
const count = (reads: Map<string, number>, taskId: string) =>
  reads.set(taskId, (reads.get(taskId) ?? 0) + 1);
const most = (reads: Reads) => ({
  priority: Math.max(0, ...reads.priority.values()),
  overridden: Math.max(0, ...reads.overridden.values()),
});

/**
 * The 139 waiting runs, and three running runs of tasks that also wait, saved
 * as the line keeps them, with every waiting run's wrapper holding its claim.
 */
async function blockedLine() {
  const folder = scratchDir("pass-reads-line-");
  const reads: Reads = { priority: new Map(), overridden: new Map() };
  const moving = { lists: 0 };
  const holds: object[] = [];
  let ps = "";
  let pid = 30_002;
  let task = 0;
  for (const { runs, tasks } of TASKS_BY_RUNS)
    for (let t = 0; t < tasks; t++, task++)
      for (let r = 0; r < runs; r++, pid += 2) {
        const demand = DECLARATIONS[(task + r) % DECLARATIONS.length];
        ps += groupRows(pid, 3100);
        holds.push({
          id: `00000000-0000-4000-8000-${String(pid).padStart(12, "0")}`,
          taskId: `task-${String(task).padStart(3, "0")}`,
          demand,
          pid,
          started: STARTED,
          state: "waiting",
          caller: { pid: pid - 1, started: STARTED },
          joined: wall - (200_000 - pid) * 1000,
        });
      }
  for (const taskId of ["task-000", "task-050", "task-080"]) {
    ps += groupRows(pid, 4 * 1024 * 1024);
    holds.push({
      id: `00000000-0000-4000-8000-${String(pid).padStart(12, "0")}`,
      taskId,
      demand: { cpu: 4, memoryBytes: 16 * 1024 * MIB },
      pid,
      started: STARTED,
      state: "running",
      joined: wall - 3_600_000,
      admitted: wall - 1_800_000,
    });
    pid += 2;
  }
  writeFileSync(join(folder, "holds.json"), JSON.stringify(holds));
  const rows: ProcessReading[] = processesFromPs(ps) ?? [];
  const line = new LoadLine({
    stateFile: join(folder, "holds.json"),
    now: () => 10_000,
    wallClock: () => wall,
    processes: async () => rows,
    groupExists: () => true,
    priority: (taskId) => {
      count(reads.priority, taskId);
      return taskId === "task-010" ? 1 : undefined;
    },
    overridden: (taskId) => {
      count(reads.overridden, taskId);
      return false;
    },
    // A moving task with no run here: the line must look for it among every waiting run, and none
    // leaves. With no task moving the line looks at no run, and a read per run would go unseen.
    moving: () => {
      moving.lists++;
      return new Set(["task-moving-elsewhere"]);
    },
  });
  const wrappers = new AbortController();
  lines.push({ line, wrappers });
  line.observe(reading, rows);
  const answered = new Set<string>();
  const waiting = holds.filter((hold) => (hold as { state: string }).state === "waiting") as {
    taskId: string;
    pid: number;
    demand: { cpu: number; memoryBytes: number };
  }[];
  for (const run of waiting)
    void line
      .forTask(run.taskId)
      .claim({ pid: run.pid, demand: run.demand }, { signal: wrappers.signal })
      .then(() => answered.add(run.taskId));
  for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setImmediate(resolve));
  const clear = () => {
    for (const each of Object.values(reads)) each.clear();
    moving.lists = 0;
  };
  return { line, rows, reads, moving, answered, clear, nextPid: pid };
}

it("reads each task's facts at most twice in a sampler reading, with 139 claims held", async () => {
  const f = await blockedLine();
  const runs = f.line.snapshot().runs;
  expect({
    waiting: runs.filter((run) => run.state === "waiting").length,
    running: runs.filter((run) => run.state === "running").length,
  }).toEqual({ waiting: 139, running: 3 });
  f.clear();
  f.line.observe({ ...reading, sequence: 2 }, f.rows);
  // Each claim's run kept its place and reason, so every claim is still held.
  expect(f.answered.size).toBe(0);
  expect(f.reads.priority.size).toBe(85);
  // The priority: once for the admission's order and once for the snapshot every held claim reads.
  // The override: once for the admission, as the whole list of moving tasks is.
  expect(most(f.reads)).toEqual({ priority: 2, overridden: 1 });
  expect(f.moving.lists).toBe(1);
});

it("reads each task's facts at most four times when a new run joins a line of 142 runs", async () => {
  const f = await blockedLine();
  const pid = f.nextPid;
  f.rows.push(...(processesFromPs(groupRows(pid, 3100)) ?? []));
  f.clear();
  // A task already running a run asks for another: it joins behind every waiting run, so no
  // held claim's place or reason moves and no other wrapper asks again during the join.
  const answer = await f.line
    .forTask("task-080")
    .claim({ pid, demand: { cpu: 2, memoryBytes: 2048 * MIB } });
  expect(answer).toMatchObject({ state: "waiting", reason: "line" });
  const others = (reads: Map<string, number>) =>
    Math.max(0, ...[...reads].filter(([taskId]) => taskId !== "task-080").map(([, n]) => n));
  // Every other task's priority: the snapshot the held claims read after the join, the joiner's
  // count of runs ahead, the admission's order and the joiner's answer.
  expect({
    priority: others(f.reads.priority),
    overridden: others(f.reads.overridden),
  }).toEqual({ priority: 4, overridden: 1 });
  // The moving list: before and after the process table's read, and once for the admission.
  expect(f.moving.lists).toBe(3);
});
