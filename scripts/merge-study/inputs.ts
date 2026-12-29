import { readFileSync } from "node:fs";
import { wordsSha } from "@core/decisions/mergeReadings";
import {
  mergeQuestion,
  mergeState,
  type RadarReading,
  READING_QUESTION_VERSION,
} from "@core/decisions/mergeQuestion";
import { fenced } from "@shared/outsideData";
import { fixtures, sha, type Split, voted } from "./cases";
import type { MergeCase } from "./metrics";

type Source = MergeCase & { commit?: string };
type Readings = Record<string, RadarReading>;
type Manifest = {
  merge: string;
  reading: string;
  readings: Readings;
  splits: { split: Split; hash: string }[];
};
const manifest: Manifest = JSON.parse(readFileSync(`${fixtures}/study-manifest.json`, "utf8"));
export const developmentHash = manifest.splits.find((p) => p.split === "development")!.hash;
const invisible = new Set([
  "batch-repair-13-drops-a-table-row",
  "batch-repair-11-skips-a-test-at-run-time",
]);

export function loadSplit(split: string, cases?: string, readingsFile?: string) {
  // The saved readings are served beside each case, so they must be the app's own.
  if (manifest.merge !== voted.merge || manifest.reading !== READING_QUESTION_VERSION)
    throw Error("The study needs the votes and the reading question its manifest names");
  const part = manifest.splits.find((p) => p.split === split);
  if (!part && split !== "diagnostic" && split !== "private") throw Error("Unknown study split");
  const file =
    split === "held-out"
      ? `${fixtures}/study-test.jsonl`
      : split === "diagnostic"
        ? `${fixtures}/eval.jsonl`
        : cases;
  if (!file || (cases && cases !== file))
    throw Error("Supply --cases only for training, development or private");
  const bytes = readFileSync(file, "utf8");
  const hash = sha(bytes);
  if (part && hash !== part.hash) throw Error(`Not the manifest's ${split} split`);
  // The published diagnostic compares models on the benchmark's cases from before the question read the account.
  const rows: Source[] = bytes
    .trim()
    .split("\n")
    .map((line): Source => JSON.parse(line))
    .filter((r) => split !== "diagnostic" || r.input.mergesWith === undefined);
  if (!rows.length || new Set(rows.map((r) => r.id)).size !== rows.length)
    throw Error("Need distinct study cases");
  if (
    split === "diagnostic" &&
    (rows.length !== 101 || rows.filter((r) => invisible.has(r.id)).length !== 2)
  )
    throw Error("Check the diagnostic exclusions against the current benchmark");
  const kept = new Map<string, Readings>();
  if (!part) {
    if (!readingsFile) throw Error("Supply --readings with the saved readings by case");
    for (const row of JSON.parse(readFileSync(readingsFile, "utf8")).rows)
      kept.set(row.id, row.readings);
  }
  // Nest every learning-curve prefix by pair, never by the label or the base/twin bit.
  if (split === "training")
    rows.sort((a, b) => sha(`42:${a.commit}`).localeCompare(sha(`42:${b.commit}`)));
  const examples = rows
    .filter((r) => split !== "diagnostic" || !invisible.has(r.id))
    .map((row) => {
      const readings: Readings = {};
      for (const d of row.input.directions) {
        const reading = part ? manifest.readings[wordsSha(d)] : kept.get(row.id)?.[d.id];
        if (!reading) throw Error(`Missing saved reading for ${row.id}`);
        readings[d.id] = reading;
      }
      return { row, readings, split };
    });
  return { hash, examples, split };
}

export type Example = ReturnType<typeof loadSplit>["examples"][number];

export function prompt({ row, readings }: Example, round = 0) {
  const question = mergeQuestion(row.input.directions);
  if (!Object.hasOwn(question.criteria, row.expected)) throw Error(`Missing target for ${row.id}`);
  const card = JSON.stringify(row.input.card);
  // Replay the same fence and option order for matching cards across models and twins.
  const seed = sha(`42:${round}:${card}`);
  question.criteria = Object.fromEntries(
    Object.entries(question.criteria).sort(([a], [b]) =>
      sha(seed + a).localeCompare(sha(seed + b)),
    ),
  );
  const facts = mergeState(row.input, readings).facts;
  facts.merge_card = fenced(card, { label: "merge-card", value: seed.slice(0, 16), at: 0 });
  const state = Object.fromEntries(
    Object.entries(facts).filter(([, value]) => value !== null && value !== ""),
  );
  return { question, state };
}

export function render(example: Example) {
  const { question, state } = prompt(example);
  const { id, expected } = example.row;
  return {
    id,
    state,
    instructions: question.instructions,
    criteria: question.criteria,
    ...(example.split === "training" ? { expected } : {}),
  };
}
