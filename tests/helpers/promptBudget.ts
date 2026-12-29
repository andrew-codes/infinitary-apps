import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OLLAMA_MIN_CONTEXT } from "../../src/core/pi/ollamaProfile";
import { LOCAL_CONTEXT_RESERVE } from "../../src/core/pi/ollamaStream";
import { realTokens } from "./realTokens";

/**
 * The one measurement of the prompt budgets (docs/orchestrator-contract.md,
 * "The fixed-context budget"; docs/testing.md, "The prompt budget's two
 * lines"). Both fixed-context tests and `scripts/prompt-budget.ts` read it.
 *
 * Each budget is held in real tokens (`realTokens`), what the model reads.
 * It is derived in the app's own count, characters / 4, since that is the unit
 * the pre-send check of the smallest local window uses, and then restated.
 * Only the captain raises one, when a trim finds that what every task needs no longer fits.
 * The first mate's budget is its derived one, since its situational guides
 * moved behind a read, and the captain raised a crewmate's by 4,096 tokens
 * after per-task notes were counted and by a further 3,072 tokens (to 33,792)
 * when this trim stopped short of 90% with protected rules intact.
 * INF-2930's plan, which the captain approved ("fail only if we exceed budget
 * by a lot (say 50%), and anything lower than that result in a follow up trim
 * task not blocking release"), gives it two lines: the tests fail past the
 * hard line, one and a half times a crewmate's budget and a quarter over the
 * first mate's raised one, and the prompt-budget check on main fails past the
 * budget itself, which files one trim task.
 */

/** The window left once the reserve for the answer is taken. */
const WINDOW_AFTER_RESERVE = OLLAMA_MIN_CONTEXT - LOCAL_CONTEXT_RESERVE;

/**
 * A crewmate's budget before the raise: the conversation is promised at least
 * as much room as the fixed part takes, so it is half of what the window
 * leaves after the reserve, which is 26,624.
 */
const CREWMATE_DERIVED_BUDGET = WINDOW_AFTER_RESERVE / 2;

/** The captain's raises of a crewmate's budget (+4,096, then +3,072), to 33,792 in the app's count. */
export const CREWMATE_WINDOW_BUDGET = CREWMATE_DERIVED_BUDGET + 7_168;

/**
 * Real tokens per token of the app's count, the lowest of the seat's readings
 * when the unit changed, rounded down. A higher ratio would have let a reading
 * hold more text than its budget allowed before.
 */
const CREWMATE_REAL_PER_WINDOW = 1.295;
const FIRSTMATE_REAL_PER_WINDOW = 1.343;

/** A crewmate's budget in real tokens. */
export const CREWMATE_BUDGET = Math.floor(CREWMATE_WINDOW_BUDGET * CREWMATE_REAL_PER_WINDOW);

/**
 * The first mate's budget: the window less ten status blocks of the size
 * FI3-539 recorded (2,938 tokens) and the 4,096 recent tokens shortening
 * always keeps, which is 19,772, raised by 2,048 tokens (21,820) until the
 * AXI change (INF-11011) brings the prompt back down. In the app's count.
 */
export const FIRSTMATE_WINDOW_BUDGET = WINDOW_AFTER_RESERVE - (10 * 2_938 + 4_096) + 2_048;

/** The first mate's budget in real tokens. */
export const FIRSTMATE_BUDGET = Math.floor(FIRSTMATE_WINDOW_BUDGET * FIRSTMATE_REAL_PER_WINDOW);

/** The conversation the smallest local window still promises the first mate. */
export const FIRSTMATE_PROMISED_CONVERSATION = WINDOW_AFTER_RESERVE - FIRSTMATE_WINDOW_BUDGET;

/** The captain's "exceed budget by a lot (say 50%)". */
const HARD_LINE_FACTOR = 1.5;

/**
 * The first mate's hard line sits a quarter over its budget, as the approved
 * plan's earlier raise said, so the smallest local window keeps room for a
 * conversation. A crewmate's raised budget keeps the one-and-a-half hard line
 * the captain's raise stated.
 */
export const RAISED_HARD_LINE_FACTOR = 1.25;

/** A trim aims here (docs/orchestrator-contract.md, "How a trim works"). */
const TRIM_TARGET_FACTOR = 0.9;

export function trimTarget(budget: number): number {
  return Math.floor(budget * TRIM_TARGET_FACTOR);
}

export function hardLine(budget: number, factor = HARD_LINE_FACTOR): number {
  return Math.floor(budget * factor);
}

/** The conversation the smallest local window still holds at the hard line, all in the app's count. */
export function roomAtHardLine(windowBudget: number, factor = HARD_LINE_FACTOR): number {
  return WINDOW_AFTER_RESERVE - hardLine(windowBudget, factor);
}

type Counted = { systemPrompt: string; tools: unknown; commandHelp?: unknown };

/** Each fixed part counted since the last `overLine`, while `SERVED_TEXT_OUT` is set. */
const counted: Counted[] = [];

/** The app's own count of a fixed part (`localInputFits`): characters / 4, which reads low. */
export function windowTokens(context: Counted): number {
  return Math.ceil((context.systemPrompt.length + JSON.stringify(context.tools).length) / 4);
}

/** The real tokens of a fixed part. */
export function fixedTokens(context: Counted): number {
  if (process.env.SERVED_TEXT_OUT)
    counted.push({
      systemPrompt: context.systemPrompt,
      tools: context.tools,
      ...(context.commandHelp ? { commandHelp: context.commandHelp } : {}),
    });
  return realTokens(context.systemPrompt) + realTokens(JSON.stringify(context.tools));
}

/**
 * Which line a run holds. The tests hold the hard line; the prompt-budget
 * check sets `PROMPT_BUDGET_LINE=budget` and holds the budget itself.
 */
export function failingLine(budget: number, factor = HARD_LINE_FACTOR): number {
  return process.env.PROMPT_BUDGET_LINE === "budget" ? budget : hardLine(budget, factor);
}

export type Reading = { label: string; tokens: number };

/**
 * With `SERVED_TEXT_OUT` set, writes the text behind each reading to that
 * folder as `<seat>.json` for `scripts/served-sentences.ts`. Each budget test
 * counts its readings, in order, just before it hands them here, so the last
 * `readings.length` counted parts are those readings. The pairing is by order
 * because tests written before this hook pass only labels and counts, and the
 * script reads older versions through them.
 */
function writeServed(seat: string, readings: Reading[]): void {
  const out = process.env.SERVED_TEXT_OUT;
  if (!out) return;
  const parts = counted.splice(0).slice(-readings.length);
  if (parts.length !== readings.length)
    throw new Error(`${seat}: ${readings.length} readings but ${parts.length} counted parts`);
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, `${seat}.json`),
    JSON.stringify(readings.map((row, index) => ({ label: row.label, ...parts[index] }))),
  );
}

export function overLine(
  seat: string,
  budget: number,
  readings: Reading[],
  factor = HARD_LINE_FACTOR,
): string[] {
  writeServed(seat, readings);
  const line = failingLine(budget, factor);
  console.info(`${seat} fixed context`, {
    budget,
    trimTarget: trimTarget(budget),
    hardLine: hardLine(budget, factor),
    rows: readings.map((row) => ({ ...row, room: budget - row.tokens })),
  });
  return readings
    .filter((row) => row.tokens > line)
    .map(
      (row) =>
        `${seat} ${row.label} reads ${row.tokens} tokens: budget ${budget}, hard line ${hardLine(budget, factor)}`,
    );
}
