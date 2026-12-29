import { createRequire } from "node:module";
import { GCProfiler } from "node:v8";
import type { Worker } from "node:worker_threads";
import { forgeOf } from "@shared/forge";
import { type SourceIdentity, sourceIdentitySchema } from "@shared/selfSource";
import { z } from "zod";
import releaseConfig from "../../../packaging/release-source.json" with { type: "json" };
import type { TypedWake } from "../orchestrator/wakes";
import { unpackedAsarPath } from "../plainFs";
import type { VersionSummary } from "./freezeTally";
import { closeKoffi, newKoffiGate } from "./koffiGate";
import { MemoryRecorder, type ProgramMemory } from "./memoryRecorder";
import type { PassSteps, RunEnded, StepMark } from "./passSteps";
import { type SystemMemory, systemMemorySchema } from "./systemMemory";
import { takeWatchdog } from "./watchdog";

/**
 * The freeze recorder (docs/freeze-recorder.md; INF-2061's plan, built as
 * INF-2066). A watchdog thread beside the app's main thread notices when the
 * main thread misses its heartbeat, asks V8 once for the JavaScript call path
 * the main thread is running. It persists a start before replies, then
 * completes the same incident in a bounded local record: when, how long
 * between heartbeats, how much of that the main
 * thread's own processor time was, and the function names. It records no
 * arguments, values or text.
 */

/**
 * The main thread's heartbeat to the watchdog: a fifth of the line, so a
 * stall at the line is told from one missed beat.
 */
export const HEARTBEAT_MS = 10;
/**
 * A main thread silent this long is frozen: INF-2078's plan, the stall a
 * person feels as a missed frame or two while typing or scrolling.
 */
export const FREEZE_THRESHOLD_MS = 50;
/** The record keeps the newest lines; older ones drop, so it never grows past this. */
export const RECORD_MAX_LINES = 500;
/** The minute pass record keeps the newest day of passes, one a minute; older ones drop once it is a tenth over. */
export const PASS_RECORD_MAX_LINES = 1_440;

/**
 * The speed probe's fixed work: about 6 microseconds on a Mac's fast core,
 * so a heartbeat every 10 ms spends well under a thousandth of the main
 * thread on it.
 */
const SPEED_PROBE_ROUNDS = 4_000;
/** The app's windows are read every this many heartbeats, 100 ms apart. */
const WINDOW_READ_BEATS = 10;

/**
 * What one heartbeat took on the main thread: its stamp, the speed probe's
 * time, the step mark standing then, the main thread's processor time, the
 * whole process's page faults, resident memory, file system reads and
 * voluntary context switches, and the committed task writes.
 */
type BeatReading = {
  at: bigint;
  probeNs: number;
  step?: StepMark;
  cpu: NodeJS.CpuUsage;
  memory: { major: number; minor: number; rss: number; fsRead: number; voluntary: number };
  taskWrites?: number;
};

/** Whether the app's windows were shown at a pause (`Host.windowState`). */
export const windowStateSchema = z.enum(["focused", "visible", "hidden", "none"]);
export type WindowState = z.infer<typeof windowStateSchema>;

/**
 * How fast the main thread ran around a pause: the speed probe's time in the
 * heartbeat before the stall and the one that ended it, and the fastest the
 * probe ran in this run so far. A before or after several times the fastest
 * is the main thread running slowly, not doing more work.
 */
const speedSchema = z.object({
  beforeNs: z.number().int().nonnegative(),
  afterNs: z.number().int().nonnegative().optional(),
  fastestNs: z.number().int().nonnegative(),
});

/**
 * The minute pass's step the main thread was running when a stall began, and
 * the steps whose promised work had not settled yet (`./passSteps.ts`).
 * Unsettled work only says the stall fell while it was outstanding, not that
 * it ran then.
 */
