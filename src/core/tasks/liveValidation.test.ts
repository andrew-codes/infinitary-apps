import { createHash } from "node:crypto";
import {
  acceptedValidation,
  type LiveValidation,
  observationEvidence,
  proofAwaitingReader,
  proofReadHold,
  runWithCarried,
} from "@shared/liveValidation";
import { liveValidationSummary } from "@shared/liveValidationSummary";
import { presentationValidation } from "@shared/presentationValidation";
import { describe, expect, it } from "vitest";
import {
  approve,
  askGap,
  ctx,
  head,
  later,
  plan,
  review,
  run,
  scenario,
} from "../../../tests/helpers/keyboardCloseValidation";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { pipelineAttestationSection } from "../forge/pipelineAttestation";
import { presentationMarkdownText } from "../forge/presentationText";
import { validationCard, validationMarkdown } from "../forge/presentationValidation";
import { decideValidation, recordValidation, validationCodeClearance } from "./liveValidation";

// INF-125's accepted plan: proof is exact-version, while a captain's exception covers the unchanged gap.
describe("Careful's accepted live-validation contract", () => {
  it("INF-125: code clearance cannot survive new evidence or an unreviewed scenario revision", () => {
    const cleared = review(plan());
    expect(validationCodeClearance(cleared, head)?.code).toBe("clear");
    const observed = run(cleared);
    expect(validationCodeClearance(observed, head)).toBeUndefined();
    const reread = review(observed);
    expect(validationCodeClearance(reread, head)?.code).toBe("clear");
    const changed = recordValidation(
      reread,
      {
        kind: "plan",
        previousRevision: reread.scenarioRevision,
        reason: "The captain also asks to check recovery.",
        scenarios: [{ ...scenario, adverse: "Recover focus after cancelling the action." }],
      },
      ctx,
    );
    expect(validationCodeClearance(changed, head)).toBeUndefined();
  });

  it("holds missing proof, omitted coverage, a new version and new evidence until the exact pair is reviewed", () => {
    const planned = plan();
    expect(acceptedValidation(planned, head).ready).toBe(false);
    const observed = run(planned);
    expect(acceptedValidation(observed, head).ready).toBe(false);
    const omitted = review(observed, head, {
      coverage: "missing",
      omitted: ["The captain also requested frame isolation."],
    });
    expect(acceptedValidation(omitted, head).ready).toBe(false);
    const accepted = review(omitted);
    expect(acceptedValidation(accepted, head)).toMatchObject({
      ready: true,
      label: "Demonstrated for this version",
    });
    expect(acceptedValidation(accepted, later).ready).toBe(false);
    const newEvidence = run(accepted, head, false, "run-2");
    expect(acceptedValidation(newEvidence, head).ready).toBe(false);
    expect(acceptedValidation(review(newEvidence), head).ready).toBe(true);
    expect(run(newEvidence, head, false, "run-2").runs).toHaveLength(2);
  });

  // INF-3717 piece 1: a refusal names the one part of acceptance missing
  // and who supplies it, so a crewmate stops preparing the story again.
  it("names which part of acceptance is missing and who supplies it", () => {
    const missing = (state: LiveValidation) => acceptedValidation(state, head).missing;
    const planned = plan();
    expect(missing(planned)).toBe(
      "No live validation run is recorded; the crewmate runs the current scenarios and records the run.",
    );
    const observed = run(planned);
    expect(missing(observed)).toBe(
      "No independent review of run 1 at this version is recorded; the reviewer supplies it once your report of the run reaches it: the host returns that report to your open review, and the first mate starts a review when none is open.",
    );
    expect(acceptedValidation(observed, later).missing).toContain(
      "The latest run is at another version",
    );
    const finding = {
      id: "f1",
      severity: "error",
      text: "Focus is lost.",
      action: "auto-fix",
    } as const;
    expect(missing(review(observed, head, { code: "findings", findings: [finding] }))).toContain(
      "did not clear the code (code: findings); the crewmate answers its findings",
    );
    expect(
      missing(review(observed, head, { coverage: "missing", omitted: ["Frame isolation."] })),
    ).toContain("found coverage incomplete (omitted: Frame isolation.)");
    // INF-3472's stall: the proof read said go while the run said otherwise.
    const differs = review(observed);
    differs.reviews = differs.reviews.map((item) => ({ ...item, verdict: "inconclusive" }));
    expect(missing(differs)).toBe(
      "The review's verdict (inconclusive) differs from the run's (go); the reviewer re-reads the run and records the verdict it supports, or the crewmate runs the scenarios again.",
    );
    expect(acceptedValidation(review(observed), head)).not.toHaveProperty("missing");
  });

  // INF-1824 (the captain's answer to its question 5): an accepted gap ends
  // only when that check runs and fails, or leaves the list of checks.
  it("keeps captain permission separate and carries an accepted gap through rewording, later versions and restart", () => {
    const missing = review(askGap(run(plan(), head, true)));
    expect(acceptedValidation(missing, head).ready).toBe(false);
    const permitted = approve(missing, "no-device");
    expect(acceptedValidation(permitted, head)).toMatchObject({
      ready: true,
      label: "Proceeding without live proof",
    });
    expect(() => askGap(permitted, "no-device-again")).toThrow("stays accepted");
    const restarted = JSON.parse(JSON.stringify(permitted)) as LiveValidation;
    const next = review(run(restarted, later, true, "run-2"), later);
    expect(acceptedValidation(next, later).label).toBe("Proceeding without live proof");
    expect(next.runs.at(-1)?.observations[0]?.result).toBe("untested");
    const reworded = recordValidation(
      next,
      {
        kind: "plan",
        previousRevision: next.scenarioRevision,
        reason: "The same check, described more briefly.",
        scenarios: [{ ...scenario, boundary: "The actual device keyboard" }],
      },
      { ...ctx, head: later },
    );
    expect(reworded.permissions[0]?.state).toBe("approved");
    const rewordedRun = review(run(reworded, later, true, "run-3"), later);
    expect(acceptedValidation(rewordedRun, later).ready).toBe(true);
    const newReason = structuredClone(next);
    newReason.runs.at(-1)!.observations[0]!.reason = "The connected device refused access.";
    expect(acceptedValidation(newReason, later).ready).toBe(true);
    const reached = review(run(next, later, false, "device-returned"), later);
    expect(reached.permissions[0]?.state).toBe("approved");
    expect(acceptedValidation(reached, later).label).toBe("Demonstrated for this version");
    const failed = structuredClone(next);
    const {
      revision: _r,
      at: _a,
      deviceId: _d,
      ...input
    } = run(next, later, false, "x").runs.at(-1)!;
    const failedRun = recordValidation(
      failed,
      {
        ...input,
        id: "device-failed",
        verdict: "no-go",
        observations: [{ ...input.observations[0]!, result: "fail", live: true }],
      },
      { ...ctx, head: later },
    );
    expect(failedRun.permissions[0]?.state).toBe("expired");
    const removed = recordValidation(
      next,
      {
        kind: "plan",
        previousRevision: next.scenarioRevision,
        reason: "The captain dropped this check.",
        scenarios: [{ ...scenario, id: "another-check" }],
      },
      { ...ctx, head: later },
    );
    expect(removed.permissions[0]?.state).toBe("expired");
  });

  // INF-3664: on INF-3617 a reviewer re-read a run whose only gap the
  // captain had accepted and recorded go; acceptance needs the run's and the
  // review's verdicts to match, so the change stalled before its merge card.
  it("INF-3664: a review records only a verdict its run can carry, so an accepted gap's proof read stays inconclusive", () => {
    const permitted = approve(askGap(run(plan(), head, true)), "no-device");
    expect(() => review(permitted, head, { verdict: "go" })).toThrow(
      "Live validation refused: Go requires completed live proof for every required scenario, but this run lacks live proof for 1 required scenario: keyboard-close. Record verdict inconclusive until every required scenario has completed live proof. Run 1's own record rules out go, so a review of it cannot record it either; record the verdict that run can carry. The captain's accepted gap for keyboard-close leaves that proof missing, so the run and its review stay inconclusive; the host shows the gap as Proceeding without live proof.",
    );
    const read = review(permitted);
    expect(read.reviews.at(-1)?.verdict).toBe("inconclusive");
    expect(acceptedValidation(read, head)).toMatchObject({
      ready: true,
      label: "Proceeding without live proof",
    });
    // Before the captain answers, the refusal names no exception.
    const asked = askGap(run(plan(), head, true));
    expect(() => review(asked, head, { verdict: "go" })).toThrow(
      /^(?!.*accepted gap).*rules out go/,
    );
    const passed = run(plan());
    const { revision: _r, at: _a, deviceId: _d, ...input } = passed.runs[0]!;
    const failed = recordValidation(
      plan(),
      {
        ...input,
        verdict: "no-go",
        observations: [{ ...input.observations[0]!, result: "fail" }],
      },
      ctx,
    );
    expect(() => review(failed, head, { verdict: "inconclusive" })).toThrow(
      "An observed failure is no-go, never an exception or a pass. Run 1's own record rules out inconclusive",
    );
    expect(review(failed).reviews.at(-1)?.verdict).toBe("no-go");
    expect(() => review(passed, head, { verdict: "no-surface" })).toThrow(
      "No running surface contradicts an executed result.",
    );
    // A verdict the run could carry still records, so a reviewer who finds
    // the proof short says so and the builder runs it again.
    const short = review(passed, head, { verdict: "inconclusive" });
    expect(acceptedValidation(short, head).missing).toBe(
      "The review's verdict (inconclusive) differs from the run's (go); the reviewer re-reads the run and records the verdict it supports, or the crewmate runs the scenarios again.",
    );
    // The run is judged against the scenarios it ran, not a later plan's.
    const replanned = recordValidation(
      passed,
      {
        kind: "plan",
        previousRevision: passed.scenarioRevision,
        reason: "The captain also asks to check recovery.",
        scenarios: [scenario, { ...scenario, id: "focus-recovery" }],
      },
      ctx,
    );
    expect(review(replanned, head, { verdict: "go" }).reviews.at(-1)?.verdict).toBe("go");
  });

  // INF-3883: on INF-3771 the proof read cleared the code and matched the
  // run's inconclusive verdict, but recorded coverage missing with the
  // accepted gap's check omitted, so the merge card and the story's table
  // were refused and the builder was told to cover a gap it could not ask
  // about again.
  it("INF-3883: a proof read that lists only the accepted gap's check as omitted lets the change proceed", () => {
    const permitted = approve(askGap(run(plan(), head, true)), "no-device");
    const missing = {
      coverage: "missing",
      coverageReason: "The device check has no live run; the captain accepted that gap.",
      verdict: "inconclusive",
    } as const;
    expect(
      acceptedValidation(review(permitted, head, { ...missing, omitted: [scenario.id] }), head),
    ).toMatchObject({
      ready: true,
      label: "Proceeding without live proof",
    });
    // An omission the captain did not accept still sends the builder back.
    const unaccepted = review(permitted, head, {
      ...missing,
      omitted: [scenario.id, "focus-recovery"],
    });
    expect(acceptedValidation(unaccepted, head)).toMatchObject({ ready: false, by: "crewmate" });
    expect(acceptedValidation(unaccepted, head).missing).toContain(
      "(omitted: keyboard-close; focus-recovery)",
    );
    // Coverage missing with no omission named is the reviewer's own reason, never read.
    expect(
      acceptedValidation(review(permitted, head, { ...missing, omitted: [] }), head).ready,
    ).toBe(false);
    // Before the captain answers, the same omission still holds.
    const asked = askGap(run(plan(), head, true));
    expect(
      acceptedValidation(review(asked, head, { ...missing, omitted: [scenario.id] }), head).ready,
    ).toBe(false);
  });

  it("refuses fabricated go, missing observations and contradictory no-surface results", () => {
    const state = run(plan());
    const { revision: _revision, at: _at, deviceId: _device, ...input } = state.runs[0]!;
    expect(() => recordValidation(plan(), { ...input, observations: [] }, ctx)).toThrow(
      "every scenario",
    );
    expect(() => recordValidation(plan(), { ...input, verdict: "no-surface" }, ctx)).toThrow(
      "contradicts",
    );
    expect(() =>
      recordValidation(
        plan(),
        { ...input, observations: [{ ...input.observations[0]!, result: "fail" }] },
        ctx,
      ),
    ).toThrow("no-go");
    expect(() => recordValidation(plan(), { ...input, completion: "unknown" }, ctx)).toThrow(
      "completed live proof",
    );
    expect(() => recordValidation(plan(), { ...input, evidence: [] }, ctx)).toThrow("not kept");
    const unsupported = {
      ...input,
      observations: [{ ...input.observations[0]!, unproven: ["Actual device input"] }],
    };
    expect(() => recordValidation(plan(), unsupported, ctx)).toThrow("every required scenario");
  });

  it("accepts a reviewed no-surface reason without ever labelling it a live pass", () => {
    const planned = recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "The requested change is explanatory prose only.",
        scenarios: [],
      },
      ctx,
    );
    const observed = recordValidation(
      planned,
      {
        kind: "run",
        id: "prose",
        head,
        scenarioRevision: 1,
        completion: "complete",
        verdict: "no-surface",
        reason: "Only explanatory prose changed; there is nothing to run.",
        observations: [],
        evidence: [],
      },
      ctx,
    );
    expect(acceptedValidation(observed, head).ready).toBe(false);
    expect(acceptedValidation(review(observed), head)).toMatchObject({
      ready: true,
      label: "No running surface",
    });
  });

  it.each(["d:check-branch", "standing", "card-run-checks"])(
    "starts an exact reviewed effect once using %s without an offer",
    (allowance) => {
      const request = {
        kind: "effect" as const,
        id: "check-branch",
        head,
        scenario: scenario.id,
        action: "Push the temporary Windows check branch",
        destination: "The project’s temporary branch",
        audience: "Project collaborators",
        visibility: "others" as const,
        persistent: true,
        purpose: "Run the Windows checks",
        lastingEffects: "One short-lived branch",
        cleanup: "Delete the branch after checks",
        access: "Project branch write",
        preChange: false,
        prerequisitePublication: false,
      };
      const yes = {
        card: allowance,
        words: "Push the temporary Windows check branch without asking",
        at: 3,
        ...(allowance.startsWith("d:") ? { revision: 1 } : {}),
      };
      const allowed = { ...ctx, allowances: [yes] };
      const proposedInput = { kind: "request" as const, request: { ...request, allowance } };
      expect(() => recordValidation(plan(), proposedInput, ctx)).toThrow(
        "infinitary-card-axi emit.validation_request",
      );
      const publication = { ...proposedInput.request, prerequisitePublication: true };
      expect(() =>
        recordValidation(plan(), { kind: "request", request: publication }, allowed),
      ).toThrow("Prerequisite publication needs its own approval");
      const { allowance: _allowance, ...cardOnly } = publication;
      const requestedPublication = recordValidation(
        plan(),
        { kind: "request", request: cardOnly },
        allowed,
      );
      expect(approve(review(requestedPublication), publication.id).permissions[0]?.state).toBe(
        "approved",
      );
      const proposed = recordValidation(plan(), proposedInput, allowed);
      const start = {
        kind: "effect-state" as const,
        request: request.id,
        state: "started" as const,
        evidence: "Push begins.",
      };
      expect(() => recordValidation(proposed, start, allowed)).toThrow("clear this exact action");
      const cleared = review(proposed);
      expect(() => recordValidation(cleared, start, ctx)).toThrow(
        "infinitary-card-axi emit.validation_request",
      );
      const changed = {
        ...yes,
        at: yes.revision ? yes.at : yes.at + 1,
        ...(yes.revision ? { revision: 2 } : {}),
      };
      expect(() => recordValidation(cleared, start, { ...ctx, allowances: [changed] })).toThrow(
        "infinitary-card-axi emit.validation_request",
      );
      const card = {
        kind: "decision" as const,
        card: "one-off",
        action: "yes",
        request: request.id,
      };
      expect(() =>
        recordValidation(cleared, card, { ...allowed, decision: { offer: "offer" } }),
      ).toThrow("without a card");
      expect(approve(cleared, request.id).permissions[0]?.state).toBe("approved");
      const started = recordValidation(cleared, start, allowed);
      expect(started.permissions[0]).toMatchObject({
        state: "started",
        yes: allowance,
        answer: { label: yes.words },
      });
      const summary = liveValidationSummary(started, head, false);
      const kind = allowance.startsWith("d:")
        ? "Your standing direction"
        : allowance === "standing"
          ? "Your standing reply"
          : "Your yes on a card";
      expect(validationCard(summary)).toContain(`${kind}: “${yes.words}” · 1 run`);
      expect(validationCard(summary)).not.toContain(`>${allowance} ·`);
      expect(validationMarkdown(summary)).not.toContain(yes.words);
      expect(started.permissions[0]?.decision).toBeUndefined();
      const unknown = recordValidation(started, { ...start, state: "unknown" }, allowed);
      expect(() => recordValidation(unknown, start, allowed)).toThrow("once");
      expect(() =>
        recordValidation(
          unknown,
          { ...proposedInput, request: { ...proposedInput.request, id: "another-id" } },
          allowed,
        ),
      ).toThrow("earlier identical write");
    },
  );

  it("asks about each persistent effect after exact code clearance and never repeats an unknown outcome", () => {
    const request = {
      kind: "effect" as const,
      id: "shared-record",
      head,
      forgeWrite: {
        host: "github.com",
        method: "POST" as const,
        path: "/repos/octo/meter/issues/1/comments",
        bodyDigest: createHash("sha256")
          .update(JSON.stringify({ body: "Keyboard validation record" }))
          .digest("hex"),
      },
      scenario: scenario.id,
      action: "Create one keyboard test record",
      destination: "Disposable shared staging project",
      audience: "Project collaborators",
      visibility: "others" as const,
      persistent: true,
      purpose: "Check the real service boundary",
      lastingEffects: "One shared record and its audit entry",
      cleanup: "Delete the record after reading the result; the audit remains",
      access: "Disposable test account",
      preChange: false,
      prerequisitePublication: false,
    };
    const proposed = recordValidation(plan(), { kind: "request", request }, ctx);
    expect(() => approve(proposed, request.id)).toThrow("reviewer must clear");
    const cleared = review(proposed);
    const granted = approve(cleared, request.id);
    const started = recordValidation(
      granted,
      {
        kind: "effect-state",
        request: request.id,
        state: "started",
        evidence: "Begin the one approved action.",
      },
      ctx,
    );
    const unknown = recordValidation(
      started,
      {
        kind: "effect-state",
        request: request.id,
        state: "unknown",
        evidence: "The service disconnected without a receipt.",
      },
      ctx,
    );
    expect(() =>
      recordValidation(
        unknown,
        { kind: "effect-state", request: request.id, state: "started", evidence: "Try it again." },
        ctx,
      ),
    ).toThrow("once");
    const repeated = { ...request, id: "another-request-id" };
    expect(() => recordValidation(unknown, { kind: "request", request: repeated }, ctx)).toThrow(
      "reconcile",
    );
    // INF-16179: the same write asked again while the first stands approved puts up no second card.
    expect(() => recordValidation(granted, { kind: "request", request: repeated }, ctx)).toThrow(
      "already approved shared-record",
    );
    // Two independently approved requests of the same bytes, the second asked while the check read
    // otherwise, still cannot replay an unresolved identical write.
    const reworded = (state: LiveValidation, expected: string) =>
      recordValidation(
        state,
        {
          kind: "plan",
          previousRevision: state.scenarioRevision,
          reason: "The captain asked for keyboard access.",
          scenarios: [{ ...scenario, expected }],
        },
        ctx,
      );
    const second = approve(
      review(
        recordValidation(
          reworded(granted, "The card closes and focus returns to the composer."),
          { kind: "request", request: repeated },
          ctx,
        ),
      ),
      repeated.id,
    );
    const firstStarted = recordValidation(
      review(reworded(second, scenario.expected)),
      {
        kind: "effect-state",
        request: request.id,
        state: "started",
        evidence: "The first request started.",
      },
      ctx,
    );
    expect(() =>
      recordValidation(
        firstStarted,
        {
          kind: "effect-state",
          request: repeated.id,
          state: "started",
          evidence: "Try the same bytes under another identity.",
        },
        ctx,
      ),
    ).toThrow("reconcile");
    expect(() =>
      recordValidation(
        granted,
        { kind: "effect-state", request: request.id, state: "started", evidence: "Changed code." },
        { ...ctx, head: later },
      ),
    ).toThrow("current version");
    expect(() =>
      recordValidation(
        granted,
        { kind: "request", request: { ...request, destination: "Another staging project" } },
        ctx,
      ),
    ).toThrow("fresh captain answer");
    expect(acceptedValidation(granted, head).ready).toBe(false);
  });

  it("keeps old proof readable without presenting it as the current version's result", () => {
    // INF-125: an exact-version result must not describe a changed version as demonstrated.
    const state = review(run(plan()));
    const current = liveValidationSummary(state, head, false)!;
    const changed = liveValidationSummary(state, later, false)!;
    expect(changed.label).not.toBe(current.label);
    expect(changed.rows[0]!.result).not.toBe(current.rows[0]!.result);
    expect(changed.rows[0]!.evidence).toEqual(current.rows[0]!.evidence);
  });

  it("does not let a reviewer run, grant consent, or review a different assigned pair", () => {
    const state = plan();
    expect(() =>
      recordValidation(
        state,
        {
          kind: "plan",
          previousRevision: 1,
          reason: "Remove the difficult scenario.",
          scenarios: [],
        },
        { ...ctx, reviewer: "reviewer" },
      ),
    ).toThrow("never records");
    expect(() => review(run(state), head, { revision: 7 })).toThrow("assigned");
    const gap = askGap(run(state, head, true));
    const unanswered = recordValidation(
      gap,
      { kind: "decision", request: "no-device", card: "ask", action: "accept" },
      { ...ctx, decision: { offer: "shown-offer" } },
    );
    expect(
      decideValidation(unanswered, {
        card: "ask",
        offer: "another-offer",
        action: "accept",
        label: "Accept",
        head,
        at: 2,
      }).permissions[0]?.state,
    ).toBe("requested");
  });

  it("INF-1875: the typed review is the verdict, so it cannot contradict its findings, and keeps findings and risk", () => {
    const state = run(plan());
    const blocking = {
      id: "F1",
      severity: "error" as const,
      file: "src/x.ts",
      line: 12,
      text: "the flush races the read",
      action: "auto-fix" as const,
    };
    const note = {
      id: "F2",
      severity: "info" as const,
      text: "a tradeoff worth noting",
      action: "no-op" as const,
    };
    expect(() => review(state, head, { code: "clear", findings: [blocking] })).toThrow(
      "contradicts a finding that blocks",
    );
    expect(() => review(state, head, { code: "findings", findings: [note] })).toThrow(
      "needs a finding that blocks",
    );
    expect(() => review(state, head, { code: "findings" })).toThrow("needs a finding that blocks");
    const kept = review(state, head, {
      code: "findings",
      findings: [blocking, note],
      risk: { level: "medium", why: "one production line moves." },
    });
    expect(kept.reviews.at(-1)).toMatchObject({
      code: "findings",
      findings: [blocking, note],
      risk: { level: "medium", why: "one production line moves." },
    });
    // Info findings ride a clear review; a blocked review needs none.
    expect(review(state, head, { code: "clear", findings: [note] }).reviews.at(-1)?.code).toBe(
      "clear",
    );
    expect(review(state, head, { code: "blocked" }).reviews.at(-1)?.code).toBe("blocked");
  });

  // INF-2672, the captain's direction A: "review the code first, prove once, and the reviewer
  // reads that proof once"; a wording-only commit "keeps the proof already run; the reviewer
  // confirms it reaches no scenario".
  it("INF-2672: a wording commit keeps the proof a review at its version judged, and a version no review judged does not", () => {
    const proved = review(run(plan()));
    expect(acceptedValidation(proved, later).ready).toBe(false);
    const kept = review(proved, later);
    expect(acceptedValidation(kept, later)).toMatchObject({
      ready: true,
      label: "Demonstrated for this version",
    });
    expect(kept.runs).toHaveLength(1);
    expect(liveValidationSummary(kept, later, false)!.rows[0]!.result).toBe("Passed live");
    // A difference that reaches the scenario leaves it for the builder to rerun.
    const reached = review(proved, later, {
      coverage: "missing",
      omitted: ["The repair changes the Close button the scenario presses."],
      verdict: "inconclusive",
    });
    expect(acceptedValidation(reached, later).ready).toBe(false);
  });

  it("INF-2672: INF-1892's seven review rounds record one proof run and one proof read, not seven of each", () => {
    // INF-1892 took six findings rounds - two code fixes, then docs, comments, docs and
    // design wording - before its pass; each made a new version.
    const versions = ["1", "2", "3", "4", "5", "6", "7"].map((digit) => digit.repeat(40));
    const blocking = {
      id: "F1",
      severity: "warning" as const,
      text: "a stale sentence",
      action: "auto-fix" as const,
    };
    let state = plan();
    for (const version of versions.slice(0, 6))
      state = review(state, version, {
        code: "findings",
        findings: [blocking],
        coverage: "complete",
        verdict: "inconclusive",
        reason: "Proof runs after the code passes.",
      });
    const passed = versions[6]!;
    state = review(state, passed, {
      verdict: "inconclusive",
      reason: "Proof runs after the code passes.",
    });
    expect(acceptedValidation(state, passed).ready).toBe(false);
    state = review(run(state, passed), passed);
    expect(acceptedValidation(state, passed).ready).toBe(true);
    expect(state.runs).toHaveLength(1);
    expect(state.reviews.filter((item) => item.revision > 0)).toHaveLength(1);
  });
});

