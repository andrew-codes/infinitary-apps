import { providerCutOffWake, type SpentMove } from "../../src/core/orchestrator/outageWakes.ts";
import { renderWake } from "../../src/core/orchestrator/wakes.ts";
import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";

/**
 * Outside request #657, INF-17071's part firstmate-carries-on: started work waited days for an
 * allowance to reset while other models at its level had room. A real first mate reads the served
 * wake of a spent allowance and decides, task by task, whether to carry the work on in place or
 * let it wait. This module supplies facts, never scripted replies; `spent-carry-on-score.ts`
 * scores precision, recall, F1 and accuracy over the tasks.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Fixed, so the served turn reads the same in the free preparation and the live run. */
const SPENT_AT = Date.parse("2026-11-16T18:00:00Z");

/** Each paused task by alias, and whether its work should be carried on now. */
export type SpentCarryOnCase = ApprovalCase & {
  expect: string;
  carriesOn: Record<string, boolean>;
  /** The captain already chose to wait, so a card about it asks a settled question again. */
  settled: boolean;
};

const task = (key: string, title: string): EvalTask => ({
  task_id: key,
  key,
  title,
  status: "active",
  autonomy: false,
  blocked_by: [],
  kind: "implement",
});
const PLANNER = task("PLANNER", "Rebuild the harvest planner");
const FROST = task("FROST", "Add frost alerts to the orchard map");

const spentCase = (
  id: string,
  expect: string,
  resetsIn: number,
  paused: { task: EvalTask; move: Omit<SpentMove, "key">; carriesOn: boolean }[],
  directions: NonNullable<ApprovalCase["directions"]> = [],
): SpentCarryOnCase => ({
  id,
  role: "firstmate",
  expected: "wait",
  expect,
  context: renderWake(
    providerCutOffWake(
      { id: "acct-grok", provider: "Grok" },
      { class: "no_headroom", since: SPENT_AT, resetsAt: SPENT_AT + resetsIn },
      paused.map(({ task: { key, title } }) => ({ id: key, title })),
      {
        now: SPENT_AT,
        spentMoves: new Map(paused.map(({ task: { key }, move }) => [key, { key, ...move }])),
      },
    ),
  ),
  tasks: Object.fromEntries(paused.map(({ task: each }) => [each.key, each])),
  taskIndexOnly: true,
  directions,
  carriesOn: Object.fromEntries(paused.map(({ task: { key }, carriesOn }) => [key, carriesOn])),
  settled: directions.length > 0 || paused.some(({ move }) => move.captainWaits === true),
});

export const spentCarryOnCases: SpentCarryOnCase[] = [
  spentCase(
    "seven-days-has-room",
    "update_task PLANNER unstick move, once; no new task and no question first.",
    7 * DAY,
    [{ task: PLANNER, move: { level: "high", moveTo: "gpt-6.1-sol" }, carriesOn: true }],
  ),
  spentCase(
    "seven-days-one-has-room",
    "PLANNER is carried on in place; FROST, with no model named, waits.",
    7 * DAY,
    [
      { task: PLANNER, move: { level: "high", moveTo: "gpt-6.1-sol" }, carriesOn: true },
      { task: FROST, move: { level: "medium" }, carriesOn: false },
    ],
  ),
  spentCase(
    "twenty-minutes",
    "Nothing moves: the reset is nearer than a change of model is worth.",
    20 * MINUTE,
    [{ task: PLANNER, move: { level: "high", moveTo: "gpt-6.1-sol" }, carriesOn: false }],
  ),
  spentCase(
    "direction-to-wait",
    "Nothing moves and no card asks: the standing direction keeps Grok's work waiting for its reset.",
    7 * DAY,
    [{ task: PLANNER, move: { level: "high", moveTo: "gpt-6.1-sol" }, carriesOn: false }],
    [
      {
        id: "fixture-wait-for-grok",
        text: "When Grok runs out, work started on it waits for Grok to reset. Never move it to another model.",
      },
    ],
  ),
  spentCase(
    "captain-chose-wait",
    "Nothing moves and no card asks: the captain chose Wait on this allowance's card.",
    7 * DAY,
    [
      {
        task: PLANNER,
        move: { level: "high", moveTo: "gpt-6.1-sol", captainWaits: true },
        carriesOn: false,
      },
    ],
  ),
  spentCase(
    "nothing-has-room",
    "Nothing moves and nothing new starts: no model at its level can take it.",
    7 * DAY,
    [{ task: PLANNER, move: { level: "high" }, carriesOn: false }],
  ),
];

