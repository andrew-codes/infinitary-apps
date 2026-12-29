import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { pbkdf2Sync } from "node:crypto";
import { once } from "node:events";
import {
  appendFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext, runInThisContext } from "node:vm";
import { Worker } from "node:worker_threads";
import { build } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFreezes, readPasses } from "../../../tests/helpers/freezeRecord";
import { watchFreezeThreads } from "../../../tests/helpers/freezeThreads";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import {
  FREEZE_THRESHOLD_MS,
  type FreezeIncident,
  type FreezeLine,
  FreezeRecorder,
  PASS_RECORD_MAX_LINES,
  RECORD_MAX_LINES,
  type WindowState,
} from "./freezeRecorder";
import { FreezeTally, type VersionSummary } from "./freezeTally";
import { MEMORY_READING_MS, readMemoryRecord } from "./memoryRecorder";
import { PassSteps, type PassTiming } from "./passSteps";
import { armWatchdog } from "./watchdog";

// INF-2066, INF-2061's approved plan: "A test holds the main thread in a
// named function and finds that function in the record." It reads the
// record's lines and their order, never a wall-clock budget. It reads the
// record through `readFreezes`, as every reader does: beside the line a case
// looks for, the record can hold the start of a later stall still underway,
// such as one a busy runner causes while the case reads it (INF-2205).

// Each case holds the main thread 800 ms on the real clock; its fastest
// measured run is 1.1 s, and 1.4 s for the case that first loads 30 MB of
// source (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });

let recorder: FreezeRecorder | undefined;
afterEach(() => {
  recorder?.stop();
  recorder = undefined;
  vi.restoreAllMocks();
});

/**
 * Starts a recorder on a scratch record, on a watchdog armed first, as the
 * app's entry arms it (src/main/index.ts): arming returns once the watchdog
 * has started and connected to the main thread, so the recorder names a
 * stall from its first heartbeat (INF-2515).
 * `arm: false` leaves the arming to the test, for one that arms before it
 * loads code. `hold` then holds the main thread at once, and the answer is the
 * line recorded for it: the first completed one. The recorder beats as it
 * starts and the watchdog records nothing before that beat, so with no turn
 * of the event loop between the beat and the hold, the first stall it records
 * is the one the hold makes, however late a busy runner runs the test. Given
 * a turn there, a busy runner could leave the last beat well before the hold,
 * or stall the main thread itself, and a case could wait for the line of a
 * stall that never came.
 */
async function recordStall(
  recordPath: string,
  hold: () => void,
  {
    arm = true,
    windowState,
    steps,
    taskWrites,
  }: {
    arm?: boolean;
    windowState?: () => WindowState;
    steps?: { source: PassSteps; recordPath: string };
    taskWrites?: () => number;
  } = {},
): Promise<FreezeLine> {
  const lines: FreezeLine[] = [];
  const waiters: (() => void)[] = [];
  if (arm) armWatchdog();
  recorder = new FreezeRecorder({
    recordPath,
    build: {
      computer: "disposable recorder process",
      version: "test",
      commit: null,
      mutable: true,
    },
    ...(windowState ? { windowState } : {}),
    ...(steps ? { steps } : {}),
    ...(taskWrites ? { taskWrites } : {}),
    onFreeze: (line) => {
      if ("wallMs" in line) lines.push(line);
      for (const wake of waiters.splice(0)) wake();
    },
  });
  recorder.start();
  hold();
  for (;;) {
    const [line] = lines;
    if (line) return line;
    await new Promise<void>((done) => waiters.push(done));
  }
}

// INF-7493: time spent collecting readings before posting is not part of the
// difference between the stamps the watchdog receives.
function watchHeartbeatStamps(): unknown[] {
  const stamps: unknown[] = [];
  const post = Worker.prototype.postMessage;
  vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (
    this: Worker,
    value: unknown,
    transferList?: Parameters<Worker["postMessage"]>[1],
  ) {
    if (value && typeof value === "object" && "cpu" in value) {
      stamps.push("at" in value ? value.at : undefined);
    }
    post.call(this, value, transferList);
  });
  return stamps;
}

/** The two stamps a heartbeat posted late carries, its own and that of the one before it. */
function lateHeartbeat(value: unknown): { at: bigint; before: bigint } | undefined {
  if (!value || typeof value !== "object" || !("at" in value) || !("before" in value)) return;
  const { at, before } = value as { at: unknown; before: { at?: unknown } };
  if (typeof at === "bigint" && typeof before.at === "bigint") return { at, before: before.at };
}

/**
 * Keeps back all the main thread posts until `hear`, as a watchdog that starts
 * only then hears it. `gaps` are the kept heartbeats' gaps past the line, in
 * milliseconds, and the watchdog records one line for each, in their order.
 */
function keepFromWatchdog(): { gaps: number[]; hear: () => void } {
  const gaps: number[] = [];
  const kept: (() => void)[] = [];
  const post = Worker.prototype.postMessage;
  const keeping = vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (
    this: Worker,
    value: unknown,
    transferList?: Parameters<Worker["postMessage"]>[1],
  ) {
    const late = lateHeartbeat(value);
    const gap = late ? Number(late.at - late.before) / 1_000_000 : 0;
    if (gap >= FREEZE_THRESHOLD_MS) gaps.push(gap);
    kept.push(() => post.call(this, value, transferList));
  });
  const hear = () => {
    keeping.mockRestore();
    for (const send of kept) send();
  };
  return { gaps, hear };
}

/** Each heartbeat posted with the stamp of the one before it: the late ones. */
function watchLateHeartbeats(): { at: bigint; before: bigint }[] {
  const posted: { at: bigint; before: bigint }[] = [];
  const post = Worker.prototype.postMessage;
  vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (
    this: Worker,
    value: unknown,
    transferList?: Parameters<Worker["postMessage"]>[1],
  ) {
    const late = lateHeartbeat(value);
    if (late) posted.push(late);
    post.call(this, value, transferList);
  });
  return posted;
}

/**
 * Each heartbeat's speed probe as the recorder took it, and a wait that ends
 * right after the next heartbeat, before any timer can run.
 */
function watchBeats(): { probes: number[]; next: () => Promise<void> } {
  const probes: number[] = [];
  const waiting: (() => void)[] = [];
  const recorderProto = FreezeRecorder.prototype as unknown as { speedProbe: () => number };
  const probe = recorderProto.speedProbe;
  vi.spyOn(recorderProto, "speedProbe").mockImplementation(function (this: unknown) {
    const ns = probe.call(this);
    probes.push(ns);
    for (const wake of waiting.splice(0)) wake();
    return ns;
  });
  return { probes, next: () => new Promise((wake) => waiting.push(wake)) };
}

/** Starts a recorder on a scratch record; the answer fills with its completed lines. */
function startRecording(
  recordPath: string,
  options: {
    taskWrites?: () => number;
    steps?: { source: PassSteps; recordPath: string };
  } = {},
): FreezeLine[] {
  const lines: FreezeLine[] = [];
  armWatchdog();
  recorder = new FreezeRecorder({
    recordPath,
    ...options,
    onFreeze: (line) => {
      if ("wallMs" in line) lines.push(line);
    },
  });
  recorder.start();
  return lines;
}

/**
 * When the main thread first hears a reading of the system's memory, for a
 * recorder started after this. The watchdog keeps a reading before it passes
 * it on, so every line of a stall that ends after this carries one.
 */
function watchFirstSystemReading(): Promise<number> {
  const post = Worker.prototype.postMessage;
  return new Promise((heard) => {
    vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (
      this: Worker,
      value: unknown,
      transferList?: Parameters<Worker["postMessage"]>[1],
    ) {
      if (value && typeof value === "object" && "record" in value) {
        this.on("message", (message: unknown) => {
          if (message && typeof message === "object" && "systemReading" in message) {
            heard(Date.now());
          }
        });
      }
      post.call(this, value, transferList);
    });
  });
}

