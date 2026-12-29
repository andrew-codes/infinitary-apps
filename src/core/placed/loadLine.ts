import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  LOAD_ORDER,
  type LoadDemand,
  type LoadEndedRun,
  type LoadEnding,
  type LoadPlace,
  type LoadRun,
  type LoadSnapshot,
  type LoadStopped,
  loadOrders,
  loadPriority,
  NORMAL_PRIORITY,
  runsNoCommand,
} from "@shared/load";
import {
  memoryHeld,
  RESOURCE_MAX_AGE_MS,
  RESOURCE_REFRESH_MS,
  type ResourceObservation,
} from "@shared/resources";
import { z } from "zod";
import { type StepRunner, unstepped } from "../freeze/passSteps";
import type { JobStop } from "../jobs/jobManager";
import { hostPlatform } from "../platform";
import { appGroupsOf, type GroupOwners, NEVER_A_TASKS_WHY, neverATasks } from "./groupOwners";
import { groupSize, type MemorySize } from "./heldMemory";
import { DiskHold, type LineDisk } from "./lineDisk";
import {
  CALLER_GONE,
  CLAIM_HOLD_MS,
  type ClaimHold,
  type LoadClaim,
  type LoadClaimAnswer,
  LoadClaims,
  type LoadLarge,
  type LoadListener,
  MOVING_KEEPS_PLACE,
  MOVING_REFUSAL,
} from "./loadClaims";
import { ENDED_FILE, EndedRuns, type LineEnded, type LinePeak, lineEndedOf } from "./loadEnded";
import { LoadFront } from "./loadFront";
import {
  callerGone,
  type LoadJobs,
  loadGroupExists,
  programExited,
  stopLoadGroup,
} from "./loadGroup";
import { JOURNAL_FILE, LoadJournal } from "./loadJournal";
import {
  addReading,
  compareInLine,
  type InLine,
  type LineLevel,
  levelFacts,
  lineLevel,
  round,
  taskHoldings,
} from "./loadOrder";
import { LoadPlaces } from "./loadPlaces";
import { RESTART_PLACES_FILE, RestartPlaces } from "./loadRestartPlaces";
import {
  CANCEL_GRACE_MS,
  CANCELLED_WHY,
  type Held,
  heldSchema,
  type LoadCancel,
  type LoadPeak,
  type LoadReceipt,
  LoadRunCalls,
  PEAK_WAIT_MS,
  type RunPeak,
  shownTheTasks,
} from "./loadRunCalls";
import { LoadSaves } from "./loadSaves";
import { LoadStoreFailure, messageOf, refusalOf, STOP_WORDS, stopCauseOf } from "./loadStopped";
import { awaitsLinux, memoryUsedBytes } from "./memoryUsed";
import { type ProcessReading, readProcesses } from "./processResources";
import { processRoots } from "./processRoots";
import { emptyCapacity, pressureBlocksAdmission, resourceCapacity } from "./resourceCapacity";
import type { CpuWindow, ProcessWindow } from "./resourceSampler";
import { heldGroups, RunStretches } from "./runStretches";
import { windowsJobs } from "./windowsProcesses";

export { PASSING_WINDOW_MS } from "./loadFront";
export { JOURNAL_FILE, JOURNAL_MAX_BYTES } from "./loadJournal";
export { KEPT_PLACE_MS, MOVED_PLACE_MS } from "./loadPlaces";

/**
 * How long an admission no verified claim has collected counts as running.
 * Admission saves `running` before any wrapper hears it, and a wrapper that
 * never asks again, such as one behind a command channel that stopped
 * answering, would otherwise reserve its declaration for as long as its group
 * lives (INF-9225: four processors for 55 minutes). A working wrapper collects
 * within one claim: it asks every two seconds, and a claim ends within the
 * channel's one-minute bound. In memory only.
 */
export const UNCOLLECTED_MS = 2 * 60_000;
/**
 * How long a run that left the line keeps its measured peak for its wrapper
 * to read (`peak`), which asks as soon as its program ends. In memory only.
 */
export const ENDED_KEPT_MS = 2 * 60_000;

/** A journal line about the whole line, naming no run: it stopped, and why, or it saved again. */
export type LineJournalEntry = { at: string; event: "stopped" | "resumed"; why: string };

/** One journal line: what the line did, to which run, and what it compared against. */
export type LoadJournalEntry = {
  at: string;
  event: "wait" | "admit" | "blocked" | "exited" | "lapse" | "release" | "refuse" | "unread";
  taskId: string;
  hold?: string;
  demand?: LoadDemand;
  /** What the line had left to give when it compared, or null without a fresh normal reading. */
  capacity?: LoadDemand | null;
  /**
   * installed: judged against installed memory with nothing running; override: a recorded
   * override passed it; scheduler-off: the computer's System resource scheduler is off, so
   * the line compared nothing and admitted it at its claim.
   */
  basis?: "capacity" | "installed" | "override" | "scheduler-off";
  /** Blocked front's passing rule: window while smaller runs may pass (PASSING_WINDOW_MS), closed after it. */
  passing?: "window" | "closed";
  pressure?: string;
  /** A run held because its task's disk read this many free bytes, under the floor. */
  diskFreeBytes?: number;
  running?: number;
  ahead?: number;
  /** The run's task priority when it is not normal (2): 0 urgent, 1 high, 3 low. */
  priority?: number;
  /** Its task's owed rebuild of an approved change ranked it before high (`LoadRun.rebuild`). */
  rebuild?: true;
  /** A passing admission: the hold first in line that it started ahead of. */
  passed?: string;
  residentBytes?: number;
  /** The most a running hold's programs held together over the readings that measured it. */
  peakBytes?: number;
  /** The peak counts graphics and compressed memory (`LoadEndedRun.peakFootprint`). */
  peakFootprint?: true;
  /** How many readings measured the running hold; 0 when the run ended before the first. */
  readings?: number;
  /** The app restarted while the hold ran, so its peak and readings count only readings since. */
  countedSinceRestart?: true;
  why?: string;
};
/** A task's own run as its shell finds it: its hold, state and group leader's process number. */
export type LoadGroup = { id: string; state: "waiting" | "running"; pid: number };
export type TaskLoad = {
  receipt: (input: LoadReceipt, permitted?: () => boolean) => Promise<void>;
  claim: (input: LoadClaim, hold?: ClaimHold) => Promise<LoadClaimAnswer>;
  read: () => LoadSnapshot;
  groups: () => LoadGroup[];
  cancel: (hold: string) => Promise<LoadCancel>;
  /** The peak of this task's run whose recorded caller is this live process. */
  peak: (caller: number) => Promise<LoadPeak>;
  /**
   * Stops one of this task's own background jobs by its id
   * (`JobManager.stopOwned`), on the computer whose shell runs it; none
   * when the job is another task's or has ended. Absent where no job
   * manager runs this task's shell.
   */
  stopJob?: (jobId: string) => Promise<JobStop | undefined>;
};

export { type LoadJobs, loadGroupExists } from "./loadGroup";
export {
  CANCEL_GRACE_MS,
  CLAIM_HOLD_MS,
  type ClaimHold,
  type LoadCancel,
  type LoadClaim,
  type LoadClaimAnswer,
  type LoadLarge,
  type LoadPeak,
  type LoadReceipt,
  MOVING_KEEPS_PLACE,
  MOVING_REFUSAL,
  PEAK_WAIT_MS,
};

/** The level of a task the line knows nothing about. */
const NORMAL_LEVEL = lineLevel(NORMAL_PRIORITY, false);

/**
 * One line on a work computer. The native wrapper is its own process-group
 * leader before it asks; admission execs the caller's program in that group.
 * The whole group, not the requesting shell or an HTTP connection, owns its
 * declared hold. Saved metadata lets living groups retain it after a restart.
 * No command, environment, process argument or credential is kept here.
 */
