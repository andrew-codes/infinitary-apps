import { createHash } from "node:crypto";
import { decideValidation, recordValidation } from "../../src/core/tasks/liveValidation";
import {
  type LiveValidation,
  type ValidationScenario,
  validationAssignment,
} from "../../src/shared/liveValidation";

/** Existing review-lifecycle fixtures use empty branches, not a running product.
 * INF-125 adds proof as a prerequisite without weakening those lifecycle assertions.
 * Behavioral proof and permission refusals are exercised by liveValidation.test.ts and the host tests.
 */
export function noSurfaceProof(
  head: string,
  reviewer = "fixture-reviewer",
  reason?: string,
): LiveValidation {
  return {
    scenarioRevision: 1,
    scenarios: [],
    plans: [
      {
        revision: 1,
        reason: reason ?? "The lifecycle fixture's branch contains no running product.",
        scenarios: [],
        at: 1,
      },
    ],
    runs: [
      {
        kind: "run",
        id: "empty-branch",
        head,
        scenarioRevision: 1,
        revision: 1,
        deviceId: null,
        at: 2,
        completion: "complete",
        verdict: "no-surface",
        reason: reason ?? "This empty branch has no behavior to run.",
        observations: [],
        evidence: [],
      },
    ],
    reviews: [
      {
        kind: "review",
        head,
        revision: 1,
        code: "clear",
        coverage: "complete",
        coverageReason: reason ?? "No running surface exists in this lifecycle fixture.",
        effects: [],
        omitted: [],
        verdict: "no-surface",
        reason: reason
          ? `${reason} No live pass is claimed.`
          : "The reviewer accepts the empty branch's no-surface reason, not a live pass.",
        reviewer,
        scenarioRevision: 1,
        at: 3,
      },
    ],
    permissions: [],
  };
}

/**
 * INF-13705's live check: the Android 0.2.0 release lane, whose upload to
 * Google Play's internal track others can see, as its builder planned it.
 */
export const internalUploadScenario: ValidationScenario = {
  id: "internal-upload",
  source: "INF-10381 approved part 13 and INF-13705 release gates",
  importance: "required",
  action: "Dispatch android-release.yml on merged main for Android 0.2.0, internal only.",
  expected:
    "Every Android part passes; Google Play reads back the signed build as completed on internal.",
  adverse: "A failed Android check prevents upload; an unknown result is reconciled, not retried.",
  environment: "GitHub-hosted Ubuntu and organization Play internal track",
  signal: "Exact run source, complete jobs, version code and Play internal receipt",
  boundary: "Release workflow, signing and live internal track",
};

/** INF-13705's exact effect, the internal upload, asked at `head` as its builder asked it. */
export const internalUpload = (head: string) => ({
  kind: "effect" as const,
  id: "play-internal-020",
  head,
  scenario: internalUploadScenario.id,
  action:
    "Dispatch android-release.yml once on main for Android 0.2.0, move none, empty build and hand_upload false.",
  destination: "Infinitary public GitHub Actions and Google Play internal testing",
  audience: "Repository artifact readers, Google Play and existing authorized internal testers",
  visibility: "others" as const,
  persistent: true,
  purpose: "Build the Play internal candidate after the merged phone-high scene test fix.",
  lastingEffects:
    "A visible workflow run; on success it replaces the internal build and tags the source android-v0.2.0.",
  cleanup: "The artifact expires after 14 days; the internal build and tag stay as the release.",
  access: "The release workflow's configured Play service account",
  preChange: false,
  prerequisitePublication: false,
});

/** The internal upload planned and asked at `head`, which no review has read yet. */
export function internalUploadAsked(head: string, at = 1): LiveValidation {
  const context = { head, deviceId: null, at };
  const planned = recordValidation(
    undefined,
    {
      kind: "plan",
      previousRevision: 0,
      reason: "The Android release lane needs a live internal upload.",
      scenarios: [internalUploadScenario],
    },
    context,
  );
  return recordValidation(planned, { kind: "request", request: internalUpload(head) }, context);
}

/**
 * INF-16040's environment check: the shadow intake's own GitHub environment,
 * fenced to main, as its builder planned it.
 */
