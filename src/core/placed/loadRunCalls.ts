import type { LoadDemand, LoadEnding } from "@shared/load";
import { loadDemandSchema } from "@shared/load";
import { z } from "zod";
import { hostPlatform } from "../platform";
import { appGroupsOf, type GroupOwners, NOT_SIGNALLED, neverATasks } from "./groupOwners";
import type { ProcessReading } from "./processResources";
import { readReceiptProcess } from "./processResources";
import { isWindowsBirth } from "./windowsProcesses";

export const heldSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().min(1),
  demand: loadDemandSchema,
  pid: z.number().int().positive(),
  started: z.string().min(1),
  state: z.enum(["waiting", "running"]),
  launch: z.object({ pid: z.number().int().positive(), started: z.string().min(1) }).optional(),
  /** The process that started the waiting wrapper; its end means nobody reads the run. */
  caller: z.object({ pid: z.number().int().positive(), started: z.string().min(1) }).optional(),
  /**
   * When the run joined the line, in milliseconds on this computer's wall clock.
   * Additive: a hold saved without it takes the time this code first reads it.
   */
  joined: z.number().int().nonnegative().optional(),
  admitted: z.number().int().nonnegative().optional(),
  /**
   * Its program was seen to end, or its task cancelled it, while the app ran: what is left of
   * its group may outlive the app, and an app restart that ends it keeps no place for the run.
   */
  over: z.literal(true).optional(),
  /**
   * The process table showed its group to be its task's when it joined (`taskOfProgram`).
   * Saved, since after a restart nothing the app keeps leads to a group that lived through it.
   */
  owned: z.literal(true).optional(),
  /** It holds room for a task's open container (`holdRoom`), so its group runs no command. */
  container: z.literal(true).optional(),
});
export type Held = z.infer<typeof heldSchema>;

/**
 * Whether a hold's group was shown to be its task's: as it joined, or, for one an app before
 * `owned` saved, by a launch its own wrapper sent. A Windows launch is no such proof: the line
 * takes it from the process table (`tableLaunch`), whoever's program the hold names. Without
 * `owners` nothing is judged. A hold not shown so keeps its reservation, but the app never
 * signals its group, not even to ask whether it exists, sends a quiet-run or over-ask notice
 * about it, or counts its programs as the task's.
 */
export function shownTheTasks(held: Held, owners: GroupOwners | undefined): boolean {
  if (!owners || held.owned) return true;
  return held.launch !== undefined && !isWindowsBirth(held.launch.started);
}

// i18n-exempt: refusals the crewmate's command reads, served to a model in English
export const CANCELLED_GONE = {
  waiting:
    "This task cancelled the run while it waited in line, so it left the line; its program never started.",
  running: "This task cancelled the run after its program started, so it left the line.",
} as const;

/**
 * How long a wrapper's peak request waits for the run's group to end, so the
 * figure it prints is the one the release entry writes. A group that outlives
 * its program's end, such as one whose program left a process running,
 * answers its peak so far once this passes.
 */
export const PEAK_WAIT_MS = 5_000;

export type LoadReceipt = { hold: string; pid: number; payload: number; started: string };
type Launch = NonNullable<Held["launch"]>;

/**
 * A Windows run's launch as one process table shows it, where no receipt
 * comes (docs/heavy-runs.md, "On Windows"): the earliest-born living program
 * in the run's job other than its living leader, born after `after`, on the
 * wall clock `bornMs` reads. The leader starts its program only once told
 * to, and each claim the line answers was born before its answer, so with
 * `after` the moment the line last told it to start, no answered claim counts.
 */
export function tableLaunch(
  held: Held,
  rows: readonly ProcessReading[],
  after: number,
): Launch | undefined {
  const leader = rows.find((row) => row.pid === held.pid);
  if (leader?.group !== held.pid || leader.started !== held.started || leader.exited === true)
    return undefined;
  let first: ProcessReading | undefined;
  for (const row of rows)
    if (
      row.group === held.pid &&
      row.pid !== held.pid &&
      row.exited !== true &&
      row.bornMs !== undefined &&
      row.bornMs > after &&
      (first?.bornMs === undefined || row.bornMs < first.bornMs)
    )
      first = row;
  return first && { pid: first.pid, started: first.started };
}
/**
 * What a cancel did: the run's state when it was stopped, and the last signal
 * its group took, or none when its group had already ended.
 */
