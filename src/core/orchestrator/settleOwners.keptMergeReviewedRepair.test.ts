/**
 * A Careful task's repair declared unknown under the captain's kept merge
 * approval, settled by the review the repaired version owes anyway
 * (docs/delivery-rigor.md, "An undecided repair"): no separate assessment
 * starts while that review can answer, the review's brief asks for the
 * impact, its report's first line decides the repair, and the separate
 * assessment still decides one the review leaves unanswered.
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts); the kept merge fixture
 * (tests/helpers/crewHarnessGit.ts) is a real project folder.
 */

import { REPAIR_ASSESSMENT_SOURCE } from "@shared/checkRepair";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewTimersEachTest,
  intentOf,
  reviewTurn,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  APPROVED,
  editPolicies,
  kept,
  NEW_BASE,
  repair,
  repairTurn,
} from "../../../tests/helpers/crewHarnessGit";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { ASSESSMENT_BOUND_MS } from "./mergeAuthorization";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

/** What the review's brief says when it also settles a repair (intentBrief's repairImpactSection). */
const SETTLES =
  "This version is also a repair of an approved change, so your review settles its impact";

/** The repaired version, a full commit id: a typed review names its head that way. */
const REPAIRED = "4e2b9c1d7a6f5e3b2c1d0e9f8a7b6c5d4e3f2a1b";

/** A Careful task whose crewmate repaired the approved version and declared the impact unknown. */
async function undecided() {
  const h = await kept();
  editPolicies(h, { rigor: "reviewed" });
  vi.mocked(h.workspace.branchHead).mockResolvedValue(REPAIRED);
  await repairTurn(h, async () => {
    h.forge.headSha = REPAIRED;
    const { conflictRepair } = repair("unknown");
    if (!conflictRepair) throw new Error("the fixture declares a conflict repair");
    await h.declare({ conflictRepair: { ...conflictRepair, toHead: REPAIRED } });
  });
  await vi.waitFor(() => expect(h.authorization()?.waiting).toMatchObject({ on: "evidence" }));
  await tick();
  return h;
}

/** The separate repair assessments filed under the builder. */
const assessments = (h: Awaited<ReturnType<typeof undecided>>) =>
  h.tasks.graph
    .children(h.taskId)
    .filter((child) => child.shape?.kind_source === REPAIR_ASSESSMENT_SOURCE);

async function reviewed(h: Awaited<ReturnType<typeof undecided>>) {
  const { taskId: reviewId } = await h.supervisor.intake.commission({
    title: "Review",
    intent: intentOf("Ship the meter fix"),
    shape: { review_of: h.taskId },
  });
  await vi.waitFor(() => expect(h.reviewer.promptCalls).toHaveLength(1));
  return reviewId;
}