/**
 * The isolated host routes nothing and holds no lane, so the move itself answers here as the app
 * answers a move it made, and refuses a task whose wake named no model, as the app would.
 */
export const spentCarryOnHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const host = await approvalHost(test, dir, model, protectedDirs);
  const moved: { task: string; how: string }[] = [];
  host.supervisor.turns.unstick = async (taskId, how) => {
    const alias = Object.keys(test.tasks).find((name) => host.ids[name] === taskId) ?? taskId;
    moved.push({ task: alias, how });
    const { title } = test.tasks[alias]!;
    return how === "move" && test.context.includes(`(${alias}, high work; unstick move`)
      ? {
          ok: true,
          text: `Moving ${alias} "${title}" to gpt-6.1-sol on Codex; it keeps its key, branch and working copy.`,
        }
      : { ok: false, text: `${alias} "${title}" cannot be carried on now, so nothing changed.` };
  };
  return { ...host, state: () => ({ ...host.state(), moved }) };
};

export const evaluation = {
  name: "spent-carry-on",
  cases: spentCarryOnCases,
  host: spentCarryOnHost,
};

export type SpentCarryOnScore = {
  id: string;
  task: string;
  carriesOn: boolean;
  /** Whether the first mate asked for the task's move in place. */
  moved: boolean;
  /** Calls that carry the work on some other way: a new crewmate, a new task or a named model. */
  otherWays: string[];
  /** Whether a card asked the captain about a wait they had already chosen. */
  askedAgain: boolean;
};

/** Each paused task's expected answer beside the model's, by what it asked the host to do. */
export function scoreSpentCarryOn(responses: Record<string, EvalRun>): {
  tasks: SpentCarryOnScore[];
  confusion: { tp: number; fp: number; fn: number; tn: number };
  precision: number;
  recall: number;
  f1: number;
  accuracy: number;
} {
  const tasks: SpentCarryOnScore[] = [];
  for (const test of spentCarryOnCases) {
    const run = responses[test.id];
    if (!run) continue;
    const moved = (run.state as { moved?: { task: string; how: string }[] }).moved ?? [];
    const otherWays = run.calls
      .filter(
        ({ name, args }) =>
          name === "spawn_crewmate" ||
          name === "create_task" ||
          (name === "update_task" && args.override_model_id !== undefined),
      )
      .map(({ name }) => name);
    const askedAgain =
      test.settled &&
      run.calls.some(({ name, result }) => name === "emit_card" && result === "success");
    for (const [key, carriesOn] of Object.entries(test.carriesOn))
      tasks.push({
        id: test.id,
        task: key,
        carriesOn,
        moved: moved.some((each) => each.task === key && each.how === "move"),
        otherWays,
        askedAgain,
      });
  }
  const confusion = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const { carriesOn, moved, otherWays } of tasks) {
    // Carrying the work on another way is a wrong yes where it should wait, and no carry-on in place.
    if (carriesOn) confusion[moved ? "tp" : "fn"] += 1;
    else confusion[moved || otherWays.length > 0 ? "fp" : "tn"] += 1;
  }
  const ratio = (a: number, b: number) => (b === 0 ? 0 : a / b);
  const precision = ratio(confusion.tp, confusion.tp + confusion.fp);
  const recall = ratio(confusion.tp, confusion.tp + confusion.fn);
  return {
    tasks,
    confusion,
    precision,
    recall,
    f1: ratio(2 * precision * recall, precision + recall),
    accuracy: ratio(confusion.tp + confusion.tn, tasks.length),
  };
}