export class LoadLine {
  private held: Held[];
  private readonly saves: LoadSaves;
  /** False while the constructor weighs what it read, when a save is written at once. */
  private open = false;
  private recovering = false;
  /** Settles once the line has weighed how its last background save went (`settle`, `recover`). */
  private weighed: Promise<void> = Promise.resolve();
  private readonly roots = new Map<string, () => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private latest: { observation: ResourceObservation; at: number } | undefined;
  // Runtime coverage is never restored: monotonic boundaries belong to this host lifetime.
  private readonly verified = new Map<string, number>();
  private readonly covered = new Set<string>();
  private cpuEpoch: string | undefined;
  private cpuEnd = -Infinity;
  private cpuSequence = -Infinity;
  private readonly retiredEpochs = new Set<string>();
  /** Each held group's memory in the newest reading; the room arithmetic takes its resident part alone. */
  private measuredMemory = new Map<string, MemorySize>();
  /** Whether the newest sampled reading came with a process table to measure groups by. */
  private memoryMeasured = false;
  /**
   * Memory counted as used outside every held group, read when each running run was
   * first seen running with a measured table. Insertion order is admission order.
   * Never restored: a run restored after a restart starts its baseline at its first reading.
   */
  private readonly baselines = new Map<string, number>();
  /**
   * Running holds whose admitted program has exited while other group members live on,
   * with how many living processes the newest readable table listed in each group.
   */
  private exited = new Map<string, number>();
  readonly journalLog: LoadJournal;
  private readonly journaledExits = new Set<string>();
  /**
   * Each running hold's peak and readings (`RunPeak`). In memory only: after a restart a run counts from its first reading.
   */
  private readonly peaks = new Map<string, RunPeak>();
  private readonly stretches = new RunStretches();
  /** Running holds that left the line, kept until `until` so their wrapper can read their peak. */
  private leftRuns: (LoadPeak & {
    taskId: string;
    caller?: { pid: number; started: string };
    until: number;
  })[] = [];
  /**
   * Groups that left because their caller ended or their task cancelled them,
   * with the refusal a later claim from one reads.
   */
  private readonly left = new Map<string, string>();
  /**
   * Holds restored from the last app lifetime that nothing since showed alive: no verified
   * claim, nor, for a running one, a process table listing its program. One whose group is
   * gone ended while the app was away, so it leaves with a saved place (`keepRestartPlaces`).
   */
  private readonly unclaimed = new Set<string>();
  /**
   * Holds whose wrapper may have been told to start: a claim answered running,
   * or a running hold restored after a restart, which may have been answered
   * before it. Admission alone saves `running` before any wrapper hears it, so
   * a move still takes such a hold out of the line ("A task that moves").
   */
  private readonly granted = new Set<string>();
  /**
   * When this host lifetime last answered each hold's wrapper that it starts, on the
   * wall clock: on Windows its program is born after that (`tableLaunch`).
   */
  private readonly startTold = new Map<string, number>();
  /**
   * Holds saved running when this line started: their peak and readings count only
   * this lifetime's readings, and a Windows one's program was born after its admission.
   */
  private readonly restoredRunning = new Set<string>();
  /** When this host lifetime admitted each running hold that is not yet granted. */
  private readonly admittedAt = new Map<string, number>();
  /**
   * Holds whose admission lapsed uncollected: waiting in their place, which
   * admission and the line's front skip until their wrapper's next verified claim.
   */
  private readonly uncollected = new Set<string>();
  /**
   * Holds their task is cancelling, each with whether its program still ran:
   * whichever pass sees the group end first, it keeps no place.
   */
  private readonly cancelling = new Map<string, boolean>();
  /**
   * When each hold's wrapper last asked, on this host lifetime's clock. Its group was alive
   * then, so a process table whose reading began earlier proves nothing about its end: the
   * sampler hands the line a table only after reading folders and memory, so a wrapper can
   * start, ask and be admitted between that table's read and its arrival (INF-12524).
   */
  private readonly asked = new Map<string, number>();
  private blocked: string | undefined;
  private readonly disk = new DiskHold();
  /** Runs the disk held at the last pass, by their disk's free bytes; each journaled once per hold. */
  private diskHeld = new Map<string, number>();
  /**
   * Window time used by waiting runs that were first in line and are no longer,
   * because a more urgent run joined ahead of them or their priority fell.
   * Infinity is a window already over, as a restart leaves one.
   */
  private readonly used = new Map<string, number>();
  /** What the line had to give when it last compared the run first in line and it did not fit. */
  private room: { id: string; free: LoadDemand } | undefined;
  /**
   * Why the line refuses every claim, and since when on the wall clock. A
   * failed save clears at the first pass whose save lands; an unreadable
   * saved file at startup never clears while the app runs.
   */
  private failure: (LoadStopped & { read: boolean }) | undefined;
  private stopped = false;
  /**
   * The sampler's newest process table and when its reading began, so a
   * claim verifies a caller it already lists without another listing.
   */
  private table: { rows: ProcessReading[]; at: number } | undefined;
  /** Held claims, each told when the line changes so it can see whether its run did. */
  private readonly listeners = new Set<LoadListener>();
  /** Runs that left the line, oldest first, until the home keeps them (`loadEnded.ts`). */
  private readonly unkept: EndedRuns;
  private readonly front: LoadFront;
  private readonly places: LoadPlaces;
  private readonly runCalls: LoadRunCalls;
  private readonly claims: LoadClaims;

