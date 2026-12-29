/**
 * Formal verification (bounded check, INF-17214, from the task's goal:
 * "Several changes before the crewmate reads them arrive as one notice with
 * the latest level; a change back to the level it already knows sends nothing").
 * Rule: "Whenever a started task's crewmate takes a turn, it is told of its
 * task's priority exactly when that differs from the level it last read: one
 * new notice, from that level to the current one. When they are the same it
 * is told nothing, but for the last notice it read in a turn that did not
 * end well, which gets its retry; and a change of priority never ends a
 * lane's crash hold, whatever the order of changes, turns, reads, failures,
 * restarts and crashes."
 * Conditions: the crewmate has read a notice once its conversation took the
 * words in, however that turn ends; one the lane set aside after its last try
 * goes again at the next change; one set aside after it was read gets no
 * further retry.
 *
 * Every order of 6 steps runs over the real `InboxStore`, the real
 * `HeldWords` and the notice's own code, the last two driven the way
 * `CrewTurns.runTurn` and `endTurn` do; each shorter order is the start of
 * one, and what a turn would carry is read after every step between turns.
 * What is owed comes from the rule alone: the oracle keeps the level
 * last read, the current one and the words read, and never reads a row.
 */
import { afterAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { InboxStore } from "../storage/inboxStore";
import { HeldWords } from "./heldWords";
import {
  dropOlderNotices,
  foldPriorityNotices,
  isPriorityNotice,
  markNoticesRead,
  notePriorityChange,
  withoutOlderNotices,
} from "./priorityNotice";

const LEVELS = [0, 1, 2] as const;
const START = 2;
const BOUND = 6;
type Level = (typeof LEVELS)[number];
type Step = Level | "turn" | "read" | "ends" | "fails" | "cut" | "crash" | "answer" | "set aside";
type Turn = "none" | "unread" | "read" | "held";

/** Whether `step` can follow, by the level and the turn alone. */
function follows(now: Level, turn: Turn, step: Step): boolean {
  if (typeof step === "number") return step !== now;
  if (step === "turn" || step === "set aside") return turn === "none";
  if (step === "answer") return turn === "held";
  if (step === "read") return turn === "unread";
  // A turn ends well only after its conversation took its prompt in.
  if (step === "ends") return turn === "read";
  return turn === "unread" || turn === "read";
}

const STEPS: readonly Step[] = [
  ...LEVELS,
  "turn",
  "read",
  "ends",
  "fails",
  "cut",
  "crash",
  "answer",
  "set aside",
];

function* orders(now: Level, turn: Turn, prefix: Step[]): Generator<Step[]> {
  if (prefix.length === BOUND) {
    yield prefix;
    return;
  }
  for (const step of STEPS) {
    if (!follows(now, turn, step)) continue;
    const next = [...prefix, step];
    if (typeof step === "number") yield* orders(step, turn, next);
    else if (step === "turn") yield* orders(now, "unread", next);
    else if (step === "read") yield* orders(now, "read", next);
    else yield* orders(now, step === "crash" ? "held" : "none", next);
  }
}

describe("the priority notice, every order of six steps", () => {
  const db = freshDatabase();
  const inbox = new InboxStore(db, { now: () => 1_000 });
  afterAll(() => db.close());

  /** The notices a delivery would hand over now, folded as `CrewFacts.deliverableRows` does first. */
  const waiting = (task: string, now: Level) => {
    foldPriorityNotices(inbox, task, now);
    return withoutOlderNotices(inbox, task, inbox.pending(task, Number.MAX_SAFE_INTEGER)).filter(
      isPriorityNotice,
    );
  };

  /** The first turn that told the wrong thing, or undefined. */
  function mismatch(task: string, order: readonly Step[]): string | undefined {
    let held = new HeldWords();
    let conversation = 1;
    let known: Level = START;
    let now: Level = START;
    let setAside = false;
    /** The words last read in a turn that did not end well. */
    let unfinished: string | undefined;
    let crashHeld = false;
    let turn: { ids: number[]; sent: number[]; owed?: string; names: Level; read: boolean } = {
      ids: [],
      sent: [],
      names: START,
      read: false,
    };
    /** What a turn that starts now carries, beside what it owes the crewmate. */
    const next = () => {
      const rows = waiting(task, now);
      const holds = held.of(task, String(conversation));
      const fresh = known !== now && !setAside;
      return {
        ids: rows.map((row) => row.id),
        sent: rows.filter((row) => !holds.has(row.id)).map((row) => row.id),
        carried: rows.map((row) => `${row.facts.from}->${row.facts.to}`).join(),
        fresh,
        owed: fresh ? `${known}->${now}` : known === now ? unfinished : undefined,
      };
    };
    let running = false;
    for (const [index, step] of order.entries()) {
      const wrong = (what: string) => `${order.slice(0, index + 1).join(", ")}: ${what}`;
      // The lane's sweep reads the lane at any time, a running turn's included.
      waiting(task, now);
      if (typeof step === "number") {
        notePriorityChange(inbox, task, now, step);
        now = step;
        setAside = false;
      } else if (step === "turn") {
        const { ids, sent, fresh, owed } = next();
        inbox.markDelivered(ids);
        turn = {
          ids,
          sent,
          ...(owed ? { owed } : {}),
          names: fresh ? now : known,
          read: false,
        };
      } else if (step === "read") {
        turn.read = true;
        known = turn.names;
        unfinished = turn.owed ?? unfinished;
        markNoticesRead(inbox, turn.ids);
      } else if (step === "ends") {
        if (turn.owed) unfinished = undefined;
        held.release(task, turn.ids);
        dropOlderNotices(inbox, task, turn.ids);
        inbox.ack(turn.ids);
      } else if (step === "fails") {
        const heard = new Set(turn.read ? turn.sent : []);
        held.afterFailure(task, String(conversation), turn.ids, heard);
        inbox.release(turn.ids);
      } else if (step === "cut" || step === "crash") {
        // The app quit under the turn: the held words, kept in memory only, are gone.
        held = new HeldWords();
        conversation += 1;
        inbox.resetInFlight();
        // Its second unexpected end in a row holds the lane.
        if (step === "crash" && turn.owed) {
          inbox.holdStuck(task, 2);
          crashHeld = true;
        }
      } else if (step === "answer") {
        inbox.unstick(task);
        crashHeld = false;
      } else {
        for (const row of waiting(task, now)) inbox.markEscalated(row.id);
        if (known === now) unfinished = undefined;
        setAside = true;
      }
      if (crashHeld && inbox.stuck(task)?.crashes !== 2) return wrong("the crash hold is gone");
      if (typeof step !== "number") running = step === "turn" || step === "read";
      if (running || crashHeld) continue;
      const { carried, sent, fresh, owed } = next();
      if (carried !== (owed ?? "") || (fresh && sent.length !== 1))
        return wrong(`a turn carries ${carried || "nothing"}; owed ${owed ?? "nothing"}`);
    }
    return undefined;
  }

  it("tells the crewmate one new notice when the priority differs from the level it read, else none", () => {
    const mismatches: string[] = [];
    let count = 0;
    for (const order of orders(START, "none", [])) {
      const task = `task-${count++}`;
      const wrong = mismatch(task, order);
      if (wrong) mismatches.push(wrong);
      inbox.deleteFor(task);
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(count).toBeGreaterThan(5_000);
  }, 120_000);
});
