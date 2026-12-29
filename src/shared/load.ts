import { z } from "zod";
import { HERE } from "./deviceNames.ts";
import { formatNumber } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";
import { staySchema } from "./workStay.ts";

/** INF-1621: the caller declares a hold, never an estimate made by the app. */
export const loadDemandSchema = z.object({
  cpu: z.number().finite().positive(),
  memoryBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
export type LoadDemand = z.infer<typeof loadDemandSchema>;

/**
 * A task's priority as its record keeps it: 0 urgent, 1 high, 2 normal, 3 low.
 * The heavy-run line starts waiting runs by it, an approved change's rebuild
 * between 0 and 1, then by the memory their task holds, then by join time.
 */
export const loadPrioritySchema = z.number().int().min(0).max(3);
/** The priority of a task the line knows nothing about, and of every task an older home names none for. */
export const NORMAL_PRIORITY = 2;
/** A reader's answer as the line ranks it: anything but a whole number from 0 to 3 reads as normal. */
export function loadPriority(value: unknown): number {
  return loadPrioritySchema.safeParse(value).success ? (value as number) : NORMAL_PRIORITY;
}

const wholeSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/**
 * A running run over its ask, as the computer that owns the line measured it
 * (docs/heavy-runs.md, "A run past its ask"). `times` is 1 at twice the ask
 * (for processors also at least 2 more) and 2, 4 or 8 at that many times it.
 */
export const loadOverAskSchema = z.object({
  /** Its programs held that level's memory for a whole minute or longer. */
  memory: z
    .object({
      times: z.number().int().positive(),
      heldBytes: wholeSchema,
      /** The reading counts graphics and compressed memory, as a Mac's does. */
      footprint: z.literal(true).optional(),
      overMs: wholeSchema,
    })
    .optional(),
  /** Its programs averaged that level's processors over the last `overMs`, five minutes or a little more. */
  processors: z
    .object({
      times: z.number().int().positive(),
      used: z.number().finite().nonnegative(),
      overMs: wholeSchema,
    })
    .optional(),
});
export type LoadOverAsk = z.infer<typeof loadOverAskSchema>;

const shareSchema = z.number().min(0).max(1);
/**
 * A running run that fills the graphics chip of a computer someone uses, as
 * that computer measured it over the last `overMs`, a minute or a little more
 * (docs/heavy-runs.md, "A run that fills the graphics chip").
 */
export const loadFillsGraphicsSchema = z.object({
  /** The share of the chip in use, whoever used it. */
  busyFraction: shareSchema,
  /** The part of that use its own programs made up. */
  runPart: shareSchema,
  overMs: wholeSchema,
});
export type LoadFillsGraphics = z.infer<typeof loadFillsGraphicsSchema>;

export const loadRunSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().min(1),
  demand: loadDemandSchema,
  state: z.enum(["waiting", "running"]),
  ahead: z.number().int().nonnegative(),
  /** Its task's priority when it is not normal (2); absent from an older computer. */
  priority: loadPrioritySchema.optional(),
  /**
   * Its task owes an approved change's rebuild, so it ranks after urgent (0)
   * runs and before high (1) ones (`load-rebuilds.md`). Absent for an urgent
   * task, which the rebuild does not move, and from an older computer.
   */
  rebuild: z.literal(true).optional(),
  reason: z.enum(["line", "capacity", "pressure", "unavailable"]).optional(),
  /** First in line and waiting for room: what the line had to give when it last compared. */
  free: z
    .object({
      cpu: z.number().finite().nonnegative(),
      memoryBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    })
    .optional(),
  /**
   * A waiting run its line holds because the disk holding its task's work reads
   * under the disk floor: that disk's free bytes. It starts once the disk reads
   * above the floor. Absent otherwise, and from an older computer (`load-disk-hold.md`).
   */
  diskFreeBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  /**
   * Milliseconds since the run joined the line, read on the computer that owns
   * the line from its own saved join time, so no two computers' clocks are compared.
   */
  ageMs: z.number().int().nonnegative().optional(),
  /** Time since admission, absent when a running hold has no recorded admission time. */
  runningMs: z.number().int().nonnegative().optional(),
  /**
   * A running run's quiet stretch: milliseconds over which its processes used
   * almost no processor (`QUIET_CPU`), read on the computer that owns the line;
   * absent until its processes have been seen working, when their processor time
   * could not be read, and from an older computer.
   */
  quietMs: z.number().int().nonnegative().optional(),
  /**
   * A running run whose program has ended while processes it left live on in its
   * group, keeping it in the line: how many the newest process table listed. Its
   * reservation is then only what they use, and its task's cancel stops them.
   * Absent while its program runs, and from an older computer (`load-processes-left.md`).
   */
  processesLeft: z.number().int().positive().optional(),
  /** Absent while the run is inside its ask, and from an older computer (`heavy-run-over-ask.md`). */
  overAsk: loadOverAskSchema.optional(),
  /**
   * Absent while it does not, on a computer that cannot read its graphics chip
   * or whether someone is there, and from an older computer (`graphics-use.md`).
   */
  fillsGraphics: loadFillsGraphicsSchema.optional(),
  /**
   * It holds room for its task's container, for as long as the container is open.
   * Absent for a command, and from an older computer (`load-container.md`).
   */
  container: z.literal(true).optional(),
});
export type LoadRun = z.infer<typeof loadRunSchema>;
/**
 * An admitted container stays in the line while its task is open, so it says nothing about
 * whether the task has a command running. One still waiting does: the command that opens it waits.
 */
