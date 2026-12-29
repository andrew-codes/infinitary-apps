/**
 * A Careful change the captain approved for merge, repaired and declared
 * through check_change conflictRepair in a project whose check files name
 * no-mistakes' record, as this project's own Careful review check does
 * (INF-11451 finding F5): the declaration holds the repair for a
 * current-version attestation only when a check asked the change's story
 * for the record, so the captain's choice that approved repairs skip
 * routine review (INF-10745) holds there.
 * Each case drives a real CrewSupervisor and its CheckChangeTool through
 * the crew harness (tests/helpers/crewHarness.ts); the kept merge fixture
 * (tests/helpers/crewHarnessGit.ts) is a real project folder.
 */

import { EMPTY_BATCH_RECORD } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { run } from "../../../tests/helpers/combineHost";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import {
  APPROVED,
  editPolicies,
  kept,
  NEW_BASE,
  REPAIRED,
  repair,
  repairTurn,
} from "../../../tests/helpers/crewHarnessGit";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { ForgeChange } from "../forge";
import { seedTask } from "../tasks/seedTask";
import {
  currentCarefulApproval,
  recordCarefulApproval,
  routineRepairReviewDeferred,
} from "./carefulRepair";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

/** The refusal line the declaration serves when it holds the repair for attestation. */
const ATTESTATION = "current-version Careful attestation requires review and accepted proof";

/** The captain's kept approval of a reviewed, proven Careful version, then its repair declared. */
async function declared(
  story: "names the record" | "asked for the record",
  /** Where the repair sits: the default branch's newest commit, a version of a batch that has ended, or another task's repaired version its approval covers. */
  sits: "the default branch" | "an ended batch" | "another task's version" = "the default branch",
) {
  const h = await kept();
  editPolicies(h, { rigor: "reviewed" });
  seedDelivery(h.tasks, h.taskId, {
    prBase: "main",
    reviewSha: APPROVED,
    reviewVerdict: "pass",
    liveValidation: noSurfaceProof(APPROVED),
    ...(story === "asked for the record"
      ? { presentation: { revisions: [], receipts: [], pipelineRecord: true } }
      : {}),
  });
  const record = h.tasks.get(h.taskId);
  const offer = record?.delivery?.completionOffers?.find((item) => item.cardId === h.card.id);
  if (!record || !offer) throw new Error("the fixture's merge card made an offer");
  recordCarefulApproval(h.tasks, record, offer, Date.now());
  if (!currentCarefulApproval(h.tasks.get(h.taskId)))
    throw new Error("the captain's click on a reviewed, proven version records the decision");
  // Where the project lives: its check files name the record, the pull
  // request carries the repaired head on its base, and the base moved.
  const change = await h.forge.changeFor(record.branch);
  Object.assign(h.forge, {
    checksReadRecord: async () => true,
    changeFor: async () => ({ ...(change as ForgeChange), headSha: REPAIRED, base: "main" }),
    branchHead: async () => (sits === "the default branch" ? NEW_BASE : "mainmovedon004"),
  });
  // Other work the project's folder holds, on its main branch. The checkout names the project's
  // own address, which this computer's git reads from the folder itself.
  const dir = h.repos.get(record.repoId as string)?.path as string;
  run(dir, "config", `url.${dir}.insteadOf`, run(dir, "config", "remote.origin.url"));
  const author = ["-c", "user.name=Ada Crew", "-c", "user.email=ada@example.com"];
  const written = ["commit-tree", "main^{tree}", "-p", "main", "-m", "feat: add an export"];
  const theirs = run(dir, ...author, ...written);
  if (sits === "an ended batch")
    h.repos.recordBatch(record.repoId as string, {
      ...EMPTY_BATCH_RECORD,
      endedVersions: [{ head: theirs, at: Date.now(), tasks: [] }],
    });
  if (sits === "another task's version") {
    const other = seedTask(h.tasks, {
      id: "export",
      title: "Export the meter",
      status: "completed",
      repoId: record.repoId as string,
      branch: "inf/export",
    });
    const approval = standingApproval();
    seedDelivery(h.tasks, other.id, {
      headSha: theirs,
      prNumber: 31,
      prBase: "main",
      mergeAuthorization: {
        ...approval,
        target: {
          ...approval.target,
          repoId: record.repoId as string,
          name: "r",
          prNumber: 31,
          branch: "inf/export",
        },
        approvedHead: "exportfirst05",
        lineage: [
          {
            fromHead: "exportfirst05",
            toHead: theirs,
            newBase: "batchversion6",
            impact: "none",
            changedPaths: [],
            evidence: "rebuilt on the batch's version",
            validation: "the unit tests",
            generation: 1,
            at: 2,
          },
        ],
      },
    });
  }
  let said: string | undefined;
  let deferred = false;
  await repairTurn(h, async () => {
    h.forge.headSha = REPAIRED;
    const base = sits === "the default branch" ? NEW_BASE : theirs;
    said = await h.declare(repair("none", APPROVED, [], base));
    const now = h.tasks.get(h.taskId);
    deferred = Boolean(now && routineRepairReviewDeferred(now, REPAIRED));
  });
  return { said: said ?? "", deferred, approval: currentCarefulApproval(h.tasks.get(h.taskId)) };
}

describe("an approved Careful repair declared where the checks name the record", () => {
  it("needs no attestation and no review when the project's check files only name the record", async () => {
    const d = await declared("names the record");
    expect(d.said).not.toContain(ATTESTATION);
    expect(d.approval?.attestationHead).toBeUndefined();
    expect(d.approval?.repair).toMatchObject({ toHead: REPAIRED, impact: "none" });
    expect(d.deferred).toBe(true);
  });

  it("holds the repair for its own review and proof when a check asked the story for the record", async () => {
    const d = await declared("asked for the record");
    expect(d.said).toContain(ATTESTATION);
    expect(d.approval?.attestationHead).toBe(REPAIRED);
    expect(d.deferred).toBe(false);
  });

  // Intent: INF-17264 reads an approved change from a version of a batch that has ended, and
  // leaves where a repair may sit as it was: that version is no longer a branch to merge from.
  it("refuses a repair that sits on a version of a batch that has ended", async () => {
    const d = await declared("names the record", "an ended batch");
    expect(d.said).toContain(
      "could not verify the repaired head and its base at the approved destination",
    );
    expect(d.said).toContain("is not approved to go into main");
    expect(d.approval?.repair).toBeUndefined();
  });

  // Intent: INF-18671: a change its crewmate moved onto another task's approved version by itself
  // declares that version as its repair's base, though no record of the change names it (INF-17660
  // on INF-17917's repaired version was refused twice, so its approval could not carry).
  it("covers a repair that sits on another task's approved version no record of the change names", async () => {
    const d = await declared("names the record", "another task's version");
    expect(d.said).toContain("Repair accepted");
    expect(d.approval?.repair).toMatchObject({ toHead: REPAIRED, impact: "none" });
    expect(d.deferred).toBe(true);
  });
});
