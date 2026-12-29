import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-20326's ask: the line's saves held the app's main thread for up to 15.3 seconds in one
// rename while the disk was busy; end that. Rules, from it and docs/heavy-runs.md ("It writes
// before answering admission", "a run restored at boot keeps a saved place"):
//
// 1. A claim is told its run may start only once the saved holds list that run as running,
//    whatever order the disk's saves and refusals and the line's other changes come in.
// 2. Once the disk works, the saved holds are the line's own.
// 3. A place a restart kept is on the disk before the holds stop listing its run.

type Outcome = "finish" | "refuse";
const disk = vi.hoisted(() => ({
  /** Asked before each rename of the holds; unset, the disk takes everything. */
  hold: undefined as undefined | (() => Promise<"finish" | "refuse">),
  renamed: undefined as undefined | ((file: string) => void),
  /** Operations the real disk has now, a held one not among them. */
  busy: 0,
  /** Files a write from the main thread named. */
  blocking: [] as string[],
}));

vi.mock("node:fs/promises", async (load) => {
  const real = await load<typeof import("node:fs/promises")>();
  const counted =
    <A extends unknown[], R>(run: (...given: A) => Promise<R>) =>
    async (...given: A): Promise<R> => {
      disk.busy++;
      try {
        return await run(...given);
      } finally {
        disk.busy--;
      }
    };
  const rename = counted(real.rename);
  return {
    ...real,
    mkdir: counted(real.mkdir as (...given: unknown[]) => Promise<unknown>),
    writeFile: counted(real.writeFile as (...given: unknown[]) => Promise<void>),
    rename: async (from: string, to: string) => {
      if (to.endsWith("holds.json") && (await disk.hold?.()) === "refuse")
        throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      await rename(from, to);
      disk.renamed?.(to);
    },
  };
});

vi.mock("node:fs", async (load) => {
  const real = await load<typeof import("node:fs")>();
  const noted =
    <A extends unknown[], R>(at: number, run: (...given: A) => R) =>
    (...given: A): R => {
      disk.blocking.push(String(given[at]));
      return run(...given);
    };
  return {
    ...real,
    renameSync: noted(1, real.renameSync),
    writeFileSync: noted(0, real.writeFileSync as (...given: unknown[]) => void),
  };
});

// Recorded Mac ps rows: a crewmate's shell runs each wrapper, which started its leader.
const group = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  ${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
const gib = 1024 ** 3;
// Room for one of the two runs below, never both.
const reading = {
  epoch: "0d6a9a52-7a3e-4c0b-9a3b-58f2c1f0a7d2",
  sequence: 1,
  status: "sampled" as const,
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * gib,
    freeBytes: 16 * gib,
    availableBytes: 16 * gib,
    memoryPressure: "normal" as const,
  },
};
const demand = { cpu: 6, memoryBytes: 4 * gib };
const pids = { A: 4302, B: 4403 };
type Task = keyof typeof pids;
type Saved = { id: string; taskId: string; state: string };

const lines: LoadLine[] = [];
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  disk.hold = undefined;
  disk.renamed = undefined;
  for (const line of lines.splice(0)) {
    line.dispose();
    await line.written();
  }
  vi.restoreAllMocks();
});

function setup(stateFile = join(scratchDir("load-saves-"), "holds.json")) {
  const living = new Set<number>(Object.values(pids));
  const rows = () => [...living].flatMap(group);
  const line = new LoadLine({
    stateFile,
    now: () => 0,
    processes: async () => rows(),
    groupExists: (pid) => living.has(pid),
  });
  lines.push(line);
  return {
    line,
    living,
    stateFile,
    pass: () => line.observe(reading, rows()),
    saved: (): Saved[] =>
      existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : [],
    claim: (task: Task) => line.forTask(task).claim({ pid: pids[task], demand }),
  };
}

/** Lets everything go on that no held rename keeps waiting. */
async function quiet(): Promise<void> {
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  do for (let i = 0; i < 3; i++) await turn();
  while (disk.busy > 0);
}

