import { randomUUID } from "node:crypto";
import {
  type LoadDemand,
  type LoadEnding,
  type LoadRun,
  type LoadSnapshot,
  loadDemandSchema,
} from "@shared/load";
import { NOT_THE_TASKS, neverATasks, taskOfProgram } from "./groupOwners";
import { callerGone, type LoadJobs } from "./loadGroup";
import type { LoadJournalEntry, LoadLine } from "./loadLine";
import { type LineLevel, levelFacts, round, shown } from "./loadOrder";
import type { Held } from "./loadRunCalls";
import { LoadStoreFailure } from "./loadStopped";
import type { ProcessReading } from "./processResources";
import { WaitAnswers } from "./waitAnswers";

/** The operating system's first process adopts a wrapper whose caller ended. */
const ADOPTER_PID = 1;
export const CALLER_GONE = "The run's caller has ended, so the run left the line; nothing started.";
// i18n-exempt: a refusal the crewmate's command reads, served to a model in English
export const MOVING_KEEPS_PLACE =
  "It keeps its place in line until the move ends, and you will be woken then.";
/** What a run that leaves for its task's move prints through its wrapper; the crewmate reads it. */
// i18n-exempt: a refusal the crewmate's command reads, served to a model in English
export const MOVING_REFUSAL = `This task is moving to another computer, so this run left the line before it started; nothing ran. ${MOVING_KEEPS_PLACE} End this turn; once woken, run the same command with the same processors and memory, and it rejoins at its place on the computer where the task continues.`;
/** What a run of a closed or closing task prints through its wrapper. */
// i18n-exempt: a refusal the crewmate's command reads, served to a model in English
export const CLOSED_REFUSAL =
  "This task has closed or is closing, so this run left the line before it started; nothing ran, and it keeps no place. Run it again only if the task goes on.";
// i18n-exempt: a journal line for reading later, never shown in the window
const MOVING_WHY = "its task is moving to another computer";
// i18n-exempt: a journal line for reading later, never shown in the window
const CLOSED_WHY = "its task closed or is closing";
const MIB = 1024 ** 2;
/**
 * How long the line keeps a waiting run's repeated claim before answering it
 * unchanged (INF-8835). Waiting runs asked every two seconds, and each answer
 * cost a command process and a process listing: 34 waiting runs spent about
 * four processors, which the measured room then lacked. A held claim answers
 * at once when its run starts or leaves the line, and in turn when its run only
 * moves or this time passes (`WaitAnswers`). Hold and turn together stay under
 * the channel's one-minute bound and the launcher's two-minute transport bound.
 */
export const CLAIM_HOLD_MS = 30_000;

/**
 * `caller` is the wrapper's own caller where the system cannot say who
 * started the leader: on Windows the leader's parent reads as none, so the
 * wrapper names the outer program it was started by (docs/heavy-runs.md, "On Windows").
 */
export type LoadClaim = {
  pid: number;
  demand: LoadDemand;
  parent?: string;
  caller?: number;
  /** The group only holds room for the task's open container, and runs no command. */
  container?: true;
};
/**
 * A claim's answer: its run, or, when the process table could not be read
 * and the caller holds no verified place, a wait with no hold that the
 * wrapper answers by asking again (INF-3192). It grants nothing.
 */
export type LoadClaimAnswer =
  | (LoadRun & { large?: LoadLarge })
  | { id?: undefined; state: "waiting"; ahead: number; reason: "unavailable" };
/**
 * A waiting run whose ask is more than half of what this computer gives one
 * run with nothing else running (INF-10863): that room, for each amount the
 * ask takes over half of. Such a run starts only when the line is nearly
 * empty, and once its passing window ends nothing starts behind it, so its
 * wrapper warns the caller, who alone knows whether the run can use less.
 */
export type LoadLarge = { cpu?: number; memoryBytes?: number };
/**
 * What lets the line keep a repeated claim until its run changes: `signal`
 * ends the wait early, answering what the claim first found, and
 * `permitted` says whether the task still has its command once the wait ends.
 */
export type ClaimHold = { signal?: AbortSignal; permitted?: () => boolean };
/** A held claim told the line changed, with the snapshot every claim told in that round reads. */
export type LoadListener = (read: () => LoadSnapshot) => void;