export function runsNoCommand(run: Pick<LoadRun, "container" | "state">): boolean {
  return run.container === true && run.state === "running";
}
const crewBytesSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/**
 * The kernel held a task's programs at the crew's memory ceiling, or stopped
 * one of them, on a Linux computer whose systemd groups task programs
 * (`docs/helper.md`, "Task programs in groups of their own"; `load-crew-memory.md`),
 * or Windows refused one more memory there (`docs/windows.md`, "Task programs
 * under one memory ceiling"; `load-crew-refused.md`).
 */
export const crewMemoryEventSchema = z.object({
  /** Unique to this event on the computer that saw it, across its restarts. */
  id: z.string().min(1).max(64),
  taskId: z.string().min(1),
  kind: z.enum(["held", "stopped"]),
  /**
   * A held event where Windows refused a program's allocation past the
   * ceiling instead of slowing it. Absent elsewhere and from an older computer.
   */
  refused: z.literal(true).optional(),
  /** The command or program the app started for the task, capped; absent when none could be named. */
  program: z.string().max(200).optional(),
  /** The stopped program's last measured memory, or the held task's programs' memory together. */
  memoryBytes: crewBytesSchema,
  ceilingBytes: crewBytesSchema,
  /** Milliseconds since that computer saw it, on its own clock. */
  agoMs: crewBytesSchema,
});
export type CrewMemoryEvent = z.infer<typeof crewMemoryEventSchema>;
/**
 * A Mac's app stopped a program it had started for opening a device the person allowed
 * for Infinitary alone (`docs/macos-privacy.md`, `load-capture-stops.md`).
 */
export const captureStopSchema = z.object({
  /** Unique to this stop on the computer that made it, across its restarts. */
  id: z.string().min(1).max(64),
  /** Absent when that computer could not tell whose program it was. */
  taskId: z.string().min(1).optional(),
  /** A name in `CAPTURE_DEVICES`; any word is read, since a newer computer may know another device. */
  device: z.string().min(1).max(40),
  /** The program's file name, without its folder. */
  program: z.string().max(200),
  /** Milliseconds since that computer stopped it, on its own clock. */
  agoMs: crewBytesSchema,
});
export type CaptureStop = z.infer<typeof captureStopSchema>;
/**
 * A program macOS holds until someone at that Mac answers its question
 * (`docs/macos-privacy.md`, `load-privacy-waits.md`), or the end of one.
 */
export const privacyWaitSchema = z.object({
  /** Unique to this wait, and what a stop of its program names (`STOP_WAITING_ORDER`). */
  id: z.string().min(1).max(64),
  /** Absent when that computer could not tell whose program it is, and for the app's own read. */
  taskId: z.string().min(1).optional(),
  /** A name in `MACOS_QUESTIONS`, or `any`; any word is read, since a newer computer may know another question. */
  question: z.string().min(1).max(40),
  /** The program's file name, without its folder. */
  program: z.string().max(200),
  /** A name in `PRIVACY_WAIT_STATES`; any other word is read as an end this build cannot name. */
  state: z.string().min(1).max(40),
  /** macOS still shows the program's own question, also after the program ended. */
  standing: z.literal(true).optional(),
  /** Milliseconds since the program began to wait, on that computer's own clock. */
  agoMs: crewBytesSchema,
});
export type PrivacyWait = z.infer<typeof privacyWaitSchema>;
/** The order that ends a program macOS holds on a computer that runs work, by its task and its wait's id. */
export const STOP_WAITING_ORDER = "inf:computer:stop-waiting";
export const stopWaitingOrders = {
  [STOP_WAITING_ORDER]: {
    effect: "change",
    request: z.tuple([z.string().min(1).max(64), z.string().uuid()]),
    /** False when that program no longer waits, belongs to another task, or could not be ended. */
    response: z.boolean(),
  },
} as const;
/**
 * Why a line could not keep its saved holds: its disk is full, its folder
 * cannot be written, the saved file cannot be read, or another save failure.
 */
