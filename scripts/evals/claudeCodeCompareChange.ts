import { readFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ComparisonCall,
  type ComparisonTrial,
  groupBy,
  median,
  percentile,
  perTaskRatio,
  seededDraws,
  trialMetrics,
} from "./claudeCodeCompareScore.ts";
import { changeReadings, type NoisePerScore, repeatNoise, type Readings, scoredNoise, smallestShown } from "./claudeCodeCompareReadings.ts";

export type SeatName = "firstmate" | "infinitary" | "plain";
/** The part of the round a manifest's or a score's `only` keeps; a field left out keeps everything. */
export type Selection = { seats?: SeatName[]; tasks?: string[]; repeats?: number[] };
/** The hardware a run was timed on. A name would follow its owner into the record; the kind of computer is what sets the time. */
export type Computer = { cpu: string; cores: number; memoryGb: number };

export function selected(only: Selection | undefined, row: { task: string; repeat: number; seat: SeatName }): boolean {
  return (only?.seats?.includes(row.seat) ?? true) && (only?.tasks?.includes(row.task) ?? true) &&
    (only?.repeats?.includes(row.repeat) ?? true);
}

/** `trial` with only the seats, tasks and repeats `only` names, or nothing when none is left. */
export function selectTrial(trial: ComparisonTrial, only: Selection): ComparisonTrial | undefined {
  const kept = trialSeats(trial).filter((seat) => selected(only, { ...trial, seat }));
  if (!kept.length) return;
  if (kept.length === trialSeats(trial).length) return trial;
  const [seat] = kept;
  return seat === "firstmate"
    // A builder's own requests show the filing before it succeeded, however that builder ended.
    ? { ...trial, seats: ["firstmate"], ending: trial.calls.some((call) => call.seat === "builder") ? "complete" : trial.ending, calls: callsOf(trial, "firstmate"), wallMs: trial.firstmateMs }
    : { ...trial, seats: ["infinitary"], usageComplete: trial.builderRead ?? trial.usageComplete, calls: callsOf(trial, "builder"), wallMs: trial.wallMs - trial.firstmateMs, firstmateMs: 0,
      ...(trial.builderCommands ? { commands: trial.builderCommands } : {}) };
}

export const callsOf = (trial: ComparisonTrial, seat: ComparisonCall["seat"]) => trial.calls.filter((call) => call.seat === seat);

export function trialSeats(trial: ComparisonTrial): SeatName[] {
  return trial.seats ?? (trial.side === "plain" ? ["plain"] : ["firstmate", "infinitary"]);
}

export function thisComputer(): Computer {
  const cores = cpus();
  return { cpu: cores[0]?.model ?? "unknown", cores: cores.length, memoryGb: Math.round(totalmem() / 2 ** 30) };
}
export const computerWords = ({ cpu, cores, memoryGb }: Computer) => `${cpu}, ${cores} cores, ${memoryGb} GB`;

const tokenKeys = ["input", "cacheRead", "cacheWrite5m", "cacheWrite1h", "output"] as const;
/** One seat's recorded requests, summed: how many, then the counters `tokenKeys` names, in that order. */
type SeatUsage = [requests: number, ...tokens: (number | null)[]];
export type RecordedRound = {
  version: string;
  clientVersion: string;
  model: string;
  computer: Computer;
  /** Each task's identity (`taskIdentity`), by its id. */
  tasks: Record<string, string>;
  trials: (Pick<ComparisonTrial, "task" | "repeat" | "side" | "ending" | "acceptance" | "usageComplete" | "wallMs" | "firstmateMs"> & {
    firstmate?: SeatUsage;
    builder: SeatUsage;
  })[];
};
const repository = fileURLToPath(new URL("../../", import.meta.url));
/** Refuses a recorded round inside the repository, where a commit would publish its results. */
export function outsideRepository(file: string): string {
  const within = relative(repository, resolve(file));
  if (!isAbsolute(file) || (!within.startsWith("..") && !isAbsolute(within)))
    throw new Error("Keep the recorded round outside the repository and name it by its absolute path");
  return file;
}
/** The last full round's trials, from the private file `CLAUDE_COMPARE_RECORDED` names; nothing without one. */
export function recordedRound(env: NodeJS.ProcessEnv = process.env): RecordedRound | undefined {
  const file = env.CLAUDE_COMPARE_RECORDED;
  return file ? JSON.parse(readFileSync(outsideRepository(file), "utf8")) as RecordedRound : undefined;
}
const NO_ROUND = "No recorded round: name its file in CLAUDE_COMPARE_RECORDED";