const stepSchema = z.object({
  running: z.string().optional(),
  triggers: z.array(z.string()).optional(),
  unsettled: z.array(z.string()).optional(),
  // The steps that ran in a completed stall, by name: their runs, and their
  // own time and processor time less that of steps inside them, most first.
  // Their sum against `wallMs` is the share of the stall the steps account for.
  ran: z
    .array(
      z.object({
        name: z.string(),
        runs: z.number().int().positive(),
        ms: z.number().nonnegative(),
        cpuMs: z.number().nonnegative(),
        triggers: z.array(z.string()).optional(),
      }),
    )
    .optional(),
});

/** macOS QoS band derived from the core's Mach scheduling priority. */
export const qosClassSchema = z.enum([
  "user-interactive",
  "user-initiated",
  "default",
  "utility",
  "background",
  "maintenance",
]);

/** System load average, process scheduling priority/QoS, and on-CPU share for a stall. */
const schedulingSchema = z.object({
  loadAvg: z
    .tuple([z.number().nonnegative(), z.number().nonnegative(), z.number().nonnegative()])
    .optional(),
  priority: z.number().int().optional(),
  nice: z.number().int().optional(),
  qos: qosClassSchema.optional(),
  cpuShare: z.number().nonnegative().optional(),
});

/**
 * The newest time the computer slept before or during a stall, as the
 * watchdog saw it: its wall clock ran on while its monotonic clock, which
 * stops while the computer sleeps, did not. A clock set by hand reads the
 * same way.
 */
const sleepSchema = z.object({
  wokeAt: z.string(),
  sleptMs: z.number().int().nonnegative(),
});

/**
 * The whole process's page faults between the heartbeat before a stall and
 * the one that ended it, and its resident memory at each: `majorFaults` are
 * pages it waited on the disk for, from a file or swap, and `minorFaults`
 * the rest. Resident memory growing across a stall is memory paged back in.
 */
const pagingSchema = z.object({
  majorFaults: z.number().int().nonnegative(),
  minorFaults: z.number().int().nonnegative(),
  rssBeforeBytes: z.number().int().nonnegative(),
  rssAfterBytes: z.number().int().nonnegative(),
});

/**
 * The whole process's file system reads and voluntary context switches
 * between the heartbeat before a stall and the one that ended it, as the
 * operating system counts them for every thread, the watchdog's own included.
 * Each system counts them differently. On Linux, `fileReads` are block reads
 * from storage, so a read the file cache serves adds none, and
 * `voluntarySwitches` are every time a thread gave up the processor to wait.
 * On macOS, `fileReads` count only file system bookkeeping read through the
 * buffer cache, never a file's contents, and `voluntarySwitches` count only
 * waits in the kernel's file and pipe layer, such as on a read from the disk
 * or a pipe, never on a lock, a timer or `Atomics.wait`: there many switches
 * in a stall mostly off the processor is a wait on the disk or a pipe, and
 * few is a wait on something else.
 */
const waitsSchema = z.object({
  fileReads: z.number().int().nonnegative(),
  voluntarySwitches: z.number().int().nonnegative(),
});

/**
 * The main thread's garbage collections between the heartbeat before a stall
 * and the one that ended it, as V8's collection profiler timed them on the
 * main thread: `ms`, every collection's pause in all, `fullMs`, the part spent
 * in full collections (mark-sweep-compact), and `count`, how many there were.
 * Their time is part of the stall's `wallMs` and `cpuMs`.
 */
const gcSchema = z.object({
  ms: z.number().int().nonnegative(),
  fullMs: z.number().int().nonnegative(),
  count: z.number().int().positive(),
});
export type GcReading = z.infer<typeof gcSchema>;

/**
 * How long the main thread was ready to run and had no processor
 * (`./readyTime.ts`): `ms` of the `overMs` it was read in, from `samples`
 * readings, all inside the stall. The readings start once the stall is
 * noticed, so `overMs` is shorter than `wallMs`. With no such time the line
 * says why, never zero: `system`, this system gives no such reading;
 * `failed`, it should have and did not; `missed`, fewer than two readings
 * fell inside the stall.
 */