export type LoadCancel = {
  id: string;
  state: "waiting" | "running";
  signal: "TERM" | "KILL" | "none";
};
/**
 * What a run's wrapper prints when its program ends: the declaration beside the
 * most memory its programs held together in any of the line's readings, absent
 * when no reading measured it (`peakFootprint` says which count it is). `ended` is false while processes of its group still run.
 * `cancelled` says its task's cancel ended the run while its program still ran: on
 * Windows the cancel ends that program with status 143, which Git Bash reads as 0
 * for one of its own programs, so the wrapper learns the cancel from here.
 */
export type LoadPeak = {
  id: string;
  demand: LoadDemand;
  peakBytes?: number;
  peakFootprint?: true;
  readings: number;
  ended: boolean;
  cancelled?: true;
};

/**
 * How long a cancelled run's group has to end after its termination signal
 * before it is killed, and how long the kill has to take.
 */
export const CANCEL_GRACE_MS = 5_000;
const CANCEL_KILL_MS = 2_000;
const CANCEL_POLL_MS = 100;
// i18n-exempt: the cancelled run's journal and release reason, never shown in the window
export const CANCELLED_WHY = "its task cancelled it";

/** A running hold's highest reading, whether it is a footprint, how many readings measured it, and those sorted. */
export type RunPeak = { bytes: number; footprint?: true; readings: number; reads: number[] };

/**
 * What the line's run calls (cancel, peak, receipt) read and change of it.
 * State arrives by reference or accessor so the line stays the one writer.
 */
export type LoadRunHost = {
  check: () => void;
  now: () => number;
  held: () => Held[];
  commit: (next: Held[], why?: string, keep?: boolean, ending?: LoadEnding) => void;
  /** Resolves once every change so far is on the disk; rejects when the disk refuses one. */
  landed: () => Promise<void>;
  processes: () => Promise<ProcessReading[] | null>;
  rowsFor: (pid: number) => Promise<ProcessReading[] | null>;
  /** Whether the hold's group still exists, as far as the line may ask (`LoadLine.groupLives`). */
  groupLives: (held: Held) => boolean;
  owners: GroupOwners | undefined;
  stopGroup: () => (group: number, signal: "SIGTERM" | "SIGKILL") => void;
  /** Holds their task is cancelling, each with whether its program still ran when the cancel read the table. */
  cancelling: Map<string, boolean>;
  left: Map<string, string>;
  peaks: Map<string, RunPeak>;
  verified: Map<string, number>;
  leftRuns: () => (LoadPeak & {
    taskId: string;
    caller?: { pid: number; started: string };
    until: number;
  })[];
};

export class LoadRunCalls {
  constructor(private readonly host: LoadRunHost) {}

  /**
   * Stops one of the task's own runs, waiting or running: its whole group takes
   * a termination signal, then a kill if it is still there after
   * `CANCEL_GRACE_MS`, and it leaves the line keeping no place. A hold of
   * another task reads exactly as one that does not exist, so a task learns
   * nothing about other tasks' runs and can never stop one. A group not shown
   * to be the task's takes no signal, and the hold stays as it was.
   */
  async cancel(taskId: string, hold: string): Promise<LoadCancel> {
    this.host.check();
    const find = () => this.host.held().find((held) => held.id === hold && held.taskId === taskId);
    const held = find();
    // i18n-exempt: a refusal the crewmate's command reads, served to a model in English
    if (!held)
      throw new Error(
        `This task has no run ${hold} in this computer's line; nothing was stopped. Run infinitary-load-axi to list this task's runs.`,
      );
    const rows = await this.host.processes();
    this.host.check();
    if (rows === null)
      // i18n-exempt: a refusal the crewmate's command reads, served to a model in English
      throw new Error(
        "This computer's process list could not be read, so the run's group could not be checked; nothing was stopped. Try again.",
      );
    if (
      neverATasks(held.pid, appGroupsOf(rows, this.host.owners)) ||
      !shownTheTasks(held, this.host.owners)
    )
      throw new Error(NOT_SIGNALLED);
    const leader = rows.find((row) => row.pid === held.pid);
    const members = rows.filter((row) => row.group === held.pid);
    // The leader's birth is the group's identity: a reused number is another program's.
    // A group of exited processes alone has already ended (`noneLiving`, #1139).
    const same =
      !(members.length && members.every((row) => row.exited === true)) &&
      (leader ? leader.started === held.started : members.length > 0 || this.host.groupLives(held));
    const current = find();
    if (!current) throw new Error(`The run ${hold} has already ended; nothing was stopped.`);
    const state = current.state;
    let signal: LoadCancel["signal"] = "none";
    // The group leader is the supervisor, or on Windows the wrapper, that waits
    // for the program, so a living leader means the cancel ends a running program.
    const running =
      state === "running" && leader?.started === held.started && leader.exited !== true;
    this.host.cancelling.set(hold, running);
    // A held claim from the ended wrapper may wake on a table read before the
    // signal and would join the line again, as a caller-ended group's would;
    // on Windows a waiting wrapper outlives the termination and reads this refusal.
    this.host.left.set(`${held.pid}:${held.started}`, CANCELLED_GONE[state]);
    try {
      // Saved before the signal: the app may stop during the grace, and the next start
      // would otherwise read this run as ended by that stop.
      try {
        this.host.commit(
          this.host.held().map((each) => (each.id === hold ? { ...each, over: true } : each)),
        );
        await this.host.landed();
      } catch {
        // A line that cannot save, as on a full disk, must still let its task stop the run.
      }
      if (same) {
        const stop = this.host.stopGroup();
        if (await this.sent(stop, held.pid, "SIGTERM")) {
          signal = "TERM";
          if (
            !(await this.ended(held, CANCEL_GRACE_MS)) &&
            (await this.sent(stop, held.pid, "SIGKILL"))
          ) {
            signal = "KILL";
            if (!(await this.ended(held, CANCEL_KILL_MS)))
              // i18n-exempt: a refusal the crewmate's command reads, served to a model in English
              throw new Error(
                `The run ${hold} took a kill signal and its group has not ended yet; run infinitary-load-axi again to see whether it left the line.`,
              );
          }
        }
      }
      if (find())
        this.host.commit(
          this.host.held().filter((each) => each.id !== hold),
          CANCELLED_WHY,
          false,
        );
      await this.host.landed();
    } finally {
      this.host.cancelling.delete(hold);
    }
    return { id: hold, state, signal };
  }

