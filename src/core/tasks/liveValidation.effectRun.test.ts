/**
 * INF-15072: on INF-13705 the captain approved one exact internal upload, the
 * reviewer cleared it, it ran once and passed, and the host then refused to
 * record that run because its check had no separate approval, while refusing
 * the upload's card as that approval. The exact-action approval covers the
 * one run it started, so the run that observed it records under it.
 */

import { createHash } from "node:crypto";
import type {
  KeptValidationInput,
  LiveValidation,
  ValidationScenario,
} from "@shared/liveValidation";
import { liveValidationSummary } from "@shared/liveValidationSummary";
import { describe, expect, it } from "vitest";
import { decideValidation, recordValidation } from "./liveValidation";

const head = "a".repeat(40);
const later = "b".repeat(40);
const upload: ValidationScenario = {
  id: "internal-upload",
  source: "Put the phone app on the store's internal track.",
  importance: "required",
  action: "Dispatch the release workflow for the internal track only.",
  expected: "The workflow passes and the store confirms the signed build on internal.",
  adverse: "Reconcile an unknown outcome without repeating it.",
  environment: "Hosted runners and the store's internal track",
  signal: "The run's head, its jobs and the store's read-back",
  boundary: "Release workflow, signing and the live internal track",
  resources: "Configured signing and the store's service account",
  cost: "Free hosted runners; one internal build and a tag",
};
const listing: ValidationScenario = {
  ...upload,
  id: "listing",
  action: "Publish the store listing.",
  resources: "The store's service account",
  cost: "One listing edit",
};
const ctx = (at = head) => ({ head: at, deviceId: null, at: 1 });

function planned(scenarios: ValidationScenario[], state?: LiveValidation, at = head) {
  return recordValidation(
    state,
    {
      kind: "plan",
      previousRevision: state?.scenarioRevision ?? 0,
      reason: "Release the phone app to internal testers.",
      scenarios,
    },
    ctx(at),
  );
}

function effect(id: string, scenario = upload.id, extra: Record<string, unknown> = {}) {
  return {
    kind: "request" as const,
    request: {
      kind: "effect" as const,
      id,
      head,
      scenario,
      action: "Dispatch the release workflow once, internal track only",
      destination: "The store's internal track",
      audience: "Existing internal testers",
      visibility: "others" as const,
      persistent: true,
      purpose: "Put the candidate in front of internal testers",
      lastingEffects: "One internal build, a tag and a 14-day workflow artifact",
      cleanup: "None; the build stays on internal",
      access: "Configured signing and the store's service account",
      preChange: false,
      prerequisitePublication: false,
      ...extra,
    },
  };
}

function cleared(state: LiveValidation, at = head) {
  return recordValidation(
    state,
    {
      kind: "review",
      head: at,
      revision: state.runs.at(-1)?.revision ?? 0,
      code: "clear",
      coverage: "complete",
      coverageReason: "The scenarios cover the release.",
      effects: state.permissions
        .filter((item) => item.request.kind === "effect")
        .map((item) => item.request.id),
      omitted: [],
      verdict: "inconclusive",
      reason: "The code and the exact dispatch are cleared; no run yet.",
    },
    {
      ...ctx(at),
      reviewer: "reviewer",
      assignment: {
        head: at,
        revision: state.runs.at(-1)?.revision ?? 0,
        scenarioRevision: state.scenarioRevision,
        effects: state.permissions.map((item) => item.request.id),
      },
    },
  );
}

function clicked(state: LiveValidation, request: string) {
  const bound = recordValidation(
    state,
    { kind: "decision", request, card: `${request}-card`, action: "approve" },
    { ...ctx(), decision: { offer: `${request}-offer` } },
  );
  return decideValidation(bound, {
    card: `${request}-card`,
    offer: `${request}-offer`,
    action: "approve",
    label: "Approve one internal upload",
    head,
    at: 3,
  });
}

type Context = Partial<Parameters<typeof recordValidation>[2]>;

function moved(
  state: LiveValidation,
  request: string,
  to: "started" | "succeeded" | "failed" | "unknown",
  context: Context = {},
) {
  return recordValidation(
    state,
    { kind: "effect-state", request, state: to, evidence: `The dispatch ${to}.` },
    { ...ctx(), ...context },
  );
}

type Observed = "pass" | "fail" | "untested" | { carriedFrom: number };

