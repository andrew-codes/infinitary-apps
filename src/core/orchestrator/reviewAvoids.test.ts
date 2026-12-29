import { REVIEW_ADVICE_SOURCE } from "@shared/reviewAdvice";
import { describe, expect, it } from "vitest";
import { reviewAvoids } from "./reviewAvoids";

/** The provider each task's newest routing row chose. */
const SERVED: Record<string, string> = { builder: "openai-codex", reviewer: "xai", twin: "xai" };
const router = { servedProvider: (taskId: string) => SERVED[taskId] };
const advice = { kind: "review" as const, kind_source: REVIEW_ADVICE_SOURCE };

// The approved plan for Advise: "Auto prefers a provider other than both the
// reviewer's and the builder's, then one other than the reviewer's."
describe("the providers a review-kind run prefers away from", () => {
  it("avoids the reviewer's provider first and the builder's after it, for advice", () => {
    expect(
      reviewAvoids(router, { shape: { ...advice, basis: "builder" }, parentId: "reviewer" }),
    ).toEqual({ avoidProvider: "xai", avoidAlso: "openai-codex" });
  });

  it("avoids one provider for advice when the reviewer and the builder ran on the same", () => {
    expect(
      reviewAvoids(router, { shape: { ...advice, basis: "twin" }, parentId: "reviewer" }),
    ).toEqual({ avoidProvider: "xai" });
  });

  it("avoids only the builder's provider for an ordinary review", () => {
    expect(
      reviewAvoids(router, { shape: { kind: "review", basis: "builder" }, parentId: "reviewer" }),
    ).toEqual({ avoidProvider: "openai-codex" });
  });
});