// Accepted live-validation view plan: public words never supply result, count or file identity.
describe("public validation table", () => {
  const publicRows = [
    {
      id: scenario.id,
      scenario: "Close a card by keyboard",
      evidence: "The card closed and focus returned to the message box.",
    },
  ];
  it("uses recorded results and counts with public words in both renderings", () => {
    const state = review(run(plan()));
    const summary = presentationValidation(state, head, publicRows)!;
    expect(summary).toMatchObject({
      live: 1,
      total: 1,
      verdict: "go",
      rows: [
        {
          id: scenario.id,
          action: publicRows[0]?.scenario,
          result: "Passed live",
          reason: publicRows[0]?.evidence,
          evidence: [],
        },
      ],
    });
    const markdown = validationMarkdown(summary);
    const recorded = liveValidationSummary(state, head, false)?.rows[0];
    if (!recorded) throw new Error("The recorded scenario is missing.");
    const card = validationCard({
      ...summary,
      rows: summary.rows.map((row) => ({
        ...row,
        evidence: recorded.evidence,
      })),
    });
    expect(markdown).toContain("| Scenario | Result | Evidence |");
    expect(markdown).toContain("1 of 1 scenarios driven live in the product");
    expect(markdown).toContain(presentationMarkdownText(publicRows[0]!.evidence));
    expect(markdown).not.toContain("builder-proof.mp4");
    expect(card).toContain("Passed live");
    expect(card).toContain("The keyboard action and focus recovery");
    expect(pipelineAttestationSection(head, summary)).toContain(
      '"live_validation":{"verdict":"go","live":1,"total":1}',
    );
  });
  it.each([
    { rows: [] },
    { rows: [publicRows[0]!, publicRows[0]!] },
    { rows: [{ ...publicRows[0]!, id: "unknown" }] },
  ])("refuses missing, repeated or unknown public scenario ids", ({ rows }) => {
    expect(() => presentationValidation(review(run(plan())), head, rows)).toThrow(
      "one public validation row",
    );
  });
  it("keeps awaiting proof out of the table and stamp", () => {
    const summary = presentationValidation(run(plan()), head, publicRows)!;
    expect(summary.label).toBe("Awaiting live validation");
    expect(summary.rows).toEqual([]);
    expect(validationMarkdown(summary)).not.toContain("| Scenario |");
    expect(pipelineAttestationSection(head, summary)).not.toContain('"live_validation"');
  });
  it("does not turn an accepted gap into a pass", () => {
    const gap = askGap(run(plan(), head, true));
    const granted = approve(gap, "no-device");
    const summary = presentationValidation(review(granted), head, publicRows)!;
    expect(summary).toMatchObject({
      live: 0,
      total: 1,
      rows: [{ result: "Accepted without live proof" }],
    });
    expect(summary.rows[0]?.reason).toMatch(/^Accepted without live proof/);
    expect(validationMarkdown(summary)).not.toContain("✅");
  });
  it("keeps no-surface and no-record changes distinct", () => {
    const state = noSurfaceProof(head);
    const summary = presentationValidation(state, head, [])!;
    expect(summary.label).toBe("No running surface");
    expect(validationMarkdown(summary)).toContain(
      presentationMarkdownText(state.reviews[0]!.reason),
    );
    expect(validationCard(summary)).not.toContain("<table");
    expect(presentationValidation(undefined, head, undefined)).toBeUndefined();
    expect(validationMarkdown(undefined)).toBe("");
  });
  it("counts supplementary scenarios without treating their supporting proof as live", () => {
    const state = review(run(plan()));
    const supplementary = { ...scenario, id: "device-input", importance: "supplementary" as const };
    state.scenarios.push(supplementary);
    state.runs[0]!.observations.push({
      scenario: supplementary.id,
      result: "untested",
      live: false,
      actual: "No device connected.",
      evidence: [],
      standIns: [],
      unproven: ["Device input"],
      attempted: ["Used the isolated window."],
      reason: "The device is unavailable.",
    });
    const rows = [
      ...publicRows,
      {
        id: supplementary.id,
        scenario: "Try device input",
        evidence: "No device connected; only the window ran.",
      },
    ];
    const summary = presentationValidation(state, head, rows)!;
    expect(summary).toMatchObject({ live: 1, total: 2 });
    expect(summary.rows[1]).toMatchObject({ supplementary: true, result: "Not run" });
    expect(validationMarkdown(summary)).toContain("(supplementary)");
  });
});