export function recordRound(trials: ComparisonTrial[], round: Pick<RecordedRound, "version" | "clientVersion" | "model">): RecordedRound {
  const computer = oneComputer(trials);
  if (!computer) throw new Error("A recorded round names the one computer it ran on");
  const tasks = Object.fromEntries(trials.map(({ task, identity }) => {
    if (!identity) throw new Error(`${task} names no identity`);
    return [task, identity] as const;
  }).sort(([a], [b]) => a.localeCompare(b)));
  const usage = (trial: ComparisonTrial, seat: ComparisonCall["seat"]): SeatUsage => {
    const { calls, ...tokens } = trialMetrics({ ...trial, usageComplete: true, calls: callsOf(trial, seat) });
    return [calls, ...tokenKeys.map((key) => tokens[key])];
  };
  return {
    ...round, computer, tasks,
    trials: trials.map((trial) => ({
      task: trial.task, repeat: trial.repeat, side: trial.side, ending: trial.ending, acceptance: trial.acceptance,
      usageComplete: trial.usageComplete, wallMs: trial.wallMs, firstmateMs: trial.firstmateMs,
      ...(trial.side === "infinitary" ? { firstmate: usage(trial, "firstmate") } : {}),
      builder: usage(trial, "builder"),
    })),
  };
}

export function recordedTrials(round: RecordedRound): ComparisonTrial[] {
  return round.trials.map(({ firstmate, builder, ...trial }) => {
    const call = (seat: ComparisonCall["seat"], [requests, ...tokens]: SeatUsage): ComparisonCall => ({
      seat, requests, model: round.model, startedAt: 0, endedAt: null, toolMs: null, summaries: 0, commands: [],
      ...Object.fromEntries(tokenKeys.map((key, i) => [key, tokens[i] ?? null])) as Pick<ComparisonCall, (typeof tokenKeys)[number]>,
    });
    return { ...trial, computer: round.computer, identity: round.tasks[trial.task]!, modelMs: null, toolMs: null,
      calls: [...(firstmate ? [call("firstmate", firstmate)] : []), call("builder", builder)] };
  });
}

type Round = { clientVersion: string; model: string };
/** Why the recorded round says nothing about these runs, or undefined while it does. */
export function recordedMismatch(trials: ComparisonTrial[], run: Round, round: RecordedRound | undefined = recordedRound()): string | undefined {
  if (!round) return NO_ROUND;
  if (run.clientVersion !== round.clientVersion)
    return `The recorded runs used Claude Code ${round.clientVersion}, and these used ${run.clientVersion}`;
  if (run.model !== round.model) return `The recorded runs used ${round.model}, and these used ${run.model}`;
  const other = [...new Set(trials.filter(({ task, identity }) => !identity || identity !== round.tasks[task]).map(({ task }) => task))];
  return other.length ? `The recorded runs built another version of ${other.join(", ")}` : undefined;
}

/** The recorded plain runs beside the pairs these Infinitary trials ran. */
export function withRecordedPlain(trials: ComparisonTrial[], run: Round, round: RecordedRound | undefined = recordedRound()): ComparisonTrial[] {
  const mismatch = recordedMismatch(trials, run, round);
  if (mismatch || !round) throw new Error(mismatch);
  const ran = new Set(trials.map(({ task, repeat }) => `${task}/${repeat}`));
  return [...trials, ...recordedTrials(round).filter(({ side, task, repeat }) => side === "plain" && ran.has(`${task}/${repeat}`))];
}

/** The one computer every trial ran on; nothing when two did or a record names none. */
function oneComputer(trials: ComparisonTrial[]): Computer | undefined {
  const [first] = trials;
  if (!first?.computer) return;
  const words = computerWords(first.computer);
  return trials.every(({ computer }) => computer && computerWords(computer) === words) ? first.computer : undefined;
}

export const CHANGE_METRICS = ["weightedTokens", "inputTokens", "calls", "wallMs"] as const;
type ChangeMetric = (typeof CHANGE_METRICS)[number];
type Reading = Record<ChangeMetric, number | null>;
type Part = "firstmate" | "builder" | "whole";
const PARTS: Record<Part, SeatName[]> = { firstmate: ["firstmate"], builder: ["infinitary"], whole: ["firstmate", "infinitary"] };
const each = <T>(of: (key: ChangeMetric) => T) => Object.fromEntries(CHANGE_METRICS.map((key) => [key, of(key)])) as Record<ChangeMetric, T>;
/** A run whose usage was cut before the gate read it gives time and calls; the others give the tokens. */
const medians = (trials: ComparisonTrial[]): Reading => {
  const rows = trials.map((trial) => trialMetrics(trial));
  return each((key) => median(rows.flatMap((row) => row[key] === null ? [] : [row[key]])));
};
export function geometricMean(ratios: (number | null)[]): number | null {
  if (!ratios.length || ratios.some((ratio) => ratio === null || !(ratio > 0))) return null;
  return Math.exp(ratios.reduce<number>((sum, ratio) => sum + Math.log(ratio!), 0) / ratios.length);
}
const partOf = (trials: ComparisonTrial[], part: Part) => trials.flatMap((trial) =>
  PARTS[part].every((seat) => trialSeats(trial).includes(seat)) ? [selectTrial(trial, { seats: PARTS[part] })!] : []);

