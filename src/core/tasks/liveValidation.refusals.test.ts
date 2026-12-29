import {
  type LiveValidation,
  observationEvidenceRefRefusal,
  type ValidationScenario,
} from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { recordValidation } from "./liveValidation";

const head = "a".repeat(40);
const later = "b".repeat(40);
const scenario: ValidationScenario = {
  id: "keyboard-close",
  source: "Keep card controls reachable from the keyboard.",
  importance: "required",
  action: "Press the focused Close button with Enter.",
  expected: "The card closes and focus returns to the message box.",
  adverse: "A frame must not activate the merge control.",
  environment: "Hermetic Electron app with a throwaway HOME.",
  signal: "The card is absent and the message box owns focus.",
  boundary: "Electron window and sandboxed card frame",
};
const ctx = { head, deviceId: null, at: 1 };
const plan = () =>
  recordValidation(
    undefined,
    {
      kind: "plan",
      previousRevision: 0,
      reason: "The captain asked for keyboard access.",
      scenarios: [scenario],
    },
    ctx,
  );
const run = (state: LiveValidation, version = head, gap = false, id = "run-1") =>
  recordValidation(
    state,
    {
      kind: "run",
      id,
      head: version,
      scenarioRevision: state.scenarioRevision,
      completion: "complete",
      verdict: gap ? "inconclusive" : "go",
      reason: gap
        ? "The actual target cannot be reached."
        : "The actual app completed the keyboard action.",
      observations: [
        {
          scenario: scenario.id,
          result: gap ? "untested" : "pass",
          live: !gap,
          actual: gap
            ? "The device was unavailable."
            : "The card disappeared and the message box took focus.",
          evidence: gap ? [] : ["recording"],
          standIns: [],
          unproven: gap ? ["Device keyboard input"] : [],
          attempted: gap ? ["The isolated simulator cannot exercise the device input."] : [],
          ...(gap
            ? { missingCapability: "Actual target device", reason: "No device is connected." }
            : {}),
        },
      ],
      evidence: gap
        ? []
        : [
            {
              id: "recording",
              description: "The keyboard action and focus recovery",
              file: "builder-proof.mp4",
              digest: "c".repeat(64),
              bytes: 1024,
            },
          ],
    },
    { ...ctx, head: version },
  );