  /**
   * The peak of the task's running or just-ended run whose recorded caller is the
   * asking wrapper. A group that has ended leaves the line here rather than at the
   * next pass, so the answer and the release entry carry one figure.
   */
  async peak(taskId: string, caller: number): Promise<LoadPeak> {
    this.host.check();
    const rows = await this.host.rowsFor(caller);
    this.host.check();
    // The wrapper asks while it lives, so its birth stamp tells its run from an
    // earlier one whose caller had the same number; an unreadable table cannot.
    const started = rows?.find((row) => row.pid === caller)?.started;
    const asked = (of?: { pid: number; started: string }): boolean =>
      of?.pid === caller && (started === undefined || of.started === started);
    const held = this.host
      .held()
      .find((held) => held.taskId === taskId && held.state === "running" && asked(held.caller));
    if (held) {
      const gone = await this.ended(held, PEAK_WAIT_MS);
      this.host.check();
      if (gone && this.host.held().some((each) => each.id === held.id))
        this.host.commit(this.host.held().filter((each) => each.id !== held.id));
      await this.host.landed();
      const current = this.host.held().find((each) => each.id === held.id);
      if (current)
        return {
          id: current.id,
          demand: current.demand,
          ...this.peakOf(current),
          ended: false,
          ...(this.host.cancelling.get(current.id) ? { cancelled: true as const } : {}),
        };
    }
    const now = this.host.now();
    const run = this.host
      .leftRuns()
      .findLast(
        (run) =>
          run.taskId === taskId &&
          run.until > now &&
          (held ? run.id === held.id : asked(run.caller)),
      );
    if (!run)
      // i18n-exempt: a refusal the crewmate's command reads, served to a model in English
      throw new Error("This task has no run started by that process in this computer's line.");
    return {
      id: run.id,
      demand: run.demand,
      readings: run.readings,
      ...(run.peakBytes === undefined ? {} : { peakBytes: run.peakBytes }),
      ...(run.peakFootprint ? { peakFootprint: true } : {}),
      ended: true,
      ...(run.cancelled ? { cancelled: true as const } : {}),
    };
  }

  private peakOf(held: Held): Pick<LoadPeak, "peakBytes" | "peakFootprint" | "readings"> {
    const peak = this.host.peaks.get(held.id);
    if (!peak) return { readings: 0 };
    return {
      peakBytes: peak.bytes,
      ...(peak.footprint ? { peakFootprint: true } : {}),
      readings: peak.readings,
    };
  }

  /** A running hold's peak for its journal entries; a waiting hold has none. */
  peakFields(held: Held): Partial<Pick<LoadPeak, "peakBytes" | "peakFootprint" | "readings">> {
    return held.state === "running" ? this.peakOf(held) : {};
  }

