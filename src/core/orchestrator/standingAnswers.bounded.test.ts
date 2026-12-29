import { expect, it } from "vitest";
import { seedTask } from "../tasks/seedTask";
import { fixture, HOUR, T0 } from "./standingWork.fixture";

/**
 * The rule, from the approved plan for "how can we treat that task as not progressing, and let
 * first mate figure out this solution by itself, especially during heartbeat?": a due row is
 * either answered or due again at the next look. An answered row returns when its standing time
 * doubles or at the first mate's own time if that is sooner, never later. Its doubling shows it
 * again and takes a new answer, so a time given before that has no more to say.
 *
 * Bound: a task that stands still alone, and one another task began to wait on an hour later, over
 * every beat of 20 hours. The first three times a beat shows a row, the first mate gives nothing, a
 * steer, a card that asks, a card the captain then answers, a wait, a wait with a sooner time or a
 * wait with a later one, in every order. The captain's answer is a real step, so both tasks stand
 * from it on, unless another card still open has the waiting one behind the captain's cards. When
 * each is due is worked out below from the answers given, never from the saved looks.
 */
const ANSWERS = [
  "none",
  "steer",
  "ask",
  "ask, answered",
  "wait",
  "wait, sooner",
  "wait, later",
] as const;
type Answer = (typeof ANSWERS)[number];
const SHOWN = 3;
const BEAT = 55 * 60_000;
const SOONER = 1.5 * HOUR;
/** When the waiting task was filed, its own last step. */
const OWN = T0 + HOUR;

type Clock = { began: number; turn?: number; settled: boolean; again?: number; seen: boolean };

/** The newest of 2, 4, 8 and 16 hours a clock has stood. */
const turnOf = ({ began }: Clock, now: number) =>
  [2, 4, 8, 16].map((hours) => began + hours * HOUR).findLast((at) => at <= now);

function play(waiting: boolean, answers: readonly Answer[]): string | undefined {
  const f = fixture();
  seedTask(f.tasks, { id: "end", title: "End", status: "idle", createdAt: T0 });
  const clocks: Clock[] = [{ began: T0, settled: false, seen: false }];
  if (waiting) {
    f.at(HOUR);
    seedTask(f.tasks, { id: "waiter", title: "Waiter", status: "idle", blockedBy: ["end"] });
    clocks.push({ began: OWN, settled: false, seen: false });
  }
  const [end, waiter] = clocks as [Clock, Clock?];
  let given = 0;
  let asked = false;
  for (let ms = BEAT; ms <= 20 * HOUR; ms += BEAT) {
    f.at(ms);
    const now = f.now();
    for (const clock of clocks) {
      const turn = turnOf(clock, now);
      if (turn !== clock.turn)
        Object.assign(clock, { turn, settled: false, seen: false, again: undefined });
      if (clock.again !== undefined && now >= clock.again)
        Object.assign(clock, { settled: false, again: undefined });
    }
    const owed = clocks.filter((clock) => clock.turn !== undefined && !clock.settled);
    const beat = f.beat();
    if (beat.due !== owed.length > 0)
      return `${waiting ? "with a waiter" : "alone"}, ${answers.join(" / ")}: ${beat.due ? "due" : "silent"} at ${ms / HOUR} hours`;
    if (!beat.due) continue;
    beat.seen();
    for (const clock of owed) clock.seen = true;
    f.at(ms + 60_000);
    const answer = answers[given++] ?? "none";
    const row = f.read().rows[0]!.id;
    if (answer === "steer") f.steer("end");
    else if (answer === "ask") {
      f.ask("proof", "end");
      asked = true;
      // The waiter now waits on the captain's cards, which take no step, so it stands from its own.
      if (waiter)
        Object.assign(waiter, { began: OWN, turn: turnOf({ ...waiter, began: OWN }, f.now()) });
    } else if (answer === "ask, answered") {
      f.askOnCard(["end"]).answer();
      // A task moves with what it waits on, unless an open card on that has it behind the captain's.
      for (const clock of asked ? [end] : clocks)
        Object.assign(clock, { began: f.now(), turn: undefined, again: undefined, seen: false });
    } else if (answer !== "none")
      f.letWait(
        row,
        answer === "wait"
          ? undefined
          : f.now() + (answer === "wait, sooner" ? SOONER : 1_000 * HOUR),
      );
    // A card still open keeps asking, so what a later beat shows is answered by it.
    if (answer !== "none" || asked)
      for (const clock of clocks)
        if (clock.seen) {
          clock.settled = true;
          if (answer.startsWith("wait"))
            clock.again = answer === "wait, sooner" ? f.now() + SOONER : undefined;
        }
  }
  return undefined;
}

it("shows a row on every beat until it is answered, and an answered one again by its doubling, in every order of answers", () => {
  const broken: string[] = [];
  let cases = 0;
  const every = (answers: Answer[]) => {
    if (answers.length < SHOWN) {
      for (const answer of ANSWERS) every([...answers, answer]);
      return;
    }
    for (const waiting of [false, true]) {
      cases += 1;
      const wrong = play(waiting, answers);
      if (wrong) broken.push(wrong);
    }
  };
  every([]);
  expect(cases).toBe(2 * 7 ** SHOWN);
  expect({ count: broken.length, first: broken.slice(0, 5) }).toEqual({ count: 0, first: [] });
}, 120_000);
