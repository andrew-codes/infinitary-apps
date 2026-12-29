/**
 * INF-16179's goal: "A validation write's reviewer clearance and the captain's approval survive a
 * new commit or scenario revision that leaves the write's request, body and scenario unchanged, so
 * the captain is not asked again." On INF-16040 the captain approved the same two GitHub
 * environment writes four times, because an unrelated commit and then a rewording of another
 * scenario each voided the clearance and the click. This case drives a real CrewSupervisor through
 * the crew harness (tests/helpers/crewHarness.ts): the builder's report, the reviewer's typed
 * review, the captain's click on the builder's card and the forge write gate.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  reviewTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import {
  createEnvironment,
  environmentScopeScenario,
  replayAgentsScenario,
} from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const CLEAR = {
  code: "clear",
  coverage: "complete",
  coverageReason: "Both checks cover the captain's words.",
  verdict: "inconclusive",
  reason: "Proof runs after the code passes.",
} as const;

/**
 * A Careful builder that planned the intake checks and asked for the environment write at the
 * repository's first commit, and its reviewer, which cleared the code and the write there.
 */
async function writeClearedAtFirstCommit(
  repo: ReturnType<typeof gitRepo>,
  ask: (head: string) => ReturnType<typeof createEnvironment> = createEnvironment,
) {
  const builder = fakeCrewmate();
  const reviewer = fakeCrewmate();
  const { supervisor, tasks, repos, workspace, specs } = setup(builder, {
    crewmates: [reviewer],
  });
  const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
  repos.configure(view.id, { delivery: "direct-pr" });
  const { taskId } = await supervisor.intake.commission({
    title: "Fence the intake token",
    intent: intentOf("Create the intake environment and prove it admits only main."),
    repoId: view.id,
    shape: { rigor_ask: "reviewed" },
  });
  await tick();
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", repo.dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
      { encoding: "utf8" },
    ).trim();
  const asked = git("rev-parse", "HEAD");
  vi.mocked(workspace.branchHead).mockResolvedValue(asked);
  const report = specs[0]!.onReport!;
  await report("Recorded the intake checks.", undefined, {
    validation: {
      kind: "plan",
      previousRevision: 0,
      reason: "The shadow needs its environment and its replay.",
      scenarios: [environmentScopeScenario, replayAgentsScenario],
    },
  });
  const request = ask(asked);
  await report("The environment write needs review and your approval.", undefined, {
    validation: { kind: "request", request },
  });
  await reportTurn(builder, taskId, "The environment write waits for review.");
  const { taskId: reviewId } = await supervisor.intake.commission({
    title: "Review",
    intent: intentOf("Review the intake fence and its environment write."),
    shape: { review_of: taskId },
  });
  await tick();
  expect(tasks.get(reviewId)?.delivery?.validationAssignment?.effects).toEqual([request.id]);
  await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "Code and the write are clear.", {
    ...CLEAR,
    effects: [request.id],
  });
  /** The builder's fix, committed while the write waits; the task reads that version next. */
  const commitFix = () => {
    writeFileSync(join(repo.dir, "intake.ts"), "export const environment = 'intake-agents';\n");
    git("add", "-A");
    git("commit", "-q", "-m", "fix: name the intake environment");
    const later = git("rev-parse", "HEAD");
    vi.mocked(workspace.branchHead).mockResolvedValue(later);
    seedDelivery(tasks, taskId, { validationHead: later });
    return later;
  };
  return {
    supervisor,
    tasks,
    specs,
    builder,
    reviewer,
    taskId,
    reviewId,
    request,
    report,
    commitFix,
  };
}