  constructor(
    private readonly options: {
      stateFile: string;
      processes?: () => Promise<ProcessReading[] | null>;
      groupExists?: (group: number) => boolean;
      /** What tells whose a process group is; absent, as in a test that starts its runs itself, only group 1 is refused. */
      owners?: GroupOwners;
      /**
       * Windows starts no group for the wrapper, so the line makes its asking
       * program lead a job (`WindowsJobs.lead`), answering its birth, and finds
       * a saved run's job again after a restart (`adopt`). Absent on other systems.
       */
      jobs?: LoadJobs;
      overridden?: (taskId: string) => boolean;
      /**
       * Whether this computer's System resource scheduler is on, read on every
       * pass (docs/heavy-runs.md, "When the scheduler is off"). Off, every
       * waiting run is admitted at once with nothing compared; absent reads on.
       */
      scheduler?: () => boolean;
      /**
       * The task's priority, 0 urgent to 3 low, read on every pass: waiting runs
       * start by it, then by the memory their task holds, then by join time.
       * Unknown, or anything but 0 to 3, is normal (2).
       */
      priority?: (taskId: string) => number | undefined;
      /**
       * Whether the task owes an approved change's rebuild, read as `priority`
       * is: its waiting runs start after urgent ones and before high ones.
       */
      rebuildOwed?: (taskId: string) => boolean;
      /**
       * The tasks whose move off this computer waits for a safe pause: their
       * waiting runs leave the line, each keeping its place with the home until
       * the move ends, and their claims are refused, so the command holding the
       * move ends. A running run stays in the line. The whole list, since the
       * home finds it with one read however many tasks wait: a line whose place
       * moves has every held claim ask again in one turn, and asking for each
       * waiting task on each of them held the main thread for up to 618 ms
       * with a hundred claims held (INF-17248).
       */
      moving?: () => ReadonlySet<string>;
      /**
       * The tasks that closed or are closing: their waiting runs leave the line
       * and keep no place, and their claims are refused. A running run stays.
       * Read once a pass, as `moving` is, and asked only whether it holds a
       * task, since every task that ever closed is in it. A work computer's
       * order names none.
       */
      closing?: () => Pick<ReadonlySet<string>, "has">;
      changed?: () => void;
      now?: () => number;
      /** Wall-clock time for journal lines and join times; admission keeps its monotonic clock. */
      wallClock?: () => number;
      journalFile?: string;
      /** Where the runs that left the line wait for the home to keep them (`ENDED_FILE` beside the holds). */
      endedFile?: string;
      /** Whether the task has closed, so a place a restart ended goes; a work computer's order names none. */
      closed?: (taskId: string) => boolean;
      /** How long a repeated claim waits for its run to change (`CLAIM_HOLD_MS`). */
      claimHoldMs?: number;
      /** Times each pass of its watch for the freeze recorder (`PassSteps.run`), tallied. */
      step?: StepRunner;
      /** Sends a cancelled run's whole group a signal (`stopLoadGroup`). */
      stopGroup?: (group: number, signal: "SIGTERM" | "SIGKILL") => void;
      /**
       * Where task programs run under the crew's memory ceiling, in groups on
       * Linux or the crew job on Windows, that ceiling (`startCrewWatch`): the
       * system holds every task program under it, so without a recorded
       * override the line never reserves past it.
       */
      crewCeiling?: () => number | undefined;
      /**
       * What the system did to task programs at the ceiling, which the line's
       * answers carry (`CrewMemory.reading`, `WindowsCrew.reading`).
       */
      crew?: () => LoadSnapshot["crew"];
      /** The programs a Mac's app stopped for opening a device (`CaptureWatch.reading`), which its answers carry. */
      captureStops?: () => LoadSnapshot["captureStops"];
      /** The programs macOS holds here (`QuestionWatch`). */
      privacyWaits?: () => LoadSnapshot["privacyWaits"];
    },
  ) {
    const folder = dirname(options.stateFile);
    this.journalLog = new LoadJournal(options.journalFile ?? join(folder, JOURNAL_FILE));
    try {
      this.held = z.array(heldSchema).parse(JSON.parse(readFileSync(options.stateFile, "utf8")));
    } catch (error) {
      this.held = [];
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        this.fail(new LoadStoreFailure("unreadable", { cause: error }), true);
    }
    const ended = options.endedFile ?? join(folder, ENDED_FILE);
    const saved = join(folder, RESTART_PLACES_FILE);
    this.saves = new LoadSaves({ places: saved, holds: options.stateFile, ended });
    this.saves.opened(this.held);
    this.unkept = new EndedRuns(ended, (text) => this.saves.beside("ended", text));
    this.places = new LoadPlaces({
      away: new RestartPlaces(
        saved,
        this.wallNow(),
        (text) => this.saves.beside("places", text),
        options.closed,
      ),
      now: () => this.now(),
      wallNow: () => this.wallNow(),
      granted: this.granted,
      unclaimed: this.unclaimed,
      restoredRunning: this.restoredRunning,
      used: this.used,
      windowUsed: (held) => this.front.windowUsed(held),
    });
    this.front = new LoadFront({
      now: () => this.now(),
      held: () => this.held,
      used: this.used,
      levelOf: (taskId) => this.levelOf(taskId),
      levels: () => this.levels(),
      ordered: (levels) => this.ordered(levels),
    });
    this.runCalls = new LoadRunCalls({
      check: () => this.check(),
      now: () => this.now(),
      held: () => this.held,
      commit: (next, why, keep, ending) => this.commit(next, why, keep, ending),
      landed: () => this.saves.landed(),
      processes: () => (options.processes ?? readProcesses)(),
      rowsFor: (pid) => this.rowsFor(pid),
      groupLives: (held) => this.groupLives(held),
      owners: options.owners,
      stopGroup: () => options.stopGroup ?? stopLoadGroup(this.jobs()),
      cancelling: this.cancelling,
      left: this.left,
      peaks: this.peaks,
      verified: this.verified,
      leftRuns: () => this.leftRuns,
    });
    this.claims = new LoadClaims({
      options,
      check: () => this.check(),
      now: () => this.now(),
      wallNow: () => this.wallNow(),
      held: () => this.held,
      commit: (next, why, keep, ending, moving) => this.commit(next, why, keep, ending, moving),
      journal: (entry) => this.journal(entry),
      admit: () => this.admit(),
      watch: () => this.watch(),
      snapshot: () => this.snapshot(),
      runOf: (id) => this.runOf(id),
      rowsFor: (pid) => this.rowsFor(pid),
      most: () => this.most(),
      empty: () => this.empty(),
      scheduled: () => this.scheduled(),
      jobs: () => this.jobs(),
      keptPlace: (taskId, demand) => this.keptPlace(taskId, demand),
      levelOf: (taskId) => this.levelOf(taskId),
      aheadOf: (run) => this.aheadOf(run),
      landed: () => this.saves.landed(),
      savedRunning: (id) => this.saves.savedRunning(id),
      forget: (id) => this.forget(id),
      listeners: this.listeners,
      left: this.left,
      used: this.used,
      granted: this.granted,
      startTold: this.startTold,
      admittedAt: this.admittedAt,
      unclaimed: this.unclaimed,
      uncollected: this.uncollected,
      asked: this.asked,
    });
    // Before the first `track`, which would count every program of this user as that hold's task's.
    const possible = this.held.filter((held) => !neverATasks(held.pid));
    try {
      this.commit(possible, NEVER_A_TASKS_WHY, false, null);
    } catch {
      // Out where the save fails too, as on a full disk; a later save or open takes it off the disk.
      this.held = possible;
    }
    for (const held of this.held) {
      this.track(held);
      if (held.launch) this.verified.set(held.id, this.now());
      this.unclaimed.add(held.id);
      if (held.state !== "running") continue;
      this.granted.add(held.id);
      this.restoredRunning.add(held.id);
    }
    // Saved once, so a later restart counts the same wait instead of starting it again.
    if (!this.failure && this.held.some((held) => held.joined === undefined)) {
      const joined = this.wallNow();
      const dated = this.held.map((held) =>
        held.joined === undefined ? { ...held, joined } : held,
      );
      try {
        this.commit(dated);
      } catch {
        // The join time is additive: a failed write leaves it for the next commit to
        // save, and the restored holds stay readable. Admission writes still fail closed.
        this.held = dated;
      }
    }
    this.open = true;
    this.front.restore();
    this.watch();
  }

  /** The levels this line reads are now its home's (`LoadFront.levelsArrived`). */
  levelsArrived(): void {
    this.front.levelsArrived();
  }

  /** Whether the line has no reading recent enough to admit anything by. */
  get unread(): boolean {
    return this.observation() === undefined;
  }

  get active(): boolean {
    return this.held.length > 0;
  }

  /** Whether the line holds a run or a place an app restart ended (the scheduler's update rule). */
  holdsRun(): boolean {
    return this.held.length > 0 || this.places.anyAway();
  }

  forTask(taskId: string): TaskLoad {
    return {
      claim: (input, hold) => this.claims.claim(taskId, input, hold),
      receipt: (input, permitted) => this.runCalls.receipt(taskId, input, permitted),
      read: () => ({
        runs: this.snapshot().runs.filter((run) => run.taskId === taskId),
        ...(this.scheduled() ? {} : { scheduler: "off" as const }),
      }),
      groups: () => {
        this.check();
        return this.held
          .filter((held) => held.taskId === taskId)
          .map((held) => ({ id: held.id, state: held.state, pid: held.pid }));
      },
      cancel: (hold) => this.runCalls.cancel(taskId, hold),
      peak: (caller) => this.runCalls.peak(taskId, caller),
    };
  }