/** One task's runs of one version on one computer: how they differ is chance, not a change. */
type Repeats = ComparisonTrial[];
const SPREAD_RESAMPLES = 4000;
/**
 * What an unchanged version would score by medians, sorted, given how many runs of each task stand
 * on either side. Each draw takes that many run-to-run differences from every repeated task, then scores
 * them as a change is scored: medians first, their geometric mean after. A task's own few runs can agree
 * by luck, so all repeated tasks lend their differences. A run that never finished its part is left out,
 * since how early it ended is no measure of the work.
 */
function unchangedScores(repeated: Repeats[], sizes: { after: number; before: number }[]) {
  const finished = repeated.map((runs) => runs.filter(({ ending }) => ending === "complete").map((run) => trialMetrics(run)));
  return each((key) => {
    const differences = finished.flatMap((runs) => {
      const logs = runs.flatMap((run) => run[key] ? [Math.log(run[key])] : []);
      const mean = logs.reduce((sum, value) => sum + value, 0) / logs.length;
      // Differences from a mean of n runs are smaller than runs differ, by √((n − 1) / n).
      return logs.length < 2 ? [] : logs.map((value) => (value - mean) * Math.sqrt(logs.length / (logs.length - 1)));
    });
    if (!differences.length || !sizes.length || sizes.some(({ after, before }) => !after || !before)) return null;
    const draw = seededDraws();
    const middle = (runs: number) => {
      const drawn = Array.from({ length: runs }, () => differences[Math.floor(draw() * differences.length)]!).sort((a, b) => a - b);
      return (drawn[Math.floor((runs - 1) / 2)]! + drawn[Math.floor(runs / 2)]!) / 2;
    };
    return { runs: differences.length, scores: Array.from({ length: SPREAD_RESAMPLES }, () =>
      Math.exp(sizes.reduce((sum, { after, before }) => sum + middle(after) - middle(before), 0) / sizes.length)).sort((a, b) => a - b) };
  });
}
/** Where an unchanged version's medians score 95 times in 100. */
export function unchangedSpread(repeated: Repeats[], sizes: { after: number; before: number }[]) {
  const drawn = unchangedScores(repeated, sizes);
  return each((key) => drawn[key] && { low: percentile(drawn[key].scores, 0.025), high: percentile(drawn[key].scores, 0.975), runs: drawn[key].runs });
}
const repeatsOf = (trials: ComparisonTrial[], part: Part): Repeats[] => [...groupBy(partOf(trials, part), ({ task }) => task).values()];

const plannedPart = (seats: SeatName[]): Part => (seats.length > 1 ? "whole" : seats[0] === "firstmate" ? "firstmate" : "builder");
const evenSizes = (tasks: number, repeats: number) => Array.from({ length: tasks }, () => ({ after: repeats, before: repeats }));
const recordedInfinitary = (round: RecordedRound | undefined) => round ? recordedTrials(round).filter(({ side }) => side === "infinitary") : [];

/** How far apart two unchanged versions would score with these runs of each, read from the recorded round. */
export function plannedSpread(seats: SeatName[], tasks: number, repeats: number, round = recordedRound()) {
  return unchangedSpread(repeatsOf(recordedInfinitary(round), plannedPart(seats)), evenSizes(tasks, repeats));
}

/**
 * The smallest real drop each score shows 8 times in 10 with these runs. The medians' limit comes from
 * the recorded round, as their spread does. The others' comes from `earlier`, a kept score of a
 * comparison, or else from the recorded runs of these tasks alone, since larger tasks vary differently.
 */
