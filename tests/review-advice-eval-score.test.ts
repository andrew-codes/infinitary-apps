/**
 * The scores the approved plan and the standing ask name for the advisor's
 * eval: "always show me precision/recall/f1/accuracy as metrics", worked out
 * by hand here from eight questions.
 */
import { expect, it } from "vitest";
import { type CaseLabel, scoreAdvice } from "./review-advice-eval/score";

const asked = (question: string, answered: string) => ({
  question,
  recommended: "fix",
  answered,
  listed: ["fix", "leave", "later"],
});

it("counts a flag as right only where the person answered differently", () => {
  const labels: CaseLabel[] = [
    { id: "c01", card: "a", questions: [asked("q1", "leave"), asked("q2", "leave")] },
    { id: "c02", card: "b", questions: [asked("q1", "fix"), asked("q2", "fix")] },
    { id: "c03", card: "c", questions: [asked("q1", "in my own words"), asked("q2", "fix")] },
    { id: "c04", card: "d", questions: [asked("q1", "later"), asked("q2", "fix")] },
  ];
  const picks = (q1: string, q2: string) => ({
    verdict: "advised",
    questions: [
      { question: "q1", pick: q1 },
      { question: "q2", pick: q2 },
    ],
  });
  const score = scoreAdvice(
    labels,
    new Map([
      // Right and the same option; missed.
      ["c01", picks("leave", "fix")],
      // Right to keep; a wrong flag.
      ["c02", picks("fix", "later")],
      // A new option where the person wrote one in; right to keep.
      ["c03", picks("smaller-fix", "fix")],
      // No verdict: one miss, and one kept by default.
      ["c04", null],
    ]),
  );
  expect(score).toEqual({
    questions: 8,
    truePositive: 2,
    falsePositive: 1,
    falseNegative: 2,
    trueNegative: 3,
    precision: 2 / 3,
    recall: 1 / 2,
    f1: 4 / 7,
    accuracy: 5 / 8,
    samePick: 4 / 8,
    unanswered: 2,
  });
});