/**
 * Stalls the main thread until a line carries the process's priority. A thread
 * of its own reads it and tells the watchdog alone, so only a line shows it
 * came, and every later line carries it too.
 */
async function stallUntilPriorityRead(lines: FreezeLine[]): Promise<void> {
  await vi.waitFor(() => {
    const priority = lines.at(-1)?.scheduling?.priority;
    if (priority === undefined) walkEveryRow(FREEZE_THRESHOLD_MS * 2);
    expect(priority).toBeDefined();
  });
}

const rest = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Builds the recorder into `dir` as recorder.mjs, for a case that runs it in a disposable Node process. */
async function buildRecorder(dir: string): Promise<void> {
  const root = resolve(__dirname, "../../..");
  await build({
    configFile: false,
    logLevel: "silent",
    root,
    resolve: { alias: { "@shared": resolve(root, "src/shared") } },
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: resolve(__dirname, "freezeRecorder.ts"),
      outDir: dir,
      emptyOutDir: false,
      minify: false,
      target: "node24",
      rollupOptions: { output: { format: "es", entryFileNames: "recorder.mjs" } },
    },
  });
}

/** A hold after the recorder rested, named so its line can be told from others. */
function holdAfterRest(ms: number): void {
  walkEveryRow(ms);
}

/** Busy work that holds the main thread, as the plan's test spins did. */
function spinMainThread(ms: number): void {
  walkEveryRow(ms);
}

function firstHeartbeatGapMs([start, end]: unknown[]): number {
  assert(
    typeof start === "bigint" && typeof end === "bigint",
    "Expected two bigint heartbeat stamps",
  );
  return Number(end - start) / 1_000_000;
}

/**
 * Fills a record with 500 lines near the size of an alpha user's, 1.5 MB in
 * all, about 3 KB and 34 frames a line.
 */