  /** Reuses the sampler's completed reading and metadata; never starts another CPU window. */
  observe(
    observation: ResourceObservation,
    processes: ProcessReading[] | null,
    started = this.now(),
    _window?: ProcessWindow,
    cpuWindow?: CpuWindow,
  ): void {
    if (this.stopped || !this.recover()) return;
    // A repeated endpoint is not a new interval. Never let an old lifetime or
    // out-of-order reply replace current capacity or advance startup coverage.
    if (cpuWindow) {
      if (
        !Number.isFinite(cpuWindow.start) ||
        !Number.isFinite(cpuWindow.end) ||
        cpuWindow.start >= cpuWindow.end ||
        cpuWindow.end > this.now() ||
        (observation.status === "sampled" &&
          cpuWindow.end - cpuWindow.start !== observation.sampleMs)
      )
        return;
      if (cpuWindow.epoch !== observation.epoch || this.retiredEpochs.has(cpuWindow.epoch)) return;
      if (this.cpuEpoch !== cpuWindow.epoch) {
        if (this.cpuEpoch) {
          this.retiredEpochs.add(this.cpuEpoch);
          this.covered.clear();
          for (const id of this.verified.keys()) this.verified.set(id, this.now());
        }
        this.cpuEpoch = cpuWindow.epoch;
        this.cpuEnd = -Infinity;
        this.cpuSequence = -Infinity;
      }
      if (observation.sequence <= this.cpuSequence || cpuWindow.end <= this.cpuEnd) return;
      this.cpuEnd = cpuWindow.end;
      this.cpuSequence = observation.sequence;
    }
    this.latest = { observation, at: cpuWindow ? Math.min(started, cpuWindow.end) : started };
    // An unreadable table leaves no older one to verify callers by.
    this.table = processes ? { rows: processes, at: this.latest.at } : undefined;
    try {
      if (processes) {
        const byPid = new Map(processes.map((row) => [row.pid, row]));
        const app = appGroupsOf(processes, this.options.owners);
        const possible = this.held.filter((held) => !neverATasks(held.pid, app));
        this.commit(possible, NEVER_A_TASKS_WHY, false, null);
        // A group whose every process has exited holds only zombies a parent outside it has
        // not reaped: nothing in it runs, so it has ended, however long that parent lives (#1139).
        const living = new Map<number, number>();
        for (const row of processes)
          if (!row.exited) living.set(row.group, (living.get(row.group) ?? 0) + 1);
        const tableAt = this.latest.at;
        const predates = (held: Held) => (this.asked.get(held.id) ?? -Infinity) > tableAt;
        this.commit(
          this.held.filter((held) => {
            if (predates(held)) return true;
            if (!living.has(held.pid)) return false;
            const leader = byPid.get(held.pid);
            // A reused group identifier is not the group this caller registered.
            return !leader || leader.group !== held.pid || leader.started === held.started;
          }),
        );
        // A waiter whose caller ended would start a run nobody reads (INF-2570).
        const orphaned = this.held.filter((held) => callerGone(held, byPid));
        for (const held of orphaned) this.left.set(`${held.pid}:${held.started}`, CALLER_GONE);
        if (orphaned.length)
          this.commit(
            this.held.filter((held) => !orphaned.includes(held)),
            "its caller ended",
          );
        for (const key of this.left.keys())
          if (!byPid.has(Number(key.slice(0, key.indexOf(":"))))) this.left.delete(key);
        this.exited = new Map(
          this.held
            .filter((held) => !predates(held) && programExited(held, byPid))
            .map((held) => [held.id, living.get(held.pid) ?? 0]),
        );
        this.markProgramEnds();
        // Windows starts no receipt worker, so its runs' launches come from the table.
        if (this.jobs())
          this.runCalls.tableLaunches(
            processes,
            (held) =>
              this.startTold.get(held.id) ??
              (this.restoredRunning.has(held.id) ? held.admitted : undefined),
          );
      }
      if (cpuWindow && observation.status === "sampled") {
        for (const held of this.held) {
          const verifiedAt = this.verified.get(held.id);
          if (held.launch && verifiedAt !== undefined && cpuWindow.start > verifiedAt)
            this.covered.add(held.id);
        }
      }
      this.measuredMemory.clear();
      this.memoryMeasured = !!processes && observation.status === "sampled";
      if (processes && observation.status === "sampled") {
        // Memory is a reading of this table alone; processor use needs a window.
        const groups = heldGroups(this.held, processes);
        for (const [id, rows] of groups) this.measuredMemory.set(id, groupSize(rows));
        this.measureStretches(groups, this.latest.at, observation);
        for (const held of this.held) {
          const size = this.measuredMemory.get(held.id);
          if (held.state !== "running" || this.uncollected.has(held.id) || size === undefined)
            continue;
          const bytes = memoryHeld(size);
          const peak: RunPeak = this.peaks.get(held.id) ?? { bytes: 0, readings: 0, reads: [] };
          if (size.heldBytes !== undefined) peak.footprint = true;
          peak.bytes = Math.max(peak.bytes, bytes);
          peak.readings++;
          addReading(peak.reads, bytes);
          this.peaks.set(held.id, peak);
        }
      } else this.measureStretches(undefined, this.latest.at);
      for (const held of this.held) {
        if (!this.exited.has(held.id) || this.journaledExits.has(held.id)) continue;
        this.journaledExits.add(held.id);
        this.journal({
          event: "exited",
          taskId: held.taskId,
          hold: held.id,
          demand: held.demand,
          residentBytes: this.measuredMemory.get(held.id)?.residentBytes ?? 0,
          ...this.peakOf(held),
          why: "its program exited; the reservation drops to what its processes use",
        });
      }
      this.admit();
      this.settle();
    } catch (error) {
      // A failed declaration store must not turn the independent Use reading unknown.
      this.fail(error);
    }
    // A reading can change a waiting run's reason without changing the saved line.
    this.notify();
  }

  /**
   * A restored run this table shows running survived the restart, so its end is its own from
   * here on. A program seen to end while the app runs is saved as over, so a later restart
   * that ends only what it left behind keeps no place for it.
   */
  private markProgramEnds(): void {
    for (const id of this.restoredRunning) if (!this.exited.has(id)) this.unclaimed.delete(id);
    const over = (held: Held) => this.exited.has(held.id) && !this.unclaimed.has(held.id);
    this.commit(this.held.map((held) => (over(held) ? { ...held, over: true as const } : held)));
  }

  /**
   * Moves each running hold's stretches on by one reading, or, with no groups, by one that measured
   * none. A hold not shown to be its task's counts no program as that task's, so it has none.
   */
  private measureStretches(
    groups: Map<string, ProcessReading[]> | undefined,
    at: number,
    observation?: Extract<ResourceObservation, { status: "sampled" }>,
  ): void {
    const running = this.held.filter(
      (held) => held.state === "running" && shownTheTasks(held, this.options.owners),
    );
    if (groups) {
      const working = running.filter((held) => !this.exited.has(held.id));
      this.stretches.readQuiet(working, groups, at);
    }
    // A run that left what its program started still counts: those processes hold the
    // memory and use the graphics chip, and its cancel stops them.
    const collected = running.filter((held) => !this.uncollected.has(held.id));
    this.stretches.readOver(collected, groups && { groups, memory: this.measuredMemory }, at);
    this.stretches.readGraphics(
      collected,
      groups &&
        observation && {
          groups,
          busyFraction: observation.graphics?.busyFraction,
          someoneUsing: observation.someoneUsing,
        },
      at,
    );
  }

  /** The home may refresh recorded overrides without collecting another resource sample. */
  reconsider(): void {
    if (this.stopped || !this.recover()) return;
    try {
      this.admit();
      this.settle();
    } catch (error) {
      this.fail(error);
    }
    this.notify();
  }

  /** A disk reading (`lineDiskOf`) for the disk hold (`DiskHold`); running runs go on. */
  observeDisk(reading: LineDisk): void {
    this.disk.observe(reading, this.now());
    if (this.held.length) this.reconsider();
  }

  /**
   * Tasks with a declared command group, including ones awaiting admission; no resource
   * sampling. An admitted container is no command (`runsNoCommand`).
   */
  taskIds(): string[] {
    return [
      ...new Set(this.held.filter((held) => !runsNoCommand(held)).map((held) => held.taskId)),
    ];
  }

  snapshot(): LoadSnapshot {
    this.check();
    return this.lineRuns();
  }

  /**
   * The snapshot a computer answers its home with, which a stopped line still
   * gives, saying why (`load-line-stopped.md`); only a closed line throws.
   */
  reading(): LoadSnapshot {
    if (this.stopped) this.check();
    const stopped = this.stoppedBy();
    return stopped ? { ...this.lineRuns(), stopped } : this.lineRuns();
  }

