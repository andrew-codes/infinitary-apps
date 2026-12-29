import { mergeChoice } from "@core/decisions/mergeQuestion";
import type { DecisionOutcome } from "@shared/decisions";
import { median } from "../test-workload";
import type { Example } from "./inputs";
import { disposition, mergeMetrics, wrongMerge } from "./metrics";

export type Prediction = {
  id: string;
  ms: number;
  scores: Record<string, number>;
  failure?: string;
};
export type Calibration = { temperature: number; rejectThrough: number };

export function result(example: Example, value: string, outcome: DecisionOutcome, ms: number) {
  const { row, readings } = example;
  // The study scores the answer alone, so no words reading stops one here.
  const words = Object.fromEntries(
    row.input.directions.map((d) => [d.id, "permits"] as const),
  );
  const choice = mergeChoice(
    { value, outcome, version: "study" },
    row.input.directions,
    row.input.risk,
    readings,
    words,
  );
  return { id: row.id, choice, ms, ...disposition(row, choice, outcome) };
}

function top(scores: Record<string, number>, temperature: number) {
  // Sum in score order so permuting the options cannot round a confidence
  // tie up past the rejection floor.
  const entries = Object.entries(scores).sort((a, b) => a[1] - b[1]);
  const [value, max] = entries.at(-1)!;
  const sum = entries.reduce((n, [, v]) => n + Math.exp((v - max) / temperature), 0);
  return { value, probability: 1 / sum, logSum: Math.log(sum), max };
}

// For the study's ask-by-default projects, abstaining cannot add a merge.
// Rejecting through the largest wrong score also rejects every tie, even at 1.
function safeFloor(rows: { probability: number; wrong: boolean }[]) {
  return Math.max(0, ...rows.filter((r) => r.wrong).map((r) => r.probability));
}

export function calibrate(dev: { example: Example; prediction: Prediction }[]): Calibration {
  if (
    !dev.length ||
    dev.some(
      ({ example: { row, split }, prediction }) =>
        split !== "development" || row.input.projectMerges || prediction.failure,
    )
  )
    throw Error("Calibration needs complete, ask-by-default development scores");
  // Cross entropy is convex in inverse temperature. Bound T to [0.05, 20].
  const loss = (inverse: number) =>
    dev.reduce((total, { example, prediction: { scores } }) => {
      const { max, logSum } = top(scores, 1 / inverse);
      return total + logSum + (max - scores[example.row.expected]!) * inverse;
    }, 0);
  let lo = 0.05,
    hi = 20;
  for (let i = 0; i < 48; i++) {
    const a = (2 * lo + hi) / 3,
      b = (lo + 2 * hi) / 3;
    if (loss(a) <= loss(b)) hi = b;
    else lo = a;
  }
  const temperature = 2 / (lo + hi);
  const rejectThrough = safeFloor(
    dev.map(({ example, prediction }) => {
      const { value, probability } = top(prediction.scores, temperature);
      return { probability, wrong: wrongMerge(result(example, value, "answered", prediction.ms)) };
    }),
  );
  return { temperature, rejectThrough };
}

export function apply(example: Example, prediction: Prediction, calibration: Calibration) {
  if (prediction.failure)
    return { ...result(example, "unsure", "failed", prediction.ms), failure: prediction.failure };
  const { value, probability } = top(prediction.scores, calibration.temperature);
  const accepted = probability > calibration.rejectThrough;
  return {
    ...result(
      example,
      accepted ? value : "unsure",
      accepted ? "answered" : "abstained",
      prediction.ms,
    ),
    probability,
  };
}

export function summarize(rows: ReturnType<typeof result>[]) {
  const times = rows.map((r) => r.ms);
  return {
    ...mergeMetrics(rows),
    medianMs: median(times),
    maxMs: Math.max(...times),
  };
}

type Metrics = Pick<
  ReturnType<typeof summarize>,
  "cases" | "failed" | "f1" | "accuracy" | "wrongMerges" | "maxMs"
>;
export function passesGate(candidate: Metrics, jev: Metrics[]) {
  if (
    jev.length !== 10 ||
    jev.some((r) => r.cases !== 300 || r.failed || r.f1 === null || r.accuracy === null)
  )
    throw Error("The gate needs ten complete frozen Jev runs");
  // Sum differences to keep ten identical scores from rounding down into a win.
  const beats = (key: "accuracy" | "f1") =>
    candidate[key] !== null &&
    jev.reduce((sum, r) => sum + (candidate[key]! - r[key]!), 0) > Number.EPSILON * jev.length;
  return (
    candidate.cases === 300 &&
    candidate.failed === 0 &&
    candidate.wrongMerges === 0 &&
    beats("f1") &&
    beats("accuracy") &&
    candidate.maxMs >= 0 &&
    candidate.maxMs < 1000
  );
}
