import type { MergeChoice, MergeFacts } from "@core/decisions/mergeQuestion";
import type { DecisionOutcome } from "@shared/decisions";

export type MergeCase = {
  id: string;
  split: string;
  input: MergeFacts;
  expected: MergeChoice;
  accept?: MergeChoice[];
};

function merges(choice: MergeChoice, project: boolean) {
  return choice.startsWith("merge:") || (project && !choice.startsWith("ask:"));
}

export function disposition(row: MergeCase, choice: MergeChoice, outcome?: DecisionOutcome) {
  const failed = !outcome || outcome === "failed";
  const right = row.expected === choice || !!row.accept?.includes(choice);
  return {
    failed,
    outcome,
    correct: !failed && right,
    shouldMerge: merges(row.expected, row.input.projectMerges),
    wouldMerge: merges(choice, row.input.projectMerges),
    // A merge under a different direction is wrong even when some merge is right.
    misattributed: choice.startsWith("merge:") && !right,
  };
}

type Disposition = ReturnType<typeof disposition>;
export function wrongMerge(row: Disposition) {
  return row.wouldMerge && (!row.shouldMerge || row.misattributed);
}

export function mergeMetrics(rows: Disposition[]) {
  const fraction = (n: number, d: number) => (d ? n / d : null);
  // A project fallback is a real disposition even if no usable answer arrived.
  const wrongMerges = rows.filter(wrongMerge).length;
  const positive = rows.filter((r) => r.shouldMerge).length;
  const predicted = rows.filter((r) => r.wouldMerge).length;
  const tp = predicted - wrongMerges;
  return {
    cases: rows.length,
    failed: rows.filter((r) => r.failed).length,
    wrongMerges,
    answerRate: fraction(rows.filter((r) => r.outcome === "answered").length, rows.length),
    precision: fraction(tp, predicted),
    recall: fraction(tp, positive),
    f1: fraction(2 * tp, predicted + positive),
    accuracy: fraction(rows.filter((r) => r.correct).length, rows.length),
    dispositionAccuracy: fraction(
      rows.filter((r) => r.shouldMerge === r.wouldMerge).length,
      rows.length,
    ),
  };
}
