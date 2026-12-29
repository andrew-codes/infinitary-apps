import { PLACE_SAID } from "@shared/deviceNames";
import { englishOf, type Said, type SaidPart, said, saidPart } from "@shared/i18n/said";
import { directionQuote, type HoursWatch } from "@shared/placement";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { WorkHours } from "@shared/workHours";
import type { TaskRecord } from "../storage/taskRecords";
import { quarterHourOf } from "./computerChoice";
import { hoursOpen } from "./workHours";

/**
 * Work the app placed on a computer whose own work hours end
 * (docs/helper/computer-work-hours.md; docs/devices.md, "Work hours"): at a
 * safe pause it moves to a computer inside its hours, or pauses there until
 * its computer's hours open again. The app compares the clock with the saved
 * hours itself, so no decision model is asked, whichever one is picked.
 */

/** What one look does for one task. */
export type HoursEndStep = "none" | "move" | "pause" | "resume";

/** The facts one look at one task reads. */
export type HoursEndFacts = {
  /** Its place follows Automatic: no computer named by the captain for it, its parent or its project, and no move the captain asked. */
  automatic: boolean;
  /** The captain kept it in its computer's line there (`WorkShape.line_kept`). */
  kept: boolean;
  /** Infinitary may move it to another computer now (no `moveBlocker`); this rules out only the move, never the pause. */
  movable: boolean;
  /** Its computer is outside its own work hours, and no Start now keeps the task there. */
  closed: boolean;
  paused: boolean;
  /** Its crewmate's turn is over and nothing it started still runs (`pauseBlockers`). */
  safePause: boolean;
  /** A computer inside its hours can take it now. */
  destination: boolean;
  /** It was moved for the hours in this quarter hour already. */
  movedThisQuarter: boolean;
};

/**
 * One look at one task. A task named or kept never moves or pauses, and
 * one paused comes back, as does one whose computer's hours are open.
 * Otherwise only at a safe pause: it moves when a computer inside its hours
 * can take it and it has not moved this quarter hour; else it pauses. A
 * move then waits for the move path's own safe pause too.
 */
export function hoursEndStep(facts: HoursEndFacts): HoursEndStep {
  if (!facts.automatic || facts.kept || !facts.closed) return facts.paused ? "resume" : "none";
  if (!facts.safePause) return "none";
  if (facts.movable && facts.destination && !facts.movedThisQuarter) return "move";
  return facts.paused ? "none" : "pause";
}

/** What the sweep reaches outside this module. */
export type HoursEndHost = {
  now(): number;
  /** The hours a computer takes work the app places, null for this one; undefined is any time. */
  hoursOf(computerId: string | null): WorkHours | undefined;
  /** Every active task. */
  active(): readonly TaskRecord[];
  /** Every computer that runs work and the first mate's own, by id, null for that one. */
  computers(): readonly (string | null)[];
  /** Whether that computer is in reach and caught up for the task. */
  inReach(computerId: string | null, taskId: string): boolean;
  /** Its place follows Automatic: no computer named by the captain for it, its parent or its project, and no move the captain asked. */
  automatic(record: TaskRecord): boolean;
  /** Infinitary may move it now (no `moveBlocker`). */
  movable(record: TaskRecord): boolean;
  /** The captain kept it in the line of the computer it runs on. */
  kept(record: TaskRecord): boolean;
  safePause(taskId: string): boolean;
  /** Whether `computerId` can take the task now: its rehearsal there (`ComputerMoveEligibility.landingRefusal`). */
  takes(record: TaskRecord, computerId: string | null): Promise<boolean>;
  /** Asks the move through the move path, which moves it at its own safe pause. */
  move(record: TaskRecord, to: string | null): Promise<unknown>;
  setWatch(taskId: string, watch: HoursWatch | null, line?: { text: string; said: Said }): void;
  /** Lets what waited behind a pause go. */
  deliver(taskId: string): void;
  nameOf(computerId: string): string;
};

/**
 * The sweep, on the shared tick. Single-flight: a slow rehearsal holds no
 * other sweep's work and starts no second one.
 */
export class HoursEnd {
  private running: Promise<void> | undefined;

  constructor(private readonly host: HoursEndHost) {}

  sweep(): Promise<void> {
    if (this.running) return this.running;
    const run = this.pass().finally(() => {
      if (this.running === run) this.running = undefined;
    });
    this.running = run;
    return run;
  }

  /** Whether its computer's own hours keep a task off it now; the captain's Start now outlasts them. */
  private closed(record: TaskRecord): boolean {
    return (
      !record.shape?.hours_watch?.startNow &&
      !hoursOpen(this.host.hoursOf(record.deviceId ?? null), this.host.now())
    );
  }

