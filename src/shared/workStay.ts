import { z } from "zod";

/**
 * A task's stay: one task's time on one computer (docs/helper.md, "A
 * task's stay"). Its home alone numbers it, from 1 at the task's first
 * start, one more at each move's commit and at a home move's take-over.
 * The home names it on every order about the task to a computer that lists
 * `stay-numbers.md`, that computer keeps it with what it holds for the
 * task and names it on everything it sends about the task, and each side
 * reads a named stay through `judgeStay` alone.
 */
export const staySchema = z.number().int().positive();

/**
 * What a side makes of a stay named to it, against the one it holds now:
 *
 * - `unnamed`: nothing was named, as from a side built before stays, or
 *   this side holds no number yet; read as before stays were numbered;
 * - `current`: the stay this side holds;
 * - `earlier`: a stay that ended, refused or dropped where it arrives;
 * - `later`: a stay this side has not held yet. The home never gave it, so
 *   the home refuses it; a computer reads what it holds as an ended stay's,
 *   that stay's to clear, and takes the new one.
 */
export type StayVerdict =
  | { kind: "unnamed" }
  | { kind: "current"; stay: number }
  | { kind: "earlier"; stay: number; current: number }
  | { kind: "later"; stay: number; current: number };

/** A verdict on a stay this side does not hold, which it refuses or drops. */
export type StaleVerdict = Extract<StayVerdict, { kind: "earlier" | "later" }>;

/**
 * Judges a stay `named` to a side that holds `held` (0 when it holds none).
 * A home holds 0 for a task before its first start or from a record from
 * before stays; a computer holds 0 for a task it holds nothing numbered of.
 */
export function judgeStay(held: number, named: number | undefined): StayVerdict {
  if (named === undefined) return { kind: "unnamed" };
  if (named === held) return { kind: "current", stay: named };
  if (named < held) return { kind: "earlier", stay: named, current: held };
  return { kind: "later", stay: named, current: held };
}

/**
 * The refusal a side gives for a stay it does not hold, served to the
 * crewmate whose tool asked and logged: what was refused and what passes.
 */
// i18n-exempt: a refusal a crewmate's command reads and the log keeps, in English
export function staleStayWords(task: string, verdict: StaleVerdict): string {
  return verdict.kind === "earlier"
    ? `Refused: this is stay ${verdict.stay} of task ${task}, which ended; the task is in stay ${verdict.current} now. Nothing was done. Only stay ${verdict.current}'s conversation and orders reach it.`
    : `Refused: stay ${verdict.stay} of task ${task} was never begun; the task is in stay ${verdict.current}. Nothing was done. Only stay ${verdict.current}'s conversation and orders reach it.`;
}

/** The typed refusal of an order, request, event or claim for a stay that is not current. */
export class StaleStay extends Error {
  // Fields, not constructor parameter properties: plain Node's type stripping
  // refuses those, and scripts run under it import this file.
  readonly task: string;
  readonly verdict: StaleVerdict;

  constructor(task: string, verdict: StaleVerdict) {
    super(staleStayWords(task, verdict));
    this.task = task;
    this.verdict = verdict;
    this.name = "StaleStay";
  }
}

/**
 * Where a task's stay stands (docs/helper/stay-holder.md), written by
 * its home alone beside its number:
 *
 * - `open`: the stay accepts work;
 * - `ending`: a move, a close or a discard has taken it (`StayTaker`), and
 *   every other actor waits behind it or is refused at its door;
 * - `ended`: its task closed; only the close's own working copy orders, which
 *   save its work home and remove the copy, still go.
 *
 * A move gives back a new open stay at its commit, or the same one when it
 * ends without crossing; a close or a discard ends it.
 */
export type StayState = "open" | "ending" | "ended";

/** What took a stay that is `ending`. */
export type StayTaker = "move" | "close" | "discard";

/** A task's stay as its home holds it: its number, its state and what took it. */
export type StayHold = { stay: number; state: StayState; taker?: StayTaker };

/**
 * A move's one ending, written by the step that ends it
 * (docs/helper/move-ending.md): `landed` at its commit, `stayed` with why when
 * it ended before its work crossed, `called-off` when its cancel counted.
 * `move` names the ending once: the move's `at` (`ComputerMove.at`), or its
 * cancel's when the line it leaves confirmed the cancel (`MoveCancel.at`), so
 * a second ending of the same move is never written. The crewmate's notice,
 * the first mate's wake and the line's places read it.
 */
export type MoveEnding = {
  move: number;
  outcome: "landed" | "stayed" | "called-off";
  /** The computer it left or was to leave, by its device id (`this-mac` for the home's own). */
  from: string;
  /** The computer it moved to or was to move to. */
  to: string;
  /** Why it stayed: the refusal or failure, in the words its timeline gives. */
  reason?: string;
  /** Who asked for the move; a cancel a line confirmed names none. */
  by?: "captain" | "firstmate";
  /** A move the app asked because the hours its computer takes work ended (`ComputerMove.hours`). */
  hours?: true;
  /** A move the app asked because a heavy run waited in its line (`ComputerMove.waited`). */
  waited?: true;
  /** The card the move was asked from, when one was. */
  card?: string;
};
