import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { LoadDemand } from "@shared/load";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import { RESTART_PLACES_FILE } from "./loadRestartPlaces";
import { type ProcessReading, processesFromPs } from "./processResources";

// Outside request #2120's approved plan (INF-15829): the place of a waiting run an app restart
// ended is saved beside the holds, survives further restarts, keeps the run's spent passing
// window, and goes when its task closes or a day after the app opens.

// The plan's worked 14-core Mac case (loadLineOrder.test.ts): 80 percent of 9.5 idle
// processors is 7.6 to give.
const busy: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * 1024 ** 3,
    freeBytes: 16 * 1024 ** 3,
    availableBytes: 16 * 1024 ** 3,
    memoryPressure: "normal",
  },
};
const leader = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
const gib = 1024 ** 3;
const minute = 60_000;
const hour = 60 * minute;
const r: LoadDemand = { cpu: 4, memoryBytes: 2 * gib };
const a: LoadDemand = { cpu: 6, memoryBytes: 4 * gib };
const small: LoadDemand = { cpu: 2, memoryBytes: gib };

const lines: LoadLine[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
  vi.useRealTimers();
});

/** R runs, A waits behind it, and the app restarts: A's wrapper ends with the quit. */
async function restarted(closed?: (taskId: string) => boolean, readAtOpen = true) {
  const folder = scratchDir("restart-place-");
  const clock = { now: 0, wall: Date.parse("2026-12-19T15:00:00-08:00") };
  const groups = new Map<number, ProcessReading[]>([
    [4302, leader(4302)],
    [4403, leader(4403)],
  ]);
  const rows = () => [...groups.values()].flat();
  const open = (read = true) => {
    const line = new LoadLine({
      stateFile: join(folder, "holds.json"),
      now: () => clock.now,
      wallClock: () => clock.wall,
      processes: async () => rows(),
      groupExists: (pid) => groups.has(pid),
      ...(closed ? { closed } : {}),
    });
    lines.push(line);
    if (read) line.observe(busy, rows(), clock.now);
    return line;
  };
  let line: LoadLine | undefined;
  const pass = (ms: number) => {
    clock.now += ms;
    clock.wall += ms;
    line?.observe(busy, rows(), clock.now);
  };
  const before = open();
  await before.forTask("R").claim({ pid: 4302, demand: r });
  const joined = clock.wall;
  expect(await before.forTask("A").claim({ pid: 4403, demand: a })).toMatchObject({
    state: "waiting",
    ahead: 0,
  });
  before.dispose();
  await before.written();
  groups.delete(4403);
  pass(10_000);
  line = open(readAtOpen);
  const current = () => {
    if (!line) throw new Error("The line opened above");
    return line;
  };
  const claim = async (task: string, pid: number, demand: LoadDemand) => {
    groups.set(pid, leader(pid));
    return current().forTask(task).claim({ pid, demand });
  };
  const restart = async () => {
    current().dispose();
    await current().written();
    line = open();
  };
  const saved = async () => {
    await current().written();
    const file = join(folder, RESTART_PLACES_FILE);
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  };
  return { line: current, claim, pass, restart, joined, clock, saved, folder };
}

it("keeps a first-in-line run's spent passing window when it takes its place back", async () => {
  const f = await restarted();
  // Before the restart A was first in line, so the restart spent its window.
  expect(
    f
      .line()
      .snapshot()
      .runs.map((run) => run.taskId),
  ).toEqual(["R"]);
  f.pass(3 * minute);
  expect(await f.claim("A", 4405, a)).toMatchObject({
    state: "waiting",
    ahead: 0,
    ageMs: f.clock.wall - f.joined,
  });
  // 3.6 processors are left beside R: the small run fits, but A's window is over.
  expect(await f.claim("C", 4503, small)).toMatchObject({
    state: "waiting",
    reason: "line",
    ahead: 1,
  });
});

it("hands its place back to a claim that comes before the app's first reading", async () => {
  // The hold A's ended wrapper left is restored waiting; no pass has ended it yet.
  const f = await restarted(undefined, false);
  expect(await f.claim("A", 4405, a)).toMatchObject({ state: "waiting" });
  f.pass(2_000);
  expect(
    f
      .line()
      .snapshot()
      .runs.filter((run) => run.state === "waiting")
      .map((run) => [run.taskId, run.ahead, run.ageMs]),
  ).toEqual([["A", 0, f.clock.wall - f.joined]]);
  expect(await f.saved()).toEqual([]);
});

it("survives further restarts and goes a day after the app last opened", async () => {
  const f = await restarted();
  // The file keeps no process identity of the ended run (docs/heavy-runs.md).
  expect(await f.saved()).toEqual([
    {
      hold: expect.any(String),
      taskId: "A",
      demand: a,
      joined: f.joined,
      windowUsedMs: expect.any(Number),
      until: expect.any(Number),
    },
  ]);
  f.pass(23 * hour);
  await f.restart();
  f.pass(23 * hour);
  expect(await f.claim("A", 4405, a)).toMatchObject({ ageMs: f.clock.wall - f.joined });
  expect(await f.saved()).toEqual([]);

  const g = await restarted();
  g.pass(24 * hour);
  expect(await g.claim("A", 4405, a)).toMatchObject({ state: "waiting", ageMs: 0 });
});

it("goes when its task closes", async () => {
  const closed = new Set<string>();
  const f = await restarted((taskId) => closed.has(taskId));
  expect(await f.saved()).toHaveLength(1);
  closed.add("A");
  await f.restart();
  expect(await f.saved()).toEqual([]);
});

it("is never taken by another declaration or another task", async () => {
  const f = await restarted();
  f.pass(3 * minute);
  await f.claim("A", 4405, small);
  expect(await f.claim("B", 4503, a)).toMatchObject({ ageMs: 0 });
  expect(await f.saved()).toMatchObject([{ taskId: "A", demand: a }]);
});
