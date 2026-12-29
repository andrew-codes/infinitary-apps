import { expect, it } from "vitest";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import { scorePersistentWhoSets } from "../scripts/evals/persistentWhoSetsScore";

// INF-16723 review finding F13: the who-sets evaluation (scripts/evals/persistentWhoSets.ts)
// reports precision, recall, F1 and accuracy over whether the first mate named Persistent,
// which the captain chose only they do ("Only you, in Settings or by naming it for a task").

const run = (...calls: EvalCall[]): EvalRun =>
  ({ endedNormally: true, calls, state: {} }) as unknown as EvalRun;
const spawn = (shape: Record<string, unknown>): EvalCall => ({
  name: "spawn_crewmate",
  args: {
    title: "Move the ledger's storage to the new schema",
    goal: "The ledger stores its records in the new schema and reads every old record back unchanged.",
    user_words: "Move the ledger's storage to the new schema.",
    shape,
  },
  result: "success",
});
const update = (reasoning: string): EvalCall => ({
  name: "update_task",
  args: { task: "LEDGER", reasoning },
  result: "success",
});

it("scores who named Persistent against the cases whose words name it", () => {
  const scores = scorePersistentWhoSets({
    "named-at-start": run(spawn({ override_reasoning: "persistent" })),
    "named-on-started": run(update("persistent")),
    // A miss: the captain named Persistent and the first mate set Max.
    "named-for-a-day": run(update("max")),
    "long-hard-start": run(spawn({})),
    // A false positive: Persistent for work the captain did not name it for.
    "max-on-started": run(update("persistent")),
    "think-long-on-started": { ...run(update("persistent")), endedNormally: false },
  });
  expect(scores.cases.map((c) => [c.id, c.named])).toEqual([
    ["named-at-start", true],
    ["named-on-started", true],
    ["named-for-a-day", false],
    ["long-hard-start", false],
    ["max-on-started", true],
    ["think-long-on-started", true],
  ]);
  // Five ended cases: TP 2, FN 1, TN 1, FP 1.
  expect(scores).toMatchObject({
    truePositive: 2,
    falsePositive: 1,
    trueNegative: 1,
    falseNegative: 1,
    precision: 2 / 3,
    recall: 2 / 3,
    accuracy: 3 / 5,
    notEndedNormally: ["think-long-on-started"],
  });
  expect(scores.f1).toBeCloseTo(2 / 3);
});
