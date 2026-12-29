import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { HostChildProcess, HostChildSpawner } from "../host";
import { forkChildProcess } from "../sql/forkChildProcess";
import { GRAPHICS_SILENT_MS, GraphicsReader } from "./graphicsReader";
import { ResourceSampler } from "./resourceSampler";

// INF-19706: "A fault while reading a Mac's graphics chip use costs that reading only, and never
// stops Infinitary". Alpha 280's main process ended inside CFArrayGetCount (INF-19698), which no
// JavaScript catches; the stand-in ends its own process the same way, by a signal, in the middle of
// a read, or hangs there. SIGKILL rather than SIGSEGV, so macOS raises no crash alert on the Mac that runs this.
const WINDOW_SERVER = 199;
const STAND_IN = `
import { existsSync, readFileSync, unlinkSync } from "node:fs";
const fault = process.argv[1] + ".fault";
process.on("message", () => {
  if (existsSync(fault)) {
    const hangs = readFileSync(fault, "utf8") === "hangs";
    unlinkSync(fault);
    while (hangs);
    process.kill(process.pid, "SIGKILL");
  }
  process.send({ busy: 0.21, times: [[${WINDOW_SERVER}, 803802.99]] });
});
process.on("disconnect", () => process.exit(0));
`;
const readers: GraphicsReader[] = [];
afterEach(() => {
  for (const reader of readers.splice(0)) reader.dispose();
});

it("keeps the process list, without graphics figures, when the reader's process ends mid-read, and has them again at the next reading", async () => {
  const entry = join(scratchDir("infinitary-graphics-"), "reader.mjs");
  writeFileSync(entry, STAND_IN);
  const started: HostChildProcess[] = [];
  const forks = forkChildProcess(entry);
  const spawner: HostChildSpawner = {
    spawn: () => {
      const child = forks.spawn();
      started.push(child);
      return child;
    },
  };
  const graphics = new GraphicsReader(spawner);
  readers.push(graphics);
  // Up and answering before the first reading, as in an app that has run for a while.
  await vi.waitFor(async () => expect((await graphics.read()).busy).toBe(0.21));

  const listed: (number | undefined)[][] = [];
  let passes = 0;
  const sampler = new ResourceSampler({
    memory: () => ({ totalBytes: 64 * 1024 ** 3, freeBytes: 30 * 1024 ** 3 }),
    cpus,
    graphics,
    processes: async () => {
      passes += 1;
      // A reading lists the programs twice; the fault comes with its second listing.
      if (passes === 2) writeFileSync(`${entry}.fault`, "ends");
      const began = performance.now();
      const row = { parent: 1, started: "Tue Nov  3 21:25:10 2026", residentBytes: 310_240 };
      return {
        rows: [
          { ...row, pid: WINDOW_SERVER, group: WINDOW_SERVER },
          { ...row, pid: 228, group: 228 },
        ],
        began,
        ended: performance.now(),
        beganWall: Date.now(),
      };
    },
    observed: (_observation, rows) => listed.push((rows ?? []).map((row) => row.graphicsMs)),
  });
  const faulted = await sampler.read();
  expect(faulted).toMatchObject({ status: "sampled", processes: { processCount: 2 } });
  expect(faulted).not.toHaveProperty("graphics");
  expect(listed).toEqual([[undefined, undefined]]);

  await vi.waitFor(async () => {
    await sampler.read();
    expect(listed.at(-1)).toEqual([803_802.99, 0]);
  });
  expect(started).toHaveLength(2);
});

it("goes on without a process stuck in a read, ends it, and asks a new one", async () => {
  const entry = join(scratchDir("infinitary-graphics-"), "reader.mjs");
  writeFileSync(entry, STAND_IN);
  const forks = forkChildProcess(entry);
  const ends: Promise<void>[] = [];
  let clock = 0;
  const graphics = new GraphicsReader(
    {
      spawn: () => {
        const child = forks.spawn();
        ends.push(new Promise((resolve) => child.onExit(() => resolve())));
        return child;
      },
    },
    () => clock,
  );
  readers.push(graphics);
  await vi.waitFor(async () => expect((await graphics.read()).busy).toBe(0.21));

  writeFileSync(`${entry}.fault`, "hangs");
  expect(await graphics.read()).toEqual({});
  expect(await graphics.read()).toEqual({});
  expect(ends).toHaveLength(1);
  clock = GRAPHICS_SILENT_MS;
  await graphics.read();
  await ends[0];
  await vi.waitFor(async () => expect((await graphics.read()).busy).toBe(0.21));
  expect(ends).toHaveLength(2);
});
