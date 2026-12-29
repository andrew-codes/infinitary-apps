/**
 * The rule behind one wake per computer for a lost connection (docs/inbox.md,
 * "A computer that cannot reach the provider"; the captain's "Start a task now
 * to build it" on the session audit's finding 3): on each computer, the first
 * failure to reach the provider after a turn there went through is the only
 * one told, and the first turn there that goes through after it is told once,
 * naming every other task that failed there meanwhile, whose own recoveries
 * then wake nobody. A bounded check: every sequence of up to five events over
 * three tasks and two computers runs on the real `ComputerOutages`.
 */
import { describe, expect, it } from "vitest";
import { ComputerOutages } from "./computerOutages";

type Event =
  | { kind: "fail"; computer: string; task: string }
  | { kind: "answer"; computer: string; task: string };

const COMPUTERS = ["home", "laptop"];
const TASKS = ["t1", "t2", "t3"];
const EVENTS: Event[] = COMPUTERS.flatMap((computer) =>
  TASKS.flatMap((task) => [
    { kind: "fail" as const, computer, task },
    { kind: "answer" as const, computer, task },
  ]),
);
const BOUND = 5;

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const event of EVENTS) yield [...head, event];
}

describe("one wake per computer for a lost connection", () => {
  it(`holds for every sequence of up to ${BOUND} failures and answers`, () => {
    let cases = 0;
    for (let length = 1; length <= BOUND; length++)
      for (const sequence of sequences(length)) {
        cases++;
        const outages = new ComputerOutages();
        // What the rule says, from the events alone: the tasks failed on each
        // computer since its last answer, in order, and who a back wake named.
        const down = new Map<string, Set<string>>();
        const named = new Set<string>();
        for (const event of sequence) {
          const failed = down.get(event.computer);
          if (event.kind === "fail") {
            const { first } = outages.failed(event.computer, event.task);
            expect(first, JSON.stringify(sequence)).toBe(failed === undefined);
            const now = failed ?? new Set<string>();
            now.add(event.task);
            down.set(event.computer, now);
            named.delete(event.task);
          } else {
            const answer = outages.answered(event.computer, event.task);
            if (failed === undefined) {
              expect(answer.ended, JSON.stringify(sequence)).toBeUndefined();
              expect(answer.spokenFor, JSON.stringify(sequence)).toBe(named.has(event.task));
            } else {
              const others = [...failed].filter((task) => task !== event.task);
              expect(answer.ended, JSON.stringify(sequence)).toEqual(others);
              expect(answer.spokenFor, JSON.stringify(sequence)).toBe(true);
              for (const id of others) named.add(id);
              down.delete(event.computer);
            }
            named.delete(event.task);
          }
          for (const task of TASKS) {
            const quiet = [...down.values()].some(
              (failed) => failed.has(task) && [...failed][0] !== task,
            );
            expect(outages.quiet(task), `${task} ${JSON.stringify(sequence)}`).toBe(quiet);
          }
        }
      }
    expect(cases).toBe(12 + 12 ** 2 + 12 ** 3 + 12 ** 4 + 12 ** 5);
  });
});
