import { createHash } from "node:crypto";
import {
  type AwakeLine,
  type AwakeReading,
  type AwakeRule,
  awakeLineOf,
  USUAL_AWAKE_RULE,
} from "@shared/awake";
import { type AwakeAnswer, askAwake } from "./awakeChoice";
import type { ComputerChoiceModels } from "./computerChoice";
import type { AwakeHold } from "./stayAwake";

/** A quarter hour: every zone's offset from UTC is a whole number of them, so a UTC quarter is a local one. */
export const AWAKE_QUARTER_MS = 15 * 60_000;

export type AwakeChoicesOptions = {
  models: Pick<ComputerChoiceModels, "decide" | "allowsUse">;
  /** Every current standing direction's words, whatever its scope. */
  directions: () => readonly string[];
  /** This computer's own hold; absent where nothing here can hold, such as a test. */
  here?: AwakeHold;
  /** A computer's name as the question reads it; null is this computer. */
  nameOf: (computerId: string | null) => string;
  /**
   * Tells a computer that runs work the rule its own turns follow, and reads
   * back its power and whether it can hold; undefined where it cannot hear
   * the order, being out of reach or older.
   */
  tell: (computerId: string, rule: AwakeRule) => Promise<AwakeReading | undefined>;
  now: () => number;
  localTime: (at: number) => string;
  later: (ms: number, run: () => void) => () => void;
  /** A row's line changed. */
  changed: () => void;
  log?: (line: string) => void;
};

type Kept = { key: string; answer: AwakeAnswer };

/**
 * The home's side of staying awake (docs/helper.md, "Staying awake while it
 * works"): it asks the awake question for a computer when work starts
 * there, keeps the answer until the directions change, the person turns the
 * awake use on or off or, for an answer that depends on the time or names no
 * direction for what it decided, the next local quarter hour, and hands the
 * rule to that computer's hold, its own or one there by the awake order. Each
 * quarter hour while work runs it looks for those changes and tells every
 * working computer again, which also reads a computer's power for its row.
 */
export class AwakeChoices {
  private readonly working = new Set<string | null>();
  private readonly kept = new Map<string | null, Kept>();
  private readonly readings = new Map<string, AwakeReading>();
  private readonly asking = new Map<string | null, Promise<void>>();
  private cancelQuarter: (() => void) | undefined;
  private disposed = false;
  private readonly abort = new AbortController();

  constructor(private readonly options: AwakeChoicesOptions) {}

  /** Work started or ended on a computer; null is this computer. */
  setWorking(computerId: string | null, working: boolean): void {
    if (this.disposed || this.working.has(computerId) === working) return;
    if (working) this.working.add(computerId);
    else this.working.delete(computerId);
    if (computerId === null) this.options.here?.setWorking(working);
    if (working) void this.refresh(computerId);
    this.scheduleQuarter();
  }

  /** The line a computer's row shows, from its last kept answer and reading; undefined where unread. */
  line(computerId: string | null): AwakeLine | undefined {
    if (computerId === null) return this.options.here?.line();
    const reading = this.readings.get(computerId);
    if (!reading) return undefined;
    return awakeLineOf(
      this.kept.get(computerId)?.answer.rule ?? USUAL_AWAKE_RULE,
      reading.power,
      reading.can,
    );
  }

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.cancelQuarter?.();
    this.options.here?.dispose();
  }

  /**
   * What a kept answer was asked under: the directions' words, whether the
   * person has the awake use on (off, nothing is asked and the default
   * applies), and the quarter hour for an answer that depends on the time or
   * that decides without naming the direction it follows: a model that read
   * unrelated directions as a decision is then wrong for a quarter hour at
   * most.
   */
  private keyOf(answer: AwakeAnswer, directions: readonly string[]): string {
    const hash = createHash("sha256");
    hash.update(this.options.models.allowsUse("awake") ? "on\0" : "off\0");
    for (const text of directions) hash.update(`${text}\0`);
    const { plugged, battery, direction } = answer.rule;
    const unnamed = (plugged !== "usual" || battery !== "usual") && !direction;
    const quarter =
      answer.timed || unnamed ? `:${Math.floor(this.options.now() / AWAKE_QUARTER_MS)}` : "";
    return `${hash.digest("hex").slice(0, 16)}${quarter}`;
  }

  private refresh(computerId: string | null): Promise<void> {
    const running = this.asking.get(computerId);
    if (running) return running;
    const done = this.refreshNow(computerId).finally(() => this.asking.delete(computerId));
    this.asking.set(computerId, done);
    return done;
  }

  private async refreshNow(computerId: string | null): Promise<void> {
    const directions = this.options.directions();
    const before = this.kept.get(computerId);
    let answer = before?.answer;
    if (!before || before.key !== this.keyOf(before.answer, directions)) {
      const power =
        computerId === null
          ? (this.options.here?.reading().power ?? "plugged")
          : (this.readings.get(computerId)?.power ?? "plugged");
      answer = await askAwake(
        this.options.models,
        {
          computer: { name: this.options.nameOf(computerId), here: computerId === null },
          power,
          localTime: this.options.localTime(this.options.now()),
          directions,
        },
        this.abort.signal,
      );
      if (this.disposed) return;
      this.kept.set(computerId, { key: this.keyOf(answer, directions), answer });
    }
    const rule = answer?.rule ?? USUAL_AWAKE_RULE;
    if (computerId === null) {
      this.options.here?.setRule(rule);
      return;
    }
    const reading = await this.options.tell(computerId, rule).catch((error: unknown) => {
      // i18n-exempt: a log line
      this.options.log?.(`could not tell ${computerId} whether to stay awake: ${String(error)}`);
      return undefined;
    });
    if (this.disposed) return;
    // Said even with no reading back: the kept answer above moves the line too.
    if (reading) this.readings.set(computerId, reading);
    this.options.changed();
  }

  /** While work runs anywhere, every working computer is read again at the next local quarter hour. */
  private scheduleQuarter(): void {
    if (this.cancelQuarter || this.working.size === 0 || this.disposed) return;
    const now = this.options.now();
    const next = (Math.floor(now / AWAKE_QUARTER_MS) + 1) * AWAKE_QUARTER_MS;
    this.cancelQuarter = this.options.later(next - now, () => {
      this.cancelQuarter = undefined;
      for (const computerId of this.working) void this.refresh(computerId);
      this.scheduleQuarter();
    });
  }
}

/**
 * Follows where crewmates work - a turn (`TaskService.workingDevices`), or a
 * background run that goes on after it - and tells `setWorking` each
 * computer whose first work started or last work ended. It reads again on
 * every task write, as a turn's start and end are written to its task, and
 * at each `read`, as a background run's are not.
 */
export function followWorkingComputers(
  work: {
    /** Where each piece of work runs now: a device id, or null on this computer. */
    devices(): (string | null)[];
    onChange(listener: () => void): () => void;
  },
  setWorking: (computerId: string | null, working: boolean) => void,
): { read: () => void; stop: () => void } {
  let was = new Set<string | null>();
  let stopped = false;
  const read = () => {
    // A quit ends the background runs after the task record is closed.
    if (stopped) return;
    const now = new Set(work.devices());
    for (const computer of was) if (!now.has(computer)) setWorking(computer, false);
    for (const computer of now) if (!was.has(computer)) setWorking(computer, true);
    was = now;
  };
  read();
  const stopHearing = work.onChange(read);
  return {
    read,
    stop: () => {
      stopped = true;
      stopHearing();
    },
  };
}
