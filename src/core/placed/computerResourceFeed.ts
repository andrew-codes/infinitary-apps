import { type ComputerLoadReading, loadRunsKey } from "@shared/load";
import {
  type ComputerResourcesView,
  RESOURCE_DEMAND_LEASE_MS,
  RESOURCE_REFRESH_MS,
  RESOURCE_TASK_USE_DEMAND,
  RESOURCE_TASK_USE_REFRESH_MS,
} from "@shared/resources";
import { type StepRunner, unstepped } from "../freeze/passSteps";
import { ownInterval, type Repeat } from "../restClock";
import type { ComputerResources } from "./computerResources";
import type { DiskComputerSample } from "./diskWarning";

const IDLE_DISK_INTERVAL_MS = 5_000;

/**
 * One demand-leased resource source for every screen and panel of this home.
 * Read requests renew demand and return the shared cache; they never start
 * independent sampling loops. Pushes fan each completed reading out to all
 * clients. No history, settings or database writes belong on this path.
 */
export class ComputerResourceFeed {
  /** Until when a full-rate reader, such as a panel, the catalog or a start, asks. */
  private demandedUntil = 0;
  /** Until when a task record's Use cell asks (`readForUse`). */
  private useUntil = 0;
  private stopIdle?: () => void;
  /** Cancels the one waiting round. */
  private timer: (() => void) | undefined;
  /** When the waiting round was set, and how long it waits, so a full-rate ask can bring it forward. */
  private timerSet = 0;
  private timerWait = 0;
  /** When the waiting round's timer was set to fire. */
  private due = 0;
  private readonly refreshing = new Map<string | null, Promise<void>>();
  private readonly started = new Map<string | null, number>();
  private readonly sampling = new Set<() => void>();
  /** Who waits for a computer's next round (`readNext`), handed to the round that starts after them. */
  private readonly awaiting = new Map<string | null, (() => void)[]>();
  private readonly stop: (() => void)[];
  private stopped = false;
  /** The computers and declared runs the last push carried, to tell a task change that moved them. */
  private published: string | undefined;

  constructor(
    private readonly options: {
      resources: Pick<ComputerResources, "read" | "refresh" | "sampledAt">;
      idleDisk?: {
        poll: ComputerResources["pollDisk"];
        observe: (reading: DiskComputerSample) => void;
        /** The clock the idle reading repeats on: the rest clock in the app, its own interval unless told. */
        repeat?: Repeat;
      };
      /** Home first, then paired work computers; never control-only devices. */
      computers: () => { computerId: string | null; label: string }[];
      onComputers: (listener: () => void) => () => void;
      /**
       * Task changes. One can start crew work or move a computer's declared
       * runs, never the computers list or a resource reading, so it re-sends
       * only when demand starts or the runs moved (INF-2420).
       */
      onWork?: (listener: () => void) => () => void;
      /** ComputerResources invalidates its receiver before this listener runs. */
      onContact: (listener: (contact: { deviceId: string }) => void) => () => void;
      emit: (view: ComputerResourcesView) => void;
      /** Crew work keeps observations alive even with no screen subscriber (`crewAtWork`). */
      working?: () => boolean;
      load?: (computerId: string | null) => ComputerLoadReading | undefined;
      refreshLoad?: (computerId: string | null) => Promise<unknown>;
      now?: () => number;
      /** Times its rounds and their pushes for the freeze recorder (`PassSteps.run`), tallied. */
      step?: StepRunner;
      /**
       * Sets the waiting round's timer and returns its cancel; Node's own
       * unless told, so a check can count this feed's rounds apart from the
       * other timers its process holds.
       */
      setTimer?: (run: () => void, ms: number) => () => void;
    },
  ) {
    const changed = () => {
      if (!this.demanded()) return;
      // Publish missing/out-of-reach immediately, never retain an old connection's value.
      this.publish();
      this.refresh();
      if (!this.timer) this.tick();
      else this.hasten();
    };
    const worked = () => {
      if (!this.demanded()) return;
      if (!this.timer) return this.tick();
      this.hasten();
      if (workKey(this.snapshot()) !== this.published) this.publish();
      this.refresh();
    };
    this.stop = [
      options.onComputers(changed),
      options.onContact(({ deviceId }) => {
        this.started.delete(deviceId);
        changed();
      }),
      ...(options.onWork ? [options.onWork(worked)] : []),
    ];
    if (options.working?.()) this.tick();
    if (options.idleDisk) {
      const { poll, observe, repeat = ownInterval } = options.idleDisk;
      this.stopIdle = repeat(IDLE_DISK_INTERVAL_MS, () => {
        if (this.demanded()) return;
        for (const computer of options.computers()) {
          poll(computer.computerId, (sample) => {
            if (!this.stopped && !this.demanded()) observe({ ...computer, sample });
          });
        }
      });
    }
  }

