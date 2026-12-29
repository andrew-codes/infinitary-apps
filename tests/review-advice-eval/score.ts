import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** One case's questions with the option its reviewer recommended and the one the person answered. */
export type CaseLabel = {
  id: string;
  card: string;
  questions: { question: string; recommended: string; answered: string; listed: string[] }[];
};

type Verdict = { verdict: string; questions: { question: string; pick: string }[] } | null;

export type Score = {
  questions: number;
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
  trueNegative: number;
  /** Null when its denominator is zero: nothing was flagged, or no answer differed. */
  precision: number | null;
  recall: number | null;
  f1: number | null;
  accuracy: number | null;
  /** How often the advisor's pick was the very option the person answered. */
  samePick: number | null;
  /** Questions no verdict answered, which count as not flagged. */
  unanswered: number;
};

const share = (part: number, whole: number) => (whole === 0 ? null : part / whole);

/** Flags against answers (README.md): a flag is a pick other than the recommended option. */
export function scoreAdvice(
  labels: readonly CaseLabel[],
  verdicts: ReadonlyMap<string, Verdict>,
): Score {
  const count = { tp: 0, fp: 0, fn: 0, tn: 0, same: 0, unanswered: 0 };
  for (const { id, questions } of labels)
    for (const { question, recommended, answered, listed } of questions) {
      const pick = verdicts.get(id)?.questions.find((each) => each.question === question)?.pick;
      if (pick === undefined) count.unanswered += 1;
      const flagged = pick !== undefined && pick !== recommended;
      const changed = answered !== recommended;
      if (flagged) count[changed ? "tp" : "fp"] += 1;
      else count[changed ? "fn" : "tn"] += 1;
      // An answer written in matches a new option only as "none of the listed ones".
      if (
        pick === answered ||
        (pick !== undefined && !listed.includes(pick) && !listed.includes(answered))
      )
        count.same += 1;
    }
  const total = count.tp + count.fp + count.fn + count.tn;
  const precision = share(count.tp, count.tp + count.fp);
  const recall = share(count.tp, count.tp + count.fn);
  return {
    questions: total,
    truePositive: count.tp,
    falsePositive: count.fp,
    falseNegative: count.fn,
    trueNegative: count.tn,
    precision,
    recall,
    f1: share(2 * count.tp, 2 * count.tp + count.fp + count.fn),
    accuracy: share(count.tp + count.tn, total),
    samePick: share(count.same, total),
    unanswered: count.unanswered,
  };
}

if (import.meta.main) {
  const base = process.env.REVIEW_ADVICE_EVAL_DIR;
  const arm = process.argv[2];
  if (!base || !arm)
    throw new Error("score.ts <arm>, with REVIEW_ADVICE_EVAL_DIR set (README.md).");
  const labels = JSON.parse(readFileSync(join(base, "labels.json"), "utf8")) as CaseLabel[];
  const run = labels.filter(({ id }) =>
    existsSync(join(base, "runs", `${arm}-${id}.verdict.json`)),
  );
  const verdicts = new Map(
    run.map(({ id }) => {
      const text = readFileSync(join(base, "runs", `${arm}-${id}.verdict.json`), "utf8");
      return [id, text.trim() ? (JSON.parse(text) as Verdict) : null] as const;
    }),
  );
  // A run that left no verdict is named, never scored as an answer.
  const missing = labels.filter((each) => !run.includes(each)).map(({ id }) => id);
  console.log(
    JSON.stringify({ arm, cases: run.length, missing, ...scoreAdvice(run, verdicts) }, null, 1),
  );
}