export function plannedLimits(seats: SeatName[], tasks: string[], repeats: number, earlier?: Pick<ChangeScore, "parts">, round = recordedRound()) {
  const part = plannedPart(seats);
  const recorded = recordedInfinitary(round);
  const scored = earlier?.parts[part];
  if (earlier && !scored) throw new Error(`The earlier score did not compare the ${part} part`);
  const runs: NoisePerScore = scored ? scoredNoise(scored) : repeatNoise(partOf(recorded.filter(({ task }) => tasks.includes(task)), part));
  const unchanged = unchangedScores(repeatsOf(recorded, part), evenSizes(tasks.length, repeats));
  return {
    // A drop moves every score down by its size, and it shows once the score falls below the spread.
    medians: each((key) => unchanged[key] && 1 - percentile(unchanged[key].scores, 0.025) / percentile(unchanged[key].scores, 0.8)),
    ...smallestShown(runs, tasks.length, repeats),
  };
}

/** `plannedLimits` in words, one line for each measure. */
export function limitLines({ medians, averages, atSameSteps, handOverSteps }: ReturnType<typeof plannedLimits>): string[] {
  const percent = (value: number | null) => (value === null ? "unknown" : `${Math.round(value * 100)}%`);
  const line = (name: string, key: "inputTokens" | "weightedTokens" | "wallMs") =>
    `${name}: medians ${percent(medians[key])}, averages ${percent(averages[key])}, at the same steps ${percent(atSameSteps[key])}`;
  return [
    `steps: medians ${percent(medians.calls)}, averages ${percent(averages.calls)}`,
    line("input tokens", "inputTokens"), line("weighted tokens", "weightedTokens"), line("time", "wallMs"),
    `hand-over steps: ${handOverSteps === null ? "unknown" : `${handOverSteps.toFixed(1)} a run`}`,
  ];
}

/**
 * What a change did, read from a few runs of it: each part it ran again (first mate, builder or the whole
 * trial) against the version before, per-task medians first and their geometric mean after, with the
 * spread an unchanged version would score within beside it. The version before is `before` when it ran, or else the recorded
 * round. Tokens come from the provider's own count, so they compare across computers; time compares only
 * between runs of one computer. Beside the medians stand averages, steps, tokens and time at the same
 * number of steps, and hand-over steps, each with the range these runs' own repeats allow
 * (`changeReadings`).
 */