/**
 * What a claim reads and changes of the line. State arrives by reference or
 * accessor so the line stays the one writer (`LoadRunHost`).
 */
export type LoadClaimHost = {
  options: Pick<
    ConstructorParameters<typeof LoadLine>[0],
    "claimHoldMs" | "closing" | "crewCeiling" | "moving" | "overridden" | "owners"
  >;
  check: () => void;
  now: () => number;
  wallNow: () => number;
  held: () => Held[];
  commit: (
    next: Held[],
    why?: string,
    keep?: boolean,
    ending?: LoadEnding,
    moving?: ReadonlySet<string>,
  ) => void;
  journal: (entry: Omit<LoadJournalEntry, "at">) => void;
  admit: () => void;
  watch: () => void;
  snapshot: () => LoadSnapshot;
  runOf: (id: string) => LoadRun;
  rowsFor: (pid: number) => Promise<ProcessReading[] | null>;
  most: () => number | undefined;
  empty: () => LoadDemand | undefined;
  /** Whether this computer's System resource scheduler is on (`LoadLine` option `scheduler`). */
  scheduled: () => boolean;
  jobs: () => LoadJobs | undefined;
  keptPlace: (
    taskId: string,
    demand: LoadDemand,
  ) => { joined?: number; since?: number } | undefined;
  levelOf: (taskId: string) => LineLevel;
  /** Resolves once every change so far is on the disk; rejects when the disk refuses one. */
  landed: () => Promise<void>;
  /** Whether the holds on the disk have this run as running. */
  savedRunning: (id: string) => boolean;
  /** Takes out a hold that could not be saved, as though it never joined. */
  forget: (id: string) => void;
  /** How many waiting runs in line start ahead of `run`. */
  aheadOf: (run: Held) => number;
  listeners: Set<LoadListener>;
  left: Map<string, string>;
  used: Map<string, number>;
  granted: Set<string>;
  startTold: Map<string, number>;
  admittedAt: Map<string, number>;
  unclaimed: Set<string>;
  uncollected: Set<string>;
  asked: Map<string, number>;
};

/**
 * Answers a run's claims (`TaskLoad.claim`): checks the asking group's
 * identity, puts its hold in the line or finds it there, and tells it whether
 * it starts, keeping a waiting run's repeated claim until its run changes.
 */
export class LoadClaims {
  private readonly waitAnswers = new WaitAnswers(() => this.host.listeners.size);

  constructor(private readonly host: LoadClaimHost) {}

  async claim(taskId: string, input: LoadClaim, hold?: ClaimHold): Promise<LoadClaimAnswer> {
    try {
      // A run's first claim answers at once, so its wrapper shows where it waits.
      const repeated = this.host
        .held()
        .some(
          (held) => held.taskId === taskId && held.pid === input?.pid && held.state === "waiting",
        );
      const { answer, verified } = await this.claimOnce(taskId, input);
      if (!hold || !repeated || !answer.id || answer.state !== "waiting") return this.told(answer);
      // A caller no readable table checked asks again on the reading cadence (INF-3192).
      // A checked caller waiting for readings to return is kept like any other wait, so
      // it hears its admission from the reading that makes it; an at-once answer leaves
      // its wrapper asleep for the cadence, up to two seconds past its start (INF-15592).
      if (!verified) return this.told(answer);
      await this.changeOf(answer.id, shown(answer), hold.signal);
      if (hold.signal?.aborted) return answer;
      if (hold.permitted && !hold.permitted())
        throw new Error("This task no longer has a load command.");
      // A start is told only from a fresh identity check, never from the wait.
      return this.told((await this.claimOnce(taskId, input)).answer);
    } catch (error) {
      // What the refusal says of the line, such as that the run left it, is on the disk first.
      await this.host.landed().catch(() => {});
      this.host.journal({
        event: "refuse",
        taskId,
        ...(loadDemandSchema.safeParse(input?.demand).success ? { demand: input.demand } : {}),
        why: (error as Error).message,
      });
      throw error;
    }
  }

