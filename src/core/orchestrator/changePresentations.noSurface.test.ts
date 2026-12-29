import type { ChangePresentationDraft } from "@shared/changePresentation";
import type { LiveValidation } from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { arrange, BRANCH, HEAD, TASK } from "../../../tests/helpers/changePresentationsHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { stageChangePresentation } from "../pi/changePresentation";
import { recordValidation } from "../tasks/liveValidation";

// #1620: a Careful record with recorded scenarios, accepted as No running
// surface, takes one public row per recorded id or none. The record is the
// reporter's: two scenarios reworded once, a complete no-surface run at that
// revision with each scenario untested, then a clear no-surface review.
describe("a no-surface record with recorded scenarios", () => {
  const scenario = (id: string, action: string) => ({
    id,
    source: "The change only rewords code comments.",
    importance: "required" as const,
    action,
    expected: "Nothing a person runs behaves differently.",
    adverse: "A behavior changes.",
    environment: "The app built from the branch.",
    signal: "The diff touches comments only.",
    boundary: "The changed source files",
  });
  const record = (reviewed: boolean): LiveValidation => {
    let state = recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "A comments-only change.",
        scenarios: [
          scenario("comments-only", "Read the diff for behavior changes."),
          scenario("build-unchanged", "Build the app from the branch."),
        ],
      },
      { head: HEAD, deviceId: null, at: 1 },
    );
    state = recordValidation(
      state,
      {
        kind: "plan",
        previousRevision: 1,
        reason: "Reworded after the first code review.",
        scenarios: [
          scenario("comments-only", "Read the whole diff for any behavior change."),
          scenario("build-unchanged", "Build the app from the branch and compare its output."),
        ],
      },
      { head: HEAD, deviceId: null, at: 2 },
    );
    state = recordValidation(
      state,
      {
        kind: "run",
        id: "no-surface-run",
        head: HEAD,
        scenarioRevision: 2,
        completion: "complete",
        verdict: "no-surface",
        reason: "The change rewords comments only; nothing runs differently.",
        observations: ["comments-only", "build-unchanged"].map((id) => ({
          scenario: id,
          result: "untested" as const,
          live: false,
          actual: "Nothing to run: the change rewords comments only.",
          evidence: [],
          standIns: [],
          unproven: [],
          attempted: ["Looked for a running surface the comments change could reach."],
          reason: "No running surface: comments only.",
        })),
        evidence: [],
      },
      { head: HEAD, deviceId: null, at: 3 },
    );
    if (!reviewed) return state;
    const revision = state.runs.at(-1)!.revision;
    return recordValidation(
      state,
      {
        kind: "review",
        head: HEAD,
        revision,
        code: "clear",
        coverage: "complete",
        coverageReason: "Comments only; no running surface.",
        effects: [],
        omitted: [],
        verdict: "no-surface",
        reason: "The diff changes only comments, so there is nothing live to run.",
      },
      {
        head: HEAD,
        deviceId: null,
        at: 4,
        reviewer: "reviewer",
        assignment: { head: HEAD, revision, scenarioRevision: 2, effects: [] },
      },
    );
  };
  const comments = {
    id: "comments-only",
    scenario: "Read the whole diff for any behavior change.",
    evidence: "Only comments changed.",
  };
  const build = {
    id: "build-unchanged",
    scenario: "Build the app from the branch and compare its output.",
    evidence: "The build output matched.",
  };
  const refusal =
    "Give one public validation row for every recorded scenario, with no missing, repeated or unknown ids.";

  it("prepares with one row per recorded id or none, and still refuses other rows", async () => {
    const at = await arrange();
    seedDelivery(at.tasks, TASK, { liveValidation: record(true) });
    const prepare = async (validationRows?: ChangePresentationDraft["validationRows"]) =>
      at.service.prepare(
        TASK,
        await stageChangePresentation(
          { ...at.draft, ...(validationRows ? { validationRows } : {}) },
          { taskId: TASK, worktree: at.worktree, dir: at.media },
        ),
        at.forge,
      );
    expect(await prepare([comments, build])).toBe(1);
    for (const rows of [
      [comments],
      [comments, { ...build, id: "not-recorded" }],
      [comments, comments],
    ])
      await expect(prepare(rows)).rejects.toThrow(refusal);
    expect(await prepare([])).toBe(2);
    expect(await prepare()).toBe(3);
    const saved = at.tasks.delivery.changePresentation(TASK)!.revisions.at(-1)!;
    expect(saved.liveValidation).toMatchObject({ label: "No running surface", rows: [], total: 2 });
    await at.publish(saved.revision);
    expect((await at.service.completion(TASK, saved.revision, HEAD)).body).toContain(
      "No running surface",
    );
  });

  it("refreshes a story prepared with rows while it awaited its review", async () => {
    const at = await arrange();
    seedDelivery(at.tasks, TASK, { liveValidation: record(false) });
    const staged = (validationRows?: ChangePresentationDraft["validationRows"]) =>
      stageChangePresentation(
        { ...at.draft, ...(validationRows ? { validationRows } : {}) },
        { taskId: TASK, worktree: at.worktree, dir: at.media },
      );
    await expect(at.service.prepare(TASK, await staged(), at.forge)).rejects.toThrow(refusal);
    expect(await at.service.prepare(TASK, await staged([comments, build]), at.forge)).toBe(1);
    seedDelivery(at.tasks, TASK, { liveValidation: record(true) });
    expect(await at.service.refreshValidation(TASK, BRANCH)).toBe(2);
    expect(
      at.tasks.delivery.changePresentation(TASK)!.revisions.at(-1)!.liveValidation,
    ).toMatchObject({ label: "No running surface", rows: [], total: 2 });
  });
});