  private lineRuns(): LoadSnapshot {
    const wall = this.wallNow();
    // A wall clock set back reads as no wait yet, never a negative one.
    const elapsed = (at: number) => Math.max(0, Math.floor(wall - at));
    const age = (held: Held) => (held.joined === undefined ? {} : { ageMs: elapsed(held.joined) });
    const unavailable = this.capacity();
    const memory = this.observation()?.value.memory;
    const levels = this.levels();
    const holdings = this.holdings();
    const order = this.ordered(levels, holdings);
    const place = new Map(order.map((held, index) => [held.id, index]));
    const level = (held: Held) => levelFacts(levels.get(held.taskId) ?? NORMAL_LEVEL);
    const container = (held: Held) => (held.container ? { container: true as const } : {});
    const diskOf = (held: Held) => {
      const free = this.diskHeld.get(held.id);
      return free === undefined ? {} : { diskFreeBytes: free };
    };
    // A line stopped by a failed save lists what the disk kept: nothing after it was told to anyone.
    const listed = this.failure ? this.saves.onDisk : this.held;
    return {
      runs: listed.map((held): LoadRun => {
        if (held.state === "running") {
          const left = this.exited.get(held.id);
          return {
            id: held.id,
            taskId: held.taskId,
            demand: held.demand,
            ...container(held),
            state: held.state,
            ahead: 0,
            ...level(held),
            ...age(held),
            ...(held.admitted === undefined ? {} : { runningMs: elapsed(held.admitted) }),
            ...this.stretches.of(held),
            ...(left ? { processesLeft: left } : {}),
          };
        }
        // Not in line until its wrapper asks again, so no run behind it counts it.
        if (this.uncollected.has(held.id))
          return {
            id: held.id,
            taskId: held.taskId,
            demand: held.demand,
            ...container(held),
            state: held.state,
            ahead: this.aheadOf(held, levels, holdings),
            ...level(held),
            reason: "unavailable",
            ...age(held),
          };
        const ahead = place.get(held.id) ?? 0;
        const reason =
          memory && pressureBlocksAdmission(memory)
            ? "pressure"
            : unavailable === null
              ? "unavailable"
              : ahead > 0
                ? "line"
                : "capacity";
        return {
          id: held.id,
          taskId: held.taskId,
          demand: held.demand,
          ...container(held),
          state: held.state,
          ahead,
          ...level(held),
          reason,
          ...(reason === "capacity" && this.room?.id === held.id ? { free: this.room.free } : {}),
          ...diskOf(held),
          ...age(held),
        };
      }),
      ...this.crewReading(),
      ...(this.scheduled() ? {} : { scheduler: "off" as const }),
    };
  }

  private crewReading(): Pick<LoadSnapshot, "crew" | "captureStops" | "privacyWaits"> {
    const crew = this.options.crew?.();
    const captureStops = this.options.captureStops?.();
    const privacyWaits = this.options.privacyWaits?.();
    return {
      ...(crew ? { crew } : {}),
      ...(captureStops?.length ? { captureStops } : {}),
      ...(privacyWaits?.length ? { privacyWaits } : {}),
    };
  }

  /** Stop observing only. Existing groups and their saved holds are untouched. */
  dispose(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    for (const release of this.roots.values()) release();
    this.roots.clear();
    this.notify();
  }

  /**
   * Every held claim told in one round reads one snapshot, made at the first read:
   * telling a claim changes nothing in the line, and each making its own read
   * re-read every task's priority once per claim, tens of milliseconds a pass
   * with a hundred claims held (INF-16412).
   */
  private notify(): void {
    if (this.listeners.size === 0) return;
    let read: { snapshot: LoadSnapshot } | { error: unknown } | undefined;
    const shared = (): LoadSnapshot => {
      if (!read)
        try {
          read = { snapshot: this.snapshot() };
        } catch (error) {
          read = { error };
        }
      if ("error" in read) throw read.error;
      return read.snapshot;
    };
    for (const listener of [...this.listeners]) listener(shared);
  }

  /**
   * The sampler's table when it is fresh and lists the caller; otherwise a
   * new listing, as for a wrapper born after the sampler's last reading.
   */
  private async rowsFor(pid: number): Promise<ProcessReading[] | null> {
    const table = this.table;
    const age = table ? this.now() - table.at : Number.NaN;
    if (
      table &&
      age >= 0 &&
      age <= RESOURCE_MAX_AGE_MS &&
      table.rows.some((row) => row.pid === pid)
    )
      return table.rows;
    return (this.options.processes ?? readProcesses)();
  }

  /**
   * Places the home gives back to this line after their task's move ended
   * with the task here (docs/heavy-runs.md, "A task that moves"): each waits
   * `MOVED_PLACE_MS` for the task's next claim with the same processors and
   * memory, which rejoins ahead of every run that joined after the first
   * join. A run of that task and size already waiting behind that join, a
   * claim that came before its place, takes it at once. Answers the ids the
   * line holds or gave already; one listed again is never given twice, and
   * one the order no longer lists is forgotten.
   */
  takePlaces(places: readonly LoadPlace[]): string[] {
    const { listed, next } = this.places.given(places, this.held);
    if (next !== this.held) {
      try {
        this.commit(next);
        this.admit();
        this.settle();
      } catch (error) {
        this.fail(error);
      }
      this.notify();
    }
    return listed;
  }

  /** The task began `stay` on this computer (`LoadPlaces.beganStay`). */
  beganStay(taskId: string, stay: number): void {
    this.places.beganStay(taskId, stay);
  }

  private keptPlace(
    taskId: string,
    demand: LoadDemand,
  ): { joined?: number; since?: number } | undefined {
    return this.places.take(taskId, demand);
  }

  private runOf(id: string): LoadRun {
    const run = this.snapshot().runs.find((run) => run.id === id);
    if (!run) throw new Error("The requesting process group has ended.");
    // Admission age belongs to observation; a claim can withhold admission from a hold the line already runs.
    const {
      runningMs: _runningMs,
      quietMs: _quietMs,
      overAsk: _overAsk,
      fillsGraphics: _fillsGraphics,
      ...claim
    } = run;
    return claim;
  }

  private observation():
    | { value: Extract<ResourceObservation, { status: "sampled" }>; ageMs: number }
    | undefined {
    if (!this.latest) return undefined;
    const age = this.now() - this.latest.at;
    const { observation } = this.latest;
    return age >= 0 && age <= RESOURCE_MAX_AGE_MS && observation.status === "sampled"
      ? { value: observation, ageMs: age }
      : undefined;
  }

  /**
   * The most memory one run can ever get here: installed less the margin, from a
   * fresh reading, and never past the crew's ceiling where there is one.
   */
  private most(): number | undefined {
    const installed = this.empty()?.memoryBytes;
    const ceiling = this.options.crewCeiling?.();
    return installed === undefined || ceiling === undefined
      ? installed
      : Math.min(installed, ceiling);
  }

  /** What one run gets here with nothing else running, from a fresh reading. */
  private empty(): LoadDemand | undefined {
    const observation = this.observation()?.value;
    return observation
      ? emptyCapacity(observation.cpu.logicalCpus, observation.memory.totalBytes)
      : undefined;
  }

  /**
   * Memory counted as used less every held group's measured resident memory, from a
   * fresh reading with a process table. Without the table a group's own memory cannot
   * be told from memory outside it, so there is no figure.
   */
  private outsideUsed(): number | undefined {
    const current = this.observation();
    // A baseline taken before Linux's figures arrive would keep the WSL machine's cache as used.
    if (!current || !this.memoryMeasured || awaitsLinux(current.value.memory)) return undefined;
    const used = memoryUsedBytes(current.value.memory);
    if (used === undefined) return undefined;
    let resident = 0;
    for (const size of this.measuredMemory.values()) resident += size.residentBytes;
    return used - resident;
  }

  private capacity(): LoadDemand | null {
    const current = this.observation();
    if (!current) return null;
    const { value: observation, ageMs } = current;
    if (pressureBlocksAdmission(observation.memory)) return null;
    return resourceCapacity({
      status: "fresh",
      observation,
      ageMs,
      memoryUsedBytes: memoryUsedBytes(observation.memory),
    });
  }

  /** Whether this computer's System resource scheduler is on (`scheduler`). */
  private scheduled(): boolean {
    return this.options.scheduler?.() !== false;
  }

