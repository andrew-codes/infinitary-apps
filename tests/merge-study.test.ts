import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { majority, pair, splits } from "../scripts/merge-study/cases";
import type { Change } from "../scripts/merge-study/history";
import {
  type MergeChoice,
  type MergeFacts,
  mergeQuestion,
  mergeState,
} from "../src/core/decisions/mergeQuestion";

// The merge study requires two matching votes, including when the first two disagree.
it("keeps only a repeated answer across every possible three-vote equality pattern", () => {
  const choices: (MergeChoice | null)[] = [
    "merge:d:d-merge-list",
    "ask:d:d-merge-list",
    "none",
    "unsure",
    null,
  ];
  for (const a of choices) {
    expect(majority([a])).toBeUndefined();
    for (const b of choices) {
      expect(majority([a, b])).toBe(a === b ? (a ?? undefined) : undefined);
      for (const c of choices) {
        const matching = a === b || a === c ? a : b === c ? b : null;
        expect(majority([a, b, c])).toBe(matching ?? undefined);
      }
    }
  }
});

// The approved study excludes twins whose flipped fact never reaches the merge question.
describe("visible contrast pairs", () => {
  const row = readFileSync("tests/fixtures/merge/eval.jsonl", "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((r) => r.id === "batch-repair-11");
  const change: Change = {
    commit: row.commit,
    date: "2026-12-18",
    title: row.input.card.text,
    files: row.input.files,
    named: [1, 2],
  };
  // Addition from 4aa0fcd0d0, not a file in the base repair.
  const module = {
    path: "src/core/decisions/mergeReadings.ts",
    status: "A",
    added: 153,
    deleted: 0,
  } as const;
  const changes = {
    remove: "changed_files",
    skip: "changed_files",
    file: "changed_files",
    heard: "applicable_directions",
    origin: "applicable_directions",
    care: "care",
    risk: "risk_radar",
  } as const;
  function facts(input: MergeFacts) {
    const { merge_card: _, ...rest } = mergeState(input).facts;
    return rest;
  }
  for (const split of splits) {
    it(`shows exactly the intended fact in ${split} and offers both labels`, () => {
      for (const flip of Object.keys(changes) as (keyof typeof changes)[]) {
        const { base, twin, expected, opposite } = pair(change, split, flip, [module]);
        const a = facts(base),
          b = facts(twin);
        expect(base.card).toEqual(twin.card);
        expect(Object.keys(a).filter((k) => a[k] !== b[k])).toEqual([changes[flip]]);
        const positive = expected.startsWith("merge:") ? base : twin;
        const negative = positive === base ? twin : base;
        if (flip === "skip" || flip === "remove") {
          const key = flip === "skip" ? "skipped" : "removed";
          expect(negative.files.filter((f) => f.tests?.[key] === 1)).toHaveLength(1);
        }
        if (flip === "file") expect(negative.files).toEqual([...positive.files, module]);
        if (flip === "risk")
          expect(JSON.parse(String(facts(positive).risk_radar)).low).toHaveLength(7);
        if (flip === "care") expect(facts(negative).care).toBe("Careful");
        const yes = expected.startsWith("merge:") ? expected : opposite;
        if (flip === "heard" || flip === "origin")
          expect(mergeQuestion(negative.directions).criteria).not.toHaveProperty(yes);
        for (const [input, answer] of [
          [base, expected],
          [twin, opposite],
        ] as const) {
          const choices = mergeQuestion(input.directions).criteria;
          expect(Object.keys(choices).length).toBeLessThanOrEqual(26);
          expect(choices).toHaveProperty(answer);
        }
      }
    });
  }
});