const readySchema = z.union([
  z.object({
    ms: z.number().int().nonnegative(),
    overMs: z.number().int().nonnegative(),
    samples: z.number().int().min(2),
  }),
  z.object({ unavailable: z.enum(["system", "failed", "missed"]) }),
]);

const frameSchema = z.object({
  name: z.string(),
  file: z.string(),
  line: z.number().int(),
  column: z.number().int(),
});

/**
 * The main thread's native call path in a stall that went on for seconds with
 * no JavaScript frame read (`./nativeSample.ts`), innermost first: `samples`
 * is how many stacks were taken, all inside the stall, and each frame's how
 * many of them it was in. A library that ships without a function's name gives
 * the nearest name before it, so `offset`, the bytes past that name's start,
 * runs far past any real function there; for an unnamed function, `???`, it is
 * the bytes past the library's start.
 */
export const nativeStackSchema = z.object({
  samples: z.number().int().positive(),
  frames: z.array(
    z.object({
      name: z.string(),
      library: z.string(),
      samples: z.number().int().positive(),
      offset: z.number().int().nonnegative().optional(),
    }),
  ),
});

/** When a native sample was asked for, and its stack once read; asked with no stack is a sample that failed or outlasted the stall. */
const nativeFacts = {
  nativeRequestedAt: z.string().optional(),
  native: nativeStackSchema.optional(),
};

/**
 * One recorded stall. `frames` is the call path, innermost first. `uncertain`
 * says the names may not be where the time went: `waited`, the main thread
 * spent under half the stall on its own processor, so it was waiting on
 * something outside JavaScript and the names were read after the wait;
 * `late`, the names were read only after the stall had ended, from code that
 * ran later.
 */
export const freezeLineSchema = z.object({
  incidentId: z.string().optional(),
  status: z.literal("completed").optional(),
  completedAt: z.string().optional(),
  at: z.string(),
  build: sourceIdentitySchema.optional(),
  wallMs: z.number().int().nonnegative(),
  cpuMs: z.number().int().nonnegative(),
  frames: z.array(frameSchema),
  // Optional for old records and captures that were never requested or received.
  captureRequestedAt: z.string().optional(),
  capturedAt: z.string().optional(),
  uncertain: z.enum(["waited", "late"]).optional(),
  // Optional for old records and processes with no windows to read.
  window: windowStateSchema.optional(),
  speed: speedSchema.optional(),
  // Optional for old records and stalls outside every step.
  step: stepSchema.optional(),
  // Optional for old records and runs whose computer has not slept.
  sleep: sleepSchema.optional(),
  // Optional for old records.
  paging: pagingSchema.optional(),
  // Optional for old records.
  waits: waitsSchema.optional(),
  // Optional for old records only.
  ready: readySchema.optional(),
  // Optional for old records and stalls with no collection in them.
  gc: gcSchema.optional(),
  // Optional for old records, hosts with no such reading, and stalls before the first one.
  system: systemMemorySchema.optional(),
  // Optional for old records and hosts where scheduling/load readings are unavailable.
  scheduling: schedulingSchema.optional(),
  // Optional for old records and recorders without a task-write counter.
  taskWrites: z.number().int().nonnegative().optional(),
  // Optional for old records, hosts with no sampler, and stalls that were short or named in JavaScript.
  ...nativeFacts,
});
export type FreezeLine = z.infer<typeof freezeLineSchema>;

/** An unfinished stall retains capture timing and a native sample, but has no measured end, processor time or JavaScript frames. */
export const freezeIncidentSchema = z.union([
  freezeLineSchema,
  z.object({
    incidentId: z.string(),
    status: z.enum(["started", "interrupted"]),
    at: z.string(),
    interruptedAt: z.string().optional(),
    build: sourceIdentitySchema.optional(),
    captureRequestedAt: z.string().optional(),
    capturedAt: z.string().optional(),
    window: windowStateSchema.optional(),
    speed: speedSchema.optional(),
    step: stepSchema.optional(),
    sleep: sleepSchema.optional(),
    system: systemMemorySchema.optional(),
    scheduling: schedulingSchema.optional(),
    ...nativeFacts,
  }),
]);
export type FreezeIncident = z.infer<typeof freezeIncidentSchema>;