function observed(
  state: LiveValidation,
  id: string,
  results: Record<string, Observed>,
  at = head,
  allowances?: Parameters<typeof recordValidation>[2]["allowances"],
) {
  const observations = state.scenarios.map(
    (scenario): Extract<KeptValidationInput, { kind: "run" }>["observations"][number] => {
      const result = results[scenario.id] ?? "untested";
      if (typeof result === "object") return { scenario: scenario.id, ...result };
      return result === "untested"
        ? {
            scenario: scenario.id,
            result,
            live: false,
            actual: "Not part of this run.",
            evidence: [],
            standIns: [],
            unproven: [scenario.expected],
            attempted: ["Read the workflow's scope; this run does not reach it."],
            missingCapability: scenario.boundary,
            reason: "A separate approval runs it.",
          }
        : {
            scenario: scenario.id,
            result,
            live: true,
            actual: result === "pass" ? scenario.expected : "The workflow failed before upload.",
            evidence: ["receipt"],
            standIns: [],
            unproven: [],
            attempted: [],
          };
    },
  );
  const verdict = observations.some((item) => "result" in item && item.result === "fail")
    ? "no-go"
    : observations.some((item) => "result" in item && item.result === "untested")
      ? "inconclusive"
      : "go";
  return recordValidation(
    state,
    {
      kind: "run",
      id,
      head: at,
      scenarioRevision: state.scenarioRevision,
      completion: "complete",
      verdict,
      reason: "Read the dispatched run and the store's read-back.",
      observations,
      evidence: [
        {
          id: "receipt",
          description: "The dispatch receipt and the store's read-back",
          file: "receipt.txt",
          digest: "e".repeat(64),
          bytes: 512,
        },
      ],
    },
    { ...ctx(at), ...(allowances ? { allowances } : {}) },
  );
}

/** An upload the captain approved on its card and the reviewer cleared, not yet started. */
const approved = () =>
  clicked(cleared(recordValidation(planned([upload]), effect("upload"), ctx())), "upload");

describe("INF-15072: an approved exact action's one run records under that approval", () => {
  it("records the observation of the upload the captain approved and ran once, with no check request", () => {
    const ran = moved(moved(approved(), "upload", "started"), "upload", "succeeded");
    const state = observed(ran, "build-13", { [upload.id]: "pass" });
    expect(state.runs.at(-1)).toMatchObject({ id: "build-13", checkApprovals: ["upload"] });
    expect(state.permissions.map((item) => item.request.kind)).toEqual(["effect"]);
  });

  it("records an observed failure of that one run too", () => {
    const ran = moved(moved(approved(), "upload", "started"), "upload", "failed");
    const state = observed(ran, "failed-run", { [upload.id]: "fail" });
    expect(state.runs.at(-1)).toMatchObject({ verdict: "no-go", checkApprovals: ["upload"] });
  });

  it("asks for the outcome first while the action is unused, started or unknown", () => {
    const ready = approved();
    expect(() => observed(ready, "too-soon", { [upload.id]: "pass" })).toThrow(
      "Record effect-state started before running it",
    );
    const started = moved(ready, "upload", "started");
    expect(() => observed(started, "no-outcome", { [upload.id]: "pass" })).toThrow(
      "has no recorded outcome",
    );
    const unknown = moved(started, "upload", "unknown");
    expect(() => observed(unknown, "no-outcome", { [upload.id]: "pass" })).toThrow(
      "has no recorded outcome",
    );
    const reconciled = moved(unknown, "upload", "succeeded");
    expect(observed(reconciled, "reconciled", { [upload.id]: "pass" }).runs).toHaveLength(1);
  });

  it("covers one run: a later run carries that observation instead of observing it again", () => {
    const ran = moved(moved(approved(), "upload", "started"), "upload", "succeeded");
    const first = observed(ran, "build-13", { [upload.id]: "pass" });
    const revision = first.runs.at(-1)?.revision as number;
    expect(() => observed(first, "again", { [upload.id]: "pass" })).toThrow(
      `"carriedFrom": ${revision}`,
    );
    const carried = observed(first, "carried", { [upload.id]: { carriedFrom: revision } });
    expect(carried.runs.at(-1)).toMatchObject({ id: "carried" });
    expect(carried.runs.at(-1)?.checkApprovals).toBeUndefined();
  });

  it("covers only its own version, scenario and declared resources and cost", () => {
    const ran = moved(moved(approved(), "upload", "started"), "upload", "succeeded");
    expect(() => observed(ran, "later", { [upload.id]: "pass" }, later)).toThrow(
      "needs your approval",
    );
    const both = planned([upload, listing], ran);
    expect(() =>
      observed(both, "listing-too", { [upload.id]: "pass", [listing.id]: "pass" }),
    ).toThrow(listing.id);
    const costlier = planned(
      [{ ...upload, cost: "Paid runners; one internal build and a tag" }],
      ran,
    );
    expect(() => observed(costlier, "costlier", { [upload.id]: "pass" })).toThrow(
      "changed since the captain approved",
    );
  });

  it("never counts a prerequisite publication's approval as its check's", () => {
    const asked = recordValidation(
      planned([upload]),
      effect("publish", upload.id, {
        prerequisitePublication: true,
        publication: { repoId: "repo", branch: "release" },
      }),
      { ...ctx(), publication: { repoId: "repo", branch: "release" } },
    );
    const publication = { publication: { repoId: "repo", branch: "release" } };
    const published = moved(
      moved(clicked(cleared(asked), "publish"), "publish", "started", publication),
      "publish",
      "succeeded",
      publication,
    );
    expect(() => observed(published, "after-publish", { [upload.id]: "pass" })).toThrow(
      "needs your approval",
    );
  });

  it("counts an action started under a kept yes even once that yes is taken back", () => {
    const yes = { card: "release-card", words: "Upload internal builds", at: 2 };
    const asked = recordValidation(
      planned([upload]),
      effect("upload", upload.id, { allowance: yes.card }),
      { ...ctx(), allowances: [yes] },
    );
    const ran = moved(
      moved(cleared(asked), "upload", "started", { allowances: [yes] }),
      "upload",
      "succeeded",
    );
    const state = observed(ran, "build-13", { [upload.id]: "pass" }, head, []);
    expect(state.runs.at(-1)?.checkApprovals).toEqual(["upload"]);
  });
});