  /** A catalog read is a bounded lease, renewed while a subscriber is present. */
  read(): ComputerResourcesView {
    if (!this.stopped) {
      this.demandedUntil = this.now() + RESOURCE_DEMAND_LEASE_MS;
      if (!this.timer) this.tick();
      else this.hasten();
    }
    return this.snapshot();
  }

  /**
   * A task record's Use cell's read: the same lease and cache as `read`, but
   * while it is all that asks and no crew work goes on, rounds wait
   * `RESOURCE_TASK_USE_REFRESH_MS` instead of the two-second cadence.
   */
  readForUse(): ComputerResourcesView {
    if (!this.stopped) {
      this.useUntil = this.now() + RESOURCE_DEMAND_LEASE_MS;
      if (!this.timer) this.tick();
    }
    return this.snapshot();
  }

  /** The window's request names the Use cell's read; any other read is full rate. */
  readAs(demand: typeof RESOURCE_TASK_USE_DEMAND | undefined): ComputerResourcesView {
    return demand === RESOURCE_TASK_USE_DEMAND ? this.readForUse() : this.read();
  }

  /** A start needs this shared round's answer, not its initial empty cache. */
  async readCurrent(): Promise<ComputerResourcesView> {
    this.read();
    await Promise.all(this.refreshing.values());
    return this.snapshot();
  }

  /**
   * The next round of each named computer, one that starts after this call.
   * It measures on from the end of the last, on the feed's two-second
   * cadence, so its window is longer than a quiet feed's first quarter second.
   */
  async readNext(computerIds: readonly (string | null)[]): Promise<ComputerResourcesView> {
    this.read();
    if (!this.stopped) {
      await Promise.all(
        computerIds.map(
          (computerId) =>
            new Promise<void>((resolve) => {
              this.awaiting.set(computerId, [...(this.awaiting.get(computerId) ?? []), resolve]);
            }),
        ),
      );
    }
    return this.snapshot();
  }

  /**
   * One reading of each named computer that neither asks for nor extends any
   * demand, its load line's answer included: what a computer at rest keeps for
   * the home, such as a program it stopped, comes in no other way.
   */
  async readAtRest(computerIds: readonly (string | null)[]): Promise<ComputerResourcesView> {
    await Promise.all(
      computerIds.flatMap((computerId) => [
        this.options.resources.refresh(computerId),
        this.options.refreshLoad?.(computerId),
      ]),
    );
    return this.snapshot();
  }

  /**
   * Runs just before this feed asks for new readings, so whatever a listener
   * notes there happened before every sample those readings carry.
   */
  onSample(listener: () => void): () => void {
    this.sampling.add(listener);
    return () => this.sampling.delete(listener);
  }

  /** When a computer's fresh reading was asked for, on the receiver's clock; undefined unless fresh. */
  sampledAt(computerId: string | null): number | undefined {
    return this.options.resources.sampledAt(computerId);
  }

  /** Current receiver ages, without extending demand or initiating a sample. */
  snapshot(): ComputerResourcesView {
    return {
      computers: this.options.computers().map((computer) => ({
        ...computer,
        reading: this.options.resources.read(computer.computerId),
        ...(this.options.load ? { load: this.options.load(computer.computerId) } : {}),
      })),
    };
  }

  dispose(): void {
    this.stopped = true;
    this.timer?.();
    this.stopIdle?.();
    this.timer = undefined;
    this.started.clear();
    this.sampling.clear();
    for (const computerId of [...this.awaiting.keys()]) this.answerWaiting(computerId);
    for (const stop of this.stop) stop();
  }

  private tick(): void {
    // A round its timer started is due when that timer was set to fire; one started directly, now.
    const due = this.timer ? this.due : this.now();
    this.timer = undefined;
    if (!this.demanded()) return;
    // The next round is set before this one pushes and refreshes: a task
    // change heard inside them, such as an ended heavy run's note the refresh
    // keeps, reaches `worked` at once, and with a round already waiting it
    // joins this one. Set after, that change started a second loop that
    // nothing ever cleared, one more for every such note (INF-13791).
    this.wait(this.onlyUseCellsAsk() ? RESOURCE_TASK_USE_REFRESH_MS : RESOURCE_REFRESH_MS);
    // Re-publish ages even when a silent peer's request is still held single-flight.
    this.publish();
    this.refresh(due);
  }

  /** Sets the one waiting round, `ms` after now. */
  private wait(ms: number): void {
    this.timerSet = this.now();
    this.timerWait = ms;
    this.due = this.timerSet + ms;
    this.timer = (this.options.setTimer ?? unrefTimer)(
      () => this.step("resource-feed", () => this.tick(), { tally: true }),
      ms,
    );
  }