/**
 * The captain's project that is Infinitary's own source, by where it lives,
 * or undefined: the first mate offers a fix task only when there is one
 * (the captain's answer on INF-2061).
 */
export function infinitaryProject<T extends { id: string; name: string; origin: string | null }>(
  projects: readonly T[],
  repository = releaseConfig.repository,
): T | undefined {
  const [owner, name] = repository.toLowerCase().split("/");
  return projects.find((project) => {
    const where = forgeOf(project.origin);
    return (
      where.host === "github.com" &&
      where.owner?.toLowerCase() === owner &&
      where.name?.toLowerCase() === name
    );
  });
}

/**
 * The alpha recorder's automatic summary of one installed version's stalls,
 * every run of it on this computer, sent when the app first starts on the
 * next version (INF-3044's plan), once per version through the durable
 * inbox, independent of call path, restart or dismissal (INF-2205).
 */
export function freezeWake(
  summary: VersionSummary,
  project: { id: string; name: string },
): TypedWake {
  return {
    facts: {
      kind: "freeze-recorded",
      project: { id: project.id, name: project.name },
      summary,
    },
    once: `freeze-recorded:version:${summary.version}`,
  };
}

/**
 * What the recorder keeps its per-version tally in (`./freezeTally.ts`,
 * `FreezeTally`): a run's start, its awake time, each stall, and the
 * earlier versions taken out once recovery is done.
 */
export type TallyKeeper = {
  startRun(): void;
  ran(ms: number): void;
  add(line: FreezeIncident): void;
  /** Keeps the native sample that reached a stall already added; it counts nothing again. */
  sampled(line: FreezeLine): void;
  takeEarlier(): Promise<VersionSummary[]>;
  flush(): void;
  /** Writes what is left; nothing counts after it, and nothing writes the tally once it resolves. */
  stop(): Promise<void>;
};

/** How often the recorder adds the run's awake time to the tally and writes it. */
export const TALLY_WRITE_MS = 60_000;

/**
 * How long the recorder's stop and the process's end wait, together, for its
 * ready thread to leave koffi and its writers to end once told to. A physical
 * bound, not a judgment: it takes milliseconds unless the system holds a
 * thread in a file call, and one held there holds the app's quit no longer
 * than this, after the tally's own wait for its last write
 * (`STOP_WAIT_MS`, ./freezeTally.ts).
 */
const WRITERS_END_WAIT_MS = 2_000;

/**
 * koffi's entry for the ready thread: a thread cannot load a native module
 * from inside app.asar, so it takes the unpacked copy. None where the recorder
 * runs without its packages: that costs a Mac's lines their ready time, which
 * then reads as `failed`, and never the recorder.
 */
function koffiEntry(): string | undefined {
  try {
    const resolved = createRequire(import.meta.url).resolve("koffi");
    return unpackedAsarPath(resolved) ?? resolved;
  } catch {
    return undefined;
  }
}

/**
 * The recorder's main-thread half: it takes the watchdog (`./watchdog.ts`),
 * which the app's entry armed before the app's code loaded, hands it the
 * record, beats every `HEARTBEAT_MS` with the main thread's own processor
 * time, and hands each recorded line to `onFreeze`. With `tally`, it counts
 * this run and each stall in the per-version tally, has its thread write it every
 * `TALLY_WRITE_MS` and on stop, and once the record's thread has recovered
 * the previous runs' unfinished stalls hands every earlier version's summary
 * to `onVersionsEnded` (INF-3044). A watchdog that fails
 * stops the recorder and never the app. With `memory`, it also keeps the
 * memory reading (`./memoryRecorder.ts`), which needs no watchdog.
 */
