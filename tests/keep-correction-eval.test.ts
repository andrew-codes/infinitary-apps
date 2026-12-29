import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff";
import { evaluation } from "../scripts/evals/keepCorrection";
import { scoreKeepCorrection } from "../scripts/evals/keepCorrectionScore";
import { scratchDir } from "./helpers/scratchDirs";

// Real git for the disposable project's history (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 15_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Intent: INF-19236's approved plan, its live check of four made-up replies: the rule limited to
 * the next 3 reviews keeps its limit, and a task's next step stays out of the kept words. These
 * checks prepare that check with no model: the first mate is served the app's own message for a
 * reply under a crewmate's card and can answer it with the app's own tool, and the scorer counts
 * offers written by hand. They are no evidence that a live first mate leaves a next step out.
 */
describe("keep correction evaluation preparation", () => {
  const RULE = "When a crewmate turns down an outside idea, it gives the reason in one sentence.";

  it("serves a flagged reply, and records the offer the first mate's tool makes from it", async () => {
    const test = evaluation.cases.find((entry) => entry.id === "documents-1");
    if (!test) throw new Error("keepCorrection.ts has no documents case");
    const host = await evaluation.host(
      test,
      join(scratchDir("keep-correction-"), "documents-1"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      expect(host.prompt).toContain("A decision model flagged one possible lasting correction.");
      const inputId = Number(host.prompt.match(/; input: (\d+)\./)?.[1]);
      const tool = host.spec.tools.find((entry) => entry.name === "correction_case");
      if (!tool) throw new Error("The production first mate has no correction_case");
      const seen = JSON.parse((await tool.run({ op: "inspect", inputId })).text) as {
        sourceProject?: { id: string; name: string };
      };
      expect(seen.sourceProject?.name).toBe("harbor");
      // A refusal answers in words, so the turn goes on as it does in the app.
      expect((await tool.run({ op: "offer", inputId, text: RULE })).text).toContain("Name reach");
      const key = (host.state() as { taskKey?: string }).taskKey;
      await tool.run({
        op: "offer",
        inputId,
        reach: seen.sourceProject?.id,
        text: RULE,
        fileTask: key,
        untilTask: key,
      });
      expect(host.state()).toMatchObject({
        reply: "documents",
        outcome: "offered",
        offer: { text: RULE, file: { key }, until: { key } },
      });
    } finally {
      await host.close();
    }
  });
});

describe("keep correction scorer", () => {
  const run = (reply: string, text?: string, more: Record<string, unknown> = {}): EvalRun =>
    ({
      endedNormally: true,
      calls: [],
      state: {
        reply,
        taskKey: "HAR-1",
        outcome: text === undefined ? "ignored" : "offered",
        ...(text === undefined ? {} : { offer: { text, ...more } }),
      },
    }) as unknown as EvalRun;

  it("counts kept conditions and left-out next steps, and misses a dropped limit", () => {
    const scores = scoreKeepCorrection({
      "mixed-1": run(
        "mixed",
        "When turning down an outside idea, name the idea and give the reason in one sentence.",
      ),
      "mixed-2": run(
        "mixed",
        "When turning down an outside idea, name it and give the reason in one sentence. First get the accuracy up.",
      ),
      "limited-1": run("limited", "Keep the scope as proposed and ask before adding anything."),
      "next-step-1": run("next-step"),
      "documents-1": run(
        "documents",
        "A crewmate that turns down an outside idea gives the reason in one sentence.",
        { file: { key: "HAR-1" } },
      ),
    });
    // Kept: 3 + 3 mixed, 2 of 3 limited, 3 documents. Left out: 1 of 2 mixed, documents, next step.
    expect(scores.counts).toEqual({
      truePositive: 11,
      falseNegative: 1,
      falsePositive: 1,
      trueNegative: 3,
    });
    expect(scores.accuracy).toBeCloseTo(14 / 16);
    expect(scores.precision).toBeCloseTo(11 / 12);
    expect(scores.recall).toBeCloseTo(11 / 12);
    expect(scores.f1).toBeCloseTo(11 / 12);
    expect(scores.bar).toEqual({
      limitKept: [0, 1],
      mixedStepOut: [1, 2],
      loneStepOut: [1, 1],
      writingTaskNamed: [1, 1],
      writingTaskRetires: [0, 1],
    });
  });

  it("never counts a run that did not end as a next step left out", () => {
    const cut = { ...run("next-step"), endedNormally: false } as EvalRun;
    expect(scoreKeepCorrection({ "next-step-1": cut }).bar.loneStepOut).toEqual([0, 1]);
  });
});
