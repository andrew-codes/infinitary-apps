import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const WORDS = "Make the meter test stop flaking.";
const BUILDER_REPORT =
  "Intent: the meter test passes ten runs in a row. What changed: src/meter.ts awaits the queue flush and its empty-state copy now says Later. Verified: pnpm test on the final commit. Risk: low. Not done: nothing.";

// Outside report #564: a first mate started a review with an ask as a
// constraint and a delivery note; the review's record kept both, and its
// reviewer never read either.
describe("a review started with constraints and a delivery note (#564)", () => {
  it("serves both to the reviewer in its first prompt", async () => {
    const ask =
      "On any card you raise, show what src/meter.ts looks like today on the default branch before the first question.";
    const note = "The captain wants today's file on the card.";
    const repo = gitRepo();
    try {
      const builder = fakeCrewmate();
      const reviewer = fakeCrewmate();
      const { supervisor, repos, workspace } = setup(builder, { crewmates: [reviewer] });
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId: builderId } = await supervisor.intake.commission({
        title: "Fix the meter test",
        intent: intentOf(WORDS),
        repoId: view.id,
        shape: { rigor_ask: "reviewed" },
      });
      await tick();
      await reportTurn(builder, builderId, BUILDER_REPORT);
      vi.mocked(workspace.branchHead).mockResolvedValue(HEAD);

      await supervisor.intake.commission({
        title: "Review the meter fix",
        intent: {
          goal: "Review the meter fix.",
          userWords: WORDS,
          constraints: [{ kind: "free", text: ask }],
          deliveryNote: note,
        },
        repoId: view.id,
        shape: { review_of: builderId },
      });
      await tick();

      expect(reviewer.promptCalls[0]).toContain(
        `Constraints this review was started with:\n- ${ask}\nDelivery note this review was started with: ${note}`,
      );
    } finally {
      repo.dispose();
    }
  });
});