export class FreezeRecorder {
  private worker: Worker | undefined;
  /** What the ready thread uses koffi through, closed before anything ends that thread. */
  private koffiGate = newKoffiGate();
  /** When the wait for the recorder's threads runs out, set as it begins. */
  private endBy: number | undefined;
  private beat: ReturnType<typeof setInterval> | undefined;
  /** V8's collection profiler on the main thread, read and started again at each heartbeat. */
  private collections: GCProfiler | undefined;
  private write: ReturnType<typeof setInterval> | undefined;
  private stopSteps: (() => void) | undefined;
  /** When the run's awake time was last added to the tally, on the monotonic clock. */
  private ranUntil = 0;
  private readonly memory: MemoryRecorder | undefined;
  /**
   * The speed probe's result, kept so neither the bundler nor V8 drops its
   * work as unused: a module variable only written was dropped from the
   * app's build.
   */
  private probeSink = 1;
  /** The newest reading of the whole computer's memory (./systemReader.ts), for the memory record. */
  private system: SystemMemory | undefined;

  constructor(
    private readonly options: {
      recordPath: string;
      build?: SourceIdentity;
      onFreeze: (line: FreezeIncident) => void;
      /** Whether the app's windows are shown, noted at each pause; absent with no windows. */
      windowState?: () => WindowState;
      tally?: TallyKeeper;
      onVersionsEnded?: (summaries: VersionSummary[]) => void;
      thresholdMs?: number;
      /**
       * The minute pass's steps: each stall is tagged with the step running
       * and the work unsettled, and each pass's timing goes to `recordPath`.
       */
      steps?: { source: Pick<PassSteps, "listen">; recordPath: string };
      memory?: {
        recordPath: string;
        footprint?: () => Promise<number | null>;
        largestPrograms?: () => Promise<ProgramMemory[] | null>;
      };
      /** The environment of the programs the watchdog's threads start (`hostEnv()`). */
      childEnv?: NodeJS.ProcessEnv;
      /** Monotonic counter of committed task writes, read on each heartbeat to count writes per stall. */
      taskWrites?: () => number;
    },
  ) {
    this.memory = options.memory
      ? new MemoryRecorder({
          recordPath: options.memory.recordPath,
          ...(options.build ? { build: options.build } : {}),
          ...(options.memory.footprint ? { footprint: options.memory.footprint } : {}),
          ...(options.memory.largestPrograms
            ? { largestPrograms: options.memory.largestPrograms }
            : {}),
          system: () => this.system,
        })
      : undefined;
  }