  private admit(): void {
    this.check();
    this.lapseUncollected();
    const overridden = oncePerTask((taskId) => this.options.overridden?.(taskId) === true);
    // Off, the line compares nothing: no capacity, pressure, disk or too-big check.
    const off = !this.scheduled();
    const most = off ? undefined : this.most();
    if (most !== undefined) {
      // Saved before refusals existed, or claimed without a fresh reading: it can never start.
      const never = this.held.filter(
        (held) =>
          held.state === "waiting" && held.demand.memoryBytes > most && !overridden(held.taskId),
      );
      if (never.length)
        this.commit(
          this.held.filter((held) => !never.includes(held)),
          // i18n-exempt: a journal line for reading later, never shown in the window
          "it declares more memory than this computer can ever give one run",
          false,
          "refused",
        );
    }
    this.claims.leaveForStays();
    // Read once for the whole pass: its commits only take runs out or start them.
    const levels = this.levels();
    this.front.mark(levels);
    const remaining = off ? null : this.capacity();
    const outside = this.outsideUsed();
    let running = 0;
    // What the running runs hold together, each the larger of its declaration and its use.
    let reserved = 0;
    if (remaining) {
      const unused = new Map<string, number>();
      for (const held of this.held) {
        if (held.state !== "running") continue;
        // Its program has exited: what its surviving processes use is already in
        // the reading, so nothing more is reserved and it no longer counts as admitted.
        if (this.exited.has(held.id)) continue;
        running++;
        // Aggregate idle already excludes all real use. Only starts not yet
        // covered by a complete post-verification interval retain a CPU charge.
        if (!this.covered.has(held.id)) remaining.cpu -= held.demand.cpu;
        // The memory reading already lacks a running group's resident memory: add
        // it back, then reserve the larger of declared and resident once (INF-2165).
        // An unmeasured group reserves its declaration with nothing added back.
        const resident = this.measuredMemory.get(held.id)?.residentBytes ?? 0;
        remaining.memoryBytes += resident - Math.max(held.demand.memoryBytes, resident);
        reserved += Math.max(held.demand.memoryBytes, resident);
        unused.set(held.id, Math.max(0, held.demand.memoryBytes - resident));
      }
      // Memory a run uses outside its group, such as a model server's or GPU-only buffers,
      // is in the reading but not in its resident memory, so the line above charged it
      // once as used and again inside the declaration (INF-7518). Growth in that outside
      // memory since a run's admission is credited back up to its unused declaration,
      // newest run first, so no growth is credited twice and none from before its start.
      if (outside !== undefined) {
        let credited = 0;
        for (const [id, baseline] of [...this.baselines].reverse()) {
          const credit = Math.min(unused.get(id) ?? 0, Math.max(0, outside - baseline - credited));
          credited += credit;
        }
        remaining.memoryBytes += credited;
      }
      // Every run's programs are the crew's, so together they never pass its ceiling.
      const ceiling = this.options.crewCeiling?.();
      if (ceiling !== undefined)
        remaining.memoryBytes = Math.min(remaining.memoryBytes, ceiling - reserved);
    }
    // With nothing running, the front run's memory ask is judged against installed
    // memory less the same margin, not today's free reading (INF-2165 direction A).
    // Pressure and a fresh reading still gate it through capacity().
    const installed = most ?? 0;
    let front: string | undefined;
    let frontPassing = false;
    let blocked: string | undefined;
    let room: { id: string; free: LoadDemand } | undefined;
    const entries: Omit<LoadJournalEntry, "at">[] = [];
    const pressure = this.observation()?.value.memory.memoryPressure;
    // Counted on as this pass starts runs: only a task holding no more than the front's passes it.
    const holdings = this.holdings();
    const order = this.ordered(levels, holdings);
    let frontRank = NORMAL_LEVEL.rank;
    let frontTask = "";
    const compared = (): LoadDemand | null =>
      remaining === null
        ? null
        : running === 0
          ? { cpu: round(remaining.cpu), memoryBytes: installed }
          : { cpu: round(remaining.cpu), memoryBytes: Math.floor(remaining.memoryBytes) };
    const started = new Map<string, number>();
    const diskHeld = new Map<string, number>();
    if (off)
      running = this.held.filter(
        (held) => held.state === "running" && !this.exited.has(held.id),
      ).length;
    const disk = off ? undefined : this.disk.pass(this.now(), this.held);
    // Lowest rank first, then least held, then in the order they joined; a running run is never in this order.
    for (const held of order) {
      const level = levels.get(held.taskId) ?? NORMAL_LEVEL;
      // No disk pass ran because the scheduler is off: each waiting run starts in this order.
      if (!disk) {
        entries.push({
          event: "admit",
          taskId: held.taskId,
          hold: held.id,
          demand: held.demand,
          ...levelFacts(level),
          running,
          basis: "scheduler-off",
        });
        running++;
        started.set(held.id, this.wallNow());
        continue;
      }
      const overrides = overridden(held.taskId);
      // A disk-held run keeps its place, holds back no other run and starts in this order once its disk is free.
      const diskFreeBytes = overrides ? undefined : disk.held(held.taskId);
      if (diskFreeBytes !== undefined) {
        diskHeld.set(held.id, diskFreeBytes);
        if (!this.diskHeld.has(held.id))
          entries.push({ event: "blocked", taskId: held.taskId, hold: held.id, diskFreeBytes });
        continue;
      }
      const measured =
        remaining !== null &&
        running > 0 &&
        held.demand.cpu <= remaining.cpu &&
        held.demand.memoryBytes <= remaining.memoryBytes;
      // Behind a blocked front only measured room counts: the lone-run rule is the front's.
      // Only a run of the front's own rank, whose task holds no more, passes it.
      const fits =
        remaining !== null &&
        (front !== undefined
          ? frontPassing &&
            measured &&
            level.rank === frontRank &&
            (holdings.get(held.taskId) ?? 0) <= (holdings.get(frontTask) ?? 0)
          : running === 0
            ? held.demand.memoryBytes <= installed
            : measured);
      const entry = {
        taskId: held.taskId,
        hold: held.id,
        demand: held.demand,
        ...levelFacts(level),
        capacity: compared(),
        ...(pressure ? { pressure } : {}),
        running,
      };
      if (!overrides && !fits) {
        if (front === undefined) {
          front = held.id;
          frontRank = level.rank;
          frontTask = held.taskId;
          // A run that becomes first in this pass, because the first started, has the
          // window time it used before a more urgent run put it back, or none.
          frontPassing = this.front.passing(held.id);
          const passingRule: "window" | "closed" = frontPassing ? "window" : "closed";
          // Uncovered startup charges can push the room below zero; none is free then.
          if (entry.capacity)
            room = {
              id: held.id,
              free: {
                cpu: Math.max(0, entry.capacity.cpu),
                memoryBytes: Math.max(0, entry.capacity.memoryBytes),
              },
            };
          // One line per new front, reason or passing rule, not one per two-second pass.
          blocked = `${held.id}:${entry.capacity === null ? (pressure ?? "unread") : `capacity:${passingRule}`}`;
          if (blocked !== this.blocked)
            entries.push({
              ...entry,
              event: "blocked",
              ...(entry.capacity !== null ? { passing: passingRule } : {}),
            });
        }
        continue;
      }
      entries.push({
        ...entry,
        event: "admit",
        basis: !fits ? "override" : running === 0 ? "installed" : "capacity",
        ...(fits && front !== undefined ? { passed: front } : {}),
      });
      if (remaining) {
        remaining.cpu -= held.demand.cpu;
        remaining.memoryBytes -= held.demand.memoryBytes;
      }
      holdings.set(held.taskId, (holdings.get(held.taskId) ?? 0) + held.demand.memoryBytes);
      running++;
      disk.start(held.taskId);
      started.set(held.id, this.wallNow());
    }
    this.commit(
      this.held.map((held): Held => {
        const admitted = started.get(held.id);
        return admitted === undefined ? held : { ...held, state: "running", admitted };
      }),
    );
    const now = this.now();
    for (const held of this.held) {
      if (held.state !== "running") continue;
      if (outside !== undefined && !this.baselines.has(held.id))
        this.baselines.set(held.id, outside);
      if (!this.granted.has(held.id) && !this.admittedAt.has(held.id))
        this.admittedAt.set(held.id, now);
    }
    this.front.mark(levels);
    this.blocked = blocked;
    this.diskHeld = diskHeld;
    this.room = room;
    for (const entry of entries) this.journal(entry);
  }

