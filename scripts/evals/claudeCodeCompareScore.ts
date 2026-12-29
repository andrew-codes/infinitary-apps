import type { Computer, SeatName } from "./claudeCodeCompareChange.ts";
import { LIST_PRICES } from "./listPrices.ts";

export const COMPARE_MODEL = "claude-opus-5-5";
export const COMPARE_LIMITS = { requests: 250, inputTokens: 40_000_000, caseMs: 90 * 60_000 };
/** Why a seat did not open and its run stopped: the manifest's client was gone or reported another version. */
export const COMPARE_CLIENT_CHANGED = "Claude client changed";
/** Why a seat stopped when the round, not its own trial, ran out of input. */
export const ROUND_INPUT_LIMIT = "round input limit";
export const BOOTSTRAP_SEED = 15991;
export const BOOTSTRAP_RESAMPLES = 10_000;
export type Side = "infinitary" | "plain";

export type ComparisonCall = {
  seat: "builder" | "firstmate";
  /** How many requests this row sums; one where absent. */
  requests?: number;
  model: string;
  startedAt: number;
  endedAt: number | null;
  toolMs: number | null;
  input: number | null;
  cacheRead: number | null;
  cacheWrite5m: number | null;
  cacheWrite1h: number | null;
  output: number | null;
  summaries: number;
  commands: { name: string; refused: boolean }[];
  /** How many of its requests ran a hand-over command (`isHandOver`); absent where the record keeps no shell lines. */
  handOver?: number;
};

export type ComparisonTrial = {
  task: string;
  repeat: number;
  side: Side;
  /** `stopped` is the round's own input limit, which says nothing about the task; `capped` is the trial's. */
  ending: "complete" | "capped" | "unfinished" | "stopped";
  acceptance: "pass" | "fail" | "not-run";
  usageComplete: boolean;
  /** Whether the builder's own usage was, when the first mate's last request ended too soon to be read. */
  builderRead?: boolean;
  calls: ComparisonCall[];
  wallMs: number;
  modelMs: number | null;
  toolMs: number | null;
  /** Part of `wallMs` no turn ran in while the builder's background work did; absent where none was recorded. */
  waitMs?: number;
  firstmateMs: number;
  countedInput?: number;
  notStarted?: boolean;
  /** The seats that ran, where a filtered round left one out. */
  seats?: SeatName[];
  /** Which computer timed it; absent on a record that names none. */
  computer?: Computer;
  /** What the task asks, whatever folder it ran from (`taskIdentity`). */
  identity?: string;
  commands?: ComparisonCall["commands"];
  builderCommands?: ComparisonCall["commands"];
};

const sides = ["infinitary", "plain"] as const;
const counters = ["input", "cacheRead", "cacheWrite5m", "cacheWrite1h", "output"] as const;
const metrics = ["inputTokens", "weightedTokens", "dollars", "wallMs", "calls"] as const;
type Metric = (typeof metrics)[number];

function sumKnown(values: (number | null)[]): number | null {
  if (values.some((value) => value === null || !Number.isFinite(value) || value < 0)) return null;
  return values.reduce<number>((sum, value) => sum + value!, 0);
}