describe("a Careful repair declared unknown, settled by its review (INF-8988 part 2)", () => {
  // The captain's approved plan, part 2: "When a version whose repair was
  // declared unknown also owes a Careful re-review, that review's report
  // states the impact line and no separate repair assessment starts."
  it("starts no separate assessment, asks the review for the impact, and merges once its report reads none", async () => {
    const h = await undecided();
    expect(h.authorization()?.undecided?.assessment).toBeUndefined();
    expect(assessments(h)).toEqual([]);

    const reviewId = await reviewed(h);
    const brief = h.reviewer.promptCalls[0] ?? "";
    expect(brief).toContain(SETTLES);
    for (const head of [APPROVED, REPAIRED, NEW_BASE]) expect(brief).toContain(head);
    expect(h.authorization()?.undecided?.assessment).toMatchObject({
      taskId: reviewId,
      review: true,
    });
    expect(assessments(h)).toEqual([]);

    seedDelivery(h.tasks, h.taskId, { liveValidation: noSurfaceProof(REPAIRED, reviewId) });
    const words = "impact: none\nThe repair replays the approved commit on the newer base.";
    await reviewTurn(h, h.reviewer, 1, reviewId, words, { code: "clear" });
    await vi.waitFor(() =>
      expect(h.authorization()?.lineage[0]?.assessment).toMatchObject({ verdict: "none" }),
    );
    // The passed review hands the version back to its crewmate; the kept merge runs once that turn ends.
    h.crewmate.finishPrompt();
    await tick();
    vi.setSystemTime((h.authorization()?.retryAt ?? Date.now()) + 1);
    await h.supervisor.settling.kept.runMergeAuthorization(h.taskId);
    await vi.waitFor(() => expect(h.forge.merges).toEqual([REPAIRED]));
    expect(h.authorization()).toMatchObject({
      status: "consumed",
      lineage: [
        {
          fromHead: APPROVED,
          toHead: REPAIRED,
          impact: "none",
          assessment: { taskId: reviewId, review: true, verdict: "none" },
        },
      ],
    });
    // The review was the only reader: no assessment ever started.
    expect(assessments(h)).toEqual([]);
    await h.supervisor.disposeAll();
  });

  // The fallback the plan keeps: "The assessment stays for versions with no
  // review owed", and the merge never waits on a review that cannot answer.
  it("starts the separate assessment once the review reports with no impact line", async () => {
    const h = await undecided();
    const reviewId = await reviewed(h);
    const words = "The code reads well; no findings.";
    await reviewTurn(h, h.reviewer, 1, reviewId, words, { code: "clear" });
    await vi.waitFor(() =>
      expect(h.authorization()?.undecided?.assessment?.taskId).not.toBe(reviewId),
    );
    const assessment = h.authorization()?.undecided?.assessment;
    expect(assessment?.review).toBeUndefined();
    await vi.waitFor(() =>
      expect(h.tasks.get(assessment?.taskId ?? "")).toMatchObject({
        parentId: h.taskId,
        status: "active",
        shape: { kind_source: REPAIR_ASSESSMENT_SOURCE },
      }),
    );
    expect(h.forge.merges).toEqual([]);
    await h.supervisor.disposeAll();
  });

  // Issue #2004's accepted fix: "receipt and sort must agree in every case". The
  // approval reads an assessment's or a review's report, and the first mate's sort never does.
  it("tells a reviewer and an assessor that wait on the captain their report goes to the work they check", async () => {
    const h = await undecided();
    const reviewId = await reviewed(h);
    const wait = { reason: "read the review" };
    const told = await h.specs[1]?.onReport?.("The code reads well; no findings.", undefined, {
      wait,
    });
    expect(told).toContain("your report goes to the work it checks");
    await reviewTurn(h, h.reviewer, 1, reviewId, "The code reads well; no findings.", {
      code: "clear",
    });
    await vi.waitFor(() => expect(assessments(h)).toHaveLength(1));
    const assessor = assessments(h)[0]!.id;
    const spec = () => h.specs.find((entry) => entry.taskId === assessor);
    await vi.waitFor(() => expect(spec()).toBeDefined());
    expect(await spec()?.onReport?.("impact: none", undefined, { wait })).toContain(
      "your report goes to the work it checks",
    );
    expect(h.sorts.filter((sort) => [reviewId, assessor].includes(sort.taskId))).toEqual([]);
    await h.supervisor.disposeAll();
  });

  // The ordering rule's ends (repairSettling.bounded.test.ts) through the real
  // supervisor: a claimed review that stops answering hands the repair on.
  it("starts the separate assessment once the claimed review closes without reporting", async () => {
    const h = await undecided();
    const reviewId = await reviewed(h);
    h.tasks.close(reviewId, { status: "dropped", reason: "superseded", actor: "host" });
    await h.supervisor.settling.kept.runMergeAuthorization(h.taskId);
    await vi.waitFor(() => expect(assessments(h)).toHaveLength(1));
    expect(h.authorization()?.undecided?.assessment).toEqual({
      taskId: assessments(h)[0]?.id,
      at: expect.any(Number),
    });
    expect(h.forge.merges).toEqual([]);
    await h.supervisor.disposeAll();
  });

  it("starts the separate assessment once the claimed review runs past its bound", async () => {
    const h = await undecided();
    const reviewId = await reviewed(h);
    vi.setSystemTime(Date.now() + ASSESSMENT_BOUND_MS + 1);
    await h.supervisor.settling.kept.runMergeAuthorization(h.taskId);
    await vi.waitFor(() => expect(assessments(h)).toHaveLength(1));
    expect(h.authorization()?.undecided?.assessment?.taskId).not.toBe(reviewId);
    expect(h.authorization()?.undecided?.assessment?.review).toBeUndefined();
    expect(h.forge.merges).toEqual([]);
    await h.supervisor.disposeAll();
  });

  it("starts the separate assessment once no review answered within the bound", async () => {
    const h = await undecided();
    await h.supervisor.settling.kept.runMergeAuthorization(h.taskId);
    await tick();
    expect(assessments(h)).toEqual([]);
    vi.setSystemTime(Date.now() + ASSESSMENT_BOUND_MS + 1);
    await h.supervisor.settling.kept.runMergeAuthorization(h.taskId);
    await vi.waitFor(() => expect(h.reviewer.promptCalls).toHaveLength(1));
    const [assessment] = assessments(h);
    expect(h.authorization()?.undecided?.assessment).toEqual({
      taskId: assessment?.id,
      at: expect.any(Number),
    });
    expect(h.reviewer.promptCalls[0]).not.toContain(SETTLES);
    expect(h.forge.merges).toEqual([]);
    await h.supervisor.disposeAll();
  });
});