  /**
   * Whether the run's group has ended within `ms`, looking every `CANCEL_POLL_MS`,
   * then once in a fresh process table, which may list it with no living process (`noneLiving`).
   */
  private async ended(held: Held, ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    while (this.host.groupLives(held)) {
      if (Date.now() >= until) return this.noneLiving(held.pid);
      await new Promise((resolve) => setTimeout(resolve, CANCEL_POLL_MS));
    }
    return true;
  }

  /**
   * Whether a fresh process table lists no living process in the group. Signal zero
   * reads a group left holding only zombies, which a parent outside it never reaps,
   * as living (a Mac answers EPERM, Linux success), though nothing in it runs or can
   * take a signal (#1139). Unknown on an unreadable table, so not ended. Windows has
   * no zombies: there the group is a job, which exists while a program is in it.
   */
  private async noneLiving(group: number): Promise<boolean> {
    if (hostPlatform() === "win32") return false;
    const rows = await this.host.processes();
    return rows?.every((row) => row.group !== group || row.exited === true) ?? false;
  }

  /**
   * Sends the group a signal; false when it could take none because it had ended.
   * A Mac refuses any signal to a group of zombies alone with EPERM, which a group
   * holding another user's living process answers too, so the table tells them apart.
   */
  private async sent(
    stop: (group: number, signal: "SIGTERM" | "SIGKILL") => void,
    group: number,
    signal: "SIGTERM" | "SIGKILL",
  ): Promise<boolean> {
    try {
      stop(group, signal);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM" && (await this.noneLiving(group)))
        return false;
      throw error;
    }
  }

  /**
   * Saves each running hold's launch that this table shows (`tableLaunch`),
   * as a receipt does, from the earliest birth `after` gives it, none for a
   * hold that can take none.
   */
  tableLaunches(rows: readonly ProcessReading[], after: (held: Held) => number | undefined): void {
    const found = new Map<string, Launch>();
    for (const held of this.host.held()) {
      const since = held.state === "running" && !held.launch ? after(held) : undefined;
      const launch = since === undefined ? undefined : tableLaunch(held, rows, since);
      if (launch) found.set(held.id, launch);
    }
    if (!found.size) return;
    this.host.commit(
      this.host.held().map((row) => {
        const launch = found.get(row.id);
        return launch ? { ...row, launch } : row;
      }),
    );
    const now = this.host.now();
    for (const id of found.keys()) this.host.verified.set(id, now);
  }

  async receipt(taskId: string, input: LoadReceipt, permitted?: () => boolean): Promise<void> {
    this.host.check();
    if (
      !input ||
      !Number.isSafeInteger(input.pid) ||
      !Number.isSafeInteger(input.payload) ||
      input.pid <= 0 ||
      input.payload <= 0 ||
      typeof input.started !== "string" ||
      !input.started
    )
      throw new Error("The launch has no process identity.");
    const rows = await this.host.processes();
    const utc = input.started.startsWith("utc:");
    const payload = utc
      ? await readReceiptProcess(input.payload)
      : rows?.find((row) => row.pid === input.payload);
    this.host.check();
    if (permitted && !permitted()) throw new Error("This task no longer has a load command.");
    const held = this.host.held().find((held) => held.id === input.hold && held.taskId === taskId);
    const leader = rows?.find((row) => row.pid === input.pid);
    if (
      held?.state !== "running" ||
      held.pid !== input.pid ||
      leader?.group !== held.pid ||
      leader.started !== held.started ||
      payload?.group !== held.pid ||
      (utc ? `utc:${payload.started}` : payload.started) !== input.started ||
      payload.pid === held.pid ||
      payload.exited === true ||
      leader.exited === true
    )
      throw new Error("The launch does not belong to this living admitted group.");
    if (held.launch) {
      if (held.launch.pid !== input.payload || held.launch.started !== input.started)
        throw new Error("This hold already verified a different launch.");
      await this.host.landed();
      return;
    }
    // Save before acknowledgment. A lost answer can repeat this exact receipt,
    // never the payload creation. The store contains identities only.
    this.host.commit(
      this.host
        .held()
        .map((row) =>
          row.id === held.id
            ? { ...row, launch: { pid: input.payload, started: input.started } }
            : row,
        ),
    );
    await this.host.landed();
    if (this.host.held().some((row) => row.id === held.id))
      this.host.verified.set(held.id, this.host.now());
  }
}
