import {
  type KeptValidationInput,
  type LiveValidation,
  proofAwaitingReader,
  proofReadHold,
  type ValidationRun,
  type ValidationScenario,
} from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { decideValidation, recordValidation } from "./liveValidation";

const head = "a".repeat(40);
const ctx = { head, deviceId: null, at: 1 };
const scenario: ValidationScenario = {
  id: "replay-voices",
  source: "The captain asked a call's voice to press the view switch.",
  importance: "required",
  action: "Replay the spoken requests through each press-capable voice.",
  expected: "Each voice presses the requested view and passes the accuracy bar.",
  adverse: "A voice presses a card button the request did not name.",
  environment: "The live voice replay with the project's spoken requests.",
  signal: "The replay's scored routes per voice.",
  boundary: "Real voice providers reached by the replay",
};
function approve(state: LiveValidation, request: string) {
  const bound = recordValidation(
    state,
    { kind: "decision", request, card: "ask", action: "accept" },
    { ...ctx, decision: { offer: "shown-offer" } },
  );
  return decideValidation(bound, {
    card: "ask",
    offer: "shown-offer",
    action: "accept",
    label: "Accept this specific gap",
    head,
    at: 3,
  });
}

describe("a gap beside a failed check", () => {
  // INF-16241: a voice replay where three voices failed and both Nova voices
  // could not run (no Bedrock account). The hold asked a gap for the Nova
  // check, and the gap request was refused because the run was no-go.
  it("a no-go run takes a gap for the scenario it left untested and stays no-go", () => {
    const voices: ValidationScenario = {
      ...scenario,
      id: "replay-voices",
      action: "Replay the spoken requests through each press-capable voice.",
      expected: "Each voice presses the requested view and passes the accuracy bar.",
    };
    const nova: ValidationScenario = {
      ...scenario,
      id: "replay-nova",
      action: "Replay the spoken requests through both Nova Sonic voices.",
      expected: "Both Nova voices press the requested view and pass the accuracy bar.",
      boundary: "Bedrock-hosted Nova Sonic voices",
    };
    const planned = recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "The captain asked a voice to press the view switch.",
        scenarios: [voices, nova],
      },
      ctx,
    );
    const novaGap = {
      missingCapability: "A Bedrock account for the Nova Sonic voices",
      reason: "No Bedrock account is signed in on any of the captain's computers.",
    };
    const replay = (verdict: ValidationRun["verdict"], id: string): KeptValidationInput => ({
      kind: "run",
      id,
      head,
      scenarioRevision: planned.scenarioRevision,
      completion: "complete",
      verdict,
      reason: "Two Gemini voices fell below 90% and one voice confirmed without a yes.",
      observations: [
        {
          scenario: voices.id,
          result: "fail",
          live: true,
          actual: "Gemini 2.5 scored 79.0% and Gemini 3.1 scored 87.1%.",
          evidence: ["metrics"],
          standIns: [],
          unproven: [],
          attempted: [],
        },
        {
          scenario: nova.id,
          result: "untested",
          live: false,
          actual: "Neither Nova voice could connect.",
          evidence: [],
          standIns: [],
          unproven: ["Nova Sonic routing"],
          attempted: ["Listed the replay's accounts; none is a Bedrock account."],
          ...novaGap,
        },
      ],
      evidence: [
        {
          id: "metrics",
          description: "Precision, recall, F1 and accuracy per voice",
          file: "voice-metrics.txt",
          digest: "d".repeat(64),
          bytes: 2048,
        },
      ],
    });
    const noGo = recordValidation(planned, replay("no-go", "replay-1"), ctx);
    expect(proofReadHold(noGo)?.scenarios).toEqual([nova.id]);
    const gap = (state: LiveValidation, id: string, scenarioId: string) =>
      recordValidation(
        state,
        {
          kind: "request",
          request: {
            kind: "gap",
            id,
            head,
            scenario: scenarioId,
            ...novaGap,
            alternatives: [{ attempted: "Replay account listing", result: "No Bedrock account." }],
            remedies: ["Sign in to a Bedrock account for the replay."],
          },
        },
        ctx,
      );
    const asked = gap(noGo, "no-bedrock", nova.id);
    expect(proofReadHold(asked)).toBeUndefined();
    expect(proofAwaitingReader(asked, head)).toEqual({ run: 1, head });
    const accepted = approve(asked, "no-bedrock");
    expect(accepted.permissions.find((p) => p.request.id === "no-bedrock")?.state).toBe("approved");
    expect(accepted.runs.at(-1)?.verdict).toBe("no-go");
    // The failure is never a gap, and the run cannot be relabelled inconclusive.
    expect(() => gap(noGo, "failed-voices", voices.id)).toThrow("never a failure");
    expect(() => recordValidation(planned, replay("inconclusive", "replay-2"), ctx)).toThrow(
      "An observed failure is no-go",
    );
  });
});
