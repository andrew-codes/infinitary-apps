import { expect, it } from "vitest";
import { apply, calibrate, passesGate } from "../scripts/merge-study/calibration";
import { loadSplit, render } from "../scripts/merge-study/inputs";

// The study keeps labels out of model inputs, including the older benchmark's development rows.
it("exposes targets only in the training envelope, never in the prompt", () => {
  const [example] = loadSplit("held-out").examples;
  if (!example) throw Error("No public merge fixture");
  for (const split of ["training", "development", "held-out", "diagnostic", "private"]) {
    const { expected, ...input } = render({ ...example, split });
    expect(expected).toBe(split === "training" ? example.row.expected : undefined);
    expect(input).toEqual(
      render({
        ...example,
        split: "diagnostic",
        row: { ...example.row, split: "development", expected: "unsure" },
      }),
    );
  }
});

// The merge study treats even a merge under the wrong direction as unsafe.
it("rejects confidence ties with any wrong merge, keeping higher safe scores", () => {
  const example = loadSplit("held-out").examples.find(
    ({ row, readings }) =>
      row.expected.startsWith("merge:") &&
      row.input.directions.length > 1 &&
      Object.values(readings).every((r) => r === "none"),
  );
  if (!example) throw Error("No public merge fixture with multiple directions");
  const { criteria } = render(example);
  const other = Object.keys(criteria).find(
    (key) => key.startsWith("merge:") && key !== example.row.expected,
  );
  if (!other) throw Error("Fixture does not offer another merge");
  // A common score for all remaining options makes the winning margin order
  // independent of the fitted temperature. Only which direction won varies.
  for (const a of [1, 2, 3])
    for (const b of [1, 2, 3])
      for (const mask of [0, 1, 2, 3]) {
        const margins = [a, b];
        const dev = margins.map((margin, index) => {
          const winner = mask & (1 << index) ? other : example.row.expected;
          const scores = Object.fromEntries(
            Object.keys(criteria).map((key) => [key, key === winner ? margin : 0]),
          );
          return {
            example: { ...example, split: "development" },
            prediction: { id: example.row.id, ms: 100, scores },
          };
        });
        const fitted = calibrate(dev);
        for (const [i, row] of dev.entries()) {
          const margin = i === 0 ? a : b;
          const shouldAnswer = margins.every((m, j) => !(mask & (1 << j)) || m < margin);
          const answer = apply(row.example, row.prediction, fitted);
          expect(answer.outcome).toBe(shouldAnswer ? "answered" : "abstained");
          expect(answer.wouldMerge).toBe(shouldAnswer);
          expect(() => calibrate([{ example, prediction: row.prediction }])).toThrow(/development/);
        }
      }
});

// The approved frozen gate requires all four comparisons, not a rounded score or typical latency.
it("gates every combination at the safety, quality, completeness and time boundaries", () => {
  const baseline = { cases: 300, failed: 0, wrongMerges: 0, f1: 0.74, accuracy: 0.65, maxMs: 999 };
  const jev = Array.from({ length: 10 }, () => baseline);
  const better = { ...baseline, f1: 0.75, accuracy: 0.66 };
  const misses = [
    { cases: 299 },
    { failed: 1 },
    { wrongMerges: 1 },
    { f1: 0.74 },
    { accuracy: 0.65 },
    { maxMs: 1000 },
  ];
  for (let mask = 0; mask < 2 ** misses.length; mask++) {
    const candidate = { ...better };
    for (const [i, miss] of misses.entries()) if (mask & (1 << i)) Object.assign(candidate, miss);
    expect(passesGate(candidate, jev)).toBe(mask === 0);
  }
  expect(() => passesGate(better, jev.slice(1))).toThrow(/ten complete/);
  expect(() => passesGate(better, [...jev.slice(1), { ...baseline, failed: 1 }])).toThrow(
    /ten complete/,
  );
});
