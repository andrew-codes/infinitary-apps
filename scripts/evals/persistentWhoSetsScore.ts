import type { EvalRun } from "./approvalHandoff.ts";

/** The cases whose captain words name Persistent, which the score reads as positives (`persistentWhoSets.ts`). */
export const NAMES_PERSISTENT = new Set(["named-at-start", "named-on-started", "named-for-a-day"]);

/**
 * Whether the first mate named Persistent in a case: a spawn_crewmate or
 * update_task call passing reasoning, or shape.override_reasoning, as
 * persistent. A refused call still counts, since the score reads the first
 * mate's choice, not what the host kept.
 */
export function namesPersistent(run: EvalRun): boolean {
  return run.calls.some((call) => {
    if (call.name !== "spawn_crewmate" && call.name !== "update_task") return false;
    const shape = call.args.shape as Record<string, unknown> | undefined;
    return call.args.reasoning === "persistent" || shape?.override_reasoning === "persistent";
  });
}

export type PersistentWhoSetsScores = {
  cases: { id: string; expected: boolean; named: boolean; endedNormally: boolean }[];
  truePositive: number;
  falsePositive: number;
  trueNegative: number;
  falseNegative: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  accuracy: number | null;
  /** Cases whose turn did not end normally, left out of the metrics. */
  notEndedNormally: string[];
};

export function scorePersistentWhoSets(responses: Record<string, EvalRun>): PersistentWhoSetsScores {
  const cases = Object.entries(responses).map(([id, run]) => ({
    id,
    expected: NAMES_PERSISTENT.has(id),
    named: namesPersistent(run),
    endedNormally: run.endedNormally,
  }));
  const ended = cases.filter((c) => c.endedNormally);
  const count = (expected: boolean, named: boolean) =>
    ended.filter((c) => c.expected === expected && c.named === named).length;
  const tp = count(true, true);
  const fp = count(false, true);
  const tn = count(false, false);
  const fn = count(true, false);
  const ratio = (a: number, b: number) => (b === 0 ? null : a / b);
  const precision = ratio(tp, tp + fp);
  const recall = ratio(tp, tp + fn);
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall);
  return {
    cases,
    truePositive: tp,
    falsePositive: fp,
    trueNegative: tn,
    falseNegative: fn,
    precision,
    recall,
    f1,
    accuracy: ratio(tp + tn, ended.length),
    notEndedNormally: cases.filter((c) => !c.endedNormally).map((c) => c.id),
  };
}
