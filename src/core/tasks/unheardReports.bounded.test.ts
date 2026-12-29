/**
 * Formal verification (bounded check, issue #2004, from its accepted fix: "A
 * task's report calls that woke nobody are kept, bounded, across a restart,
 * and its next report wake names them ... Closing texts are left out, and a
 * delivered wake clears them").
 * Rule: "Whatever the order of reports, wakes, turns of their reader and
 * restarts, a task's report wake names or counts every report call made
 * before it that no earlier wake its reader took carried or named, and none
 * that one did; and naming them never makes a wake of its own: the same
 * report made again is still dropped as a repeat."
 * Conditions: the newest three are in a line each and the rest are a count; a
 * wake on a turn's closing words is no report call; among the four newest
 * calls, one that said the wake's own words is left out, since the wake says
 * them. A wake is taken once its reader's turn ends well.
 *
 * Every order of five steps runs over the real `TaskTurns` and `InboxStore`,
 * wired the way `CrewSupervisor` wires them, and one more wake after each
 * reads what is still unheard. What is owed comes from the rule alone: the
 * oracle keeps the calls and the wakes taken, and never reads the record.
 */
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

const STEPS = [
  "quiet",
  "quiet again",
  "wakes",
  "wakes again",
  "closing wakes",
  "taken",
  "failed",
  "restart",
] as const;
type Step = (typeof STEPS)[number];
const BOUND = 5;
const AGAIN = "Still waiting for the vendor.";

function orders(length: number): Step[][] {
  if (length === 0) return [[]];
  return orders(length - 1).flatMap((order) => STEPS.map((step) => [...order, step]));
}

/** What a wake tells of the calls before it: a line each, then how many more. */
type Told = { lines: string[]; more: number };

/** The rule, over every call so far and whether a taken wake told it. */
function owed(calls: { text: string; told: boolean }[], before: number, words: string): Told {
  const near = (index: number) => index >= calls.length - 4;
  const untold = calls
    .map((call, index) => ({ ...call, index }))
    .filter((call) => !call.told && call.index < before)
    .filter((call) => !(near(call.index) && call.text === words));
  const lines = untold.filter((call) => near(call.index)).slice(-3);
  return { lines: lines.map((call) => call.text), more: untold.length - lines.length };
}

describe("report calls that woke nobody, every order of five steps", () => {
  let db: Database.Database;
  afterEach(() => db.close());

  function open() {
    const tasks = new TaskService({ db, now: () => 1_000 });
    const inbox = new InboxStore(db, { now: () => 1_000 });
    inbox.onHandled((rows) => {
      for (const { facts } of rows)
        if (facts?.kind === "report" && facts.reportCall !== undefined)
          tasks.turns.reportHeard(facts.task.id, { call: facts.reportCall });
    });
    return { tasks, inbox };
  }

  /** The first step that told the wrong thing, or undefined. */
  function mismatch(
    app: { current: ReturnType<typeof open> },
    id: string,
    order: readonly Step[],
  ): string | undefined {
    const calls: { text: string; told: boolean }[] = [];
    let waiting: { row: number; upTo: number }[] = [];
    let lastWords: string | undefined;

    const wake = (words: string, call?: number): string | undefined => {
      const { tasks, inbox } = app.current;
      const unheard = tasks.turns.unheardReports(id, call, words);
      const upTo = call ?? calls.length;
      const expected = owed(calls, call === undefined ? upTo : upTo - 1, words);
      const told: Told = {
        lines: unheard?.lines.map((line) => line.summary) ?? [],
        more: unheard?.more ?? 0,
      };
      if (JSON.stringify(told) !== JSON.stringify(expected))
        return `told ${JSON.stringify(told)}, owed ${JSON.stringify(expected)}`;
      const row = inbox.enqueueWake(
        FIRSTMATE_RECIPIENT,
        {
          facts: {
            kind: "report",
            crewmate: "crewmate 1",
            task: { id, title: "Ask the vendor" },
            excerpt: words,
            filed: [],
            cards: [],
            reportCall: call ?? tasks.turns.reportCallsMade(id),
            ...(unheard ? { unheard: { ...unheard, key: id } } : {}),
          },
        },
        "crewmate-report",
        id,
      );
      if ((row === null) !== (words === lastWords))
        return `the wake was ${row === null ? "dropped" : "sent"} after "${lastWords}"`;
      lastWords = words;
      if (row !== null) waiting.push({ row, upTo });
      return undefined;
    };

    for (const [index, step] of [...order, "closing wakes" as const].entries()) {
      const { tasks, inbox } = app.current;
      let wrong: string | undefined;
      if (step === "restart") app.current = open();
      else if (step === "taken" || step === "failed") {
        const rows = waiting.map((entry) => entry.row);
        inbox.markDelivered(rows);
        if (step === "failed") inbox.release(rows);
        else {
          inbox.ack(rows);
          for (const { upTo } of waiting) for (const call of calls.slice(0, upTo)) call.told = true;
          waiting = [];
        }
      } else if (step === "closing wakes") wrong = wake(`Closing words ${index}.`);
      else {
        const text = step.endsWith("again") ? AGAIN : `Report ${index}.`;
        tasks.turns.holdReport(id, { text });
        calls.push({ text, told: false });
        if (step.startsWith("wakes")) wrong = wake(text, calls.length);
      }
      if (wrong) return `${order.join(", ")} at step ${index + 1}: ${wrong}`;
    }
    return undefined;
  }

  // One database per first two steps keeps each restart's read of the record short, and its close
  // frees the statements every app on it prepared: one per first step alone held 5.4 GB.
  const STARTS = STEPS.flatMap((first) => STEPS.map((second) => [first, second] as const));
  it.each(STARTS)("every order that starts with: %s, %s", { timeout: 120_000 }, (first, second) => {
    db = freshDatabase();
    const app = { current: open() };
    const wrong: string[] = [];
    let ran = 0;
    for (const rest of orders(BOUND - 2)) {
      const id = `t${ran++}`;
      seedTask(app.current.tasks, { id, title: "Ask the vendor", status: "idle" });
      const found = mismatch(app, id, [first, second, ...rest]);
      if (found) wrong.push(found);
    }
    expect(ran).toBe(512);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