  /**
   * Brings a slow wait back to the two-second cadence once more than a Use
   * cell asks, two seconds after the round it follows. It replaces the
   * waiting round, never adds one.
   */
  private hasten(): void {
    if (!this.timer || this.timerWait <= RESOURCE_REFRESH_MS || this.onlyUseCellsAsk()) return;
    this.timer();
    const set = this.timerSet;
    this.wait(Math.max(0, set + RESOURCE_REFRESH_MS - this.now()));
    this.timerSet = set;
    this.timerWait = RESOURCE_REFRESH_MS;
  }

  private step(name: string, run: () => void, options: { tally: true }): void {
    (this.options.step ?? unstepped)(name, run, options);
  }

  /** Asks the computers due a sample: in a round due at `roundDue`, or between rounds. */
  private refresh(roundDue?: number): void {
    const computers = this.options.computers();
    const known = new Set(computers.map(({ computerId }) => computerId));
    for (const computerId of this.started.keys()) {
      if (!known.has(computerId)) this.started.delete(computerId);
    }
    // A computer no longer listed has no next round to wait for.
    for (const computerId of [...this.awaiting.keys()]) {
      if (!known.has(computerId)) this.answerWaiting(computerId);
    }
    const now = this.now();
    const due = computers.filter(({ computerId }) => {
      if (this.refreshing.has(computerId)) return false;
      const started = this.started.get(computerId);
      if (started === undefined || now < started) return true;
      // A round asks every computer no sample began on since the round was due.
      // Its timer counts from before the last round's push and samples began,
      // and can fire up to a millisecond short of its wait, so testing a round
      // against the two seconds would find the last sample a hair too recent,
      // skip it, and leave the reading four seconds old. A sample begun since
      // the round was due, as when a turn that starts brings a slow wait's
      // round forward and asks at once, is already current.
      if (roundDue !== undefined) return started < roundDue;
      // Between rounds, a contact or task change asks only a computer no sample
      // began on in the last two seconds.
      return now - started >= RESOURCE_REFRESH_MS;
    });
    if (due.length === 0) return;
    for (const listener of this.sampling) listener();
    for (const { computerId } of due) {
      this.started.set(computerId, now);
      const waiting = this.awaiting.get(computerId) ?? [];
      this.awaiting.delete(computerId);
      const reading = Promise.all([
        this.options.resources.refresh(computerId),
        this.options.refreshLoad?.(computerId),
      ])
        .then(() =>
          this.step(
            "resource-feed",
            () => {
              if (this.demanded()) this.publish();
            },
            { tally: true },
          ),
        )
        .finally(() => {
          this.refreshing.delete(computerId);
          for (const answer of waiting) answer();
        });
      this.refreshing.set(computerId, reading);
    }
  }

  private answerWaiting(computerId: string | null): void {
    const waiting = this.awaiting.get(computerId) ?? [];
    this.awaiting.delete(computerId);
    for (const answer of waiting) answer();
  }

  private publish(): void {
    const view = this.snapshot();
    this.published = workKey(view);
    this.options.emit(view);
  }

  private demanded(): boolean {
    return (
      !this.stopped &&
      (this.now() < this.demandedUntil ||
        this.now() < this.useUntil ||
        this.options.working?.() === true)
    );
  }

  /** Whether a Use cell is all that asks: no full-rate reader and no crew work. */
  private onlyUseCellsAsk(): boolean {
    return (
      !this.stopped &&
      this.now() < this.useUntil &&
      this.now() >= this.demandedUntil &&
      this.options.working?.() !== true
    );
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }
}

function unrefTimer(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

/**
 * Whether crew work keeps the feed sampling with no screen asking: a
 * crewmate's turn or background work on any computer, read as staying awake
 * reads it (`crewWorkDevices`), a run this computer's load line holds, or a
 * line that still needs the rounds' orders (`ComputerLoads.keepsAsking`): a
 * work computer just heard from, one whose line lists a run or whose move
 * order waits, or ended runs on any line, this computer's included, that the
 * home has not kept. A task that only waits on the captain, a
 * review or a check keeps nothing going, since each round starts the
 * sampler's programs, such as `ps`, every two seconds.
 * A turn's start and end are task writes, so `onWork` hears both.
 */
export function crewAtWork(
  crew: { workDevices(): readonly (string | null)[] },
  line: { readonly active: boolean },
  loads: { keepsAsking(): boolean },
): boolean {
  return line.active || loads.keepsAsking() || crew.workDevices().length > 0;
}

/** What a task change can move in a push: the computers and their declared runs, never a reading's or a run's age. */
function workKey(view: ComputerResourcesView): string {
  return JSON.stringify(
    view.computers.map(({ computerId, label, load }) => [
      computerId,
      label,
      load ? [load.status, loadRunsKey(load.runs)] : null,
    ]),
  );
}