/**
 * INF-16179: a write the forge gateway sends as its exact call keeps the
 * captain's yes at later versions, so its one run is the one at the version
 * it started at, not the version it was asked at.
 */
describe("INF-16179: an exact write's one run is at the version it started at", () => {
  it("records the run at the later version the write started at, and refuses it at the version it was asked at", () => {
    const dispatch = effect("dispatch", upload.id, {
      forgeWrite: {
        host: "github.com",
        method: "POST",
        path: "/repos/octo/meter/actions/workflows/android-release.yml/dispatches",
        bodyDigest: createHash("sha256").update('{"ref":"main"}').digest("hex"),
      },
    });
    const yes = clicked(cleared(recordValidation(planned([upload]), dispatch, ctx())), "dispatch");
    const ran = moved(
      moved(cleared(yes, later), "dispatch", "started", { head: later }),
      "dispatch",
      "succeeded",
      { head: later },
    );
    expect(ran.permissions[0]).toMatchObject({ state: "succeeded", startHead: later });
    expect(observed(ran, "build-14", { [upload.id]: "pass" }, later).runs.at(-1)).toMatchObject({
      checkApprovals: ["dispatch"],
    });
    expect(() => observed(ran, "asked-version", { [upload.id]: "pass" })).toThrow(
      "needs your approval",
    );
  });

  // The review's finding stale-allowance-forces-card: a write asked under a direction whose revision
  // moved before it started cannot start on its old snapshot, so asking again takes the current
  // one and starts with no card, as the same request at a new version did before this change.
  it("takes a fresh request for the same write once the direction it named has a newer revision", () => {
    const yes = {
      card: "d:d-release-internal",
      words: "Dispatch the internal release without asking",
      at: 2,
      revision: 1,
    };
    const revised = { ...yes, revision: 2 };
    const forgeWrite = {
      host: "github.com",
      method: "POST",
      path: "/repos/octo/meter/actions/workflows/android-release.yml/dispatches",
      bodyDigest: createHash("sha256").update('{"ref":"main"}').digest("hex"),
    };
    const asked = cleared(
      recordValidation(
        planned([upload]),
        effect("dispatch", upload.id, { allowance: yes.card, forgeWrite }),
        { ...ctx(), allowances: [yes] },
      ),
    );
    expect(() => moved(asked, "dispatch", "started", { allowances: [revised] })).toThrow(
      `No current consent from ${yes.card} stands on this task.`,
    );
    const again = cleared(
      recordValidation(
        asked,
        effect("dispatch-2", upload.id, { allowance: yes.card, forgeWrite }),
        { ...ctx(), allowances: [revised] },
      ),
    );
    const started = moved(again, "dispatch-2", "started", { allowances: [revised] });
    expect(started.permissions.find((item) => item.request.id === "dispatch-2")).toMatchObject({
      state: "started",
      yes: yes.card,
    });
  });

  // The review's finding version-bound-sibling-sites: the merge card's approvals list read the
  // version an effect was asked at, so it dropped a write started later under a kept yes.
  it("names the kept yes a write started under, and its one run, on the merge card at the later version it started at", () => {
    const yes = {
      card: "d:d-release-internal",
      words: "Dispatch the internal release without asking",
      at: 2,
      revision: 1,
    };
    const dispatch = effect("dispatch", upload.id, {
      allowance: yes.card,
      forgeWrite: {
        host: "github.com",
        method: "POST",
        path: "/repos/octo/meter/actions/workflows/android-release.yml/dispatches",
        bodyDigest: createHash("sha256").update('{"ref":"main"}').digest("hex"),
      },
    });
    const asked = cleared(
      recordValidation(planned([upload]), dispatch, { ...ctx(), allowances: [yes] }),
    );
    const ran = moved(
      moved(cleared(asked, later), "dispatch", "started", { head: later, allowances: [yes] }),
      "dispatch",
      "succeeded",
      { head: later },
    );
    expect(ran.permissions[0]).toMatchObject({ state: "succeeded", startHead: later });
    expect(liveValidationSummary(ran, later, false)?.approvals).toEqual([
      {
        scenario: upload.action,
        source: "Your standing direction: “Dispatch the internal release without asking”",
        runs: 1,
      },
    ]);
  });
});