export const LOAD_STOP_CAUSES = ["disk-full", "not-writable", "unreadable", "other"] as const;
export type LoadStopCause = (typeof LOAD_STOP_CAUSES)[number];
export type LoadStopped = NonNullable<LoadSnapshot["stopped"]>;
export const loadSnapshotSchema = z.object({
  runs: z.array(loadRunSchema),
  /**
   * Where the computer holds task programs under the crew's memory ceiling:
   * the ceiling and what its kernel did there in the last ten minutes. Absent
   * elsewhere and from an older computer.
   */
  crew: z
    .object({ ceilingBytes: crewBytesSchema, events: z.array(crewMemoryEventSchema).max(200) })
    .optional(),
  /** The programs this Mac's app stopped for opening a device in the last ten minutes; absent when none, and from an older computer. */
  captureStops: z.array(captureStopSchema).max(50).optional(),
  /** The programs macOS holds on this Mac, and those it held in the last ten minutes; absent when none, and from an older computer. */
  privacyWaits: z.array(privacyWaitSchema).max(50).optional(),
  /**
   * The computer's System resource scheduler is off, so its line admits every
   * run at its claim (`load-scheduler.md`). Absent while it is on, and from an
   * older computer, whose line is always on.
   */
  scheduler: z.literal("off").optional(),
  /**
   * The line refuses every claim because its saved holds could not be kept,
   * and since when on that computer's wall clock (`load-line-stopped.md`). Absent
   * while it keeps them, and from an older computer, whose stopped line answers nothing.
   */
  stopped: z
    .object({ cause: z.enum(LOAD_STOP_CAUSES), since: z.number().int().nonnegative() })
    .optional(),
});
export type LoadSnapshot = z.infer<typeof loadSnapshotSchema>;
/**
 * What tells one snapshot's runs from another's, leaving out each run's age,
 * quiet stretch, how far it is over its ask, how it fills the graphics chip, the room its line last compared and how much its held disk has free,
 * keeping only that the disk holds it: they move on every reading, so a change here
 * means the runs moved. The room and free disk still reach the task record through
 * the two-second resource feed, which sends every reading.
 */
export function loadRunsKey(runs: readonly LoadRun[]): string {
  return JSON.stringify(
    runs.map(
      ({
        ageMs: _age,
        runningMs: _running,
        quietMs: _quiet,
        overAsk: _over,
        fillsGraphics: _graphics,
        free: _free,
        diskFreeBytes,
        ...run
      }) => (diskFreeBytes === undefined ? run : { ...run, diskHeld: true }),
    ),
  );
}
/** Unknown retains last-known runs, explicitly stale, rather than implying they ended. */
export const computerLoadReadingSchema = loadSnapshotSchema.extend({
  status: z.enum(["fresh", "unknown"]),
});
export type ComputerLoadReading = z.infer<typeof computerLoadReadingSchema>;

/**
 * How a declared run left its line (docs/heavy-runs.md, "A run that ended"):
 * `released` when its group ended after its wrapper was told to start it,
 * `cancelled` when its task cancelled it, `left` when it left before its
 * wrapper was told to start it (its caller or group ended, or its task moved,
 * while it waited or before its wrapper collected its admission), `lapsed`
 * when it left while its admission had lapsed uncollected, and `refused` when
 * it could never fit its computer.
 */
export const LOAD_ENDINGS = ["released", "cancelled", "left", "lapsed", "refused"] as const;
export type LoadEnding = (typeof LOAD_ENDINGS)[number];

/**
 * The peak counts graphics and compressed memory, by the kernel's physical
 * footprint, as a Mac reads it. Absent where the peak is summed resident memory,
 * as on Linux and Windows and in every record from before (`held-memory.md`),
 * so peaks of the two readings are never compared as one.
 */
export const peakFootprintSchema = z.literal(true).optional();