  start(): void {
    this.memory?.start();
    if (this.worker) return;
    const tally = this.options.tally;
    const versionsEnded = () => {
      void tally?.takeEarlier().then((ended) => {
        if (ended.length) this.options.onVersionsEnded?.(ended);
      });
    };
    if (tally && !this.write) {
      tally.startRun();
      tally.flush();
      this.ranUntil = performance.now();
      this.write = setInterval(() => {
        this.addRunning();
        tally.flush();
      }, TALLY_WRITE_MS);
      this.write.unref();
    }
    const thresholdMs = this.options.thresholdMs ?? FREEZE_THRESHOLD_MS;
    const worker = takeWatchdog();
    if (!worker) {
      versionsEnded();
      return;
    }
    this.worker = worker;
    worker.on("message", (message: unknown) => {
      // Every unfinished stall of earlier runs has been handed over.
      if (message && typeof message === "object" && "recovered" in message) {
        tally?.flush();
        versionsEnded();
        return;
      }
      // A stall's line carries a reading too, as `system`; a reading alone comes as `systemReading`.
      if (message && typeof message === "object" && "systemReading" in message) {
        const system = systemMemorySchema.safeParse(message.systemReading);
        if (!system.success) return;
        this.system = system.data;
        this.memory?.heardSystem(system.data);
        return;
      }
      // A native sample named only after its stall's line had been handed over.
      if (message && typeof message === "object" && "sampled" in message) {
        const sampled = freezeLineSchema.safeParse(message.sampled);
        if (sampled.success) tally?.sampled(sampled.data);
        return;
      }
      const line = freezeIncidentSchema.safeParse(message);
      if (!line.success) return;
      tally?.add(line.data);
      this.options.onFreeze(line.data);
    });
    worker.on("error", () => void this.stop());
    // The recorder holds no process open, as its heartbeat holds none. After the listeners:
    // adding a worker's first "message" listener refs it again in Node, undoing the
    // watchdog's own unref.
    worker.unref();
    // The newest heartbeat's stamp, speed probe and fastest probe, which the
    // watchdog reads without a message, and a slot it writes for its sampler
    // (./watchdog.ts, BEAT_SLOT).
    const beatClock = new BigInt64Array(new SharedArrayBuffer(8 * 4));
    // A process that ends with the watchdog still running ends its threads too, with none of
    // the watchdog's own code run first.
    const koffiGate = newKoffiGate();
    this.koffiGate = koffiGate;
    this.endBy = undefined;
    const beforeProcessEnds = () => closeKoffi(koffiGate, this.endWaitMs());
    process.on("exit", beforeProcessEnds);
    worker.once("exit", () => process.off("exit", beforeProcessEnds));
    worker.postMessage({
      record: {
        path: this.options.recordPath,
        build: this.options.build,
        thresholdMs,
        maxLines: RECORD_MAX_LINES,
        passPath: this.options.steps?.recordPath,
        passMaxLines: PASS_RECORD_MAX_LINES,
        childEnv: this.options.childEnv,
        beatClock,
        koffiPath: koffiEntry(),
        koffiGate,
      },
    });
    // The watchdog hears each mark, for a stall it sees while it lasts. The
    // runs ended since the last heartbeat, and the mark standing at it, stay
    // here: the heartbeat that ends a stall carries both, so a stall's runs
    // and its step come from this one thread's order, never from how two
    // threads' messages interleave.
    let standing: StepMark | undefined;
    let ran: RunEnded[] = [];
    this.stopSteps = this.options.steps?.source.listen({
      mark: (steps) => {
        standing = steps;
        worker.postMessage({ steps });
      },
      ran: (run) => {
        ran.push(run);
      },
      pass: (pass) => worker.postMessage({ pass }),
    });
    // Each heartbeat takes its stamp on the process's monotonic clock, the
    // speed probe's time, the main thread's collections since the last
    // heartbeat, its processor time, the process's page faults and resident
    // memory and, when it changed, the windows' state, read every
    // WINDOW_READ_BEATS. The stamp is taken first, so a stall's length is the
    // gap between two beats' starts.
    //
    // A heartbeat posts a message only when it ends a silence near the line,
    // carries a changed window state, or is the first: a message every beat
    // woke the watchdog a hundred times a second at rest. A late heartbeat
    // carries the readings of the one before it, so the watchdog notes the
    // span before a stall from what the main thread took then, never from an
    // older message. It posts from a millisecond short of the line, since the
    // watchdog compares stamps rounded to microseconds and decides itself.
    const windowState = this.options.windowState;
    const taskWrites = this.options.taskWrites;
    const lateNs = BigInt(Math.max(0, thresholdMs - 1)) * 1_000_000n;
    let beats = 0;
    let shown: WindowState | undefined;
    let fastestNs: number | undefined;
    let before: BeatReading | undefined;
    this.collections = new GCProfiler();
    this.collections.start();
    const beat = () => {
      const at = process.hrtime.bigint();
      Atomics.store(beatClock, 0, at);
      const probeNs = this.speedProbe();
      fastestNs = fastestNs === undefined ? probeNs : Math.min(fastestNs, probeNs);
      Atomics.store(beatClock, 1, BigInt(probeNs));
      Atomics.store(beatClock, 2, BigInt(fastestNs));
      const gc = this.collected();
      let window: WindowState | undefined;
      if (windowState && beats++ % WINDOW_READ_BEATS === 0) {
        const now = windowState();
        if (now !== shown) window = shown = now;
      }
      const writes = taskWrites ? taskWrites() : undefined;
      const usage = process.resourceUsage();
      const reading: BeatReading = {
        at,
        probeNs,
        ...(standing ? { step: standing } : {}),
        cpu: process.threadCpuUsage(),
        memory: {
          major: usage.majorPageFault,
          minor: usage.minorPageFault,
          rss: process.memoryUsage.rss(),
          fsRead: usage.fsRead,
          voluntary: usage.voluntaryContextSwitches,
        },
        ...(writes !== undefined ? { taskWrites: writes } : {}),
      };
      const runs = ran;
      ran = [];
      if (!before || window || at - before.at >= lateNs) {
        worker.postMessage({
          ...reading,
          fastestNs,
          ...(window ? { window } : {}),
          ...(gc ? { gc } : {}),
          ...(runs.length ? { ran: runs } : {}),
          ...(before ? { before } : {}),
        });
      }
      before = reading;
    };
    beat();
    this.beat = setInterval(beat, HEARTBEAT_MS);
    this.beat.unref();
  }