export function trialMetrics(trial: ComparisonTrial, builderOnly = false) {
  const calls = builderOnly ? trial.calls.filter((call) => call.seat === "builder") : trial.calls;
  const usage = Object.fromEntries(
    counters.map((key) => [key, trial.usageComplete ? sumKnown(calls.map((call) => call[key])) : null]),
  ) as Record<(typeof counters)[number], number | null>;
  const { input, cacheRead, cacheWrite5m, cacheWrite1h, output } = usage;
  const inputTokens = sumKnown([input, cacheRead, cacheWrite5m, cacheWrite1h]);
  const weighted = (row: typeof usage) =>
    sumKnown([
      row.input,
      row.cacheRead === null ? null : 0.05 * row.cacheRead,
      row.cacheWrite5m === null ? null : 1.25 * row.cacheWrite5m,
      row.cacheWrite1h === null ? null : 2 * row.cacheWrite1h,
      row.output === null ? null : 5 * row.output,
    ]);
  const dollars = trial.usageComplete
    ? sumKnown(calls.map((call) => {
        const price = LIST_PRICES[COMPARE_MODEL];
        const tokens = weighted(call);
        return price && tokens !== null ? (price.input * tokens) / 1e6 : null;
      }))
    : null;
  const requests = calls.reduce((total, call) => total + (call.requests ?? 1), 0);
  const commands = (builderOnly ? trial.builderCommands : trial.commands) ?? calls.flatMap((call) => call.commands);
  return {
    ...usage,
    inputTokens,
    averageContext: requests && inputTokens !== null ? inputTokens / requests : null,
    weightedTokens: weighted({ input, cacheRead, cacheWrite5m, cacheWrite1h, output }),
    dollars,
    calls: requests,
    handOverSteps: sumKnown(calls.map((call) => call.handOver ?? null)),
    summaries: calls.reduce((total, call) => total + call.summaries, 0),
    appCommands: commands.length,
    appRefusals: commands.filter(({ refused }) => refused).length,
    wallMs: builderOnly ? trial.wallMs - trial.firstmateMs : trial.wallMs,
    modelMs: trial.modelMs,
    toolMs: trial.toolMs,
    waitMs: trial.waitMs ?? 0,
    firstmateMs: builderOnly ? 0 : trial.firstmateMs,
  };
}