// INF-11899 part F (the captain's approved plan): plan live proof the checks
// can reach and judge it once. On INF-10458 seven runs, each restating all
// seven scenarios, went to proof reads that could only say inconclusive.
describe("reachable live proof", () => {
  it("a run with an unobserved required scenario and no gap request starts no proof read", () => {
    const held = run(plan(), head, true);
    expect(proofReadHold(held)?.scenarios).toEqual([scenario.id]);
    expect(proofReadHold(held)?.words).toContain("carriedFrom 1");
    expect(acceptedValidation(held, head)).toMatchObject({ ready: false, by: "crewmate" });
    expect(proofAwaitingReader(held, head)).toBeUndefined();
    const asked = askGap(held);
    expect(proofReadHold(asked)).toBeUndefined();
    expect(proofAwaitingReader(asked, head)).toEqual({ run: 1, head });
  });

  it("a complete run starts one", () => {
    const complete = run(plan());
    expect(proofReadHold(complete)).toBeUndefined();
    expect(proofAwaitingReader(complete, head)).toEqual({ run: 1, head });
  });

  it("a carried scenario keeps its earlier evidence", () => {
    const first = run(plan());
    const carry = (state: LiveValidation, from: number, id: string) =>
      recordValidation(
        state,
        {
          kind: "run",
          id,
          head: later,
          scenarioRevision: state.scenarioRevision,
          completion: "complete",
          verdict: "go",
          reason: "The change since reaches no scenario.",
          observations: [{ scenario: scenario.id, carriedFrom: from }],
          evidence: [],
        },
        { ...ctx, head: later },
      );
    const carried = carry(first, 1, "run-2");
    const earlier = first.runs[0]!.observations[0]!;
    const kept = carried.runs[1]!.observations[0]!;
    expect(kept).toEqual({ ...earlier, carriedFrom: 1 });
    expect(observationEvidence(carried, carried.runs[1], kept).map((item) => item.id)).toEqual([
      "recording",
    ]);
    expect(liveValidationSummary(carried, later, false)?.rows[0]?.evidence[0]?.id).toBe(
      "recording",
    );
    expect(runWithCarried(carried, carried.runs[1]).map((item) => item.revision)).toEqual([1, 2]);
    expect(carry(carried, 2, "run-3").runs[2]!.observations[0]!.carriedFrom).toBe(1);
    expect(() => carry(carried, 7, "run-3")).toThrow("carriedFrom 7 names no recorded run");
    // Naming how a scenario is observed does not change what it claims.
    const observer = recordValidation(
      carried,
      {
        kind: "plan",
        previousRevision: 1,
        reason: "A journey observes it.",
        scenarios: [{ ...scenario, observedBy: "The focus journey" }],
      },
      ctx,
    );
    expect(carry(observer, 1, "run-3").runs[2]!.observations[0]!.carriedFrom).toBe(1);
    const replanned = recordValidation(
      carried,
      {
        kind: "plan",
        previousRevision: 1,
        reason: "The captain also asks for recovery.",
        scenarios: [{ ...scenario, expected: "Focus returns after a cancel too." }],
      },
      ctx,
    );
    expect(() => carry(replanned, 1, "run-3")).toThrow(
      `Scenario ${scenario.id} changed since run 1`,
    );
  });
});