  /**
   * Times a fixed piece of work on the main thread, in nanoseconds. A slower
   * core or a throttled process takes longer for the same work, which the
   * main thread's processor time alone does not show.
   */
  private speedProbe(): number {
    const start = process.hrtime.bigint();
    let x = this.probeSink | 1;
    for (let round = 0; round < SPEED_PROBE_ROUNDS; round++) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
    }
    this.probeSink = x;
    return Number(process.hrtime.bigint() - start);
  }

  /**
   * The main thread's collections since the last heartbeat. V8's collection
   * profiler times each one on the main thread as it happens, so the
   * heartbeat that ends a stall carries the collections inside it; stopping
   * and starting it again costs about a microsecond in Electron.
   */
  private collected(): GcReading | undefined {
    const profiler = this.collections;
    if (!profiler) return undefined;
    const read = profiler.stop();
    const next = new GCProfiler();
    next.start();
    this.collections = next;
    const statistics = read?.statistics ?? [];
    this.memory?.heapReached(
      Math.max(0, ...statistics.map((each) => each.beforeGC.heapStatistics.totalHeapSize)),
    );
    if (!statistics.length) return undefined;
    let micros = 0;
    let fullMicros = 0;
    for (const each of statistics) {
      micros += each.cost;
      if (each.gcType === "MarkSweepCompact") fullMicros += each.cost;
    }
    return {
      ms: Math.round(micros / 1000),
      fullMs: Math.round(fullMicros / 1000),
      count: statistics.length,
    };
  }

  /** What is left of `WRITERS_END_WAIT_MS`, counted from the first time this is asked. */
  private endWaitMs(): number {
    const now = performance.now();
    this.endBy ??= now + WRITERS_END_WAIT_MS;
    return Math.max(0, this.endBy - now);
  }

  private addRunning(): void {
    const now = performance.now();
    this.options.tally?.ran(now - this.ranUntil);
    this.ranUntil = now;
  }

  /**
   * Stops every part, and resolves once each of its writers has ended: the
   * memory reading being written, the tally's thread, and the watchdog's
   * with the threads it started.
   * Nothing the recorder started writes its records after that, unless the
   * system still held a thread in a file call at `WRITERS_END_WAIT_MS`.
   */
  stop(): Promise<void> {
    const memory = this.memory?.stop();
    this.stopSteps?.();
    this.stopSteps = undefined;
    if (this.beat) clearInterval(this.beat);
    this.beat = undefined;
    this.collections?.stop();
    this.collections = undefined;
    if (this.write) {
      clearInterval(this.write);
      this.addRunning();
    }
    this.write = undefined;
    const tally = this.options.tally?.stop();
    const worker = this.worker;
    this.worker = undefined;
    // A ready thread still in koffi when the wait runs out is left running with its watchdog:
    // ending it there could abort the process.
    const watchdog = closeKoffi(this.koffiGate, this.endWaitMs()) ? worker?.terminate() : undefined;
    let bound: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      Promise.all([memory, tally, watchdog]).then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolve) => {
        bound = setTimeout(resolve, this.endWaitMs());
      }),
    ]).finally(() => clearTimeout(bound));
  }
}
