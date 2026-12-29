import type { StayHold, StayTaker } from "./workStay";

/**
 * The doors every actor on a task passes (docs/helper/stay-holder.md), each
 * asked of the task's stay through `atDoor` alone.
 */
export type StayDoor = "conversation" | "turn" | "switch" | "working-copy" | "line-claim" | "close";

/**
 * Every actor that passes a door, with what it does while the stay is
 * `ending`: `queue` waits behind what took it and goes on once it is open
 * again, `drop` is refused and changes nothing. An `ended` stay refuses
 * every actor but the rows marked `afterEnd`. A door's callers name their row by its key, so the type
 * checker refuses a caller with no row here (`StayActor`). `holder` marks
 * the rows whose door also passes the steps of what holds the stay
 * (`StayHolder.asHolder`) while it is `ending`: its working copy orders and
 * a close's own steps. Every other row is refused or waits even when something the holder
 * runs, such as a listener its record write calls, asks it. `afterEnd`
 * marks the rows an ended stay still passes: once a task closed, the only
 * orders to its working copy are the close's own, which save its work home
 * and remove the copy, now or at that computer's next contact.
 */
// i18n-exempt: reasons for the build and its readers, never shown to a person
export const STAY_ACTORS = {
  "lane-resume": {
    door: "conversation",
    ending: "queue",
    what: "reopening its conversation for what waits on its lane",
    why: "a wake, a steer or a job's exit reaches the crewmate where the task runs once the stay is open",
  },
  "move-reopen": {
    door: "conversation",
    ending: "queue",
    what: "its move's reopen where it landed",
    why: "the move opens its new conversation in the open stay its commit begins",
  },
  "placed-adoption": {
    door: "conversation",
    ending: "drop",
    what: "opening the conversation a computer that runs work reported",
    why: "the computer the move leaves let go of the conversation; what it says then belongs to the stay that ends",
  },
  renewal: {
    door: "conversation",
    ending: "drop",
    what: "renewing its conversation",
    why: "a move opens a new conversation where it lands, and a renewal of the one it let go would hold it where it leaves",
  },
  "switch-reopen": {
    door: "conversation",
    ending: "drop",
    what: "reopening its conversation on another account, model or effort",
    why: "a switch the move overtook is asked again where the task runs once the move ends",
  },
  "lane-turn": {
    door: "turn",
    ending: "queue",
    what: "a turn or a steer from its lane",
    why: "what waits on the lane stays there, saved, until the stay is open",
  },
  "account-switch": {
    door: "switch",
    ending: "drop",
    what: "switching its account",
    why: "the accounts that serve it are the computer's it lands on, so the switch is asked again there",
  },
  "model-switch": {
    door: "switch",
    ending: "drop",
    what: "switching its model",
    why: "the models that serve it are the computer's it lands on, so the switch is asked again there",
  },
  "effort-switch": {
    door: "switch",
    ending: "drop",
    what: "changing its effort",
    why: "the change reopens the conversation, which the move let go",
  },
  "working-copy-order": {
    door: "working-copy",
    ending: "drop",
    what: "an order to its working copy",
    why: "the copy is the move's to pack, carry and undo; an order from anything else waits for the stay it acts on",
    holder: true,
    afterEnd: true,
  },
  "home-line-claim": {
    door: "line-claim",
    ending: "drop",
    what: "a heavy run's claim in the line",
    why: "a run claimed mid-move would run where the task no longer may; its place is kept and the crewmate is told when the move ends",
  },
  close: {
    door: "close",
    ending: "queue",
    what: "closing it",
    why: "a close waits for the move to land or stay, and then closes the task where it is",
    holder: true,
  },
} as const satisfies Record<
  string,
  {
    door: StayDoor;
    ending: "queue" | "drop";
    what: string;
    why: string;
    holder?: true;
    afterEnd?: true;
  }
>;

/** An actor that passes a door: a row of `STAY_ACTORS`. */
export type StayActor = keyof typeof STAY_ACTORS;

/**
 * A door's answer: `pass` for an open stay; for one `ending`, `wait` or
 * `refused` as the actor's row says; for one `ended`, `pass` for a row
 * marked `afterEnd` and `refused` for every other. The words
 * say what was asked and what passes.
 */
export type StayDoorAnswer =
  | { kind: "pass" }
  | {
      kind: "wait" | "refused";
      door: StayDoor;
      actor: StayActor;
      hold: StayHold;
      words: string;
    };

// i18n-exempt: words of the door answers below, read by a crewmate's or the first mate's command in English
const TAKER_WORDS: Record<StayTaker, string> = {
  move: "move to another computer",
  close: "close",
  discard: "discard",
};

/**
 * The one door check (docs/helper/stay-holder.md): what `actor`
 * meets at its door for `task`, whose stay stands as `hold`. Only an open
 * stay accepts work.
 */
export function atDoor(task: string, hold: StayHold, actor: StayActor): StayDoorAnswer {
  if (hold.state === "open") return { kind: "pass" };
  const row = STAY_ACTORS[actor];
  const base = { door: row.door, actor, hold } as const;
  if (hold.state === "ended" && "afterEnd" in row) return { kind: "pass" };
  if (hold.state === "ended")
    return {
      kind: "refused",
      ...base,
      // i18n-exempt: an answer a crewmate's or the first mate's command reads and the log keeps, in English
      words: `Refused: task ${task}'s stay ${hold.stay} ended when it closed, so ${row.what} was not done. Only a new start of the task opens it again.`,
    };
  const taker = TAKER_WORDS[hold.taker ?? "move"];
  return row.ending === "queue"
    ? {
        kind: "wait",
        ...base,
        // i18n-exempt: an answer a crewmate's or the first mate's command reads and the log keeps, in English
        words: `Task ${task}'s ${taker} holds its stay ${hold.stay}, so ${row.what} waits and goes on once the ${taker} ends.`,
      }
    : {
        kind: "refused",
        ...base,
        // i18n-exempt: an answer a crewmate's or the first mate's command reads and the log keeps, in English
        words: `Refused: task ${task}'s ${taker} holds its stay ${hold.stay}, so ${row.what} was not done. Ask again once the ${taker} ends.`,
      };
}

/** A door's refusal (`atDoor`) as an error its caller throws or answers. */
export class StayRefused extends Error {
  readonly answer: Extract<StayDoorAnswer, { kind: "wait" | "refused" }>;

  constructor(answer: Extract<StayDoorAnswer, { kind: "wait" | "refused" }>) {
    super(answer.words);
    this.answer = answer;
    this.name = "StayRefused";
  }
}