/**
 * A run that left its line, as the computer that owns the line answers it to
 * the home (`load-ended-runs.md`). Every time is a length on that computer's
 * own clock, read when it answers, so no two computers' clocks are compared:
 * the home places the run on its own clock from when the answer arrived.
 * It names no command, arguments, environment or process.
 */
export const loadEndedRunSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().min(1),
  how: z.enum(LOAD_ENDINGS),
  demand: loadDemandSchema,
  /** The most memory its programs held together in any reading while it ran; absent when none measured it. */
  peakBytes: wholeSchema.optional(),
  peakFootprint: peakFootprintSchema,
  /** How many readings measured it running; 0 when none did. */
  readings: z.number().int().nonnegative(),
  /**
   * The app on that computer restarted while it ran, so its peak and readings
   * count only the readings since the restart (`load-ended-restart.md`).
   * Absent for a run read from its start, and from an older computer.
   */
  countedSinceRestart: z.literal(true).optional(),
  /** Milliseconds since it left the line. */
  endedAgoMs: wholeSchema,
  /** From joining the line to its admission or, when its wrapper was never told to start it, to its end; absent when its join time was never saved. */
  waitedMs: wholeSchema.optional(),
  /** From its admission to its end; absent when its wrapper was never told to start it or its admission time was never saved. */
  ranMs: wholeSchema.optional(),
  /**
   * It left waiting because its task moves, and keeps its place until the move
   * ends (`load-moved-places.md`): how much of its passing window it had used
   * when it left, absent when it was never first in line. Absent for every
   * other run, and from an older computer.
   */
  place: z.object({ windowUsedMs: wholeSchema.optional() }).optional(),
});
export type LoadEndedRun = z.infer<typeof loadEndedRunSchema>;

/**
 * A place a run kept when it left a line for its task's move, given back to the
 * line of the computer where the task continues once the move ends
 * (`load-moved-places.md`). Lengths on the home's clock, read when the order
 * goes, so the line places its join time on its own clock.
 */
export const loadPlaceSchema = z.object({
  /** The run that left, by the id its first line gave it. */
  id: z.string().uuid(),
  taskId: z.string().min(1),
  demand: loadDemandSchema,
  /** From its first join to now: a claim taking the place keeps this wait. */
  waitedMs: wholeSchema,
  /** How much of its passing window it had used, absent when it was never first in line. */
  windowUsedMs: wholeSchema.optional(),
  /**
   * The task's stay on the computer the place goes to (`stay-numbers.md`),
   * sent only to a computer that lists the change: a line holding a later
   * stay of the task drops the place as an ended stay's.
   */
  stay: staySchema.optional(),
});
export type LoadPlace = z.infer<typeof loadPlaceSchema>;

export { LOAD_COMMAND } from "./loadCommand.ts";
export const LOAD_ORDER = "inf:computer:load";
/**
 * The authenticated home carries only overrides already recorded on its tasks,
 * the tasks whose move off that computer waits (`load-moving.md`), and the
 * priority of each of that computer's tasks not at normal (2), by task id
 * (`load-priorities.md`). An older computer reads past `priorities` and keeps
 * arrival order; an older home sends none, so every task there reads as normal.
 * Each answer also carries the runs that left that line since the home last
 * kept them, and the next order names the ones the home kept (`load-ended-runs.md`).
 * The order carries the places of runs that left a line for their task's move
 * and continue here, and the answer names the ones this line holds
 * (`load-moved-places.md`).
 */
export const loadOrders = {
  [LOAD_ORDER]: {
    effect: "write",
    request: z.tuple([
      z.object({
        overrides: z.array(z.string().min(1)),
        moving: z.array(z.string().min(1)).optional(),
        priorities: z.record(z.string().min(1), loadPrioritySchema).optional(),
        /**
         * The tasks on that computer that owe an approved change's rebuild
         * (`load-rebuilds.md`). An older computer reads past it and ranks them
         * by priority alone; an older home sends none.
         */
        rebuilds: z.array(z.string().min(1)).optional(),
        /**
         * The ended runs the home kept from that computer's earlier answers
         * (`load-ended-runs.md`), which it then stops answering.
         */
        endedKept: z.array(z.string().uuid()).optional(),
        /**
         * The places of runs that left a line for their task's move, whose move
         * ended with the task on this computer (`load-moved-places.md`); sent,
         * empty or not, only to a computer that lists the change.
         */
        places: z.array(loadPlaceSchema).optional(),
        /**
         * Whether that computer's System resource scheduler is on
         * (`load-scheduler.md`); absent keeps its line on, as an older home sends.
         */
        scheduler: z.boolean().optional(),
      }),
    ]),
    response: loadSnapshotSchema.extend({
      /**
       * Runs that left this computer's line and that no order has named kept
       * yet; an older home reads past them, and an older computer sends none.
       */
      ended: z.array(loadEndedRunSchema).optional(),
      /**
       * The ids of the order's `places` this line holds or already gave to a
       * claim, so the home stops sending them; absent to an order without `places`.
       */
      placed: z.array(z.string().uuid()).optional(),
      /**
       * The line holds a run or a place an app restart ended, which the home's
       * update rule reads in a computer's first answer (`load-scheduler.md`);
       * absent otherwise, and from an older computer, whose runs alone then decide.
       */
      holds: z.literal(true).optional(),
    }),
  },
} as const;