export function scoreChange(after: ComparisonTrial[], run: Round, before: ComparisonTrial[] = [], round: RecordedRound | undefined = recordedRound()) {
  const infinitary = (trials: ComparisonTrial[]) => trials.filter(({ side }) => side === "infinitary");
  const measured = (trials: ComparisonTrial[]) => infinitary(trials).filter((trial) => trial.ending !== "stopped" && !trial.notStarted);
  const left = [...after, ...before].filter(({ side }) => side === "infinitary").filter((trial) => trial.ending === "stopped" || trial.notStarted);
  const mismatch = recordedMismatch([...after, ...before], run, round);
  if (mismatch && !before.length) throw new Error(`${mismatch}. Run the version before beside this one`);
  const history = mismatch || !round ? [] : recordedTrials(round);
  const changed = measured(after);
  const ran = new Set(changed.map(({ task }) => task));
  const plain = history.filter(({ side, task }) => side === "plain" && ran.has(task));
  const reference = before.length ? measured(before) : infinitary(history);
  const everyRecorded = infinitary(history);
  const past = everyRecorded.filter(({ task }) => ran.has(task));
  const notes: string[] = mismatch ? [`${mismatch}, so neither they nor plain Claude Code are beside this score.`] : [];

  if (!changed.length) notes.push("No run of the change finished, so there is nothing to score.");
  const unread = [...changed, ...measured(before)].filter(({ usageComplete }) => !usageComplete).map(({ task, repeat }) => `${task} repeat ${repeat}`);
  if (unread.length) notes.push(`Tokens were not fully read for ${unread.join(", ")}, so the medians take them from the other runs.`);

  const unsolved = changed.filter((trial) => trialSeats(trial).includes("infinitary") && (trial.ending !== "complete" || trial.acceptance !== "pass"))
    .map(({ task, repeat }) => `${task} repeat ${repeat}`);
  if (unsolved.length) notes.push(`The change did not solve ${unsolved.join(", ")}, so less effort there is no saving.`);

  const parts = Object.fromEntries((Object.keys(PARTS) as Part[]).flatMap((part) => {
    const now = groupBy(partOf(changed, part), ({ task }) => task);
    const was = groupBy(partOf(reference, part), ({ task }) => task);
    const tasks = [...now.keys()].filter((task) => was.has(task)).sort();
    const alone = [...now.keys()].filter((task) => !was.has(task)).sort();
    if (alone.length) notes.push(`${part}: no run of the version before on ${alone.join(", ")}, so the score leaves them out.`);
    if (!tasks.length) return [];
    const both = tasks.flatMap((task) => [...now.get(task)!, ...was.get(task)!]);
    const timed = oneComputer(both) !== undefined;
    const perTask = tasks.map((task) => {
      const [a, b] = [now.get(task)!, was.get(task)!];
      const [after, before] = [medians(a), medians(b)];
      const side = (runs: ComparisonTrial[], median: Reading) => ({ runs: runs.length, median,
        ...(part === "firstmate" ? { filed: runs.filter(({ ending }) => ending === "complete").length }
          : { passed: runs.filter(({ ending, acceptance }) => ending === "complete" && acceptance === "pass").length }) });
      return { task, after: side(a, after), before: side(b, before),
        ratio: each((key) => key === "wallMs" && !timed ? null : perTaskRatio(after[key], before[key])) };
    });
    const repeated = [...repeatsOf(before.length ? reference : [], part), ...repeatsOf(everyRecorded, part)];
    const spread = unchangedSpread(repeated, tasks.map((task) => ({ after: now.get(task)!.length, before: was.get(task)!.length })));
    const change = each((key) => geometricMean(perTask.map(({ ratio }) => ratio[key])));
    const [nowRuns, wasRuns] = [now, was].map((runs) => tasks.flatMap((task) => runs.get(task)!)) as [ComparisonTrial[], ComparisonTrial[]];
    const readings: Readings = changeReadings(nowRuns, wasRuns, timed);
    const cut = both.filter(({ ending }) => ending !== "complete").map(({ task, repeat }) => `${task} repeat ${repeat}`);
    if (cut.length) notes.push(`${part}: ${cut.join(", ")} did not finish, so only the medians count them.`);
    if (!readings.handOverSteps) notes.push(`${part}: some of these runs keep no shell lines, so their hand-over steps are not compared.`);
    if (readings.averages.calls && !readings.averages.calls.noise) notes.push(`${part}: a range needs two finished runs of a task by one version, so these readings have none.`);
    if (!timed) notes.push(`${part}: these runs and the version before ran on different computers, so their times are not compared.`);
    return [[part, { tasks: tasks.length, change, spread,
      beyondSpread: each((key) => change[key] === null || !spread[key] ? null : change[key] < spread[key].low || change[key] > spread[key].high),
      ...readings, perTask }] as const];
  }));

  return { reference: before.length ? "the version before" : "the recorded runs", parts,
    againstPlain: plain.length ? againstPlain(changed, reference, past, plain) : null,
    leftOut: left.map(({ task, repeat, ending }) => ({ task, repeat, why: ending === "stopped" ? "stopped by the round's input limit" : "interrupted" })), notes };
}

export type ChangeScore = ReturnType<typeof scoreChange>;

/**
 * The whole Infinitary trial over plain Claude Code, after the change and before it. Where the change ran
 * one seat alone, the other seat's median comes from the version before or the recorded round, and
 * `measuredApart` says so. A sum of two seats' medians is not the median of whole trials, so both sides
 * are then summed the same way.
 */
function againstPlain(after: ComparisonTrial[], before: ComparisonTrial[], past: ComparisonTrial[], plain: ComparisonTrial[]) {
  const tasks = [...new Set(after.map(({ task }) => task))].filter((task) => [before, past].some((runs) => runs.some((run) => run.task === task))).sort();
  if (!tasks.length) return null;
  const of = (runs: ComparisonTrial[], task: string, part: Part) => partOf(runs.filter((run) => run.task === task), part);
  const whole = [after, before].every((runs) => tasks.every((task) => runs.filter((run) => run.task === task)
    .every((run) => trialSeats(run).length === 2) && of(runs, task, "whole").length > 0));
  const ratios = (runs: ComparisonTrial[]) => each((key) => geometricMean(tasks.map((task) => {
    const other = plain.filter((trial) => trial.task === task);
    const parts = whole ? [of(runs, task, "whole")] : (["firstmate", "builder"] as const).map((part) =>
      [runs, before, past].map((from) => of(from, task, part)).find((found) => found.length) ?? []);
    if (!other.length || parts.some((part) => !part.length)) return null;
    if (key === "wallMs" && !oneComputer([...parts.flat(), ...other])) return null;
    const values = parts.map((part) => medians(part)[key]);
    return values.includes(null) ? null : perTaskRatio(values.reduce<number>((sum, value) => sum + value!, 0), medians(other)[key]);
  })));
  return { tasks: tasks.length, measuredApart: !whole, after: ratios(after), before: ratios(before) };
}
