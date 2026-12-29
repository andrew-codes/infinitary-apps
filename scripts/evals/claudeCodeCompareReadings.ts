import { type ComparisonTrial, groupBy, trialMetrics } from "./claudeCodeCompareScore.ts";

const EFFORT = ["inputTokens", "weightedTokens", "wallMs"] as const;
type Effort = (typeof EFFORT)[number];
type Metric = Effort | "calls" | "handOverSteps";

/** How much one version's runs of one task differ: the standard deviation of one run, and the degrees of freedom behind it. */
export type Noise = { sd: number; df: number };
/** `value` is after over before, or after minus before for hand-over steps; `low` to `high` holds the truth 95 times in 100. */
export type RangeReading = {
  value: number;
  low: number | null;
  high: number | null;
  shown: "lower" | "higher" | "within chance" | null;
  noise: Noise | null;
};
export type Readings = {
  averages: Record<Effort | "calls", RangeReading | null>;
  /** `steps` stands beside the tokens because a change that only adds steps leaves them as they were. */
  atSameSteps: Record<Effort | "steps", RangeReading | null>;
  handOverSteps: (RangeReading & { before: number; after: number }) | null;
};

/** The share of Student's t with whole `df` that lies within ±`t` (Abramowitz and Stegun, 26.7.3 and 26.7.4). */
function studentWithin(t: number, df: number): number {
  const angle = Math.atan(t / Math.sqrt(df));
  const cos = Math.cos(angle);
  const odd = df % 2 === 1;
  let term = odd ? cos : 1;
  let sum = df === 1 ? 0 : term;
  for (let k = odd ? 3 : 2; k <= df - 2; k += 2) {
    term *= ((k - 1) / k) * cos * cos;
    sum += term;
  }
  return odd ? (2 / Math.PI) * (angle + Math.sin(angle) * sum) : Math.sin(angle) * sum;
}
/** The t that `share` of Student's distribution lies below, for a share over one half. */
export function studentQuantile(share: number, df: number): number {
  let [low, high] = [0, 1e4];
  for (let i = 0; i < 80; i++) {
    const middle = (low + high) / 2;
    if ((1 + studentWithin(middle, df)) / 2 < share) low = middle;
    else high = middle;
  }
  return high;
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);
type Row = { task: string; side: string; y: number; steps: number };

/** Each row's `of` less the mean of its group. */
function centered(rows: Row[], group: (row: Row) => string, of: (row: Row) => number): number[] {
  const means = new Map([...groupBy(rows, group)].map(([key, held]) => [key, mean(held.map(of))]));
  return rows.map((row) => of(row) - means.get(group(row))!);
}
const spreadOf = (left: number[], df: number): Noise => ({ sd: Math.sqrt(dot(left, left) / df), df });
const ofTask = (row: Row) => row.task;
const ofRepeats = (row: Row) => `${row.side}/${row.task}`;

/** How repeats of one task by one version differ; `sameSteps` first takes out what the number of steps explains. */
function noise(rows: Row[], sameSteps: boolean): Noise | null {
  const y = centered(rows, ofRepeats, (row) => row.y);
  const x = centered(rows, ofRepeats, (row) => row.steps);
  const df = rows.length - groupBy(rows, ofRepeats).size - (sameSteps ? 1 : 0);
  const varied = dot(x, x);
  if (df < 1 || (sameSteps && varied < 1e-12)) return null;
  const slope = sameSteps ? dot(x, y) / varied : 0;
  const left = y.map((value, i) => value - slope * x[i]!);
  return spreadOf(left, df);
}

/**
 * `unit` is the standard error of `value` for runs that differ by one, and `left` what the change and
 * the task's own level leave unexplained in the runs, which holds how unevenly the tasks changed.
 */
type Change = { value: number; unit: number; left: Noise };

function averageChange(rows: Row[]): Change {
  const tasks = [...groupBy(rows, ofTask).values()].map((held) =>
    ["after", "before"].map((side) => held.filter((row) => row.side === side).map(({ y }) => y)) as [number[], number[]]);
  const value = mean(tasks.map(([after, before]) => mean(after) - mean(before)));
  const left = centered(rows, ofTask, (row) => row.y - (row.side === "after" ? value : 0));
  return {
    value, left: spreadOf(left, rows.length - tasks.length - 1),
    unit: Math.sqrt(tasks.reduce((sum, [after, before]) => sum + 1 / after.length + 1 / before.length, 0)) / tasks.length,
  };
}
/** Least squares with one level per task, one for the version and a slope on the log of steps. */
function sameStepsChange(rows: Row[]): Change | null {
  const y = centered(rows, ofTask, (row) => row.y);
  const x = centered(rows, ofTask, (row) => row.steps);
  const version = centered(rows, ofTask, (row) => (row.side === "after" ? 1 : 0));
  const [vv, xx, vx] = [dot(version, version), dot(x, x), dot(version, x)];
  const apart = vv * xx - vx * vx;
  if (apart < 1e-12) return null;
  const value = (dot(version, y) * xx - dot(x, y) * vx) / apart;
  const slope = (dot(x, y) * vv - dot(version, y) * vx) / apart;
  const left = y.map((given, i) => given - value * version[i]! - slope * x[i]!);
  return { value, unit: Math.sqrt(xx / apart), left: spreadOf(left, rows.length - groupBy(rows, ofTask).size - 2) };
}

/**
 * The wider of two ranges. A task whose few runs fall into two groups can put one group on each side
 * by luck: its repeats then agree closely and hide the chance that `left` still holds.
 */
