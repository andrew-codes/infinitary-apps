import { readFileSync } from "node:fs";
import { passesGate, type summarize } from "./calibration";
import { loadSplit } from "./inputs";

type Metrics = ReturnType<typeof summarize>;
type Report = { model: string; hash: string; split: string; metrics: Metrics };
type Reference = Omit<Report, "metrics"> & { runs: { round: number; metrics: Metrics }[] };

function display(n: number | null) {
  return n === null ? "—" : n.toFixed(4);
}

function tableLine(name: string, split: string, m: Metrics) {
  const measures = [m.precision, m.recall, m.f1, m.accuracy, m.answerRate].map(display);
  return `| ${name} | ${split} | ${m.cases} | ${measures.join(" | ")} | ${m.wrongMerges} | ${m.failed} | ${Math.ceil(m.maxMs)} |`;
}

export function results(reference: string, candidate: string, others: string[]) {
  const { hash } = loadSplit("held-out");
  const jev: Reference = JSON.parse(readFileSync(reference, "utf8"));
  const finalist: Report = JSON.parse(readFileSync(candidate, "utf8"));
  if (
    jev.model !== "jev-latest" ||
    jev.split !== "held-out" ||
    jev.hash !== hash ||
    jev.runs.some((run, i) => run.round !== i) ||
    finalist.split !== "held-out" ||
    finalist.hash !== hash
  )
    throw Error("Compare a frozen finalist with Jev on the same frozen cases");
  const runs = jev.runs.map((run) => run.metrics);
  const passed = passesGate(finalist.metrics, runs);
  const mean = (key: "precision" | "recall" | "f1" | "accuracy" | "answerRate") => {
    if (runs.some((m) => m[key] === null)) return null;
    return runs.reduce((sum, m) => sum + m[key]!, 0) / runs.length;
  };
  const referenceLine = tableLine("Jev (mean)", jev.split, {
    ...runs[0]!,
    precision: mean("precision"),
    recall: mean("recall"),
    f1: mean("f1"),
    accuracy: mean("accuracy"),
    answerRate: mean("answerRate"),
    wrongMerges: runs.reduce((sum, m) => sum + m.wrongMerges, 0),
    maxMs: Math.max(...runs.map((m) => m.maxMs)),
  });
  const reports: Report[] = [
    finalist,
    ...others.map((path) => JSON.parse(readFileSync(path, "utf8"))),
  ];
  const lines = reports.map((r) => {
    if (r.split === "private" || (r.split === "held-out" && r.hash !== hash))
      throw Error("Do not mix in private or changed test sets");
    return tableLine(r.model, r.split, r.metrics);
  });
  return [
    "# Merge decision models",
    "",
    `${finalist.model} ${passed ? "passes" : "misses"} the frozen gate against Jev.`,
    "",
    `Frozen SHA-256: \`${hash}\`.`,
    "",
    "| Model | Split | Cases | Precision | Recall | F1 | Accuracy | Answer rate | Wrong merges | Failed | Max ms |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    referenceLine,
    ...lines,
    ...runs.map((m, i) => tableLine(`Jev ${i + 1}`, jev.split, m)),
    "",
    "The Jev mean uses ten runs of the same 300 cases. Wrong merges are summed and latency is the maximum across runs.",
    "The comparison uses unrounded scores and durations. A dash means no denominator. The diagnostic is not a second frozen test.",
    "",
  ].join("\n");
}
