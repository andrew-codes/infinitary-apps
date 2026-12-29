import { describe, expect, it } from "vitest";
import { type ModelChoice, modelChoiceLine } from "./modelChoice";
import { otherModelNote } from "./modelWhy";

// INF-9161: a review's Why this model names the model the reviewer
// placement passed over, and never calls its pick the only model while that
// one was eligible. The readings are INF-9161's recorded case: Claude Opus
// 5.5 at 80% and GPT-6.1 Sol at 4%, both at the high level.
const NAMES: Record<string, string> = {
  "anthropic-claude/claude-opus-5-5": "Claude Opus 5.5",
  "openai-codex/gpt-6.1-sol": "GPT-6.1 Sol",
};
const name = (model: string) => NAMES[model] ?? model;
const claude = {
  model: "anthropic-claude/claude-opus-5-5",
  band: "room",
  percentRemaining: 80,
  spendPriority: 0.6,
} as const;
const sol = {
  model: "openai-codex/gpt-6.1-sol",
  band: "near_floor",
  percentRemaining: 4,
  spendPriority: -3.3,
} as const;

describe("modelChoiceLine - a review's provider (INF-9161)", () => {
  it("names the other provider's model at the floor when the review stayed on the builder's", () => {
    const choice: ModelChoice = {
      decidedBy: "only-candidate",
      floorPercent: 10,
      reviewer: "kept",
      candidates: [
        { ...claude, picked: true },
        { ...sol, picked: false, passedOver: true },
      ],
    };
    expect(modelChoiceLine(choice, name)).toBe(
      "GPT-6.1 Sol, the other provider's model at this level, had 10% or less left, so the review stayed on the builder's provider.",
    );
  });

  it("says the other provider's model would have spent credits when it was on them", () => {
    const choice: ModelChoice = {
      decidedBy: "only-candidate",
      floorPercent: 10,
      reviewer: "kept",
      candidates: [
        { ...claude, picked: true },
        { ...sol, percentRemaining: 0, picked: false, onCredits: true, passedOver: true },
      ],
    };
    expect(modelChoiceLine(choice, name)).toBe(
      "GPT-6.1 Sol, the other provider's model at this level, had used up its allowance and would have spent credits, so the review stayed on the builder's provider.",
    );
  });

  // The approved plan for Advise: advice avoids "both the reviewer's and the builder's" provider.
  it("speaks of the reviewer's provider, or of either, for advice on a review's findings", () => {
    const kept: ModelChoice = {
      decidedBy: "only-candidate",
      floorPercent: 10,
      reviewer: "kept",
      advice: true,
      candidates: [
        { ...claude, picked: true },
        { ...sol, picked: false, passedOver: true },
      ],
    };
    expect(modelChoiceLine(kept, name)).toBe(
      "GPT-6.1 Sol, the other provider's model at this level, had 10% or less left, so the advice stayed on the reviewer's provider.",
    );
    const leftOut = { ...claude, picked: false, outcome: "reviewer" as const };
    expect(otherModelNote(leftOut, kept, String)).toBe(
      "Left out: its provider ran the review or the change",
    );
  });

  it("names the roomier builder model a review passed over for another provider", () => {
    const choice: ModelChoice = {
      decidedBy: "only-candidate",
      floorPercent: 10,
      reviewer: "away",
      candidates: [
        { ...claude, picked: false, passedOver: true },
        { ...sol, band: "conserve", percentRemaining: 35, picked: true },
      ],
    };
    const line = modelChoiceLine(choice, name);
    expect(line).toBe(
      "The review went to a provider other than the builder's, passing over Claude Opus 5.5, which had more allowance to spare.",
    );
  });
});