describe("live validation refusals print the values the app holds (INF-9094)", () => {
  const secondScenario: ValidationScenario = {
    ...scenario,
    id: "save-row",
    action: "Save the edited row.",
  };

  const twoScenarioPlan = () =>
    recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "Cover keyboard close and row save.",
        scenarios: [scenario, secondScenario],
      },
      ctx,
    );

  const sampleRun = () => {
    const state = run(plan());
    const first = state.runs[0];
    if (!first) throw new Error("expected a recorded run");
    const { revision: _r, at: _a, deviceId: _d, ...input } = first;
    return input;
  };

  it("prints sent and current scenario revision on stale previousRevision", () => {
    expect(() =>
      recordValidation(
        plan(),
        { kind: "plan", previousRevision: 0, reason: "Retry.", scenarios: [scenario] },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: previousRevision is 0, and the current scenario revision is 1. Send previousRevision 1 with your scenarios.",
    );
  });

  it("prints run revision, current revision and scenario ids when scenario set changed", () => {
    const input = sampleRun();
    expect(() =>
      recordValidation(twoScenarioPlan(), { ...input, scenarioRevision: 0 }, ctx),
    ).toThrow(
      "Live validation refused: scenarioRevision is 0, and the current scenario revision is 1 with 2 scenarios: keyboard-close, save-row. Run the current scenarios and send scenarioRevision 1.",
    );
  });

  it("prints missing and unknown scenario ids when observations do not match the plan", () => {
    const input = sampleRun();
    const first = input.observations[0];
    if (!first) throw new Error("expected an observation");
    expect(() =>
      recordValidation(
        twoScenarioPlan(),
        {
          ...input,
          observations: [{ ...first, scenario: "ghost-scenario" }],
        },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: Record one observation for every scenario in revision 1 (keyboard-close, save-row), including ones that could not run: missing keyboard-close, save-row; unknown ghost-scenario.",
    );
  });

  it("prints the unkept reference and kept evidence ids when an observation cites missing evidence", () => {
    const input = sampleRun();
    const first = input.observations[0];
    if (!first) throw new Error("expected an observation");
    expect(() =>
      recordValidation(
        plan(),
        {
          ...input,
          observations: [{ ...first, evidence: ["wrong-shot"] }],
        },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: Observation for scenario keyboard-close names evidence not kept in validation.evidence: wrong-shot (kept: recording). Name kept evidence ids or add them to validation.evidence.",
    );
  });

  it("prints which scenario and which fields are invalid on an untested observation", () => {
    const input = sampleRun();
    const first = input.observations[0];
    if (!first) throw new Error("expected an observation");
    expect(() =>
      recordValidation(
        plan(),
        {
          ...input,
          verdict: "inconclusive",
          observations: [
            {
              ...first,
              result: "untested",
              live: true,
              attempted: [],
              reason: undefined,
            },
          ],
        },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: Untested observation for scenario keyboard-close cannot be recorded: live is true (must be false); reason is missing; attempted is empty (list at least one attempted alternative). Set live false and give attempted alternatives and a reason.",
    );
  });

  it("prints the unproven required scenario ids when verdict go lacks live proof", () => {
    const planned = twoScenarioPlan();
    const input = sampleRun();
    const first = input.observations[0];
    if (!first) throw new Error("expected an observation");
    expect(() =>
      recordValidation(
        planned,
        {
          ...input,
          verdict: "go",
          observations: [
            { ...first, unproven: ["Real device input"] },
            {
              ...first,
              scenario: "save-row",
              result: "untested",
              live: false,
              evidence: [],
              attempted: ["Tried local run."],
              reason: "No device attached.",
            },
          ],
        },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: Go requires completed live proof for every required scenario, but this run lacks live proof for 2 required scenarios: keyboard-close, save-row. Record verdict inconclusive until every required scenario has completed live proof.",
    );
  });

  it("prints the completion state when verdict go has incomplete completion", () => {
    const input = sampleRun();
    expect(() => recordValidation(plan(), { ...input, completion: "unknown" }, ctx)).toThrow(
      "Live validation refused: Go requires completed live proof for every required scenario, but completion is unknown (must be complete). Record verdict inconclusive until every required scenario has completed live proof.",
    );
  });

  it("gathers faults across all observations in one refusal", () => {
    const input = sampleRun();
    const first = input.observations[0];
    if (!first) throw new Error("expected an observation");
    expect(() =>
      recordValidation(
        twoScenarioPlan(),
        {
          ...input,
          verdict: "inconclusive",
          observations: [
            { ...first, evidence: ["wrong-shot"] },
            {
              ...first,
              scenario: "save-row",
              result: "untested",
              live: true,
              evidence: [],
              attempted: [],
              reason: undefined,
            },
          ],
        },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: Observation for scenario keyboard-close names evidence not kept in validation.evidence: wrong-shot (kept: recording). Name kept evidence ids or add them to validation.evidence. Untested observation for scenario save-row cannot be recorded: live is true (must be false); reason is missing; attempted is empty (list at least one attempted alternative). Set live false and give attempted alternatives and a reason.",
    );
  });

  it("prints sent head and branch head when a run names the wrong commit", () => {
    const input = sampleRun();
    expect(() => recordValidation(plan(), { ...input, head: later }, ctx)).toThrow(
      `Live validation refused: head is ${later}, and this task's branch head is ${head}. Run validation on ${head} and send head ${head}.`,
    );
  });

  it("prints sent request.head and branch head when a request names the wrong commit", () => {
    expect(() =>
      recordValidation(
        plan(),
        {
          kind: "request",
          request: {
            kind: "check",
            id: "check-1",
            head: later,
            scenario: scenario.id,
          },
        },
        ctx,
      ),
    ).toThrow(
      `Live validation refused: request.head is ${later}, and this task's branch head is ${head}. Send request.head ${head}.`,
    );
  });

  it("prints which request changed and in which fields when a request id is reused", () => {
    const withResources = recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "Needs a real device.",
        scenarios: [{ ...scenario, resources: "Test Mac", cost: "$0" }],
      },
      ctx,
    );
    const req = {
      kind: "effect" as const,
      id: "dispatch-ci",
      head,
      scenario: scenario.id,
      action: "Dispatch workflow",
      destination: "GitHub Actions",
      audience: "Maintainers",
      visibility: "others" as const,
      persistent: true,
      purpose: "Verify build",
      lastingEffects: "Workflow run",
      cleanup: "None",
      access: "GitHub sign-in",
      preChange: false,
      prerequisitePublication: false,
    };
    const asked = recordValidation(withResources, { kind: "request", request: req }, ctx);
    expect(() =>
      recordValidation(
        asked,
        { kind: "request", request: { ...req, action: "Dispatch nightly workflow" } },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: Request dispatch-ci already exists with different request.action. Use a new request.id for a changed request and a fresh captain answer.",
    );
  });

  it("prints the gap recorded by the current run, or that it recorded none, on a gap mismatch", () => {
    const gapRun = run(plan(), head, true);
    expect(() =>
      recordValidation(
        gapRun,
        {
          kind: "request",
          request: {
            kind: "gap",
            id: "gap-mismatch",
            head,
            scenario: scenario.id,
            missingCapability: "Different capability",
            reason: "Different reason",
            alternatives: [{ attempted: "Local run", result: "Did not work" }],
            remedies: ["Attach a device"],
          },
        },
        ctx,
      ),
    ).toThrow(
      'Live validation refused: The current run recorded a gap for keyboard-close with missingCapability "Actual target device" and reason "No device is connected.", which does not match request missingCapability "Different capability" and reason "Different reason". Send the exact missingCapability and reason recorded by the current run.',
    );

    const passedRun = run(plan(), head, false);
    expect(() =>
      recordValidation(
        passedRun,
        {
          kind: "request",
          request: {
            kind: "gap",
            id: "gap-none",
            head,
            scenario: scenario.id,
            missingCapability: "No hardware",
            reason: "No hardware is attached here.",
            alternatives: [{ attempted: "Local run", result: "Passed" }],
            remedies: ["None"],
          },
        },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: The current run (verdict go) recorded no gap for keyboard-close (observation result: pass). An exception covers only a required scenario left untested in an inconclusive run, or in a no-go run whose failure is another scenario's, never a failure.",
    );

    const supplementaryPlan = recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "One supplementary scenario.",
        scenarios: [{ ...scenario, importance: "supplementary" }],
      },
      ctx,
    );
    expect(() =>
      recordValidation(
        supplementaryPlan,
        {
          kind: "request",
          request: {
            kind: "gap",
            id: "gap-supp",
            head,
            scenario: scenario.id,
            missingCapability: "Actual target device",
            reason: "No device is connected.",
            alternatives: [{ attempted: "Local run", result: "Did not work" }],
            remedies: ["Attach a device"],
          },
        },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: Scenario keyboard-close has importance supplementary, not required; an exception covers only a required scenario's gap.",
    );

    expect(() =>
      recordValidation(
        plan(),
        {
          kind: "request",
          request: {
            kind: "gap",
            id: "gap-no-run",
            head,
            scenario: scenario.id,
            missingCapability: "Actual target device",
            reason: "No device is connected.",
            alternatives: [{ attempted: "Local run", result: "Did not work" }],
            remedies: ["Attach a device"],
          },
        },
        ctx,
      ),
    ).toThrow(
      "Live validation refused: The current run recorded no gap for keyboard-close because no run is recorded yet. Record a run with keyboard-close untested first.",
    );

    expect(() =>
      recordValidation(
        gapRun,
        {
          kind: "request",
          request: {
            kind: "gap",
            id: "gap-stale",
            head: later,
            scenario: scenario.id,
            missingCapability: "Actual target device",
            reason: "No device is connected.",
            alternatives: [{ attempted: "Local run", result: "Did not work" }],
            remedies: ["Attach a device"],
          },
        },
        { ...ctx, head: later },
      ),
    ).toThrow(
      `Live validation refused: The latest run is for head ${head} at scenario revision 1, not current head ${later} at scenario revision 1, so the current version has no recorded gap for keyboard-close. Record a run for ${later} at scenario revision 1 with keyboard-close untested first.`,
    );
  });

  it("prints the version and action when starting an uncleared validation effect", () => {
    const req = {
      kind: "effect" as const,
      id: "post-test",
      head,
      scenario: scenario.id,
      action: "Post a test comment",
      destination: "GitHub",
      audience: "Maintainers",
      visibility: "others" as const,
      persistent: true,
      purpose: "Verify posting",
      lastingEffects: "One comment",
      cleanup: "Delete comment",
      access: "GitHub sign-in",
      preChange: false,
      prerequisitePublication: false,
      allowance: "d:d-allow",
    };
    const allowed = {
      ...ctx,
      allowances: [{ card: "d:d-allow", at: 1, revision: 1, words: "Allow posting" }],
    };
    const requested = recordValidation(plan(), { kind: "request", request: req }, allowed);
    expect(() =>
      recordValidation(
        requested,
        { kind: "effect-state", request: req.id, state: "started", evidence: "Starting." },
        allowed,
      ),
    ).toThrow(
      `Live validation refused: The reviewer must clear this exact action post-test ("Post a test comment") at version ${head} before it starts. Without coverage, record a new request without the allowance for review and a card.`,
    );
  });

  it("refuses a file path or file name in observation.evidence and lists the ids in validation.evidence", () => {
    const rawRun = {
      kind: "run" as const,
      id: "run-1",
      head,
      scenarioRevision: 1,
      completion: "complete" as const,
      verdict: "go" as const,
      reason: "Ran locally.",
      observations: [
        {
          scenario: "keyboard-close",
          result: "pass" as const,
          live: true,
          actual: "Closed cleanly.",
          evidence: ["/tmp/evidence/journey-log.txt", "google-shot.png"],
          standIns: [],
          unproven: [],
          attempted: [],
        },
      ],
      evidence: [
        { id: "journey-log", path: "/tmp/evidence/journey-log.txt", description: "Journey log" },
        { id: "google-shot", path: "/tmp/evidence/google-shot.png", description: "Screenshot" },
      ],
    };
    expect(observationEvidenceRefRefusal(rawRun)).toBe(
      'observations[0].evidence[0] ("/tmp/evidence/journey-log.txt") is a file path; it must name an evidence id from validation.evidence: journey-log, google-shot. observations[0].evidence[1] ("google-shot.png") is a file name; it must name an evidence id from validation.evidence: journey-log, google-shot.',
    );
  });
});
