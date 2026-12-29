import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { Original, Row, Source } from "../scripts/merge-study/cohorts";
import { datasets, type Manifest, serialize, verifyLabels } from "../scripts/merge-study/datasets";
import { pool } from "../scripts/merge-study/directions";
import { checkPools, vocabularies } from "../scripts/merge-study/vocabulary";

const read = (name: string) => readFileSync(`tests/fixtures/merge/${name}`, "utf8");
const lines = <T>(name: string): T[] =>
  read(name)
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
const original: Original = JSON.parse(read("study-manifest.json"));
const manifest: Manifest = JSON.parse(read("e4b-manifest.json"));
const pools = vocabularies();
const sets = datasets(lines<Source>("e4b-sources.jsonl"), pools, original);

// The E4B comparison reuses whole changes, with a one-fact contrast and two further negatives.
it("keeps all cases together and adds only negatives to varied", () => {
  const owners = new Map(
    original.splits.flatMap((s) => s.pairs.map(({ commit }) => [commit, s.split] as const)),
  );
  const seen = new Set<string>();
  const pairs = new Map(sets.varied.map((row) => [row.id, JSON.stringify(row)]));
  expect(pairs.size).toBe(2400);
  for (const [rows, count, split] of [
    [sets.cautious, 1200, "training"],
    [sets.development, 150, "development"],
    [sets.fresh, 300, "held-out"],
  ] as const) {
    const groups = new Map<string, Row[]>();
    for (const row of rows) groups.set(row.commit, [...(groups.get(row.commit) ?? []), row]);
    expect(groups.size).toBe(count);
    for (const [commit, group] of groups) {
      expect(seen.has(commit)).toBe(false);
      seen.add(commit);
      expect(owners.get(commit)).toBe(split === "held-out" ? undefined : split);
      expect(group.map((r) => r.split)).toEqual([split, split, split, split]);
      expect(group.map((r) => r.expected.startsWith("merge:"))).toEqual([
        true,
        false,
        false,
        false,
      ]);
      const [yes, no] = group;
      if (!yes || !no) throw Error(`Missing contrast ${commit}`);
      expect(changedFacts(yes.input, no.input)).toBe(1);
      if (split === "training") {
        for (const r of group.slice(0, 2)) {
          expect(pairs.get(r.id)).toBe(JSON.stringify(r));
          pairs.delete(r.id);
        }
      }
    }
  }
  expect(pairs.size).toBe(0);
});

function changedFacts(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return 1;
  const fields = new Set([...Object.keys(a), ...Object.keys(b)]);
  let count = 0;
  for (const key of fields) count += changedFacts(Reflect.get(a, key), Reflect.get(b, key));
  return count;
}

// The approved unseen-wording test includes every direction the model sees, not just its answer.
it("uses disjoint directions, with every exception on both sides and no old frozen text", () => {
  const frozen = new Set(
    lines<Row>("study-test.jsonl").flatMap((r) => r.input.directions.map((d) => d.text)),
  );
  expect(frozen.size).toBe(26);
  const previous: Set<string>[] = [];
  for (const [rows, v, n] of [
    [sets.cautious, pools.training, 24],
    [sets.development, pools.development, 10],
    [sets.fresh, pools["held-out"], 20],
  ] as const) {
    const positive = new Set<string>();
    const negative = new Set<string>();
    const all = new Set<string>();
    for (const { input, expected } of rows) {
      for (const d of input.directions) {
        all.add(d.text);
        if (expected === `merge:d:${d.id}`) positive.add(d.text);
        if (expected === `ask:d:${d.id}`) negative.add(d.text);
      }
    }
    for (const key of ["tests", "file", "care", "risk"] as const) {
      expect(new Set(v[key]).size).toBe(n);
      for (const text of v[key]) expect(positive.has(text) && negative.has(text)).toBe(true);
      if (v === pools.training)
        for (const text of pool[key][0]) expect(positive.has(text)).toBe(true);
    }
    const current: Set<string>[] = [];
    for (const text of all) {
      expect(frozen.has(text)).toBe(false);
      const words = new Set(
        text
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter(Boolean),
      );
      for (const other of previous) {
        const shared = [...words].filter((word) => other.has(word)).length;
        if (shared / words.size >= 0.8 || shared / other.size >= 0.8) throw Error(text);
      }
      current.push(words);
    }
    previous.push(...current);
  }
});

// The 80% exclusion includes equality, even when the rest of the wording changes.
it("refuses eight shared words out of ten", () => {
  const changed = structuredClone(pools);
  changed.development.review = [
    pool.review[0][0].replace("Merge", "Allow").replace("offered", "current"),
    ...changed.development.review.slice(1),
  ];
  expect(() => checkPools(changed)).toThrow("Wording overlap");
});

// The precision-first test requires two Opus votes per case, not per base or per change.
it("rebuilds the frozen datasets and rejects a single vote or a dissent on any side", () => {
  verifyLabels(sets.fresh, manifest, pools);
  expect(manifest.model).toBe("claude-opus-5-5");
  expect(manifest.tokens).toBeLessThanOrEqual(75_000_000);
  for (const row of sets.fresh)
    expect(manifest.votes[row.id]).toEqual([row.expected, row.expected]);
  const [yes, no] = sets.fresh;
  if (!yes || !no) throw Error("Missing fresh pair");
  for (const ballot of [[yes.expected], [yes.expected, no.expected], [no.expected, yes.expected]]) {
    const votes = { ...manifest.votes, [yes.id]: ballot };
    expect(() => verifyLabels(sets.fresh, { ...manifest, votes }, pools)).toThrow(
      "two matching votes",
    );
  }
  expect(serialize(sets).hashes).toEqual(manifest.hashes);
});