it("goes on, and tells a claim nothing, while the disk holds a save; the main thread writes nothing", async () => {
  const f = setup();
  f.pass();
  let release = (_: Outcome) => {};
  const held = new Promise<Outcome>((resolve) => {
    release = resolve;
  });
  disk.hold = () => held;
  disk.blocking = [];
  let told: string | undefined;
  const claim = f.claim("A").then((run) => {
    told = run.state;
  });
  await quiet();
  f.pass();
  await quiet();
  expect(told).toBeUndefined();
  expect(f.saved()).toEqual([]);

  release("finish");
  await claim;
  expect(told).toBe("running");
  expect(f.saved()).toMatchObject([{ taskId: "A", state: "running" }]);
  await f.line.written();
  expect(disk.blocking).toEqual([]);
});

const EVENTS = ["claim A", "claim B", "pass", "A ends", "finish", "refuse"] as const;
type Event = (typeof EVENTS)[number];
const BOUND = 4;

function sequences(length: number): Event[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
}

// Formal verification, bounded: every order of 4 events on the real line, from a line with room
// for one run, whose every save of the holds waits until an event finishes or refuses it.
it(`tells a start only once it is saved, in every order of ${BOUND} events`, async () => {
  const seen = { told: 0, refused: 0, waited: 0 };
  const orders = sequences(BOUND);
  expect(orders).toHaveLength(6 ** 4);
  for (const order of orders) {
    const where = order.join(", ");
    const f = setup();
    f.pass();
    const holding: ((outcome: Outcome) => void)[] = [];
    disk.hold = () => new Promise((resolve) => holding.push(resolve));
    const claims: Promise<void>[] = [];
    const wrong: string[] = [];
    const claim = (task: Task) =>
      claims.push(
        f.claim(task).then(
          (run) => {
            if (run.state !== "running") {
              seen.waited++;
              return;
            }
            seen.told++;
            // Read in the turn the claim is told, before any other save can land.
            const row = f.saved().find((each) => each.id === run.id);
            if (row?.state !== "running") wrong.push(`${task} told to start, saved ${row?.state}`);
          },
          () => {
            seen.refused++;
          },
        ),
      );
    claim("A");
    for (const event of order) {
      await quiet();
      if (event === "claim A") claim("A");
      if (event === "claim B") claim("B");
      if (event === "pass") f.pass();
      if (event === "A ends") f.living.delete(pids.A);
      if (event === "finish" || event === "refuse") holding.shift()?.(event);
    }
    await quiet();
    disk.hold = undefined;
    for (const finish of holding) finish("finish");
    await Promise.all(claims);
    // One pass resumes a line a refused save stopped, and the next weighs it.
    for (let i = 0; i < 2; i++) {
      f.pass();
      await f.line.written();
    }
    expect(wrong, where).toEqual([]);
    const own = f.line.snapshot().runs.map(({ id, taskId, state }) => ({ id, taskId, state }));
    expect(
      f.saved().map(({ id, taskId, state }) => ({ id, taskId, state })),
      where,
    ).toEqual(own);
    f.line.dispose();
    await f.line.written();
  }
  expect(seen.told).toBeGreaterThan(0);
  expect(seen.refused).toBeGreaterThan(0);
  expect(seen.waited).toBeGreaterThan(0);
}, 90_000);

it("has a restart's kept place on the disk before the holds stop listing its run", async () => {
  const before = setup();
  before.pass();
  await before.claim("A");
  expect((await before.claim("B")).state).toBe("waiting");
  before.line.dispose();
  await before.line.written();

  // The app opens again after B's wrapper ended with it.
  const after = setup(before.stateFile);
  after.living.delete(pids.B);
  const places = join(dirname(before.stateFile), "restart-places.json");
  const kept: { holds: string[]; places: string[] }[] = [];
  disk.renamed = () =>
    kept.push({
      holds: after.saved().map((row) => row.taskId),
      places: existsSync(places)
        ? JSON.parse(readFileSync(places, "utf8")).map((row: Saved) => row.taskId)
        : [],
    });
  after.pass();
  await after.line.written();
  expect(kept.at(-1)).toEqual({ holds: ["A"], places: ["B"] });
  for (const each of kept) expect([...each.holds, ...each.places]).toContain("B");
});