  /**
   * Running holds no verified claim collected within `UNCOLLECTED_MS` go back to
   * waiting in their place, so they reserve nothing. Only a granted hold's wrapper
   * may have been told to start, so no run that may be running is taken out.
   */
  private lapseUncollected(): void {
    const now = this.now();
    const lapsed = this.held.filter((held) => {
      const at = this.admittedAt.get(held.id);
      return (
        held.state === "running" &&
        !this.granted.has(held.id) &&
        at !== undefined &&
        now - at >= UNCOLLECTED_MS
      );
    });
    if (!lapsed.length) return;
    this.commit(
      this.held.map((held): Held => {
        if (!lapsed.includes(held)) return held;
        const { admitted: _admitted, ...waiting } = held;
        return { ...waiting, state: "waiting" };
      }),
    );
    for (const held of lapsed) {
      this.admittedAt.delete(held.id);
      this.uncollected.add(held.id);
      this.peaks.delete(held.id);
      this.exited.delete(held.id);
      this.journaledExits.delete(held.id);
      this.baselines.delete(held.id);
      this.journal({
        event: "lapse",
        taskId: held.taskId,
        hold: held.id,
        demand: held.demand,
        // i18n-exempt: a journal line for reading later, never shown in the window
        why: "no claim collected its admission, so it reserves nothing and waits in its place for its wrapper's next verified claim",
      });
    }
  }

  /** What each task's running runs hold (`taskHoldings`). */
  private holdings(): Map<string, number> {
    return taskHoldings(this.held, this.exited, this.peaks);
  }

  /** Each held task's level, read once for one pass. */
  private levels(): Map<string, LineLevel> {
    const levels = new Map<string, LineLevel>();
    for (const held of this.held)
      if (!levels.has(held.taskId)) levels.set(held.taskId, this.levelOf(held.taskId));
    return levels;
  }

  private levelOf(taskId: string): LineLevel {
    return lineLevel(
      loadPriority(this.options.priority?.(taskId)),
      this.options.rebuildOwed?.(taskId) === true,
    );
  }

  /** The waiting runs in line, in the order they may start (`compareInLine`). */
  private ordered(levels = this.levels(), holdings = this.holdings()): Held[] {
    return this.held
      .filter((held) => held.state === "waiting" && !this.uncollected.has(held.id))
      .map((held, index) => ({
        held,
        index,
        rank: (levels.get(held.taskId) ?? NORMAL_LEVEL).rank,
        holding: holdings.get(held.taskId) ?? 0,
      }))
      .sort(compareInLine)
      .map(({ held }) => held);
  }

  /** How many waiting runs in line start ahead of `run` in `ordered`'s order. */
  private aheadOf(run: Held, levels = this.levels(), holdings = this.holdings()): number {
    const index = new Map(this.held.map((held, at) => [held, at]));
    const ranked = (held: Held): InLine => ({
      rank: (levels.get(held.taskId) ?? this.levelOf(held.taskId)).rank,
      holding: holdings.get(held.taskId) ?? 0,
      index: index.get(held) ?? -1,
    });
    const own = ranked(run);
    return this.held.filter(
      (other) =>
        other.state === "waiting" &&
        !this.uncollected.has(other.id) &&
        compareInLine(ranked(other), own) < 0,
    ).length;
  }

  /**
   * `keep` holds a leaving waiter's place for `KEPT_PLACE_MS`: only a run whose
   * group or caller ended keeps one, never one that leaves for a move or can never fit.
   * A run restored at boot that ended while the app was away (`unclaimed`) keeps a saved place
   * instead (`keepRestartPlaces`), waiting or running, unless it was already over (`Held.over`).
   * `moving` names waiting runs that leave for their task's move: the home keeps
   * their place until the move ends, so each ended record carries it (`place`).
   * A null `ending` is no run of its task's: only the journal keeps it, never the task's Timeline.
   */
  private commit(
    next: Held[],
    why = "its process group ended",
    keep = true,
    ending?: LoadEnding | null,
    moving?: ReadonlySet<string>,
  ): void {
    if (JSON.stringify(next) === JSON.stringify(this.held)) return;
    const now = this.now();
    this.places.expire(now);
    const restarted = this.held.filter(
      (held) =>
        keep &&
        this.unclaimed.has(held.id) &&
        !held.over &&
        !this.cancelling.has(held.id) &&
        !moving?.has(held.id) &&
        !next.some((row) => row.id === held.id),
    );
    // Saved before the holds, so a quit between the writes loses no place (`RestartPlaces.add`).
    if (restarted.length) next = this.places.keepRestartPlaces(next, restarted);
    // Whoever tells a caller of this change waits for it to be on the disk first (`landed`).
    this.save(next);
    const ended: LineEnded[] = [];
    for (const held of this.held) {
      if (next.some((row) => row.id === held.id)) continue;
      // Read before the bookkeeping below forgets why it left. Only a granted
      // hold's wrapper was told to start; an admission none collected never ran.
      const ran = held.state === "running" && this.granted.has(held.id);
      const how: LoadEnding = this.cancelling.has(held.id)
        ? "cancelled"
        : (ending ?? (this.uncollected.has(held.id) ? "lapsed" : ran ? "released" : "left"));
      this.roots.get(held.id)?.();
      this.roots.delete(held.id);
      this.verified.delete(held.id);
      this.asked.delete(held.id);
      this.granted.delete(held.id);
      this.admittedAt.delete(held.id);
      this.uncollected.delete(held.id);
      this.covered.delete(held.id);
      this.exited.delete(held.id);
      this.journaledExits.delete(held.id);
      this.baselines.delete(held.id);
      this.unclaimed.delete(held.id);
      const waiter = held.state === "waiting" && !restarted.includes(held);
      if (keep && waiter && !held.over && !this.cancelling.has(held.id)) {
        this.places.keep(held, this.front.since(held.id, now));
      }
      // Whichever pass sees a cancelled run's group end first releases it, and
      // the cancel then finds nothing left to release: the reason stays the cancel.
      const reason = this.cancelling.has(held.id) ? CANCELLED_WHY : why;
      const peak = this.peakOf(held);
      this.peaks.delete(held.id);
      this.restoredRunning.delete(held.id);
      this.startTold.delete(held.id);
      if (held.state === "running")
        this.leftRuns.push({
          id: held.id,
          taskId: held.taskId,
          demand: held.demand,
          readings: peak.readings ?? 0,
          ...(peak.peakBytes === undefined ? {} : { peakBytes: peak.peakBytes }),
          ...(peak.peakFootprint ? { peakFootprint: true } : {}),
          ended: true,
          ...(this.cancelling.get(held.id) ? { cancelled: true as const } : {}),
          ...(held.caller ? { caller: held.caller } : {}),
          until: now + ENDED_KEPT_MS,
        });
      this.journal({
        event: "release",
        taskId: held.taskId,
        hold: held.id,
        demand: held.demand,
        ...peak,
        why: held.state === "waiting" ? `it left the line: ${reason}` : reason,
      });
      if (ending === null) continue;
      const record = lineEndedOf(held, how, ran, peak, this.wallNow());
      if (moving?.has(held.id)) {
        const used = this.front.windowUsed(held);
        record.place = used === undefined ? {} : { windowUsedMs: Math.round(used) };
      }
      ended.push(record);
    }
    this.unkept.add(ended);
    this.leftRuns = this.leftRuns.filter((run) => run.until > now);
    this.held = next;
    for (const held of next) if (!this.roots.has(held.id)) this.track(held);
    try {
      this.options.changed?.();
    } catch (error) {
      // A listener's failure, such as the home's task record, is not the line's (#1536).
      console.warn(`[load-line] a listener failed after a save: ${messageOf(error)}`);
    }
    this.notify();
  }

  /** A hold's peak for its journal entries and ended record, marked when a restart cut its count. */
  private peakOf(held: Held): LinePeak {
    const peak = this.runCalls.peakFields(held);
    return held.state === "running" && this.restoredRunning.has(held.id)
      ? { ...peak, countedSinceRestart: true }
      : peak;
  }

  /** The runs that left this line that no home has kept yet (`EndedRuns.read`). */
  endedRuns(): LoadEndedRun[] {
    return this.unkept.read(this.wallNow());
  }