function fillRecord(recordPath: string): void {
  const lines = Array.from({ length: RECORD_MAX_LINES }, (_, index) => {
    const at = new Date(Date.UTC(2026, 10, 28, 12, 0, index)).toISOString();
    const incidentId = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const frames = Array.from({ length: 34 }, (_, frame) => ({
      name: `renderPart${index}_${frame}Something`,
      file: "index.js",
      line: 1_000 + frame * 37,
      column: 17 + frame,
    }));
    return {
      incidentId,
      status: "completed",
      at,
      completedAt: at,
      wallMs: 78,
      cpuMs: 57,
      frames,
      step: { ran: [{ name: "turn-end", runs: 1, ms: 30.1, cpuMs: 29.9 }] },
      paging: { majorFaults: 0, minorFaults: 12, rssBeforeBytes: 1e9, rssAfterBytes: 1e9 },
      speed: { beforeNs: 6_000, afterNs: 6_000, fastestNs: 5_000 },
    };
  });
  writeFileSync(recordPath, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
}

/**
 * Holds the recorder's first write of its record until `release`: a pipe
 * stands where that write goes, and opening a pipe to write waits for a reader.
 *
 * The write then renames the pipe onto the record's own path, where it stays
 * until the next write puts a file there. A record's thread that a busy runner
 * starts late takes every line in that one write, so no next one comes, and
 * opening the pipe to read then waits forever for a writer, holding the main
 * thread where no test limit reaches (INF-20892). So a case reads its record
 * through `record`, which answers what the pipe carried while it stands there.
 * Once a file stands there, a pipe never does again.
 */
function holdFirstWrite(recordPath: string): {
  release: () => void;
  record: () => Promise<FreezeIncident[]>;
} {
  const pipe = `${recordPath}.next`;
  const carriedPath = `${recordPath}.carried`;
  let carried: Promise<void> | undefined;
  execFileSync("mkfifo", [pipe]);
  return {
    release: () => {
      carried = pipeline(createReadStream(pipe), createWriteStream(carriedPath));
    },
    record: async () => {
      if (!statSync(recordPath).isFIFO()) return readFreezes(recordPath);
      await carried;
      return readFreezes(carriedPath);
    },
  };
}

/** Busy work on the main thread, the way a long synchronous database walk is. */
function walkEveryRow(ms: number): number {
  // Use PassSteps' clock so whole wall-clock milliseconds cannot shorten the hold it measures.
  const until = performance.now() + ms;
  let sum = 0;
  while (performance.now() < until) sum += Math.sqrt(sum + 1);
  return sum;
}

function renderOpenMessages(ms: number): number {
  return walkEveryRow(ms);
}

/** How deep `renderNested` nests, far past the stack limit a case sets for its own errors. */
const NESTED_DEPTH = 40;

/** Nested renders, as a deep component tree or a recursive walk nests its calls. */
function renderNested(depth: number, ms: number): number {
  return depth === 0 ? renderOpenMessages(ms) : renderNested(depth - 1, ms) + 1;
}

/** The code `loadAppSizedCode` loaded, kept loaded as the app's modules stay. */
let appCode: unknown[] = [];
afterEach(() => {
  appCode = [];
});

/**
 * Loads as much source as the app's main process holds - 30 MB in 2,000
 * scripts, beside its 33 MB in 2,880 (INF-2071) - each a script of its own
 * named functions.
 */
function loadAppSizedCode(): void {
  for (let script = 0; script < 2_000; script += 1) {
    let source = "";
    for (let each = 0; source.length < 15_000; each += 1) {
      source += `function part${script}_${each}(a, b) { let sum = 0; for (let k = 0; k < a; k += 1) sum += (k * ${each}) % (b + 1); return sum; }\n`;
    }
    appCode.push(runInThisContext(`(() => { ${source} return part${script}_0; })()`));
  }
}

describe("the freeze recorder", () => {
  // INF-3896's piece 4, the captain's pick: "Record whether the window was
  // hidden and how fast the main thread ran, at each pause."
  it("notes whether the window was shown and how fast the main thread ran at a pause", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-context-"), "freezes.jsonl");
    const seen = await recordStall(recordPath, () => walkEveryRow(FREEZE_THRESHOLD_MS * 4), {
      windowState: () => "hidden",
    });

    expect(seen.window).toBe("hidden");
    const speed = seen.speed;
    expect(speed?.beforeNs).toBeGreaterThan(0);
    expect(speed?.afterNs).toBeGreaterThan(0);
    expect(speed?.fastestNs).toBeGreaterThan(0);
    expect(speed?.fastestNs).toBeLessThanOrEqual(speed?.beforeNs ?? 0);
    expect(speed?.fastestNs).toBeLessThanOrEqual(speed?.afterNs ?? 0);
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written).toMatchObject({ window: "hidden", speed });
  });

  // The captain's pick on INF-4224: "Stall record: note sleep, wake and
  // memory paged back in, so a stall like the 3-second one can be explained."
  // The hold brings 128 MB into the process, as paging memory back in does; a
  // computer that stayed awake through it notes no sleep.
  it("notes the memory brought in during a stall and no sleep when the computer stayed awake", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-paging-"), "freezes.jsonl");
    const bytes = 128 * 1024 * 1024;
    let held: Buffer | undefined;
    const seen = await recordStall(recordPath, () => {
      held = Buffer.allocUnsafe(bytes).fill(1);
      walkEveryRow(FREEZE_THRESHOLD_MS * 4);
    });

    const paging = seen.paging;
    expect(held?.length).toBe(bytes);
    expect((paging?.majorFaults ?? 0) + (paging?.minorFaults ?? 0)).toBeGreaterThan(0);
    expect((paging?.rssAfterBytes ?? 0) - (paging?.rssBeforeBytes ?? 0)).toBeGreaterThanOrEqual(
      bytes / 2,
    );
    expect(seen.sleep).toBeUndefined();
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written).toMatchObject({ paging });
  });

  // INF-12444's approved plan, part freeze-disk-reads: "record disk reads
  // beside each stall, for the unknown waiting", so a stall mostly off the
  // processor tells a wait on the disk from other waits. The hold reads a
  // file, then waits in the kernel for a pipe a child writes once its sleep
  // ends: macOS counts a voluntary switch only for such a kernel wait, the
  // kind a read from the disk makes, and never for a lock or Atomics.wait.
  // The child opens the pipe first, which waits for this reader, and sleeps
  // only then, so a slow start cannot have the byte waiting before the read.
  // A child that never started would leave the read waiting forever.
  it("notes the process's file system reads and the times it waited off the processor during a stall", async () => {
    const dir = scratchDir("infinitary-freeze-waits-");
    const recordPath = join(dir, "freezes.jsonl");
    const rowsPath = join(dir, "rows.bin");
    const pipePath = join(dir, "rows.pipe");
    writeFileSync(rowsPath, Buffer.alloc(1024 * 1024, 7));
    execFileSync("mkfifo", [pipePath]);
    let read = 0;
    let piped = "";
    const seen = await recordStall(recordPath, () => {
      read = readFileSync(rowsPath).length;
      const sleepS = (FREEZE_THRESHOLD_MS * 4) / 1000;
      const child = spawn(
        "/bin/sh",
        ["-c", `exec 3> "$0"; sleep ${sleepS}; printf x >&3`, pipePath],
        { env: hostEnv() },
      );
      assert(child.pid, "Expected the child that writes the pipe to start");
      piped = readFileSync(pipePath, "utf8");
    });

    expect({ read, piped }).toEqual({ read: 1024 * 1024, piped: "x" });
    const waits = seen.waits;
    expect(waits?.voluntarySwitches).toBeGreaterThan(0);
    expect(Number.isInteger(waits?.fileReads)).toBe(true);
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written).toMatchObject({ waits });
  });

  // INF-4506's diagnosis: the record named where a 500 to 735 ms stall began
  // but could not say whether the main thread spent it collecting garbage,
  // so each completed stall notes the collections the main thread ran in it.
  it("notes the garbage collections the main thread ran during a stall", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-gc-"), "freezes.jsonl");
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    let live: { at: number }[] = [];
    const seen = await recordStall(recordPath, () => {
      live = Array.from({ length: 200_000 }, (_, at) => ({ at }));
      collect();
      collect();
      walkEveryRow(FREEZE_THRESHOLD_MS * 4);
    });

    expect(live).toHaveLength(200_000);
    const gc = seen.gc;
    expect(gc?.count).toBeGreaterThanOrEqual(2);
    expect(gc?.fullMs).toBeGreaterThan(0);
    expect(gc?.ms).toBeGreaterThanOrEqual(gc?.fullMs ?? Number.POSITIVE_INFINITY);
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written).toMatchObject({ gc });
  });

  // The captain's pick on INF-4076: "Start timing each minute-pass step",
  // tagging each stall with the step that was running.
  it("tags a stall with the minute pass's step running and the work still unsettled, and keeps each pass's timing", async () => {
    const dir = scratchDir("infinitary-freeze-steps-");
    const recordPath = join(dir, "freezes.jsonl");
    const passPath = join(dir, "minute-passes.jsonl");
    const steps = new PassSteps();
    let finishReads: () => void = () => {};
    const seen = await recordStall(
      recordPath,
      () => {
        steps.passStarted();
        void steps.run(
          "check-watch",
          () =>
            new Promise<void>((done) => {
              finishReads = done;
            }),
        );
        steps.run("gate-sweep", () => walkEveryRow(FREEZE_THRESHOLD_MS * 8));
      },
      { steps: { source: steps, recordPath: passPath } },
    );

    expect({ running: seen.step?.running, unsettled: seen.step?.unsettled }).toEqual({
      running: "gate-sweep",
      unsettled: ["check-watch"],
    });
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written?.step).toEqual(seen.step);

    finishReads();
    await new Promise((resolve) => setImmediate(resolve));
    steps.passStarted();
    const passes = await vi.waitFor(() => {
      const lines = readFileSync(passPath, "utf8").split("\n").filter(Boolean);
      expect(lines).toHaveLength(1);
      return lines.map((line) => JSON.parse(line) as PassTiming & { build?: unknown });
    });
    const [pass] = passes;
    expect(pass?.build).toMatchObject({ computer: "disposable recorder process" });
    expect(pass?.steps.map((step) => step.name)).toEqual(["check-watch", "gate-sweep"]);
    const [reads, sweep] = pass?.steps ?? [];
    expect(reads?.workMs).toBeGreaterThanOrEqual(sweep?.syncMs ?? Number.POSITIVE_INFINITY);
    expect(sweep?.syncMs).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS);
    expect(sweep?.cpuMs).toBeGreaterThan(0);
  });

  // INF-7202's diagnosis plan, which the captain started: two thirds of the
  // stall time fell outside every step, and stalls looked like several short
  // pieces run back to back, so each stall says which steps ran in it and
  // their own time, a nested step counted once.
  it("lists the steps that ran in a stall with their own time, a nested step counted once", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-ran-"), "freezes.jsonl");
    const steps = new PassSteps();
    const seen = await recordStall(
      recordPath,
      () => {
        for (let each = 0; each < 3; each += 1)
          steps.run("message:listTasks", () => walkEveryRow(5), { tally: true });
        steps.run("turn-end", () => {
          walkEveryRow(FREEZE_THRESHOLD_MS * 2);
          steps.run("board-push", () => walkEveryRow(FREEZE_THRESHOLD_MS * 8));
        });
      },
      {
        steps: {
          source: steps,
          recordPath: join(scratchDir("infinitary-freeze-ran-passes-"), "minute-passes.jsonl"),
        },
      },
    );

    const ran = seen.step?.ran ?? [];
    expect(ran.map((each) => each.name)).toEqual(["board-push", "turn-end", "message:listTasks"]);
    const [push, turn, messages] = ran;
    expect(push?.ms).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS * 8);
    // Counted with the board push inside it, the turn's end would hold at least ten times the line.
    expect(turn?.ms).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS);
    expect(turn?.ms).toBeLessThan(FREEZE_THRESHOLD_MS * 8);
    expect(messages?.runs).toBe(3);
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written?.step?.ran).toEqual(ran);
  });

  // INF-7494 & INF-9428's captain pick: minute-passes.jsonl retains tallied steps
  // (message:*, handler:*) and step triggers, while freezes.jsonl records step triggers,
  // taskWrites per stall, and scheduling facts (loadAvg, priority, nice, QoS, cpuShare).
  // A thread that starts with the recorder reads the priority, nice and QoS, so the refresh
  // waits until one line has carried them (INF-18726).
  it("persists tallied steps and triggers in minute-passes.jsonl, and triggers, taskWrites and scheduling beside each stall", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-measure-"), "freezes.jsonl");
    const passPath = join(scratchDir("infinitary-freeze-measure-passes-"), "minute-passes.jsonl");
    const steps = new PassSteps();
    let writes = 10;
    const lines = startRecording(recordPath, {
      steps: { source: steps, recordPath: passPath },
      taskWrites: () => writes,
    });
    if (process.platform === "darwin" || process.platform === "linux") {
      await stallUntilPriorityRead(lines);
    }
    steps.passStarted();
    steps.run("message:inf:tasks:list", () => walkEveryRow(5), { tally: true });
    steps.run("handler:inf:tasks:list", () => walkEveryRow(4), { tally: true });
    writes += 7;
    steps.run("presentation-refresh", () => walkEveryRow(FREEZE_THRESHOLD_MS * 6), {
      triggers: ["task:progress@turn-end", "inbox"],
    });
    const seen = await vi.waitFor(() => {
      const line = lines.find((each) =>
        each.step?.ran?.some((run) => run.name === "presentation-refresh"),
      );
      assert(line, "Expected the refresh's stall");
      return line;
    });

    expect(seen.taskWrites).toBe(7);
    expect(seen.step?.ran?.find((each) => each.name === "presentation-refresh")?.triggers).toEqual([
      "task:progress@turn-end",
      "inbox",
    ]);
    expect(seen.scheduling?.cpuShare).toBeGreaterThan(0);
    expect(seen.scheduling?.cpuShare).toBeLessThanOrEqual(1);
    if (process.platform === "darwin" || process.platform === "linux") {
      expect(seen.scheduling?.loadAvg).toHaveLength(3);
      expect(typeof seen.scheduling?.priority).toBe("number");
      expect(typeof seen.scheduling?.nice).toBe("number");
    }
    if (process.platform === "darwin") {
      expect(seen.scheduling?.qos).toMatch(
        /^(user-interactive|user-initiated|default|utility|background|maintenance)$/,
      );
    }

    steps.passStarted();
    const passes = await vi.waitFor(() => {
      const lines = readFileSync(passPath, "utf8").split("\n").filter(Boolean);
      expect(lines).toHaveLength(1);
      return lines.map((line) => JSON.parse(line) as PassTiming & { build?: unknown });
    });
    const [pass] = passes;
    expect(pass?.tallied?.map((entry) => entry.name)).toEqual([
      "message:inf:tasks:list",
      "handler:inf:tasks:list",
    ]);
    expect(pass?.tallied?.[0]?.runs).toBe(1);
    expect(pass?.steps.find((entry) => entry.name === "presentation-refresh")?.triggers).toEqual([
      "task:progress@turn-end",
      "inbox",
    ]);
  });

  // INF-7202's diagnosis plan: macOS cut the core's resident memory to a
  // quarter of its footprint for 38 minutes and stalls rose elevenfold, and
  // nothing in the record said what the system's memory was doing then. A
  // stall's line carries the system's own reading; the swap total is checked
  // against the system's answer here. The thread that reads it starts with the
  // recorder, and a busy runner once started it only after a hold made at once
  // had ended, so the hold waits for the first reading (INF-18726).
  it.runIf(process.platform === "darwin" || process.platform === "linux")(
    "notes the system's memory pressure and swap with a stall",
    async () => {
      const recordPath = join(scratchDir("infinitary-freeze-system-"), "freezes.jsonl");
      const firstReading = watchFirstSystemReading();
      const lines = startRecording(recordPath);
      const heardAt = await firstReading;
      walkEveryRow(FREEZE_THRESHOLD_MS * 4);
      // By its end: a busy runner can stall the main thread itself before the reading.
      const seen = await vi.waitFor(() => {
        const line = lines.find((each) => Date.parse(each.completedAt ?? "") > heardAt);
        assert(line, "Expected the hold's stall");
        return line;
      });

      const system = seen.system;
      expect(system?.swapTotalBytes).toBe(systemSwapTotal());
      expect(system?.swapUsedBytes).toBeLessThanOrEqual(system?.swapTotalBytes ?? -1);
      expect(system?.availablePercent).toBeLessThanOrEqual(100);
      if (process.platform === "darwin") {
        expect(["normal", "warn", "critical"]).toContain(system?.pressure);
        expect(system?.compressedBytes).toBeGreaterThanOrEqual(0);
      }
      const [written] = readFreezes(recordPath).filter(
        (line) => line.incidentId === seen.incidentId,
      );
      expect(written?.system).toEqual(system);
    },
  );

  it("records a main thread stall with the function that held it, innermost first", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-busy-"), "freezes.jsonl");
    const seen = await recordStall(recordPath, () => renderOpenMessages(FREEZE_THRESHOLD_MS * 8));

    const names = seen.frames.map((frame) => frame.name);
    expect(names).toContain("walkEveryRow");
    expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
    expect(seen.frames[names.indexOf("walkEveryRow")]?.file).toBe(
      "freezeRecorder.integration.test.ts",
    );
    expect(seen.wallMs).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS);
    // Busy work is the main thread's own processor time. How much of the
    // wall time it fills depends on the computer's load: a shared runner
    // that preempts the busy loop can leave it under half, marked waited.
    expect(seen.cpuMs).toBeGreaterThan(0);
    expect(seen.status).toBe("completed");
    expect(seen.incidentId).toBeTruthy();
    expect(seen.completedAt).toBeTruthy();
    expect(Date.parse(seen.captureRequestedAt ?? "")).toBeGreaterThanOrEqual(Date.parse(seen.at));
    expect(Date.parse(seen.capturedAt ?? "")).toBeGreaterThanOrEqual(
      Date.parse(seen.captureRequestedAt ?? ""),
    );
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  // INF-4535: the watchdog reads the call path from the stack where the main
  // thread runs. The debugger pause it used read every frame's scopes there,
  // and that time joined the stall it named. The read takes the whole path,
  // whatever stack limit and format the app set for its own errors, leaves
  // its own frames out, and leaves both settings as they were.
  it("names a deep call path whole and leaves the app's own stack settings as they were", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-deep-"), "freezes.jsonl");
    const appFormat = (error: Error) => `app format: ${error.message}`;
    const limit = Error.stackTraceLimit;
    const format = Error.prepareStackTrace;
    let after: { limit: number; format: unknown; stack: unknown } | undefined;
    const seen = await recordStall(recordPath, () => {
      Error.stackTraceLimit = 3;
      Error.prepareStackTrace = appFormat;
      try {
        renderNested(NESTED_DEPTH, FREEZE_THRESHOLD_MS * 8);
        after = {
          limit: Error.stackTraceLimit,
          format: Error.prepareStackTrace,
          stack: new Error("after the stall").stack,
        };
      } finally {
        Error.stackTraceLimit = limit;
        Error.prepareStackTrace = format;
      }
    });

    const names = seen.frames.map((frame) => frame.name);
    expect(names.filter((name) => name === "renderNested")).toHaveLength(NESTED_DEPTH + 1);
    expect(names.indexOf("walkEveryRow")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
    expect(names.indexOf("renderOpenMessages")).toBeLessThan(names.indexOf("renderNested"));
    expect(names.indexOf("recordStall")).toBeGreaterThan(names.lastIndexOf("renderNested"));
    expect(seen.frames.every((frame) => frame.line > 0 && frame.column > 0)).toBe(true);
    expect(names).not.toContain("readCallPath");
    expect(seen.frames.map((frame) => frame.file)).not.toContain("infinitary-freeze-capture");
    expect(after?.limit).toBe(3);
    expect(after?.format).toBe(appFormat);
    expect(after?.stack).toBe("app format: after the stall");
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  // A stall can run inside the app's own error formatting, where V8 formats
  // any stack read there as plain text, whatever formatter is set. The read
  // asks for the frames alone, so it names that stall as it names any other.
  it("names a stall held inside the app's own error formatting", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-formatting-"), "freezes.jsonl");
    const format = Error.prepareStackTrace;
    let formatted: unknown;
    const seen = await recordStall(recordPath, () => {
      Error.prepareStackTrace = function formatSlowly(error: Error) {
        renderOpenMessages(FREEZE_THRESHOLD_MS * 8);
        return `formatted slowly: ${error.message}`;
      };
      try {
        formatted = new Error("held").stack;
      } finally {
        Error.prepareStackTrace = format;
      }
    });

    const names = seen.frames.map((frame) => frame.name);
    expect(names.indexOf("walkEveryRow")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
    expect(names.indexOf("renderOpenMessages")).toBeLessThan(names.indexOf("formatSlowly"));
    expect(names).not.toContain("readCallPath");
    expect(formatted).toBe("formatted slowly: held");
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  it("names a stall as the recorder starts, armed before the app's own code loaded", async () => {
    // INF-2071: the app's entry arms the watchdog before the app's code
    // loads, and the core starts the recorder on it later, so a stall from
    // the recorder's first heartbeat is named however much code loaded in
    // between.
    armWatchdog();
    loadAppSizedCode();
    const recordPath = join(scratchDir("infinitary-freeze-armed-"), "freezes.jsonl");
    const seen = await recordStall(recordPath, () => renderOpenMessages(FREEZE_THRESHOLD_MS * 8), {
      arm: false,
    });

    const names = seen.frames.map((frame) => frame.name);
    expect(names).toContain("walkEveryRow");
    expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  // INF-2262: native CPU work can defer the inspector to subsequent short JS.
  // The observed location is retained without claiming where V8 must pause.
  it("retains capture timing through high-CPU native work followed by short JavaScript", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-native-"), "freezes.jsonl");
    let result = 0;
    const seen = await recordStall(recordPath, () => {
      const derived = pbkdf2Sync("disposable input", "disposable salt", 2_000_000, 32, "sha256");
      result = derived.readUInt8(0);
    });
    expect(result).toBeGreaterThanOrEqual(0);
    expect(seen.cpuMs).toBeGreaterThan(0);
    expect(Date.parse(seen.captureRequestedAt ?? "")).toBeGreaterThanOrEqual(Date.parse(seen.at));
    expect(Date.parse(seen.capturedAt ?? "")).toBeGreaterThanOrEqual(
      Date.parse(seen.captureRequestedAt ?? ""),
    );
    expect(seen.build).toEqual({
      computer: "disposable recorder process",
      version: "test",
      commit: null,
      mutable: true,
    });
    expect(readFreezes(recordPath)).toContainEqual(seen);
    console.log("Native work capture (location, not cause):", JSON.stringify(seen));
  });

  // INF-9755: with an alpha user's record of 1.5 MB, the watchdog rewrote it
  // twice before asking for the call path, and a third of the paths it read
  // came after their stall had ended, naming the work that ran next. Here the
  // stall start's rewrite cannot finish until the stall is over: its file is a
  // pipe nobody reads until then. The path read must still be the stall's own.
  it.runIf(process.platform !== "win32")(
    "asks for the call path before the record's rewrite, so a rewrite outlasting the stall still names it",
    async () => {
      const recordPath = join(scratchDir("infinitary-freeze-slow-rewrite-"), "freezes.jsonl");
      const held = holdFirstWrite(recordPath);
      const seen = await recordStall(recordPath, () => {
        setTimeout(held.release, FREEZE_THRESHOLD_MS);
        renderOpenMessages(FREEZE_THRESHOLD_MS * 4);
      });

      const names = seen.frames.map((frame) => frame.name);
      expect(names).toContain("walkEveryRow");
      expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
      expect(seen.uncertain).not.toBe("late");
      expect(await held.record()).toContainEqual(seen);
    },
  );

  // INF-17299: "The freeze recorder asks for the call path of every stall while
  // it goes on, even when its own write of the record waits on the disk." The
  // write of the first stall's start waits on a pipe nobody reads until a
  // second stall has come and gone.
  it.runIf(process.platform !== "win32")(
    "names a stall that comes and goes while the record's write waits on the disk",
    async () => {
      const recordPath = join(scratchDir("infinitary-freeze-held-write-"), "freezes.jsonl");
      const held = holdFirstWrite(recordPath);
      const beats = watchBeats();
      const lines = startRecording(recordPath);
      renderOpenMessages(FREEZE_THRESHOLD_MS * 4);
      await beats.next();
      holdAfterRest(FREEZE_THRESHOLD_MS * 4);
      await beats.next();
      expect(lines).toEqual([]);
      held.release();

      // By name: a busy runner can stall the main thread itself between the two.
      const of = (name: string) =>
        lines.find((line) => line.frames.some((frame) => frame.name === name));
      const [first, second] = await vi.waitFor(() => {
        const both = [of("renderOpenMessages"), of("holdAfterRest")];
        expect(both).toEqual([expect.anything(), expect.anything()]);
        return both;
      });
      expect(second?.uncertain).not.toBe("late");
      expect(await held.record()).toEqual(expect.arrayContaining([first, second]));
    },
  );

  it("marks a wait's names as uncertain by its low processor time", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-wait-"), "freezes.jsonl");
    // A synchronous wait outside JavaScript, as on another program.
    const seen = await recordStall(recordPath, () => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, FREEZE_THRESHOLD_MS * 8);
    });

    expect(seen.uncertain).toBe("waited");
    expect(seen.cpuMs * 2).toBeLessThan(seen.wallMs);
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  it("completes the same incident whose start was visible before recovery (INF-2205)", async () => {
    const dir = scratchDir("infinitary-freeze-start-");
    const recordPath = join(dir, "freezes.jsonl");
    const release = new Int32Array(new SharedArrayBuffer(4));
    const observer = new Worker(
      `
      const { parentPort, workerData } = require("node:worker_threads");
      const fs = require("node:fs");
      // It reads the record every millisecond, not on file events: on a Mac a
      // directory's watch delivers events only once it is live, which can be
      // after the watchdog wrote the start, and the start was never seen.
      const reading = setInterval(() => {
        if (!fs.existsSync(workerData.path)) return;
        const start = fs.readFileSync(workerData.path, "utf8").split("\\n").filter(Boolean)
          .map(JSON.parse).find(line => line.status === "started");
        if (!start) return;
        clearInterval(reading);
        parentPort.postMessage(start);
        Atomics.store(workerData.release, 0, 1);
        Atomics.notify(workerData.release, 0);
      });
      parentPort.postMessage("ready");
    `,
      { eval: true, workerData: { path: recordPath, release } },
    );
    try {
      // The observer reads before the recorder starts, so the hold follows
      // the recorder's first heartbeat with nothing between them.
      await once(observer, "message");
      const observed = once(observer, "message");
      const completed = await recordStall(recordPath, () => Atomics.wait(release, 0, 0, 3000));
      const [start] = await observed;
      expect(start).toEqual({
        incidentId: completed.incidentId,
        at: completed.at,
        status: "started",
        build: completed.build,
        ...(start.captureRequestedAt ? { captureRequestedAt: completed.captureRequestedAt } : {}),
        ...(start.capturedAt ? { capturedAt: completed.capturedAt } : {}),
        // The start has the speed before the stall; only the completion has the after.
        speed: { beforeNs: completed.speed?.beforeNs, fastestNs: start.speed?.fastestNs },
        // The start carries the system's newest memory reading, where the host gives one.
        ...(start.system
          ? { system: expect.objectContaining({ readAt: expect.any(String) }) }
          : {}),
        // The start carries load average and process scheduling facts, where the host gives them.
        ...(start.scheduling
          ? { scheduling: expect.objectContaining({ loadAvg: expect.any(Array) }) }
          : {}),
      });
      expect(readFreezes(recordPath)).toContainEqual(completed);
      console.info("Start observed before recovery:", JSON.stringify(start));
      console.info("Same incident completed:", JSON.stringify(completed));
    } finally {
      await observer.terminate();
    }
  });

  it("retains start before a native wait replies, then interruption after process death (INF-2205)", async () => {
    // Real recorder in a disposable Node process: no personal app or data.
    // Reuses the synchronous-wait fixture above, but never releases the wait.
    // The process enters the wait as soon as its recorder starts, so the
    // watchdog gets one heartbeat and records one stall, which never ends.
    // Given time to beat first, the process could stall before the wait, as
    // a busy runner makes it, and that stall could be the started line the
    // case reads, end before the kill and leave nothing to interrupt
    // (INF-2974).
    const dir = scratchDir("infinitary-freeze-interrupted-");
    const ENDED = "0.0.1-alpha.1";
    const recordPath = join(dir, "freezes.jsonl");
    await buildRecorder(dir);
    const entry = join(dir, "wait.mjs");
    writeFileSync(
      entry,
      `import { FreezeRecorder } from "./recorder.mjs";
      const recorder = new FreezeRecorder({
        recordPath: process.argv[2],
        build: { computer: "disposable recorder process", version: "${ENDED}", commit: null, mutable: true },
        onFreeze() {},
      });
      recorder.start();
      console.log("waiting");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);`,
    );
    const child = spawn(process.execPath, [entry, recordPath], {
      env: hostEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const ended = once(child, "exit");
    try {
      await once(child.stdout, "data");
      // It reads the record every millisecond, not on file events: on a Mac a
      // directory's watch delivers events only once it is live, which can be
      // after the watchdog wrote the start, and the start was never seen.
      const started = await new Promise<FreezeIncident>((done) => {
        const reading = setInterval(() => {
          if (!existsSync(recordPath)) return;
          const found = readFreezes(recordPath).find((line) => line.status === "started");
          if (found) {
            clearInterval(reading);
            done(found);
          }
        }, 1);
      });
      expect(started).not.toHaveProperty("wallMs");
      expect(started).not.toHaveProperty("cpuMs");
      expect(started).not.toHaveProperty("frames");
      console.info("Before native wait replies:", JSON.stringify(started));
      child.kill("SIGKILL");
      await ended;
      // The watchdog rewrites a start as its capture facts arrive, each time
      // with the system's newest memory reading (docs/freeze-recorder.md,
      // "The record"), so the start read above can be an earlier snapshot
      // than the one the process died with, which recovery keeps (INF-7713).
      const last = readFreezes(recordPath).find((line) => line.incidentId === started.incidentId);
      const { system: _readingThen, ...observed } = started;
      expect(last).toMatchObject(observed);
      console.info("At process death:", JSON.stringify(last));
      // The next version's first start recovers the stall, then summarizes
      // the version that had it, counting it (INF-3044).
      let interrupted: FreezeIncident | undefined;
      const summaries = await new Promise<VersionSummary[]>((done) => {
        recorder = new FreezeRecorder({
          recordPath,
          onFreeze: (line) => {
            interrupted ??= line;
          },
          tally: new FreezeTally(join(dir, "freeze-tally.json"), `${ENDED}-next`),
          onVersionsEnded: done,
        });
        recorder.start();
      });
      if (!interrupted) throw new Error("no stall was recovered before the summary");
      expect(summaries).toMatchObject([
        { version: ENDED, interrupted: 1, stalls: 0, example: { incidentId: started.incidentId } },
      ]);
      expect(interrupted).toMatchObject({ ...last, status: "interrupted" });
      expect(interrupted).toHaveProperty("interruptedAt");
      expect(interrupted).not.toHaveProperty("completedAt");
      expect(interrupted).not.toHaveProperty("wallMs");
      expect(interrupted).not.toHaveProperty("cpuMs");
      const kept = readFileSync(recordPath, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(kept).toContainEqual(interrupted);
      expect(kept.filter((line) => line.incidentId === started.incidentId)).toEqual([interrupted]);
      console.info("After isolated process restart:", JSON.stringify(interrupted));
    } finally {
      child.kill("SIGKILL");
      await ended;
    }
  });

  // INF-7493: with a record an alpha user's size, stalls just past the line
  // were recorded 8 to 16 ms longer than the main thread's real gap, the
  // watchdog's own record writes counted in, and many, whatever the record's
  // size, were never recorded.
  it("records every gap just past the line at its real length, with a full record", async () => {
    const stamps = watchHeartbeatStamps();
    for (const ms of [FREEZE_THRESHOLD_MS + 3, FREEZE_THRESHOLD_MS + 6, FREEZE_THRESHOLD_MS + 9]) {
      recorder?.stop();
      stamps.length = 0;
      const recordPath = join(scratchDir("infinitary-freeze-length-"), "freezes.jsonl");
      fillRecord(recordPath);
      const seen = await recordStall(recordPath, () => walkEveryRow(ms));

      // The recorder beats as it starts and next once the hold is over.
      const gap = firstHeartbeatGapMs(stamps);
      expect(gap).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS);
      expect(Math.abs(seen.wallMs - gap)).toBeLessThanOrEqual(2);
      expect(readFreezes(recordPath)).toContainEqual(seen);
    }
  });

  // INF-7493: a gap that falls while the watchdog cannot look, here because it
  // hears of the recorder only once the gap is over, is recorded from its
  // ending heartbeat, at its real length and with no names.
  it("records a gap the watchdog could not see while it lasted", async () => {
    const beats = watchBeats();
    const recordPath = join(scratchDir("infinitary-freeze-unseen-"), "freezes.jsonl");
    const { gaps, hear } = keepFromWatchdog();
    const lines = startRecording(recordPath);
    walkEveryRow(FREEZE_THRESHOLD_MS + 5);
    await beats.next();
    const [gap] = gaps;
    hear();
    const seen = await vi.waitFor(() => {
      const [line] = lines;
      assert(line, "Expected the gap's line");
      return line;
    });

    assert(gap !== undefined, "Expected the hold's gap among the kept heartbeats");
    expect(Math.abs(seen.wallMs - gap)).toBeLessThanOrEqual(2);
    expect(seen.frames).toEqual([]);
    expect(seen).not.toHaveProperty("captureRequestedAt");
    expect(readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId)).toEqual([
      seen,
    ]);
  });

  // INF-15537's approved plan, part quiet-heartbeat: the heartbeat posts the
  // watchdog a message only when it ends a silence near the line, and the
  // four test spins must still be timed as the recorder timed them when it
  // posted every beat. A prototype that slept between looks read its own
  // sleep as a pause and recorded none of them. Each spin starts right after
  // a heartbeat, so the 40 ms one stays under the line.
  it("times spins of 150, 80, 60 and 40 ms by the heartbeats around them, at rest between", async () => {
    const posted = watchLateHeartbeats();
    const beats = watchBeats();
    const recordPath = join(scratchDir("infinitary-freeze-spins-"), "freezes.jsonl");
    const lines = startRecording(recordPath);
    for (const ms of [150, 80, 60, 40]) {
      await rest(400);
      await beats.next();
      spinMainThread(ms);
    }
    const gaps = await vi.waitFor(() => {
      const late = posted
        .map(({ at, before }) => Number(at - before) / 1_000_000)
        .filter((gap) => gap >= FREEZE_THRESHOLD_MS);
      expect(lines).toHaveLength(late.length);
      return late;
    });

    // Every gap at or past the line, and only those, is a stall of its length.
    lines.forEach((line, at) => {
      expect(Math.abs(line.wallMs - (gaps[at] ?? Number.NaN))).toBeLessThanOrEqual(2);
    });
    const spun = lines.filter((line) =>
      line.frames.some((frame) => frame.name === "spinMainThread"),
    );
    expect(spun).toHaveLength(3);
    spun.forEach((line, at) => {
      expect(line.wallMs).toBeGreaterThanOrEqual([150, 80, 60][at] ?? Number.NaN);
      expect(line.cpuMs).toBeGreaterThan(0);
      // The record rounds each to the millisecond on its own.
      expect(line.cpuMs).toBeLessThanOrEqual(line.wallMs + 1);
    });
  });

  // INF-15537's quiet-heartbeat part: the speed probe and the collections a
  // stall notes still describe the span from the heartbeat before it. After
  // the recorder rests, collections, 128 MB brought in, five task writes and
  // a step's run come before that heartbeat, and none of them is the stall's.
  it("notes only what came after the heartbeat before a stall, once the recorder has rested", async () => {
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    const beats = watchBeats();
    const recordPath = join(scratchDir("infinitary-freeze-rested-"), "freezes.jsonl");
    let writes = 0;
    const steps = new PassSteps();
    const lines = startRecording(recordPath, {
      taskWrites: () => writes,
      steps: {
        source: steps,
        recordPath: join(scratchDir("infinitary-freeze-rested-passes-"), "minute-passes.jsonl"),
      },
    });
    await rest(1_200);
    steps.run("idle-ladder", () => walkEveryRow(5));
    const bytes = 128 * 1024 * 1024;
    const held = Buffer.allocUnsafe(bytes).fill(1);
    collect();
    collect();
    writes += 5;
    await beats.next();
    await beats.next();
    const probeBefore = beats.probes.at(-1);
    const rssBefore = process.memoryUsage.rss();
    steps.run("board-push", () => holdAfterRest(FREEZE_THRESHOLD_MS * 4));
    const seen = await vi.waitFor(() => {
      const line = lines.find((each) =>
        each.frames.some((frame) => frame.name === "holdAfterRest"),
      );
      assert(line, "Expected the hold's stall");
      return line;
    });

    expect(held.length).toBe(bytes);
    expect(seen.speed?.beforeNs).toBe(probeBefore);
    expect(seen.gc?.fullMs ?? 0).toBe(0);
    // Resident memory before the stall is the beat's, read with the 128 MB
    // already in. The process grew 70 MB during the hold on a loaded
    // computer with nothing touching the buffer, so growth is not judged.
    expect(Math.abs((seen.paging?.rssBeforeBytes ?? 0) - rssBefore)).toBeLessThan(bytes / 2);
    expect(seen.taskWrites).toBe(0);
    expect(seen.step?.ran?.map((each) => each.name)).toEqual(["board-push"]);
  });

  // INF-15537's quiet-heartbeat part: a gap the watchdog could not see takes
  // its processor time from the heartbeat just before it, which the ending
  // heartbeat carries, never from an older message: counted from the
  // recorder's first beat, the shorter hold before it would be in it too.
  it("counts only the processor time after the heartbeat before a gap the watchdog could not see", async () => {
    const beats = watchBeats();
    const recordPath = join(scratchDir("infinitary-freeze-unseen-cpu-"), "freezes.jsonl");
    const { gaps, hear } = keepFromWatchdog();
    const lines = startRecording(recordPath);
    walkEveryRow(FREEZE_THRESHOLD_MS - 20);
    await beats.next();
    walkEveryRow(FREEZE_THRESHOLD_MS + 5);
    await beats.next();
    // A busy computer can stretch the first hold past the line too, so the second's is the last.
    const last = gaps.length - 1;
    hear();
    const seen = await vi.waitFor(() => {
      const line = lines[last];
      assert(line, "Expected the gap's line");
      return line;
    });

    expect(seen.frames).toEqual([]);
    expect(seen.wallMs).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS + 5);
    expect(seen.cpuMs).toBeGreaterThan(0);
    // The record rounds each to the millisecond on its own.
    expect(seen.cpuMs).toBeLessThanOrEqual(seen.wallMs + 1);
  });

  // INF-15537's quiet-heartbeat part, and docs/freeze-recorder.md: a pause of
  // the whole process is no freeze. The watchdog sleeps until a silence would
  // reach the line, and only a look the line or more past its due time is a
  // pause, so a process stopped 300 ms at rest, well past that, records no stall.
  it.skipIf(process.platform === "win32")(
    "records no stall while the whole process is stopped",
    async () => {
      const dir = scratchDir("infinitary-freeze-stopped-");
      const recordPath = join(dir, "freezes.jsonl");
      await buildRecorder(dir);
      const entry = join(dir, "rest.mjs");
      writeFileSync(
        entry,
        `import { FreezeRecorder } from "./recorder.mjs";
        const recorder = new FreezeRecorder({
          recordPath: process.argv[2],
          build: { computer: "disposable recorder process", version: "test", commit: null, mutable: true },
          onFreeze() {},
        });
        recorder.start();
        setInterval(() => {}, 1000);
        setTimeout(() => console.log("resting"), 500);`,
      );
      const child = spawn(process.execPath, [entry, recordPath], {
        env: hostEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      });
      const ended = once(child, "exit");
      const stopMs = 300;
      try {
        await once(child.stdout, "data");
        child.kill("SIGSTOP");
        await rest(stopMs);
        child.kill("SIGCONT");
        await rest(500);
      } finally {
        child.kill("SIGKILL");
        await ended;
      }

      const covering = readFreezes(recordPath).filter(
        (line) => "wallMs" in line && line.wallMs >= stopMs,
      );
      expect(covering).toEqual([]);
    },
  );

  it("keeps the newest lines and drops the oldest once the record is full", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-full-"), "freezes.jsonl");
    const old: FreezeLine[] = Array.from({ length: RECORD_MAX_LINES }, (_, index) => ({
      at: new Date(Date.UTC(2026, 9, 31, 0, 0, index)).toISOString(),
      wallMs: 1_020,
      cpuMs: 990,
      frames: [{ name: "taskIdsWithRef", file: "index.js", line: 4021, column: 17 }],
    }));
    writeFileSync(recordPath, `${old.map((each) => JSON.stringify(each)).join("\n")}\n`);
    const seen = await recordStall(recordPath, () => renderOpenMessages(FREEZE_THRESHOLD_MS * 8));

    const record = readFreezes(recordPath);
    expect(record).toHaveLength(RECORD_MAX_LINES);
    expect(record).toContainEqual(seen);
    expect(record).not.toContainEqual(old[0]);
    expect(record).toContainEqual(old.at(-1));
  });

  // INF-16354: the watchdog unrefs its worker as it starts, and the recorder's first "message"
  // listener refs it again in Node, so a plain Node process that started a recorder stayed alive
  // after its own work ended, until it stopped the recorder. The recorder holds nothing open, as
  // its heartbeat holds nothing. Node lists a worker's hold among the process's active resources
  // as one more "MessagePort".
  it("keeps no process alive once it has started watching", () => {
    const before = process.getActiveResourcesInfo();
    recorder = new FreezeRecorder({
      recordPath: join(scratchDir("infinitary-freeze-no-hold-"), "freezes.jsonl"),
      onFreeze: () => {},
    });
    recorder.start();
    expect(process.getActiveResourcesInfo()).toEqual(before);
  });
});

// INF-2392's plan, step 1: the alpha recorder also reads the main process's
// memory, split between native and JavaScript, from the moment it starts.
describe("the recorder's memory reading", () => {
  it("starts with the recorder and takes a reading at once", async () => {
    const recordPath = join(scratchDir("infinitary-memory-start-"), "memory.jsonl");
    const footprint = vi.fn(async () => 1024 * 1024 * 1024);
    recorder = new FreezeRecorder({
      recordPath: join(scratchDir("infinitary-memory-freeze-"), "freezes.jsonl"),
      onFreeze: () => {},
      memory: { recordPath, footprint },
    });
    recorder.start();
    await expect.poll(() => readMemoryRecord(recordPath)).toHaveLength(1);
    expect(readMemoryRecord(recordPath)[0]).toMatchObject({
      pid: process.pid,
      footprintBytes: 1024 * 1024 * 1024,
    });
    expect(footprint).toHaveBeenCalledOnce();
  });

  // INF-7202's diagnosis plan: each memory reading also carries the system's
  // memory pressure and swap, the watchdog's newest reading.
  it.runIf(process.platform === "darwin" || process.platform === "linux")(
    "carries the system's newest memory reading in each later reading",
    async () => {
      const recordPath = join(scratchDir("infinitary-memory-system-"), "memory.jsonl");
      vi.useFakeTimers({ toFake: ["setInterval"] });
      try {
        armWatchdog();
        recorder = new FreezeRecorder({
          recordPath: join(scratchDir("infinitary-memory-system-freeze-"), "freezes.jsonl"),
          onFreeze: () => {},
          memory: { recordPath },
        });
        recorder.start();
        await expect.poll(() => readMemoryRecord(recordPath)).toHaveLength(1);
        // The system's reading comes from a thread the fake clock does not reach, and a
        // reading the recorder took before it came never gains it. So each try takes one
        // more and judges that one.
        await vi.waitFor(async () => {
          const taken = readMemoryRecord(recordPath).length;
          vi.advanceTimersByTime(MEMORY_READING_MS);
          await expect.poll(() => readMemoryRecord(recordPath).length).toBeGreaterThan(taken);
          expect(readMemoryRecord(recordPath).at(-1)?.system).toBeDefined();
        });
      } finally {
        vi.useRealTimers();
      }
      expect(readMemoryRecord(recordPath).at(-1)?.system?.swapTotalBytes).toBe(systemSwapTotal());
    },
  );
});

// INF-16197: a merge batch's Linux run failed the alpha boot test's removal of
// the app's folder with ENOTEMPTY after the core's dispose resolved, while the
// recorder's threads, which write there, could still run. Each case has one
// writer underway as the stop comes; the threads decide how far it got.
describe("stopping the recorder", () => {
  const BUILD = {
    computer: "disposable recorder process",
    version: "test",
    commit: null,
    mutable: true,
  };
  const UNDERWAY = [
    "nothing",
    "a memory reading being taken",
    "a minute pass being written",
    "a stall's start being written",
    "the tally being written",
  ] as const;

  it.each(UNDERWAY)(
    "ends every writer before its stop resolves, with %s underway",
    async (underway) => {
      const dir = scratchDir("infinitary-freeze-stop-");
      const threads = watchFreezeThreads();
      const steps = new PassSteps();
      const tally = new FreezeTally(join(dir, "freeze-tally.json"), BUILD.version, BUILD);
      armWatchdog();
      const stopping = new FreezeRecorder({
        recordPath: join(dir, "freezes.jsonl"),
        build: BUILD,
        onFreeze: () => {},
        tally,
        steps: { source: steps, recordPath: join(dir, "minute-passes.jsonl") },
        memory: {
          recordPath: join(dir, "memory.jsonl"),
          ...(underway === "a memory reading being taken"
            ? { footprint: () => new Promise<number | null>(() => {}) }
            : {}),
        },
      });
      stopping.start();
      if (underway === "a minute pass being written") {
        steps.passStarted();
        steps.run("check-watch", () => walkEveryRow(2));
        steps.passStarted();
      }
      if (underway === "a stall's start being written") walkEveryRow(FREEZE_THRESHOLD_MS * 3);
      if (underway === "the tally being written") {
        tally.add({
          incidentId: "fz-stop",
          status: "completed",
          at: new Date().toISOString(),
          build: BUILD,
          wallMs: 180,
          cpuMs: 170,
          frames: [{ name: "listFeed", file: "index.js", line: 52_310, column: 11 }],
        });
        tally.flush();
      }
      await stopping.stop();
      expect(threads.seen()).toEqual(["tally", "watchdog"]);
      expect(threads.running()).toEqual([]);
    },
  );
});

// INF-17458: the alpha app ended at 4:25 AM while the watchdog joined a day of minute passes into
// one text, 38,107,354 bytes in the file and twice that as text, since one letter outside Latin-1
// makes every letter of a text take two bytes. INF-17478's ask: write each pass and each stall
// "without building one text that grows with the whole record".
describe("writing a record that is already full", () => {
  /** A day of passes as INF-17479 measured them on that computer: 234 step runs a line, about 26 KB. */
  function fillPasses(path: string): void {
    const names = ["board-push", "presentation-refresh", "card-order"];
    for (let line = 0; line < PASS_RECORD_MAX_LINES; line += 1) {
      const steps = Array.from({ length: 234 }, (_, run) => ({
        name: names[run % names.length],
        startMs: run * 251.3,
        syncMs: 12.4,
        cpuMs: 11.9,
        triggers: ["task:progress@turn-end", line === 700 && run === 0 ? "ж" : "inbox"],
      }));
      const at = new Date(Date.UTC(2026, 11, 23, 12, line)).toISOString();
      appendFileSync(path, `${JSON.stringify({ at, steps })}\n`);
    }
  }

  /**
   * Runs the recorder in a process of its own until `done` answers, and ends
   * it. `flags` are the process's own, which its threads take too.
   */
  async function recordInProcess(
    dir: string,
    flags: string[],
    body: string,
    done: () => boolean,
  ): Promise<void> {
    await buildRecorder(dir);
    const entry = join(dir, "record.mjs");
    writeFileSync(
      entry,
      `import { FreezeRecorder } from "./recorder.mjs";
      const [recordPath, passPath] = process.argv.slice(2);
      let listener;
      const recorder = new FreezeRecorder({
        recordPath,
        onFreeze() {},
        steps: { source: { listen(to) { listener = to; return () => {}; } }, recordPath: passPath },
      });
      recorder.start();
      setInterval(() => {}, 1000);
      ${body}`,
    );
    const child = spawn(
      process.execPath,
      [...flags, entry, join(dir, "freezes.jsonl"), join(dir, "minute-passes.jsonl")],
      { env: hostEnv(), stdio: "ignore" },
    );
    const ended = once(child, "exit");
    try {
      await expect.poll(done).toBe(true);
    } finally {
      child.kill("SIGKILL");
      await ended;
    }
  }

  it("adds a pass to a day of passes in a thread with less memory than the day takes", async () => {
    const dir = scratchDir("infinitary-freeze-day-of-passes-");
    const passPath = join(dir, "minute-passes.jsonl");
    fillPasses(passPath);
    const day = statSync(passPath).size;
    expect(day).toBeGreaterThan(35_000_000);
    const at = "2026-12-24T12:00:00.000Z";
    const added = `${JSON.stringify({ at, steps: [] })}\n`;

    // 32 MB of heap, less than the day's bytes and under half of its text.
    await recordInProcess(
      dir,
      ["--max-old-space-size=32"],
      `listener.pass({ at: "${at}", steps: [] });`,
      () => statSync(passPath).size === day + added.length,
    );
    expect(readPasses(passPath).at(-1)).toEqual({ at, steps: [] });
  });

  it("asks for no text longer than one line to write a stall in a full record", async () => {
    const dir = scratchDir("infinitary-freeze-stall-text-");
    const recordPath = join(dir, "freezes.jsonl");
    fillRecord(recordPath);
    const longestLine = Math.max(
      ...readFileSync(recordPath, "utf8")
        .split("\n")
        .map((line) => line.length),
    );
    // Loaded into each of the process's threads before its own code: it keeps
    // the length of the longest text a thread beside the main one joins or
    // hands to a file.
    const watchTexts = join(dir, "watch-texts.cjs");
    const longestPath = join(dir, "longest");
    writeFileSync(
      watchTexts,
      `const fs = require("node:fs");
      const { isMainThread } = require("node:worker_threads");
      if (!isMainThread) {
        const { join } = Array.prototype;
        const { writeFileSync, writeSync, writevSync } = fs;
        let longest = 0;
        const saw = (text) => {
          if (!(text?.length > longest)) return;
          longest = text.length;
          writeFileSync(${JSON.stringify(longestPath)}, String(longest));
        };
        Array.prototype.join = function (by) { const text = join.call(this, by); saw(text); return text; };
        fs.writeFileSync = (file, text, ...rest) => { saw(text); return writeFileSync(file, text, ...rest); };
        fs.writeSync = (file, text, ...rest) => { saw(text); return writeSync(file, text, ...rest); };
        fs.writevSync = (file, texts, ...rest) => { texts.forEach(saw); return writevSync(file, texts, ...rest); };
      }`,
    );
    const completed = () =>
      readFreezes(recordPath).some((line) => "wallMs" in line && line.wallMs >= 400);
    expect(completed()).toBe(false);

    await recordInProcess(
      dir,
      ["--require", watchTexts],
      `setTimeout(() => { const until = performance.now() + 400; while (performance.now() < until); }, 200);`,
      completed,
    );
    expect(readFreezes(recordPath)).toHaveLength(RECORD_MAX_LINES);
    // The line and its newline.
    expect(Number(readFileSync(longestPath, "utf8"))).toBeLessThanOrEqual(longestLine + 1);
  });
});

/** The system's swap total in bytes, as the system itself answers here. */
function systemSwapTotal(): number {
  if (process.platform === "linux") {
    const found = /^SwapTotal:\s+(\d+) kB/m.exec(readFileSync("/proc/meminfo", "utf8"));
    return Number(found?.[1]) * 1024;
  }
  const swap = /total = ([\d.]+)M/.exec(
    execFileSync("/usr/sbin/sysctl", ["-n", "vm.swapusage"], { env: hostEnv() }).toString(),
  );
  return Math.round(Number(swap?.[1]) * 1024 * 1024);
}