describe("INF-16179: an approved validation write carries across changes that leave it alone", () => {
  it("counts the captain's click after a new commit and another check's rewording, and sends once the code there is cleared", async () => {
    const repo = gitRepo();
    try {
      const {
        supervisor,
        tasks,
        specs,
        builder,
        reviewer,
        taskId,
        reviewId,
        request,
        report,
        commitFix,
      } = await writeClearedAtFirstCommit(repo);
      const cardId = String(
        await specs[0]!.onCard!({
          title: "Create the intake-agents environment?",
          body: "<p>The write creates one environment that repository administrators can see.</p><p>It stays until it is deleted.</p>",
          validationDecision: { request: request.id, action: "approve" },
          actions: [
            { id: "approve", label: "Create it", default: true },
            { id: "hold", label: "Keep it held" },
          ],
        }),
      );
      await reportTurn(builder, taskId, "The environment write waits for your answer.");
      await reportTurn(reviewer, reviewId, "Nothing changed since my verdict.");

      // While the card waits, the builder commits a fix and rewords the replay check.
      const later = commitFix();
      await report("Reworded the replay check.", undefined, {
        validation: {
          kind: "plan",
          previousRevision: 1,
          reason: "The replay's bar is that nothing wrong is sent.",
          scenarios: [
            environmentScopeScenario,
            {
              ...replayAgentsScenario,
              expected: "No applicable case would send a reply its expectation drops.",
            },
          ],
        },
      });
      supervisor.cardActions.act(cardId, "approve");
      const permission = () =>
        tasks
          .get(taskId)
          ?.delivery?.liveValidation?.permissions.find((item) => item.request.id === request.id);
      expect(permission()?.state).toBe("approved");
      expect(supervisor.cards.snapshot().find((card) => card.id === cardId)).toBeUndefined();

      // The same write asked again would only put up a second card.
      await expect(
        report("Asking about the environment again.", undefined, {
          validation: {
            kind: "request",
            request: createEnvironment(later, "effect-env-create-2"),
          },
        }),
      ).rejects.toThrow(`already approved ${request.id}`);

      // The new version's code is unreviewed, so the write waits for its review.
      await expect(
        supervisor.reportIntake.consumeValidationEffect(taskId, request.id, request.forgeWrite),
      ).rejects.toThrow(`code at the current version ${later}`);
      expect(permission()?.state).toBe("approved");
      await supervisor.steer.steerCrewmate(reviewId, "Review the fix at its new version.");
      await tick();
      expect(tasks.get(reviewId)?.delivery?.validationAssignment?.head).toBe(later);
      await reviewTurn(
        { tasks, specs },
        reviewer,
        1,
        reviewId,
        "The fix and the write are clear.",
        {
          ...CLEAR,
          effects: [request.id],
        },
      );
      await supervisor.reportIntake.consumeValidationEffect(taskId, request.id, request.forgeWrite);
      expect(permission()).toMatchObject({ state: "unknown", startHead: later });
    } finally {
      repo.dispose();
    }
  });

  // The review's finding version-bound-sibling-sites: a run at a version the reader already read,
  // with a required check neither observed nor asked as a gap, waits for the builder, except while
  // an effect waits there for the reader to clear it. A write asked at an earlier version waits at
  // the newer one too, and only the reader can clear it there.
  it("hands the reader a held run at a later version while a write asked earlier waits there", async () => {
    const repo = gitRepo();
    try {
      const {
        supervisor,
        tasks,
        specs,
        builder,
        reviewer,
        taskId,
        reviewId,
        request,
        report,
        commitFix,
      } = await writeClearedAtFirstCommit(repo);
      const later = commitFix();
      await supervisor.steer.steerCrewmate(reviewId, "Review the fix at its new version.");
      await tick();
      const assignment = () => tasks.get(reviewId)?.delivery?.validationAssignment;
      expect(assignment()).toMatchObject({ head: later, revision: 0 });
      await reviewTurn(
        { tasks, specs },
        reviewer,
        1,
        reviewId,
        "The fix and the write are clear.",
        {
          ...CLEAR,
          effects: [request.id],
        },
      );
      const untested = (scenario: string) => ({
        scenario,
        result: "untested" as const,
        live: false,
        actual: "Not run: the environment write waits for the captain.",
        evidence: [],
        standIns: [],
        unproven: ["GitHub's environment settings"],
        attempted: ["The unit checks cannot reach GitHub's settings."],
        missingCapability: "The approved environment write",
        reason: "The write waits for the captain's answer.",
      });
      const receipt = await report("Neither check can run before the write.", undefined, {
        validation: {
          kind: "run",
          id: "before-the-write",
          head: later,
          scenarioRevision: 1,
          completion: "complete",
          verdict: "inconclusive",
          reason: "Both checks need the environment.",
          observations: [untested(environmentScopeScenario.id), untested(replayAgentsScenario.id)],
          evidence: [],
        },
      });
      expect(receipt).toContain("Run 1 is held from the proof read");
      // The report goes to the reader when the builder's turn ends.
      await reportTurn(builder, taskId, "Neither check can run before the write.");
      expect(assignment()).toMatchObject({ head: later, revision: 1 });
    } finally {
      repo.dispose();
    }
  });

  // INF-18704: proof-run on INF-17241 was asked as repos/..., cleared twice, then refused at
  // sending, because the gateway sends /repos/... and the gate compared the two spellings.
  it("sends a write asked without its leading slash once cleared and approved", async () => {
    const repo = gitRepo();
    try {
      const { supervisor, tasks, specs, builder, reviewer, taskId, reviewId, request } =
        await writeClearedAtFirstCommit(repo, (head) => {
          const asked = createEnvironment(head);
          return {
            ...asked,
            forgeWrite: {
              ...asked.forgeWrite,
              path: "repos/octo/meter/environments/intake-agents",
            },
          };
        });
      const permission = () =>
        tasks
          .get(taskId)
          ?.delivery?.liveValidation?.permissions.find((item) => item.request.id === request.id);
      const kept = permission()?.request;
      expect(kept?.kind === "effect" && kept.forgeWrite?.path).toBe(
        "/repos/octo/meter/environments/intake-agents",
      );
      const cardId = String(
        await specs[0]!.onCard!({
          title: "Create the intake-agents environment?",
          body: "<p>The write creates one environment that repository administrators can see.</p>",
          validationDecision: { request: request.id, action: "approve" },
          actions: [
            { id: "approve", label: "Create it", default: true },
            { id: "hold", label: "Keep it held" },
          ],
        }),
      );
      await reportTurn(builder, taskId, "The environment write waits for your answer.");
      await reportTurn(reviewer, reviewId, "Nothing changed since my verdict.");
      supervisor.cardActions.act(cardId, "approve");
      expect(permission()?.state).toBe("approved");

      // Another place is still another write.
      const sent = { ...request.forgeWrite, path: "/repos/octo/meter/environments/intake-agents" };
      await expect(
        supervisor.reportIntake.consumeValidationEffect(taskId, request.id, {
          ...sent,
          path: "/repos/octo/meter/environments/other",
        }),
      ).rejects.toThrow("This exact write was not included in the validation request.");
      expect(permission()?.state).toBe("approved");

      // The path the gateway sends, with its leading slash.
      await supervisor.reportIntake.consumeValidationEffect(taskId, request.id, sent);
      expect(permission()?.state).toBe("unknown");
    } finally {
      repo.dispose();
    }
  });
});
