import {
  READING_QUESTION_VERSION,
  type MergeChoice,
} from "@core/decisions/mergeQuestion";
import { wordsSha } from "@core/decisions/mergeReadings";
import { model, sha, splits, targets, type Split, voted } from "./cases";
import { freshTarget, group, through, type Original, type Row, type Source } from "./cohorts";
import { snapshot } from "./history";
import { exceptionTexts, type Pools } from "./vocabulary";

export const cap = 75_000_000;
export type Ballot = (MergeChoice | null)[];
export type Manifest = {
  snapshot: string;
  through: string;
  model: string;
  merge: string;
  reading: string;
  tokens: number;
  readings: Record<string, string>;
  votes: Record<string, Ballot>;
  hashes: Record<string, string>;
};

export function agrees(row: Row, votes?: Ballot) {
  return votes?.length === 2 && votes.every((v) => v === row.expected);
}

export function verifyLabels(rows: Row[], manifest: Manifest, pools: Pools) {
  if (
    manifest.snapshot !== snapshot ||
    manifest.through !== through ||
    manifest.model !== model ||
    manifest.merge !== voted.merge ||
    manifest.reading !== voted.reading ||
    manifest.reading !== READING_QUESTION_VERSION ||
    !Number.isSafeInteger(manifest.tokens) ||
    manifest.tokens <= 0 ||
    manifest.tokens > cap
  )
    throw Error("Unrecognized study or input budget");
  if (
    Object.keys(manifest.votes).length !== freshTarget * 4 ||
    rows.some((row) => !agrees(row, manifest.votes[row.id]))
  )
    throw Error("Every fresh case requires two matching votes");
  verifyReadings(manifest.readings, pools);
}

export function verifyReadings(readings: Manifest["readings"], pools: Pools) {
  for (const vocabulary of Object.values(pools)) {
    for (const text of Object.values(vocabulary).flat()) {
      const expected = vocabulary.risk.includes(text) ? "merge-all-low" : "none";
      if (readings[wordsSha({ text })] !== expected)
        throw Error(`Unexpected radar reading: ${text}`);
    }
  }
}

export function datasets(sources: Source[], pools: Pools, original: Original) {
  const known = new Map(
    original.splits.flatMap((s) =>
      s.pairs.map(({ commit, flip }) => [commit, { split: s.split, flip }] as const),
    ),
  );
  const commits = new Set<string>();
  const ids = new Set<string>();
  const sets: Record<"varied" | "cautious" | "development" | "fresh", Row[]> = {
    varied: [],
    cautious: [],
    development: [],
    fresh: [],
  };
  const size: Record<Split, number> = { ...targets, "held-out": freshTarget };
  for (const split of splits) {
    const vocabulary = pools[split];
    const allowed = new Set(Object.values(vocabulary).flat());
    const missing = new Set(exceptionTexts(vocabulary));
    const selected = sources.filter((s) => s.split === split);
    if (selected.length !== size[split]) throw Error(`Incomplete ${split}`);
    for (const source of selected) {
      const { commit } = source.change;
      if (commits.has(commit)) throw Error(`Reused change ${commit}`);
      commits.add(commit);
      const old = known.get(commit);
      if (split === "held-out" ? old : old?.split !== split || old.flip !== source.flip)
        throw Error(`Changed partition ${commit}`);
      const rows = group(source, vocabulary);
      for (const [i, row] of rows.entries()) {
        if (ids.has(row.id) || row.input.directions.some((d) => !allowed.has(d.text)))
          throw Error(`Repeated id or foreign wording in ${commit}`);
        ids.add(row.id);
        if (i === 0) {
          const permission = row.input.directions.find((d) => row.expected === `merge:d:${d.id}`);
          if (!permission) throw Error(`No merge permission in ${commit}`);
          missing.delete(permission.text);
        } else if (row.expected.startsWith("merge:")) throw Error(`Extra merge in ${commit}`);
      }
      if (split === "training") {
        sets.varied.push(...rows.slice(0, 2));
        sets.cautious.push(...rows);
      } else if (split === "development") sets.development.push(...rows);
      else sets.fresh.push(...rows);
    }
    if (missing.size) throw Error(`No positive examples for ${[...missing].join(" / ")}`);
  }
  if (commits.size !== sources.length) throw Error("Unexpected partition");
  return sets;
}

export function serialize(sets: ReturnType<typeof datasets>) {
  const files = new Map<string, string>();
  const hashes: Record<string, string> = {};
  for (const [name, rows] of Object.entries(sets)) {
    const data = rows
      .toSorted((a, b) => a.id.localeCompare(b.id))
      .map((r) => JSON.stringify(r) + "\n")
      .join("");
    hashes[name] = sha(data);
    files.set(`e4b-${name}.jsonl`, data);
  }
  return { files, hashes };
}