  private async pass(): Promise<void> {
    const looked = this.host
      .active()
      .filter(
        (record) =>
          record.kind === "work" &&
          record.sessionFile &&
          (record.shape?.hours_watch?.paused || this.closed(record)),
      );
    for (const { id } of looked) {
      // Read again: an earlier task's rehearsal takes time.
      const current = this.host.active().find((each) => each.id === id);
      // A task leaving is the move path's until it lands or ends.
      if (!current || current.shape?.computer_move) continue;
      await this.look(current);
    }
  }

  private async look(record: TaskRecord): Promise<void> {
    const quarter = quarterHourOf(this.host.now());
    const watch = record.shape?.hours_watch;
    const facts: HoursEndFacts = {
      automatic: this.host.automatic(record),
      kept: this.host.kept(record),
      movable: this.host.movable(record),
      closed: this.closed(record),
      paused: watch?.paused !== undefined,
      safePause: this.host.safePause(record.id),
      destination: true,
      movedThisQuarter: watch?.moved === quarter,
    };
    // A rehearsal is costly, so a destination is read only when it would decide a move.
    const to = hoursEndStep(facts) === "move" ? await this.destination(record) : undefined;
    const step = hoursEndStep({ ...facts, destination: to !== undefined });
    if (step === "resume") this.resume(record);
    else if (step === "pause") this.pause(record);
    else if (step === "move" && to !== undefined) {
      // Its quarter hour is written before the move is asked, so a refused or
      // lost ask still counts; a refused one pauses on the next look instead.
      this.host.setWatch(record.id, { ...watch, moved: quarter });
      await this.host.move(record, to);
    }
  }

  /** The first other computer inside its hours, in reach, whose rehearsal takes the task. */
  private async destination(record: TaskRecord): Promise<string | null | undefined> {
    for (const computerId of this.host.computers())
      if (
        computerId !== (record.deviceId ?? null) &&
        hoursOpen(this.host.hoursOf(computerId), this.host.now()) &&
        this.host.inReach(computerId, record.id) &&
        (await this.host.takes(record, computerId))
      )
        return computerId;
    return undefined;
  }

  private pause(record: TaskRecord): void {
    const on = record.deviceId ?? null;
    const fact = said("placeWorkHoursPaused", { computer: this.computerSaid(on) });
    this.host.setWatch(
      record.id,
      { ...record.shape?.hours_watch, paused: { on, workHours: true, at: this.host.now() } },
      { text: englishOf(fact), said: fact },
    );
  }

  /** This computer fills a saved fact's blank as its catalog part, so every language words it. */
  private computerSaid(on: string | null): ComputerSaid {
    return on === null ? PLACE_SAID.this : this.host.nameOf(on);
  }

  private resume(record: TaskRecord): void {
    const { paused: was, ...watch } = record.shape?.hours_watch ?? {};
    const fact = said("placeWorkHoursResumed", {
      computer: this.computerSaid(record.deviceId ?? null),
    });
    // A record from an earlier version can hold a pause a direction made; it
    // ends without a word, since no hours opened.
    this.host.setWatch(
      record.id,
      watch,
      was?.workHours ? { text: englishOf(fact), said: fact } : undefined,
    );
    this.host.deliver(record.id);
  }
}

/** A computer as a saved fact's blank takes it: its name, or this computer's catalog part. */
export type ComputerSaid = string | typeof PLACE_SAID.this;

/**
 * A computer as the lines that name a move's two ends fill their blanks with
 * it: this computer as its catalog part, or another by its name with the
 * noun some languages put before one.
 */
export function movePlace(id: string, name: string): SaidPart {
  return id === RUNS_ON_THIS_MAC
    ? PLACE_SAID.this
    : saidPart("recordMoveNamedComputer", { computer: name });
}

/** A move the app asks because a computer's own work hours ended, as Activity and the feed say it. */
export function hoursMoveAskedLine(
  from: ComputerSaid,
  to: ComputerSaid,
): { text: string; said: Said } {
  const fact = said("placeWorkHoursMoveAsked", { from, to });
  return { text: englishOf(fact), said: fact };
}

/**
 * The same move once done. One an earlier version asked for a direction's
 * hours can still land after an update, and quotes that direction.
 */
export function hoursMovedLine(
  hours: { direction?: string; workHours?: true },
  from: ComputerSaid,
  to: ComputerSaid,
): { text: string; said: Said } {
  const fact = hours.workHours
    ? said("placeWorkHoursMoved", { from, to })
    : hours.direction
      ? said("placeHoursMoved", { from, to, direction: directionQuote(hours.direction) })
      : said("placeHoursMovedPlain", { from, to });
  return { text: englishOf(fact), said: fact };
}