function rangeOf(change: Change, runs: Noise | null, shown: (value: number) => number): RangeReading {
  const reach = runs && Math.max(...[runs, change.left].map(({ sd, df }) => studentQuantile(0.975, df) * sd)) * change.unit;
  const [low, high] = reach === null ? [null, null] : [change.value - reach, change.value + reach];
  return {
    value: shown(change.value), low: low === null ? null : shown(low), high: high === null ? null : shown(high),
    shown: low === null || high === null ? null : high < 0 ? "lower" : low > 0 ? "higher" : "within chance",
    noise: runs,
  };
}

/** A run that never finished is left out: how early it ended is no measure of the work. */
const finished = (trials: ComparisonTrial[]) => trials.filter(({ ending }) => ending === "complete");
function rowsOf(trials: ComparisonTrial[], side: string, metric: Metric): Row[] {
  return finished(trials).flatMap((trial) => {
    const read = trialMetrics(trial);
    const value = read[metric];
    if (value === null || !(read.calls > 0)) return [];
    if (metric === "handOverSteps") return [{ task: trial.task, side, y: value, steps: Math.log(read.calls) }];
    return value > 0 ? [{ task: trial.task, side, y: Math.log(value), steps: Math.log(read.calls) }] : [];
  });
}

/**
 * What the change did beside the medians, each with the range its own repeats allow. A reading is null
 * where a task has no usable run on one side, since a score over fewer tasks is another score.
 * `timed` is whether one kind of computer ran them all.
 */
export function changeReadings(after: ComparisonTrial[], before: ComparisonTrial[], timed: boolean): Readings {
  const tasks = new Set([...after, ...before].map(({ task }) => task));
  const rows = (metric: Metric): Row[] | null => {
    if (metric === "wallMs" && !timed) return null;
    const held = [...rowsOf(after, "after", metric), ...rowsOf(before, "before", metric)];
    return tasks.size && groupBy(held, ofRepeats).size === tasks.size * 2 ? held : null;
  };
  const average = (metric: Metric) => {
    const held = rows(metric);
    return held && rangeOf(averageChange(held), noise(held, false), metric === "handOverSteps" ? (value) => value : Math.exp);
  };
  const sameSteps = (metric: Effort) => {
    const held = rows(metric);
    const change = held && sameStepsChange(held);
    return held && change && rangeOf(change, noise(held, true), Math.exp);
  };
  const steps = average("calls");
  const handOver = rows("handOverSteps");
  const level = (side: string) =>
    mean([...groupBy(handOver!.filter((row) => row.side === side), ofTask).values()].map((held) => mean(held.map(({ y }) => y))));
  return {
    averages: { inputTokens: average("inputTokens"), weightedTokens: average("weightedTokens"), wallMs: average("wallMs"), calls: steps },
    atSameSteps: { steps, inputTokens: sameSteps("inputTokens"), weightedTokens: sameSteps("weightedTokens"), wallMs: sameSteps("wallMs") },
    handOverSteps: handOver && { before: level("before"), after: level("after"), ...average("handOverSteps")! },
  };
}

type PerScore<T> = { averages: Record<Effort | "calls", T>; atSameSteps: Record<Effort, T>; handOverSteps: T };
const perScore = <T>(of: (metric: Metric, sameSteps: boolean) => T): PerScore<T> => ({
  averages: { inputTokens: of("inputTokens", false), weightedTokens: of("weightedTokens", false), wallMs: of("wallMs", false), calls: of("calls", false) },
  atSameSteps: { inputTokens: of("inputTokens", true), weightedTokens: of("weightedTokens", true), wallMs: of("wallMs", true) },
  handOverSteps: of("handOverSteps", false),
});
export type NoisePerScore = PerScore<Noise | null>;
/** How the repeats of one version differ, for planning runs before any exist. */
export const repeatNoise = (trials: ComparisonTrial[]): NoisePerScore =>
  perScore((metric, sameSteps) => noise(rowsOf(trials, "before", metric), sameSteps));
/** The same, as an earlier comparison's score kept it. */
export const scoredNoise = ({ averages, atSameSteps, handOverSteps }: Readings): NoisePerScore =>
  perScore((metric, sameSteps) =>
    (metric === "handOverSteps" ? handOverSteps : metric === "calls" ? averages.calls : (sameSteps ? atSameSteps : averages)[metric])?.noise ?? null);

/**
 * The smallest real drop each score shows 8 times in 10 at `repeats` runs of each of `tasks` tasks on
 * either side: a share of the version before, or a number of steps for hand-over steps.
 */
export function smallestShown(runs: NoisePerScore, tasks: number, repeats: number): PerScore<number | null> {
  const of = (held: Noise | null, metric: Metric, sameSteps: boolean) => {
    const df = 2 * tasks * (repeats - 1) - (sameSteps ? 1 : 0);
    if (!held || df < 1) return null;
    // Two versions rarely take the same steps, and telling them apart costs about one run's worth of certainty.
    const unit = Math.sqrt((2 / (tasks * repeats)) * (sameSteps ? 1 + 1 / df : 1));
    const drop = (studentQuantile(0.975, df) + studentQuantile(0.8, df)) * held.sd * unit;
    return metric === "handOverSteps" ? drop : 1 - Math.exp(-drop);
  };
  return perScore((metric, sameSteps) =>
    of(metric === "handOverSteps" ? runs.handOverSteps : metric === "calls" ? runs.averages.calls : (sameSteps ? runs.atSameSteps : runs.averages)[metric], metric, sameSteps));
}