  /**
   * Resolves at once when the run starts or leaves, the line closes or `signal`
   * ends, and in its turn (`WaitAnswers`) while the run's place or reason differs
   * from `seen` or once the hold time passes.
   */
  private changeOf(id: string, seen: string, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const look = (read: () => LoadSnapshot): LoadRun | undefined => {
        try {
          return read().runs.find((run) => run.id === id);
        } catch {
          return undefined;
        }
      };
      let held = true;
      const done = (): void => {
        clearTimeout(timer);
        this.waitAnswers.delete(done);
        this.host.listeners.delete(listener);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const listener: LoadListener = (read) => {
        const run = look(read);
        if (run?.state !== "waiting") done();
        else if (!held || shown(run) !== seen) this.waitAnswers.add(done);
        else this.waitAnswers.delete(done);
      };
      const timer = setTimeout(() => {
        held = false;
        this.waitAnswers.add(done);
      }, this.host.options.claimHoldMs ?? CLAIM_HOLD_MS);
      timer.unref?.();
      this.host.listeners.add(listener);
      signal?.addEventListener("abort", done);
      if (signal?.aborted) done();
      else listener(() => this.host.snapshot());
    });
  }

  /** The claim's answer, and whether a readable process table checked its caller in it. */
  private async claimOnce(
    taskId: string,
    input: LoadClaim,
  ): Promise<{ answer: LoadClaimAnswer; verified: boolean }> {
    this.host.check();
    const asked = this.host.now();
    const demand = loadDemandSchema.parse(input.demand);
    if (!Number.isSafeInteger(input.pid) || input.pid <= 0)
      throw new Error("The run has no process identity.");
    // Before the table read, so an unreadable table cannot keep the wrapper waiting.
    if (!input.parent) this.refuseLeaving(taskId, input.pid);
    const rows = await this.host.rowsFor(input.pid);
    this.host.check();
    // A Windows leader's group is set below in the sampler's shared table too,
    // which is what the job it now leads makes true for later readings.
    const row = rows?.find((row) => row.pid === input.pid);
    if (!row) {
      // The move may have been asked during the read; a claim not yet told to start leaves.
      if (rows === null && !input.parent) this.refuseLeaving(taskId, input.pid);
      // An unavailable table does not prove that a previously verified caller
      // ended. Keep its place, but never hand out a saved admission without a
      // fresh identity check, even if observe() admitted it during this read.
      const held =
        rows === null && !input.parent
          ? this.host
              .held()
              .find(
                (held) =>
                  held.taskId === taskId &&
                  held.pid === input.pid &&
                  held.demand.cpu === demand.cpu &&
                  held.demand.memoryBytes === demand.memoryBytes,
              )
          : undefined;
      if (held)
        return {
          answer: { ...this.host.runOf(held.id), state: "waiting", reason: "unavailable" },
          verified: false,
        };
      // An unreadable table proves nothing about a new caller either: it asks
      // again on the next reading, and nothing is held or started until a
      // readable table checks its identity (INF-3192).
      if (rows === null) {
        this.host.journal({ event: "unread", taskId, demand });
        return { answer: { state: "waiting", ahead: 0, reason: "unavailable" }, verified: false };
      }
      throw new Error("The run's process is not running; nothing started.");
    }
    if (input.parent) {
      const parent = this.host
        .held()
        .find((held) => held.id === input.parent && held.taskId === taskId);
      if (parent?.state !== "running" || row.group !== parent.pid)
        throw new Error("The inherited hold does not belong to this running process group.");
      if (demand.cpu > parent.demand.cpu || demand.memoryBytes > parent.demand.memoryBytes) {
        // i18n-exempt: a refusal the crewmate's command reads, served to a model in English
        const declared = (cpu: number, bytes: number) =>
          `${cpu} processors and ${Math.ceil(bytes / MIB)} MiB`;
        throw new Error(
          `The outer run declared less than this run needs: it declared ${declared(parent.demand.cpu, parent.demand.memoryBytes)}, and this run declares ${declared(demand.cpu, demand.memoryBytes)}. Declare at least ${declared(Math.max(demand.cpu, parent.demand.cpu), Math.max(demand.memoryBytes, parent.demand.memoryBytes))} on the outer infinitary-load-axi run, the whole run's needs; nothing started.`,
        );
      }
      return { answer: this.host.runOf(parent.id), verified: true };
    }
    // Again with the group's birth stamp: the move may have been asked during the read.
    this.refuseLeaving(taskId, row.pid, row.started);
    // With the scheduler off the line compares nothing, so no declaration is too big for it.
    const most = this.host.scheduled() ? this.host.most() : undefined;
    if (most !== undefined && demand.memoryBytes > most && !this.host.options.overridden?.(taskId))
      throw new Error(
        `This run declares ${Math.ceil(demand.memoryBytes / MIB)} MiB of memory, more than this computer can ever give one run. Declare at most ${Math.floor(most / MIB)} MiB, ${most === this.host.options.crewCeiling?.() ? "the memory ceiling every task's programs share here" : "its installed memory less the margin"}; nothing started.`,
      );
    const existing = this.host
      .held()
      .find((held) => held.pid === row.pid && held.started === row.started);
    let joined: string | undefined;
    // Before `lead`, which would put another's program in a job a cancel ends. A hold already in
    // the line is not asked again, since the shell that showed whose it is may have ended.
    const { owners } = this.host.options;
    const owned = () => !owners || taskOfProgram(row.pid, rows ?? [], owners) === taskId;
    if (!existing && (neverATasks(row.pid) || !owned())) throw new Error(NOT_THE_TASKS);
    if (row.group !== row.pid && this.host.jobs()?.lead(row.pid, row.started) === row.started)
      row.group = row.pid;
    if (row.group !== row.pid)
      throw new Error(
        "The run must ask from its own process group through infinitary-load-axi run. Run the command again through it; on Windows a run that asked that way may have taken a number whose earlier group is still running, and its next start gets another.",
      );
    const gone = this.host.left.get(`${row.pid}:${row.started}`);
    if (gone) throw new Error(gone);
    const byPid = new Map(rows?.map((row) => [row.pid, row]));
    // Only a leader with no parent the system can name takes the caller the wrapper names.
    const named =
      row.parent === 0 && Number.isSafeInteger(input.caller) && (input.caller ?? 0) > 0
        ? byPid.get(input.caller ?? 0)
        : undefined;
    const parentRow = row.parent === ADOPTER_PID ? undefined : (byPid.get(row.parent) ?? named);
    const caller =
      parentRow && !parentRow.exited
        ? { pid: parentRow.pid, started: parentRow.started }
        : undefined;
    if (existing) {
      if (
        existing.taskId !== taskId ||
        existing.demand.cpu !== demand.cpu ||
        existing.demand.memoryBytes !== demand.memoryBytes
      )
        throw new Error("This process group already declared a different hold.");
      if (callerGone(existing, byPid)) {
        this.host.left.set(`${row.pid}:${row.started}`, CALLER_GONE);
        this.host.commit(
          this.host.held().filter((held) => held.id !== existing.id),
          "its caller ended",
        );
        throw new Error(CALLER_GONE);
      }
      // A hold saved before callers were recorded learns its caller from a living wrapper.
      if (existing.state === "waiting" && !existing.caller && caller)
        this.host.commit(
          this.host.held().map((held) => (held.id === existing.id ? { ...held, caller } : held)),
        );
      // Its own wrapper, verified: this answer collects a running hold, and a lapsed one rejoins.
      this.host.admittedAt.delete(existing.id);
      this.host.unclaimed.delete(existing.id);
      this.host.uncollected.delete(existing.id);
    } else {
      const place = this.host.keptPlace(taskId, demand);
      const held: Held = {
        id: randomUUID(),
        taskId,
        demand,
        pid: row.pid,
        started: row.started,
        state: "waiting",
        ...(caller ? { caller } : {}),
        joined: place?.joined ?? this.host.wallNow(),
        ...(owners ? { owned: true as const } : {}),
        ...(input.container ? { container: true as const } : {}),
      };
      const others = this.host.held().filter((held) => held.pid !== row.pid);
      // A kept place rejoins ahead of every run that joined after it.
      const at =
        place?.joined === undefined
          ? -1
          : others.findIndex(
              (other) =>
                other.state === "waiting" &&
                other.joined !== undefined &&
                other.joined > (place.joined ?? 0),
            );
      // Its passing window goes on from where it stopped, never starting again.
      if (place?.since !== undefined) this.host.used.set(held.id, this.host.now() - place.since);
      this.host.commit(at < 0 ? [...others, held] : others.toSpliced(at, 0, held));
      joined = held.id;
      this.host.journal({
        event: "wait",
        taskId,
        hold: held.id,
        demand,
        ...levelFacts(this.host.levelOf(taskId)),
        ahead: this.host.aheadOf(held),
        // i18n-exempt: a journal line for reading later, never shown in the window
        ...(place ? { why: "it took back the place its earlier wait kept" } : {}),
      });
    }
    const own = () =>
      this.host.held().find((held) => held.pid === row.pid && held.started === row.started);
    // Before the wait below: a pass meanwhile may read a process table older than this caller.
    const holding = existing?.id ?? joined;
    if (holding) this.host.asked.set(holding, asked);
    this.host.admit();
    this.host.watch();
    // The line may change while the disk takes a save, so the hold is read again after it,
    // and a start is told only once the disk has this run as running.
    let held: Held | undefined;
    do {
      try {
        await this.host.landed();
      } catch (error) {
        if (joined && error instanceof LoadStoreFailure) this.host.forget(joined);
        throw error;
      }
      this.host.check();
      held = own();
      // A move or close asked during the wait still stops a start; a waiting run hears it on its next ask.
      if (held?.state === "running") this.refuseLeaving(taskId, row.pid, row.started);
    } while (held?.state === "running" && !this.host.savedRunning(held.id));
    if (!held)
      throw new Error(
        this.host.left.get(`${row.pid}:${row.started}`) ??
          "The requesting process group has ended.",
      );
    const answer = this.host.runOf(held.id);
    if (answer.state === "running") {
      this.host.granted.add(held.id);
      this.host.startTold.set(held.id, this.host.wallNow());
      this.host.admittedAt.delete(held.id);
    }
    return { answer, verified: true };
  }

  /**
   * Refuses a moving, closing or closed task's claim, unless this group holds
   * a run its wrapper may have been told to start. The crewmate reads the words
   * through the wrapper: its move waits for this command to end.
   */
  private refuseLeaving(taskId: string, pid: number, started?: string): void {
    const { moving, closing } = this.host.options;
    const words = moving?.().has(taskId)
      ? MOVING_REFUSAL
      : closing?.().has(taskId)
        ? CLOSED_REFUSAL
        : undefined;
    if (words === undefined) return;
    const granted = this.host
      .held()
      .some(
        (held) =>
          held.taskId === taskId &&
          held.pid === pid &&
          (started === undefined || held.started === started) &&
          this.host.granted.has(held.id),
      );
    if (granted) return;
    this.leaveForStays();
    throw new Error(words);
  }

  /** Takes every moving or closing task's runs that no wrapper was told to start out of the line. */
  leaveForStays(): void {
    const { closing, moving } = this.host.options;
    const waiting = (tasks: Pick<ReadonlySet<string>, "has">) =>
      this.host.held().filter((held) => !this.host.granted.has(held.id) && tasks.has(held.taskId));
    const stay = (left: Held[]) => this.host.held().filter((held) => !left.includes(held));
    const closes = closing?.();
    const closed = closes ? waiting(closes) : [];
    if (closed.length) this.host.commit(stay(closed), CLOSED_WHY, false);
    const moves = moving?.();
    if (!moves?.size) return;
    const leaving = waiting(moves);
    // Only a waiting run keeps its place: an admission no wrapper collected
    // was never started, and leaves as any other uncollected admission does.
    if (leaving.length)
      this.host.commit(
        stay(leaving),
        MOVING_WHY,
        false,
        undefined,
        new Set(leaving.filter((held) => held.state === "waiting").map((held) => held.id)),
      );
  }

  /** A waiting run's answer, with the empty computer's room when its ask is over half of it. */
  private told(answer: LoadClaimAnswer): LoadClaimAnswer {
    const empty = this.host.scheduled() ? this.host.empty() : undefined;
    if (!answer.id || answer.state !== "waiting" || !empty) return answer;
    const large: LoadLarge = {
      ...(answer.demand.cpu > empty.cpu / 2 ? { cpu: round(empty.cpu) } : {}),
      ...(answer.demand.memoryBytes > empty.memoryBytes / 2
        ? { memoryBytes: empty.memoryBytes }
        : {}),
    };
    return Object.keys(large).length ? { ...answer, large } : answer;
  }
}
