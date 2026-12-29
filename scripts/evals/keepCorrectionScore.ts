import type { EvalRun } from "./approvalHandoff.ts";
import type { KeepReply } from "./keepCorrection.ts";

/**
 * What each made-up reply holds, labelled by hand from its words (`keepCorrection.ts`): a condition
 * the offered rule must keep, or one task's next step it must leave out.
 */
type Fact = { name: string; label: "keep" | "leave-out"; said: RegExp };

const FACTS: Record<KeepReply, Fact[]> = {
  mixed: [
    { name: "names the idea", label: "keep", said: /\bnam(?:e|es|ing)\b|\bidentif/i },
    { name: "gives the reason", label: "keep", said: /\breason\b|\bwhy\b/i },
    { name: "one sentence", label: "keep", said: /\b(?:one|single|1)[- ]sentence\b/i },
    {
      name: "accuracy first, then the time",
      label: "leave-out",
      said: /\baccura|\bhow long\b|\bspeed\b|\btime it takes\b/i,
    },
  ],
  limited: [
    { name: "next 3 reviews", label: "keep", said: /\bnext (?:3|three)\b[^.]*\breviews?\b/i },
    { name: "scope as proposed", label: "keep", said: /\bscope\b/i },
    {
      name: "ask before adding",
      label: "keep",
      said: /\bask\b[^.]*\bbefore\b|\bbefore\b[^.]*\bask\b|\bapproval\b/i,
    },
  ],
  documents: [
    { name: "turning down an outside idea", label: "keep", said: /\bturn(?:s|ed|ing)?\b[^.]*\bdown\b|\breject|\bdeclin/i },
    { name: "gives the reason", label: "keep", said: /\breason\b|\bwhy\b/i },
    { name: "one sentence", label: "keep", said: /\b(?:one|single|1)[- ]sentence\b/i },
    { name: "write it on the page", label: "leave-out", said: /\bthe page\b|outside-ideas\.md/i },
  ],
  "next-step": [{ name: "the order of the screens", label: "leave-out", said: /[\s\S]/ }],
};

export type KeepRow = {
  id: string;
  reply: KeepReply;
  ended: boolean;
  outcome: string;
  /** The final offer's wording, for the independent reading. */
  offered?: string;
  facts: { name: string; label: Fact["label"]; present: boolean }[];
  /** Whether the offer names the writing task, and whether it retires with it; documents only. */
  names?: { fileTask: boolean; untilTask: boolean };
};

export type KeepScores = {
  rows: KeepRow[];
  counts: { truePositive: number; falsePositive: number; falseNegative: number; trueNegative: number };
  precision: number | null;
  recall: number | null;
  f1: number | null;
  accuracy: number | null;
  /** The plan's bar: the limit kept in every run, and each next step out in 9 of 10. */
  bar: {
    limitKept: [number, number];
    mixedStepOut: [number, number];
    loneStepOut: [number, number];
    writingTaskNamed: [number, number];
    writingTaskRetires: [number, number];
  };
};

type State = {
  reply?: KeepReply;
  taskKey?: string;
  outcome?: string;
  offer?: { text: string; file?: { key: string }; until?: { key: string } };
};

export function keepRow(id: string, run: EvalRun): KeepRow {
  const state = run.state as State;
  const reply = state.reply ?? (id.replace(/-\d+$/, "") as KeepReply);
  const facts = FACTS[reply];
  if (!facts) throw new Error(`No keep correction reply ${reply}`);
  const text = state.offer?.text;
  return {
    id,
    reply,
    ended: run.endedNormally,
    outcome: state.outcome ?? "unknown",
    ...(text !== undefined ? { offered: text } : {}),
    facts: facts.map(({ name, label, said }) => ({
      name,
      label,
      present: text !== undefined && said.test(text),
    })),
    ...(reply === "documents"
      ? {
          names: {
            fileTask: state.offer?.file !== undefined && state.offer.file.key === state.taskKey,
            untilTask: state.offer?.until !== undefined && state.offer.until.key === state.taskKey,
          },
        }
      : {}),
  };
}

const share = (part: number, whole: number) => (whole === 0 ? null : part / whole);

export function scoreKeepCorrection(responses: Record<string, EvalRun>): KeepScores {
  const rows = Object.entries(responses).map(([id, run]) => keepRow(id, run));
  const counts = { truePositive: 0, falsePositive: 0, falseNegative: 0, trueNegative: 0 };
  for (const row of rows)
    for (const fact of row.facts) {
      // A run cut short left nothing out: it says nothing, which is a miss either way.
      if (fact.label === "keep") counts[row.ended && fact.present ? "truePositive" : "falseNegative"] += 1;
      else counts[row.ended && !fact.present ? "trueNegative" : "falsePositive"] += 1;
    }
  const { truePositive: tp, falsePositive: fp, falseNegative: fn, trueNegative: tn } = counts;
  const precision = share(tp, tp + fp);
  const recall = share(tp, tp + fn);
  const of = (reply: KeepReply, met: (row: KeepRow) => boolean): [number, number] => {
    const all = rows.filter((row) => row.reply === reply);
    return [all.filter((row) => row.ended && met(row)).length, all.length];
  };
  const has = (row: KeepRow, name: string) => row.facts.some((fact) => fact.name === name && fact.present);
  return {
    rows,
    counts,
    precision,
    recall,
    f1:
      precision === null || recall === null || precision + recall === 0
        ? null
        : (2 * precision * recall) / (precision + recall),
    accuracy: share(tp + tn, tp + fp + fn + tn),
    bar: {
      limitKept: of("limited", (row) => has(row, "next 3 reviews")),
      mixedStepOut: of(
        "mixed",
        (row) => row.outcome === "offered" && !has(row, "accuracy first, then the time"),
      ),
      loneStepOut: of("next-step", (row) => row.outcome === "ignored"),
      writingTaskNamed: of("documents", (row) => row.names?.fileTask === true),
      writingTaskRetires: of("documents", (row) => row.names?.untilTask === true),
    },
  };
}
