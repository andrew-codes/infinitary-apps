import { join } from "node:path";
import { type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { toldPractice } from "../batches/crewTells";
import { ComputerLoads, placedPriorities, placedRebuilds } from "../placed/computerLoads";
import { LoadLine } from "../placed/loadLine";
import { processesFromPs } from "../placed/processResources";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { declareMergeRepair, endedAuthorization } from "./mergeAuthorization";
import { owesRebuild } from "./owedRebuild";

// INF-19640's approved plan, part rebuild-first-in-line: "The place starts when the crewmate is
// told to rebuild and ends when the repair is declared or the approval ends." Read here through
// the saved batch record, the kept approval and the home's own line, each written by its owner.

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const REPO = "meterlab";
const APPROVED = "a".repeat(40);
const REBUILT = "b".repeat(40);
const BASE = "c".repeat(40);
const gib = 1024 ** 3;
// A recorded Mac reading: 14 cores at 9.5 idle give 7.6 processors.
const busy: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * gib,
    freeBytes: 16 * gib,
    availableBytes: 16 * gib,
    memoryPressure: "normal",
  },
};
const leader = (pid: number) =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  ${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];

const target = { ...standingApproval().target, repoId: REPO };
const approval = standingApproval({ approvedHead: APPROVED, target });
const change = { taskId: "rebuild", head: APPROVED };
/** The batch record once the line told the change's crewmate to rebuild it on a practice version. */
const told = toldPractice(
  EMPTY_BATCH_RECORD,
  change,
  {
    on: BASE,
    branch: "refs/infinitary/practice/1",
    members: [{ taskId: "ahead", head: "d".repeat(40) }],
  },
  1,
).record;

async function home() {
  const db = freshDatabase();
  cleanups.push(() => db.close());
  seedProject(db, { id: REPO, name: "meterlab", path: scratchDir("meterlab-") });
  const repos = new RepoRegistry(db, scratchDir("owed-fleet-"));
  const tasks = new TaskService({ db, repos, strict: true });
  for (const [id, priority] of [
    ["holder", 2],
    ["high", 1],
    ["rebuild", 2],
  ] as const) {
    seedTask(tasks, { id, title: id, repoId: REPO, status: "running", branch: id });
    tasks.updateFields(id, { priority }, "host");
  }
  // A crewmate on another computer waits for the same kind of rebuild there.
  seedTask(tasks, {
    id: "far",
    title: "far",
    repoId: REPO,
    status: "running",
    branch: "far",
    deviceId: "mini",
  });
  tasks.delivery.recordPermissionRecords("rebuild", { mergeAuthorization: approval });
  tasks.delivery.recordPermissionRecords("far", { mergeAuthorization: approval });
  const owed = (record: TaskRecord | undefined) =>
    owesRebuild(record, (repoId) => repos.get(repoId)?.batch);
  const rows = [4302, 4403, 4503].flatMap(leader);
  const line = new LoadLine({
    stateFile: join(scratchDir("owed-line-"), "holds.json"),
    now: () => 0,
    processes: async () => rows,
    groupExists: () => true,
    priority: (taskId) => tasks.get(taskId)?.priority,
    rebuildOwed: (taskId) => owed(tasks.get(taskId)),
  });
  cleanups.push(() => line.dispose());
  line.observe(busy, rows);
  const ask = vi.fn(async (_device: string, _channel: string, _args: unknown) => ({ runs: [] }));
  const loads = new ComputerLoads({
    local: line,
    overrides: () => [],
    moving: () => [],
    priority: (taskId) => tasks.get(taskId)?.priority,
    priorities: (computerId) => placedPriorities(tasks, computerId),
    rebuildOwed: (taskId) => owed(tasks.get(taskId)),
    rebuilds: (computerId) => placedRebuilds(tasks, computerId, owed),
    work: {
      ask,
      inReach: () => true,
      takesCurrentWork: () => true,
      onWorkDevice: () => () => {},
    },
    now: () => 0,
  });
  cleanups.push(() => loads.dispose());
  cleanups.push(loads.follow(tasks));
  cleanups.push(loads.followBatches(repos));
  const claim = (taskId: string, pid: number, cpu: number) =>
    line.forTask(taskId).claim({ pid, demand: { cpu, memoryBytes: gib } });
  // The holder takes 4 of 7.6 processors; the other two then wait for 6 each.
  await claim("holder", 4302, 4);
  await claim("high", 4403, 6);
  await claim("rebuild", 4503, 6);
  await loads.refresh("mini");
  return {
    repos,
    tasks,
    loads,
    order: () =>
      line
        .snapshot()
        .runs.filter((run) => run.state === "waiting")
        .sort((a, b) => a.ahead - b.ahead)
        .map((run) => [run.taskId, run.rebuild ?? false]),
    /** The rebuilds each order to the other computer named, oldest first. */
    sent: () =>
      ask.mock.calls.map(([, , args]) => (args as [{ rebuilds?: string[] }])[0].rebuilds ?? "none"),
  };
}
const HIGH_FIRST = [
  ["high", false],
  ["rebuild", false],
];
const REBUILD_FIRST = [
  ["rebuild", true],
  ["high", false],
];

