import { join } from "node:path";
import { loadRunWords } from "@shared/load";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DISK_BRAKE_FLOOR_BYTES } from "./diskBrakeWindow";
import { LINE_DISK_MAX_AGE_MS, type LineDisk } from "./lineDisk";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// The captain's pick on the Dec 17 session audit, "Hold them only under 10 GiB, the pause
// floor you chose", and their answer for a disk that never reads more: "Under 10 GiB, start
// one heavy run at a time on that disk, never none". While the disk holding a task's work
// reads under the floor, a waiting run starts there only when no heavy run is going on that
// disk; a run already going keeps going; once the disk reads above the floor, waiting runs
// start in their usual order (docs/heavy-runs.md, "The line holds new runs on a low disk").

// Recorded Mac process identities, as loadLine.test.ts uses them.
const identities =
  processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026
  120 1 120 0:00.52 4112 Tue Oct 27 11:03:36 2026
`) ?? [];
// A 14-core, 24 GB Mac at rest: room for all three runs below, so only the disk can hold one.
const reading: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0.9 },
  memory: {
    totalBytes: 24 * 1024 ** 3,
    freeBytes: 16 * 1024 ** 3,
    availableBytes: 16 * 1024 ** 3,
    memoryPressure: "normal",
  },
};
const GIB = 1024 ** 3;
const demand = { cpu: 2, memoryBytes: GIB };
const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

function pid(index: number): number {
  const row = identities[index];
  if (!row) throw new Error("The recorded process identity is missing");
  return row.pid;
}

function setup(overridden: ReadonlySet<string> = new Set()) {
  const rows: ProcessReading[] = identities.map((row) => ({ ...row }));
  const clock = { now: 0 };
  const line = new LoadLine({
    stateFile: join(scratchDir("disk-line-"), "holds.json"),
    now: () => clock.now,
    wallClock: () => 0,
    processes: async () => rows,
    groupExists: () => true,
    overridden: (taskId) => overridden.has(taskId),
  });
  lines.push(line);
  const state = (taskId: string) => line.snapshot().runs.find((run) => run.taskId === taskId);
  const states = () =>
    line.snapshot().runs.map((run) => [run.taskId, run.state, run.diskFreeBytes]);
  return { line, clock, state, states, rows };
}

/** Task A works on the first volume; task B and the work area on the second. */
function disk(freeA: number | undefined, freeB: number): LineDisk {
  return {
    volumes: [
      ...(freeA === undefined ? [] : [{ freeBytes: freeA, work: false, tasks: ["A"] }]),
      { freeBytes: freeB, work: true, tasks: ["B"] },
    ],
  };
}

describe("the heavy-run line's disk hold", () => {
  // Bounded check: every free space just under, at and over the floor on each volume, a
  // task the reading lists nowhere (it reads the work area's volume, task B's), with and
  // without a recorded override for A, each run on the real line. B asks first, then A,
  // then B again, so each short disk shows its first run starting and the next waiting.
  const FREE = [DISK_BRAKE_FLOOR_BYTES - 1, DISK_BRAKE_FLOOR_BYTES, DISK_BRAKE_FLOOR_BYTES + GIB];
  const cases = [...FREE, undefined].flatMap((freeA) =>
    FREE.flatMap((freeB) => [false, true].map((overrideA) => ({ freeA, freeB, overrideA }))),
  );
  it.each(cases)("starts one run at a time on a disk under the floor: %o", async (c) => {
    const f = setup(new Set(c.overrideA ? ["A"] : []));
    f.line.observeDisk(disk(c.freeA, c.freeB));
    // B's first run is going before A asks, as an override would otherwise put A first.
    await f.line.forTask("B").claim({ pid: pid(1), demand });
    f.line.observe(reading, null);
    await f.line.forTask("A").claim({ pid: pid(0), demand });
    await f.line.forTask("B").claim({ pid: pid(2), demand });
    f.line.observe(reading, null);
    const shortB = c.freeB < 10 * GIB;
    // A waits only behind B's run on the one short disk they share, unless overridden;
    // on a disk of its own it is that disk's first run.
    const heldA = c.freeA === undefined && shortB && !c.overrideA;
    expect(f.states()).toEqual([
      ["B", "running", undefined],
      ["A", heldA ? "waiting" : "running", heldA ? c.freeB : undefined],
      ["B", shortB ? "waiting" : "running", shortB ? c.freeB : undefined],
    ]);
  });

  it("starts an overridden run beside the one going on a short disk", async () => {
    const f = setup(new Set(["B"]));
    f.line.observeDisk(disk(undefined, 6 * GIB));
    await f.line.forTask("A").claim({ pid: pid(0), demand });
    f.line.observe(reading, null);
    await f.line.forTask("B").claim({ pid: pid(1), demand });
    f.line.observe(reading, null);
    expect(f.states()).toEqual([
      ["A", "running", undefined],
      ["B", "running", undefined],
    ]);
  });

  it("keeps a run already going when its disk falls under the floor", async () => {
    const f = setup();
    f.line.observe(reading, null);
    await f.line.forTask("A").claim({ pid: pid(0), demand });
    expect(f.state("A")?.state).toBe("running");
    f.line.observeDisk(disk(undefined, 3 * GIB));
    f.line.observe(reading, null);
    expect(f.state("A")).toMatchObject({ state: "running" });
    expect(f.state("A")?.diskFreeBytes).toBeUndefined();
    await f.line.forTask("B").claim({ pid: pid(1), demand });
    expect(f.state("B")).toMatchObject({ state: "waiting", diskFreeBytes: 3 * GIB });
  });

  it("starts the next run on a short disk once the one going there ends", async () => {
    const f = setup();
    f.line.observeDisk(disk(undefined, 6 * GIB));
    await f.line.forTask("A").claim({ pid: pid(0), demand });
    await f.line.forTask("B").claim({ pid: pid(1), demand });
    f.line.observe(reading, null);
    expect(f.states()).toEqual([
      ["A", "running", undefined],
      ["B", "waiting", 6 * GIB],
    ]);
    // A's process group leaves the table: its run has ended.
    f.clock.now = 2_000;
    f.line.observe(
      reading,
      f.rows.filter((row) => row.pid !== pid(0)),
    );
    expect(f.states()).toEqual([["B", "running", undefined]]);
  });

  it("starts held runs in their usual order once the disk reads above the floor", async () => {
    const f = setup();
    f.line.observeDisk(disk(undefined, 6 * GIB));
    await f.line.forTask("A").claim({ pid: pid(0), demand });
    await f.line.forTask("B").claim({ pid: pid(1), demand });
    await f.line.forTask("B").claim({ pid: pid(2), demand });
    // Five idle processors less A's two: room for one more run, so the earlier B starts
    // once the disk reads more and the later one waits for room, not for disk space.
    f.line.observe({ ...reading, cpu: { logicalCpus: 14, idleFraction: 5 / 14 } }, null);
    expect(f.states()).toEqual([
      ["A", "running", undefined],
      ["B", "waiting", 6 * GIB],
      ["B", "waiting", 6 * GIB],
    ]);
    f.line.observeDisk(disk(undefined, 11 * GIB));
    expect(f.states()).toEqual([
      ["A", "running", undefined],
      ["B", "running", undefined],
      ["B", "waiting", undefined],
    ]);
  });

  // Found in the app: a task's run asks before the disk watch has placed its folders,
  // and a fresh home may have no work area folder yet, so only the app's data was read.
  it("holds a task the reading lists nowhere by the app's own disk when no work area was read", async () => {
    const f = setup();
    f.line.observeDisk({ volumes: [{ freeBytes: 6 * GIB, work: false, tasks: [] }] });
    await f.line.forTask("A").claim({ pid: pid(0), demand });
    await f.line.forTask("B").claim({ pid: pid(1), demand });
    f.line.observe(reading, null);
    expect(f.states()).toEqual([
      ["A", "running", undefined],
      ["B", "waiting", 6 * GIB],
    ]);
  });

  it("holds nothing on a disk reading older than a minute", async () => {
    const f = setup();
    f.line.observeDisk(disk(undefined, 6 * GIB));
    f.clock.now = LINE_DISK_MAX_AGE_MS + 1;
    await f.line.forTask("A").claim({ pid: pid(0), demand });
    await f.line.forTask("B").claim({ pid: pid(1), demand });
    f.line.observe(reading, null);
    expect(f.states()).toEqual([
      ["A", "running", undefined],
      ["B", "running", undefined],
    ]);
  });

  it("says a held run waits for disk space, with the free space", () => {
    expect(
      loadRunWords(
        {
          id: "6f1c2b7e-1f0a-4c55-9d3e-2b8a4f6c9e10",
          taskId: "A",
          demand: { cpu: 4, memoryBytes: 8 * GIB },
          state: "waiting",
          ahead: 0,
          reason: "capacity",
          diskFreeBytes: 3_650_722_201,
        },
        "Mac mini",
      ),
    ).toBe(
      "Waiting in line to run on \u2068Mac mini\u2069 · waiting for disk space · 3.40 GB free · 4 processors · 8.00 GB declared",
    );
  });
});