export const environmentScopeScenario: ValidationScenario = {
  id: "environment-scope",
  source: "Anything that needs my decision still needs to be done in Infinitary.",
  importance: "required",
  action: "Create the intake-agents environment and read back its main-only branch policy.",
  expected: "The environment exists and admits only main.",
  adverse: "A lost response is reconciled by reading, never sent again.",
  environment: "The project's GitHub repository settings",
  signal: "The environment's branch policies list only main.",
  boundary: "GitHub's environment settings",
};

/** INF-16040's other check, the one its builder reworded while the environment write waited. */
export const replayAgentsScenario: ValidationScenario = {
  id: "replay-agents",
  source: "Replay the method's cases on each agent's model.",
  importance: "required",
  action: "Replay the method's cases through the shadow's agents.",
  expected: "Each applicable case meets its expectation.",
  adverse: "No case would send a reply its expectation drops.",
  environment: "The replay set on the intake plan's token",
  signal: "Every case's score and cause.",
  boundary: "The shadow's agents",
};

/** The body INF-16040's environment write sends, which its digest binds. */
export const createEnvironmentBody =
  '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}';

/**
 * INF-16040's exact environment write, asked at `head`: the call the forge
 * gateway checks when it sends it.
 */
export const createEnvironment = (head: string, id = "effect-env-create-1") => ({
  kind: "effect" as const,
  id,
  head,
  scenario: environmentScopeScenario.id,
  action: "Create the intake-agents environment with custom branch policies",
  destination: "The project's GitHub repository settings",
  audience: "Repository administrators",
  visibility: "others" as const,
  persistent: true,
  purpose: "Fence the intake plan's token to one environment",
  lastingEffects: "An environment that stays until deleted",
  cleanup: "Delete the environment if the shadow is withdrawn",
  access: "The captain's GitHub sign-in through the app",
  preChange: false,
  prerequisitePublication: false,
  forgeWrite: {
    host: "github.com",
    method: "PUT" as const,
    path: "/repos/octo/meter/environments/intake-agents",
    bodyDigest: createHash("sha256").update(createEnvironmentBody).digest("hex"),
  },
});

/**
 * A code round's review of `head` at `at` that clears the code and names
 * only `effects`, before any proof run.
 */
export function codeClearedAt(
  state: LiveValidation,
  head: string,
  at: number,
  effects: string[],
): LiveValidation {
  const assignment = validationAssignment(state, head);
  return recordValidation(
    state,
    {
      kind: "review",
      head,
      revision: assignment.revision,
      code: "clear",
      coverage: "complete",
      coverageReason: "Both checks cover the captain's words.",
      effects,
      omitted: [],
      verdict: "inconclusive",
      reason: "Proof runs after the code passes.",
    },
    { head, deviceId: null, at, reviewer: "reviewer", assignment },
  );
}

/** INF-16040's environment write planned and asked at `head` at `at`, before any review. */
export function environmentWriteAsked(head: string, at = 1): LiveValidation {
  const context = { head, deviceId: null, at };
  const planned = recordValidation(
    undefined,
    {
      kind: "plan",
      previousRevision: 0,
      reason: "The shadow needs its environment and its replay.",
      scenarios: [environmentScopeScenario, replayAgentsScenario],
    },
    context,
  );
  return recordValidation(planned, { kind: "request", request: createEnvironment(head) }, context);
}

/**
 * INF-16040's environment write planned and asked at `head` at `at`, cleared
 * by the review there and approved on its card, as the captain answered it.
 */
export function environmentWriteApproved(head: string, at = 1): LiveValidation {
  const context = { head, deviceId: null, at };
  const request = createEnvironment(head);
  const reviewed = codeClearedAt(environmentWriteAsked(head, at), head, at, [request.id]);
  const bound = recordValidation(
    reviewed,
    { kind: "decision", request: request.id, card: "create-environment", action: "create" },
    { ...context, decision: { offer: "create-environment-offer" } },
  );
  return decideValidation(bound, {
    card: "create-environment",
    offer: "create-environment-offer",
    action: "create",
    label: "Create it",
    head,
    at,
  });
}