it("goes ahead from the tell until the repair is declared, on the home's line and in another computer's order", async () => {
  const f = await home();
  expect(f.order()).toEqual(HIGH_FIRST);
  expect(f.sent()).toEqual(["none"]);

  // The tell is saved in the batch record alone; the other computer hears it with no new reading.
  const farTold = {
    ...told,
    rebuilds: [...(told.rebuilds ?? []), { ...told.rebuilds?.[0], taskId: "far" }],
  } as BatchRecord;
  f.repos.recordBatch(REPO, farTold);
  expect(f.order()).toEqual(REBUILD_FIRST);
  await vi.waitFor(() => expect(f.sent()).toEqual(["none", ["far"]]));

  const declare = (taskId: string) =>
    declareMergeRepair(
      f.tasks,
      taskId,
      {
        fromHead: APPROVED,
        toHead: REBUILT,
        newBase: BASE,
        impact: "none",
        changedPaths: [],
        evidence: "moved onto that version with the change as it was approved",
        validation: "the unit tests",
      },
      {
        known: true,
        toHeadHere: true,
        baseInTo: true,
        approvedPaths: ["src/meter.ts"],
        repairedPaths: ["src/meter.ts"],
      },
      2,
      f.repos.get(REPO)?.batch,
    );
  expect(declare("rebuild").text).toContain("Repair accepted");
  expect(declare("far").text).toContain("Repair accepted");
  // The tell itself stays saved until the task closes; the declaration alone ends the place.
  expect(f.repos.get(REPO)?.batch?.rebuilds?.map((entry) => entry.taskId)).toEqual([
    "rebuild",
    "far",
  ]);
  expect(f.order()).toEqual(HIGH_FIRST);
  await vi.waitFor(() => expect(f.sent()).toEqual(["none", ["far"], "none"]));
});

it("ends with the approval, with a repair whose effect is unknown, and with a tell that was taken back", async () => {
  const f = await home();
  const approved = (patch: Partial<typeof approval>) =>
    f.tasks.delivery.recordPermissionRecords("rebuild", {
      mergeAuthorization: { ...approval, ...patch },
    });
  f.repos.recordBatch(REPO, told);
  expect(f.order()).toEqual(REBUILD_FIRST);

  approved(endedAuthorization(approval, { status: "revoked", endedAt: 3 }));
  expect(f.order()).toEqual(HIGH_FIRST);

  approved({});
  expect(f.order()).toEqual(REBUILD_FIRST);
  approved({
    undecided: {
      fromHead: APPROVED,
      toHead: REBUILT,
      newBase: BASE,
      impact: "unknown",
      changedPaths: [],
      evidence: "the clash was in a generated file",
      validation: "the unit tests",
      generation: 1,
      at: 3,
    },
  });
  expect(f.order()).toEqual(HIGH_FIRST);

  approved({ undecided: undefined });
  expect(f.order()).toEqual(REBUILD_FIRST);
  f.repos.recordBatch(REPO, {
    ...told,
    rebuilds: told.rebuilds?.map((entry) => ({ ...entry, retired: true as const })),
  });
  expect(f.order()).toEqual(HIGH_FIRST);
});

it("counts a change left out with nothing ahead of it, and not one that waits for another change", async () => {
  const f = await home();
  const left = (patch: object) =>
    f.repos.recordBatch(REPO, {
      ...EMPTY_BATCH_RECORD,
      leftOut: [
        {
          ...change,
          reason: "it no longer combines with the default branch as it is now",
          at: 1,
          ...patch,
        },
      ],
    });
  left({});
  expect(f.order()).toEqual(REBUILD_FIRST);
  // Nothing can be done until the change ahead merges or leaves, so nobody was told to rebuild.
  left({ ahead: "ahead" });
  expect(f.order()).toEqual(HIGH_FIRST);
  // An outside pull request merges alone and has no rebuild.
  left({ alone: true });
  expect(f.order()).toEqual(HIGH_FIRST);
  left({ ahead: "ahead", recovery: true });
  expect(f.order()).toEqual(REBUILD_FIRST);
});