/**
 * Reservations and observed Use have different names: a hold is not measured memory.
 * `label` is the computer's name, or `HERE.this` for the home before its name is
 * known, which words it as this computer in the language spoken.
 */
export function loadRunWords(run: LoadRun, label: string): string {
  const demand = m.uiTaskResourceRunDeclared({
    processors: run.demand.cpu,
    memory: gigabytes(run.demand.memoryBytes),
  });
  if (run.state === "running") return `${loadRunPlace(run, label)} · ${demand}`;
  const reason =
    run.diskFreeBytes !== undefined
      ? m.uiTaskResourceRunDisk({ space: gigabytes(run.diskFreeBytes) })
      : run.reason === "pressure"
        ? m.uiTaskResourceRunPressure()
        : run.reason === "unavailable"
          ? m.uiTaskResourceRunReadingsUnavailable()
          : run.reason === "capacity" && run.free
            ? m.uiTaskResourceRunFree({
                processors: run.free.cpu,
                memory: gigabytes(run.free.memoryBytes),
              })
            : m.uiTaskResourceRunAhead({ ahead: formatNumber(run.ahead) });
  const waited = run.ageMs === undefined ? undefined : loadWaitedWords(run.ageMs);
  // The rebuild, not the task's own priority, is what ranks such a run.
  const priority = run.rebuild ? m.uiTaskResourceRunRebuild() : loadPriorityWords(run.priority);
  return [loadRunPlace(run, label), priority, waited, reason, demand].filter(Boolean).join(" · ");
}

/** Where a run is, which leads its line, as `loadRunWords` takes the computer. */
function loadRunPlace(run: LoadRun, label: string): string {
  if (label === HERE.this)
    return run.state === "waiting"
      ? m.uiTaskResourceRunWaitingHere()
      : run.processesLeft
        ? m.uiTaskResourceRunProgramEndedHere({ processes: run.processesLeft })
        : m.uiTaskResourceRunRunningHere();
  // First-strong isolates, or in a right-to-left language a Latin name takes the
  // figures after it into its own run and the line reads out of order.
  const computer = `\u2068${label}\u2069`;
  return run.state === "waiting"
    ? m.uiTaskResourceRunWaiting({ computer })
    : run.processesLeft
      ? m.uiTaskResourceRunProgramEnded({ computer, processes: run.processesLeft })
      : m.uiTaskResourceRunRunning({ computer });
}

/** A computer's load line could not be read, as `loadRunWords` takes the computer. */
export function loadRunUnavailableWords(label: string): string {
  return label === HERE.this
    ? m.uiTaskResourceRunUnavailableHere()
    : m.uiTaskResourceRunUnavailable({ computer: `\u2068${label}\u2069` });
}

function gigabytes(bytes: number): string {
  return formatNumber(bytes / 1024 ** 3, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** A waiting run's task priority, which ranks it in its line, in words; none for normal (2). */
export function loadPriorityWords(priority: number | undefined): string | undefined {
  return priority === 0
    ? m.uiTaskResourceRunUrgent()
    : priority === 1
      ? m.uiTaskResourceRunHigh()
      : priority === 3
        ? m.uiTaskResourceRunLow()
        : undefined;
}

/** How long a run has waited in its line, in whole minutes counted down. */
export function loadWaitedWords(ageMs: number): string {
  const minutes = Math.floor(ageMs / 60_000);
  return minutes < 1
    ? m.uiTaskResourceRunWaitedUnderMinute()
    : m.uiTaskResourceRunWaited({ minutes });
}
