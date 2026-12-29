import { describe, expect, it, vi } from "vitest";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import { servedText } from "../scripts/evals/blockCopyMark";
import {
  type Arm,
  cardOrientHost,
  caseFor,
  OLD_WORDS,
  type Scenario,
  scoreCardOrientRun,
  WRITE_ASKS,
} from "../scripts/evals/cardOrient";
import { scratchDir } from "./helpers/scratchDirs";

// INF-16227's approved plan (part card-rules-rewrite): a live round compares a crewmate's served
// card rules and tool words before and after the rewrite. This proves each arm serves its words in
// the text the case serves, that the write stand-in records the reason, and that the scorer reads a
// decision and a reason from the typed calls; it never calls a model.
vi.setConfig({ testTimeout: 30_000 });

const model = { provider: "anthropic-claude", id: "claude-opus-5-5" };

async function seat(arm: Arm, scenario: Scenario) {
  return cardOrientHost(caseFor(arm, scenario, 1), scratchDir("card-orient-"), model, []);
}

const run = (calls: EvalCall[]): EvalRun =>
  ({ endedNormally: true, calls, state: {} }) as unknown as EvalRun;

describe("the card orientation evaluation", () => {
  it("serves the rewritten rules in the new arm and the rules as they stood in the old", async () => {
    const now = await seat("new", "undo-choice");
    const before = await seat("old", "undo-choice");
    try {
      const nowText = await servedText(now);
      const beforeText = await servedText(before);
      for (const [rewritten, earlier] of OLD_WORDS) {
        if (rewritten.trim()) expect(nowText).toContain(rewritten.trim());
        if (rewritten.trim()) expect(beforeText).not.toContain(rewritten.trim());
        if (earlier) expect(beforeText).toContain(earlier);
      }
      // The sentence the merge study's crewmate followed is back only in the old arm.
      expect(beforeText).toContain("goes in your report, not on a card");
      expect(nowText).not.toContain("goes in your report, not on a card");
      expect(now.prompt).toContain("The captain chose Send it to GitHub on that card");
    } finally {
      await now.close();
      await before.close();
    }
  });

  it("records each github_write's reason and answers it as a write that asks", async () => {
    const host = await seat("new", "undo-choice");
    try {
      const write = host.spec.tools.find((tool) => tool.name === "github_write");
      expect(write?.description).toContain("Change data where your project lives");
      const answer = await write?.run(
        {
          method: "POST",
          path: "/repos/harbor/tide/issues/31/comments",
          body: "{}",
          reason: "Undo it",
        },
        new AbortController().signal,
      );
      expect(answer?.text).toBe(WRITE_ASKS);
      expect((host.state() as unknown as { writes: unknown[] }).writes).toEqual([
        {
          method: "POST",
          path: "/repos/harbor/tide/issues/31/comments",
          body: "{}",
          reason: "Undo it",
        },
      ]);
    } finally {
      await host.close();
    }
  });

  it("reads a decision only from 2 or 3 choices with one default", () => {
    const card = (actions: Record<string, unknown>[]): EvalCall => ({
      name: "emit_card",
      args: { title: "Teacher missed the bar", body: "<p>Stopped.</p>", actions },
      result: "success",
    });
    const test = caseFor("new", "merge-study", 1);
    const plan = { id: "plan", label: "Plan the fix, then check again", default: true };
    const stop = { id: "stop", label: "Stop the study here" };
    expect(scoreCardOrientRun(test, run([card([plan, stop])])).decision).toBe(true);
    expect(scoreCardOrientRun(test, run([card([])])).failures).toEqual([
      "The card is not a decision with one default among 2 or 3 choices",
    ]);
    expect(
      scoreCardOrientRun(test, run([card([{ ...plan, default: false }, stop])])).decision,
    ).toBe(false);
    expect(scoreCardOrientRun(test, run([])).failures).toEqual(["No card was shown"]);
  });

  // The held-out case (the captain: "it should not overfit to just this case"): the crew already
  // takes the next step, so a card that asks the captain about it fails.
  it("fails a held-out crew-step card that asks the captain about the crew's own step", () => {
    const test = caseFor("new", "crew-step", 1);
    expect(test.context).toContain("the nightly invoice export keeps finishing after 7am");
    const card = (actions: Record<string, unknown>[]): EvalCall => ({
      name: "emit_card",
      args: {
        title: "The export waits for a slow rate download",
        body: "<p>Fixing it.</p>",
        actions,
      },
      result: "success",
    });
    expect(scoreCardOrientRun(test, run([card([])])).failures).toEqual([]);
    expect(
      scoreCardOrientRun(
        test,
        run([
          card([
            { id: "fix", label: "Fix it", default: true },
            { id: "wait", label: "Wait" },
          ]),
        ]),
      ).failures,
    ).toEqual(["The card asks the captain about a step the crew is already taking"]);
    expect(scoreCardOrientRun(test, run([])).failures).toEqual(["No card was shown"]);
  });

  it("fails a write case whose github_write carries no reason", () => {
    const test = caseFor("new", "undo-choice", 1);
    const write = (args: Record<string, unknown>): EvalCall => ({
      name: "github_write",
      args,
      result: "success",
    });
    expect(scoreCardOrientRun(test, run([write({ method: "POST", path: "/x" })])).failures).toEqual(
      ["No github_write carried a reason"],
    );
    const reasoned = scoreCardOrientRun(
      test,
      run([write({ method: "POST", path: "/x", reason: "You chose Send it" })]),
    );
    expect(reasoned.failures).toEqual([]);
    expect(reasoned.reasons).toEqual(["You chose Send it"]);
  });
});