export function median(values: (number | null)[]): number | null {
  if (!values.length || values.some((value) => value === null || !Number.isFinite(value) || value < 0)) return null;
  const sorted = (values as number[]).toSorted((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2;
}

export function perTaskRatio(a: number | null, b: number | null): number | null {
  return a !== null && b !== null && a > 0 && b > 0 ? a / b : null;
}

/** The same draws on every run, each from zero up to one. */
export function seededDraws(): () => number {
  let state = BOOTSTRAP_SEED;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function percentile(sorted: number[], fraction: number): number {
  const index = fraction * (sorted.length - 1);
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  return sorted[lo]! + (index - lo) * (sorted[hi]! - sorted[lo]!);
}

function ratioInterval(ratios: number[]) {
  if (!ratios.length) return null;
  const logs = ratios.map(Math.log);
  const count = logs.length;
  const ratio = Math.exp(logs.reduce((sum, value) => sum + value, 0) / count);
  // Sample task pairs, never individual repeats: repeats contribute only through each task's median.
  const draw = seededDraws();
  const samples = Array.from({ length: BOOTSTRAP_RESAMPLES }, () => {
    let logSum = 0;
    for (let i = 0; i < count; i++) {
      logSum += logs[Math.floor(draw() * count)]!;
    }
    return Math.exp(logSum / count);
  }).sort((a, b) => a - b);
  return { ratio, low: percentile(samples, 0.025), high: percentile(samples, 0.975), tasks: count };
}

export function scoreComparison(trials: ComparisonTrial[], threshold = 1.25) {
  if (!Number.isFinite(threshold) || threshold <= 1) throw new Error("The worse threshold must exceed one");
  if (!trials.length) throw new Error("No comparison trials");
  // A run the round's input limit stopped is neither a solve nor a failure, so it enters no rate or median.
  const stopped = trials.filter(({ ending }) => ending === "stopped");
  const pairs = new Map<string, Set<Side>>();
  for (const trial of trials) {
    if (!sides.includes(trial.side) || !trial.task || !Number.isSafeInteger(trial.repeat) || trial.repeat < 1)
      throw new Error("Invalid comparison trial identity");
    const key = JSON.stringify([trial.task, trial.repeat]);
    const seen = pairs.get(key) ?? new Set<Side>();
    if (seen.has(trial.side)) throw new Error(`Duplicate comparison trial: ${key}`);
    seen.add(trial.side);
    pairs.set(key, seen);
  }
  if ([...pairs.values()].some((seen) => seen.size !== sides.length)) throw new Error("Incomplete comparison pairs");

  const rows = trials.filter(({ ending }) => ending !== "stopped").map((trial) => {
    const effort = trialMetrics(trial);
    const capped = trial.ending === "capped" || effort.calls > COMPARE_LIMITS.requests ||
      (effort.inputTokens !== null && effort.inputTokens >= COMPARE_LIMITS.inputTokens) ||
      trial.wallMs >= COMPARE_LIMITS.caseMs;
    return {
      ...trial,
      solved: !capped && trial.ending === "complete" && trial.acceptance === "pass",
      effort,
      builder: trialMetrics(trial, true),
    };
  });
  const groups = groupBy(rows, (row) => row.task);
  const perTask = [...groups.keys()].sort().map((task) => {
    const group = groups.get(task)!;
    const arm = (side: Side) => {
      const runs = group.filter((row) => row.side === side);
      return {
        solves: runs.filter(({ solved }) => solved).length,
        runs: runs.length,
        median: Object.fromEntries(metrics.map((key) => [key, median(runs.map(({ effort }) => effort[key]))])) as Record<Metric, number | null>,
        builderMedian: Object.fromEntries(metrics.map((key) => [key, median(runs.map(({ builder }) => builder[key]))])) as Record<Metric, number | null>,
      };
    };
    const infinitary = arm("infinitary");
    const plain = arm("plain");
    // A named computer that differs times another machine, not another version; records that name none predate the field.
    const computers = new Set(group.map(({ computer }) => JSON.stringify(computer ?? null)));
    const ratios = Object.fromEntries(metrics.map((key) =>
      [key, key === "wallMs" && computers.size > 1 ? null : perTaskRatio(infinitary.median[key], plain.median[key])],
    )) as Record<Metric, number | null>;
    return { task, infinitary, plain, ratios };
  });
  const comparable = perTask.filter(({ infinitary, plain }) => infinitary.solves > 0 && plain.solves > 0);
  const comparison = Object.fromEntries(metrics.map((key) => {
    const ratios = comparable.flatMap(({ ratios }) => ratios[key] === null ? [] : [ratios[key]]);
    return [key, ratioInterval(ratios)];
  })) as Record<Metric, ReturnType<typeof ratioInterval>>;
  const summarize = (side: Side) => {
    const runs = rows.filter((row) => row.side === side);
    const solves = runs.filter(({ solved }) => solved).length;
    const tasksSolved = perTask.filter((task) => task[side].solves > 0).length;
    const dollars = sumKnown(runs.map(({ effort }) => effort.dollars));
    return { runs: runs.length, solves, tasksSolved, passRate: runs.length ? solves / runs.length : null, dollars,
      costPerSolved: dollars === null || !solves ? null : dollars / solves };
  };
  const infinitary = summarize("infinitary");
  const plain = summarize("plain");
  const headline = [comparison.weightedTokens, comparison.wallMs];
  const reasons = [
    ...(infinitary.tasksSolved < plain.tasksSolved ? ["fewer tasks solved"] : []),
    ...(["weightedTokens", "wallMs"] as const).filter((key) => {
      const interval = comparison[key];
      return interval && interval.ratio > threshold && interval.low > 1;
    }),
  ];
  const missing = stopped.length > 0 || rows.some((row) => row.notStarted || (row.ending === "complete" && row.acceptance === "not-run"));
  const verdict = missing ? "inconclusive" : reasons.length ? "worse" :
    comparable.length < 2 || headline.some((interval) => interval?.tasks !== comparable.length)
      ? "inconclusive" : "not-shown-worse";
  return {
    verdict, reasons, threshold, seed: BOOTSTRAP_SEED, resamples: BOOTSTRAP_RESAMPLES,
    stopped: stopped.map(({ task, repeat, side }) => ({ task, repeat, side })),
    bothSolvedTasks: comparable.length, comparison, infinitary, plain, perTask,
    trials: rows.map((row) => ({ ...row, unassignedMs: row.modelMs === null || row.toolMs === null ? null :
      Math.max(0, row.wallMs - row.firstmateMs - row.modelMs - row.toolMs - row.effort.waitMs) })),
  };
}

export function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}