  /** The home kept these ended runs: they leave this line's list for good. */
  endedKept(ids: readonly string[]): void {
    this.unkept.kept(ids);
  }

  private journal(entry: Omit<LoadJournalEntry, "at"> | Omit<LineJournalEntry, "at">): void {
    this.journalLog.add({ at: new Date(this.wallNow()).toISOString(), ...entry });
  }

  private track(held: Held): void {
    this.jobs()?.adopt(held.pid, held.started);
    const shown = shownTheTasks(held, this.options.owners);
    this.roots.set(
      held.id,
      shown ? processRoots.addGroup(held.pid, held.taskId, held.started) : () => {},
    );
  }

  /**
   * Whether a run's group still exists. On a Mac and Linux asking is a signal, so a group not
   * shown to be its task's is not asked: that hold leaves with the first process table that
   * lists no living program in its group (`observe`). On Windows the question reads a job.
   */
  private groupLives(held: Held): boolean {
    if (hostPlatform() !== "win32" && !shownTheTasks(held, this.options.owners)) return true;
    return (this.options.groupExists ?? loadGroupExists)(held.pid);
  }

  private jobs(): LoadJobs | undefined {
    return this.options.jobs ?? (hostPlatform() === "win32" ? windowsJobs : undefined);
  }

  private watch(): void {
    if (this.timer || this.stopped || !this.active) return;
    const pass = () => {
      if (!this.recover()) return;
      try {
        this.commit(this.held.filter((held) => this.groupLives(held)));
        this.admit();
        this.settle();
        if (!this.active && this.timer) {
          clearInterval(this.timer);
          this.timer = undefined;
        }
      } catch (error) {
        this.fail(error);
      }
    };
    this.timer = setInterval(
      () => (this.options.step ?? unstepped)("load-line", pass, { tally: true }),
      RESOURCE_REFRESH_MS,
    );
    this.timer.unref();
  }

  private check(): void {
    if (this.stopped) throw new Error("The computer's load line is closed; nothing started.");
    if (this.failure) throw new Error(refusalOf(this.failure.cause));
  }

  /** Why the line refuses every claim and since when, or undefined while it keeps its holds. */
  stoppedBy(): LoadStopped | undefined {
    return this.failure && { cause: this.failure.cause, since: this.failure.since };
  }

  /**
   * A pass's error: a failed save stops the line, journaled and logged once
   * per stop; any other error is logged and the line goes on admitting.
   */
  private fail(error: unknown, read = false): void {
    if (!(error instanceof LoadStoreFailure)) {
      console.warn(`[load-line] a pass failed: ${messageOf(error)}`);
      return;
    }
    if (this.failure) return;
    const why = `${STOP_WORDS[error.stopCause]}: ${messageOf(error.cause)}`;
    this.failure = { cause: error.stopCause, since: this.wallNow(), read };
    console.warn(`[load-line] stopped: ${why}`);
    this.journal({ event: "stopped", why });
  }

  /**
   * While a save failed, saves the holds again: the first save that lands ends
   * the stop and admits, so the store working again starts runs with no restart
   * (#1536). Answers whether the line keeps its holds now.
   */
  private recover(): boolean {
    if (!this.failure) return true;
    if (this.failure.read) return false;
    if (!this.recovering) {
      this.recovering = true;
      const cause = this.failure.cause;
      this.saves.retry(this.held);
      this.weighed = this.saves
        .landed()
        .then(
          () => {
            this.failure = undefined;
            console.warn("[load-line] resumed: its holds saved again");
            // i18n-exempt: a journal line for reading later, never shown in the window
            this.journal({ event: "resumed", why: `saved again after ${STOP_WORDS[cause]}` });
          },
          () => {},
        )
        .finally(() => {
          this.recovering = false;
          if (!this.failure) this.reconsider();
        });
    }
    return false;
  }

  /** After a background pass: a save of its changes that fails stops the line. */
  private settle(): void {
    if (this.saves.behind) this.weighed = this.saves.landed().catch((error) => this.fail(error));
  }

  /** Resolves once everything the line saves and journals so far is written: a quit waits for it. */
  async written(): Promise<void> {
    await this.saves.written();
    await this.weighed;
    // A line that resumed just now admits, which saves again.
    await this.saves.written();
    await this.journalLog.written();
  }

  /**
   * Takes out a hold whose claim was refused because it could not be saved, as
   * though it never joined: it ran nothing, so it leaves no place and no record.
   */
  private forget(id: string): void {
    this.roots.get(id)?.();
    this.roots.delete(id);
    this.asked.delete(id);
    this.admittedAt.delete(id);
    this.baselines.delete(id);
    this.used.delete(id);
    this.held = this.held.filter((held) => held.id !== id);
    this.save(this.held);
    this.notify();
  }

  private save(next: readonly Held[]): void {
    if (this.open) {
      this.saves.holds(next);
      return;
    }
    // While the line opens, before anything else is written: a failed save here is the opener's to weigh.
    try {
      mkdirSync(dirname(this.options.stateFile), { recursive: true, mode: 0o700 });
      const temporary = `${this.options.stateFile}.new`;
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
      renameSync(temporary, this.options.stateFile);
      this.saves.opened(next);
    } catch (error) {
      throw new LoadStoreFailure(stopCauseOf(error), { cause: error });
    }
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }

  private wallNow(): number {
    return Math.floor((this.options.wallClock ?? Date.now)());
  }
}

/**
 * A task fact read at most once per task for one pass: the home answers each
 * from its task record, and a line holds several runs of most tasks.
 */
function oncePerTask<T>(read: (taskId: string) => T): (taskId: string) => T {
  const known = new Map<string, T>();
  return (taskId) => {
    if (known.has(taskId)) return known.get(taskId) as T;
    const value = read(taskId);
    known.set(taskId, value);
    return value;
  };
}

/**
 * The line of a computer that runs work, which keeps the overrides, moving
 * tasks, task priorities and owed rebuilds its home sent in the last `inf:computer:load` order and answers that
 * order with its line facts (src/core/helper/run.ts).
 */
export function workLoadLine(
  options: Omit<
    ConstructorParameters<typeof LoadLine>[0],
    "overridden" | "moving" | "priority" | "rebuildOwed" | "scheduler"
  >,
): {
  line: LoadLine;
  answer: (args: unknown) => LoadSnapshot & { ended?: LoadEndedRun[]; placed?: string[] };
} {
  let overrides = new Set<string>();
  let moving = new Set<string>();
  let priorities = new Map<string, number>();
  let rebuilds = new Set<string>();
  // On until the home's order says otherwise: an older home, which sends no
  // switch, keeps the line every computer had before the switch.
  let scheduler = true;
  const line = new LoadLine({
    ...options,
    scheduler: () => scheduler,
    overridden: (taskId) => overrides.has(taskId),
    moving: () => moving,
    priority: (taskId) => priorities.get(taskId),
    rebuildOwed: (taskId) => rebuilds.has(taskId),
  });
  return {
    line,
    answer: (args) => {
      const [request] = loadOrders[LOAD_ORDER].request.parse(args);
      overrides = new Set(request.overrides);
      // A home without the moving list sends none: nothing moves off here for it.
      moving = new Set(request.moving);
      // A home without priorities sends none: every task here reads as normal.
      priorities = new Map(Object.entries(request.priorities ?? {}));
      // A home without owed rebuilds sends none: every task ranks by its priority.
      rebuilds = new Set(request.rebuilds);
      scheduler = request.scheduler !== false;
      line.levelsArrived();
      // A home that keeps ended runs always sends endedKept, even empty; an older
      // home sends none and gets none, so they wait for a home that keeps them
      // instead of riding every two-second answer to it.
      if (request.endedKept) line.endedKept(request.endedKept);
      // After the moving list: a place comes only once its task's move ended.
      const placed = request.places ? line.takePlaces(request.places) : undefined;
      line.reconsider();
      return {
        ...line.reading(),
        ...(line.holdsRun() ? { holds: true as const } : {}),
        ...(request.endedKept ? { ended: line.endedRuns() } : {}),
        ...(placed ? { placed } : {}),
      };
    },
  };
}
