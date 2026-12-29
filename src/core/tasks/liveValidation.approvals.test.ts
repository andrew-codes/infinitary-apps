import {
  acceptedValidation,
  checkApproval,
  type KeptValidationInput,
  type LiveValidation,
  type ValidationScenario,
} from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { ctx, head, later, review, scenario } from "../../../tests/helpers/keyboardCloseValidation";
import { decideValidation, recordValidation, retiredCheckAsks } from "./liveValidation";

// INF-1824's accepted plan, built from the three records that drew it: one
// approval per check, a version's gaps on one checklist, accepted gaps that last.
describe("INF-1824: one approval per check and one card for a version's gaps", () => {
  const third = "d".repeat(40);
  const claudeCheck: ValidationScenario = {
    id: "claude-real-turn",
    source: "Prove a real Claude crewmate follows the new instruction.",
    importance: "required",
    action: "Run one crewmate turn on a real Claude model through the app.",
    expected: "The crewmate records one typed request instead of a prose ask.",
    adverse: "A scripted model would prove only the host's behavior.",
    environment: "Hermetic app home with the captain's own Claude sign-in.",
    signal: "The task record holds the typed request.",
    boundary: "A real Claude model",
    resources: "Your Claude sign-in, through the app, for real model turns",
    cost: "One crewmate turn of your Claude plan's allowance, about five minutes",
  };
  const codexCheck: ValidationScenario = {
    ...claudeCheck,
    id: "codex-real-turn",
    action: "Run one crewmate turn on a real Codex model through the app.",
    boundary: "A real Codex model",
    resources: "Your Codex sign-in, through the app, for real model turns",
    cost: "One crewmate turn of your Codex plan's allowance, about five minutes",
  };
  const planned = (scenarios: ValidationScenario[], state?: LiveValidation, at = head) =>
    recordValidation(
      state,
      {
        kind: "plan",
        previousRevision: state?.scenarioRevision ?? 0,
        reason: "The captain asked for proof on real models.",
        scenarios,
      },
      { ...ctx, head: at },
    );
  // The yeses the task keeps, as TaskDeliveries.decideLiveValidation keeps
  // each yes to a check (INF-4446), none taken back.
  const kept = (state: LiveValidation) =>
    state.permissions.flatMap((item) =>
      item.yes
        ? [{ card: item.yes, words: item.answer?.label ?? "", at: item.answer?.at ?? 0 }]
        : [],
    );
  const observed = (
    state: LiveValidation,
    at: string,
    id: string,
    untested: string[] = [],
    allowances: (ReturnType<typeof kept>[number] & { revision?: number })[] = kept(state),
  ) =>
    recordValidation(
      state,
      {
        kind: "run",
        id,
        head: at,
        scenarioRevision: state.scenarioRevision,
        completion: "complete",
        verdict: untested.length ? "inconclusive" : "go",
        reason: "Ran each check that could run.",
        observations: state.scenarios.map((check) =>
          untested.includes(check.id)
            ? {
                scenario: check.id,
                result: "untested" as const,
                live: false,
                actual: "It could not run here.",
                evidence: [],
                standIns: [],
                unproven: [check.expected],
                attempted: ["A hermetic stand-in, which cannot reach the boundary."],
                missingCapability: check.boundary,
                reason: `${check.boundary} is not reachable from this computer.`,
              }
            : {
                scenario: check.id,
                result: "pass" as const,
                live: true,
                actual: check.expected,
                evidence: ["transcript"],
                standIns: [],
                unproven: [],
                attempted: [],
              },
        ),
        evidence: [
          {
            id: "transcript",
            description: "The run's transcript",
            file: "transcript.txt",
            digest: "e".repeat(64),
            bytes: 2048,
          },
        ],
      },
      { ...ctx, head: at, allowances },
    );
  const ask = (state: LiveValidation, request: KeptValidationInput, at = head) =>
    recordValidation(state, request, { ...ctx, head: at, allowances: kept(state) });
  function decide(
    state: LiveValidation,
    card: string,
    requests: string[],
    at = head,
    ticked?: string[],
  ) {
    let bound = state;
    for (const request of requests)
      bound = recordValidation(
        bound,
        { kind: "decision", request, card, action: "accept" },
        { ...ctx, head: at, decision: { offer: `${card}-offer` } },
      );
    return decideValidation(bound, {
      card,
      offer: `${card}-offer`,
      action: "accept",
      label: "Accept",
      head: at,
      at: 5,
      ...(ticked ? { ticked } : {}),
    });
  }
  const answeredCards = (state: LiveValidation) =>
    new Set(state.permissions.flatMap((item) => (item.answer ? [item.decision?.card] : []))).size;
  const gapRequest = (state: LiveValidation, scenarioId: string, id: string, at = head) => {
    const observation = state.runs
      .at(-1)!
      .observations.find((item) => item.scenario === scenarioId)!;
    return {
      kind: "request" as const,
      request: {
        kind: "gap" as const,
        id,
        head: at,
        scenario: scenarioId,
        missingCapability: observation.missingCapability!,
        reason: observation.reason!,
        alternatives: [
          { attempted: "A hermetic stand-in", result: "It cannot reach the boundary." },
        ],
        remedies: ["Run it where the boundary is reachable."],
      },
    };
  };

  it("INF-1723: script fixes and reruns ride the first approval, so its checks take two approvals, not eight", () => {
    let state = planned([claudeCheck]);
    expect(() => observed(state, head, "before-approval")).toThrow("needs your approval");
    state = decide(
      ask(state, {
        kind: "request",
        request: { kind: "check", id: "claude-run", head, scenario: claudeCheck.id },
      }),
      "approve-claude-run",
      ["claude-run"],
    );
    // Script fixes, a rerun and a model the captain picked: no new ask.
    state = observed(state, head, "first-run");
    state = observed(state, later, "after-script-fix");
    state = observed(state, later, "run-once-more");
    state = observed(
      planned([{ ...claudeCheck, action: "Run one turn on Sonnet, as you picked." }], state, third),
      third,
      "sonnet-run",
    );
    expect(() =>
      ask(
        state,
        {
          kind: "request",
          request: { kind: "check", id: "claude-again", head: third, scenario: claudeCheck.id },
        },
        third,
      ),
    ).toThrow("without asking again");
    // A check that declares another sign-in asks once.
    state = planned([claudeCheck, codexCheck], state, third);
    expect(() => observed(state, third, "codex-unapproved")).toThrow(codexCheck.id);
    state = decide(
      ask(
        state,
        {
          kind: "request",
          request: { kind: "check", id: "codex-run", head: third, scenario: codexCheck.id },
        },
        third,
      ),
      "codex-run-consent",
      ["codex-run"],
      third,
    );
    state = observed(state, third, "both-models");
    expect(answeredCards(state)).toBe(2);
    // Declaring a run that costs more ends the approval until a new answer.
    const costlier = planned(
      [{ ...claudeCheck, cost: "Ten crewmate turns of your Claude plan's allowance" }, codexCheck],
      state,
      third,
    );
    expect(costlier.permissions.find((item) => item.request.id === "claude-run")?.state).toBe(
      "expired",
    );
    expect(() => observed(costlier, third, "costlier")).toThrow(claudeCheck.id);
  });

  it("INF-5122: a run that passed before its check approval is this version's proof once approved, with no second run", () => {
    // INF-4941: a Linux packages check passed on the reviewed version before its approval
    // and ran again for 113 minutes after it, on the same version, only to count.
    let state = planned([claudeCheck]);
    expect(() => observed(state, head, "passed-before-approval")).toThrow(
      "record that same run then",
    );
    state = decide(
      ask(state, {
        kind: "request",
        request: { kind: "check", id: "claude-run", head, scenario: claudeCheck.id },
      }),
      "approve-claude-run",
      ["claude-run"],
    );
    state = observed(state, head, "passed-before-approval");
    expect(state.runs.map((item) => [item.id, item.checkApprovals])).toEqual([
      ["passed-before-approval", ["claude-run"]],
    ]);
    // The proof read of that one run accepts the version.
    state = recordValidation(
      state,
      {
        kind: "review",
        head,
        revision: state.runs.at(-1)!.revision,
        code: "clear",
        coverage: "complete",
        coverageReason: "The check covers the captain's words.",
        effects: [],
        omitted: [],
        verdict: "go",
        reason: "The kept transcript shows the check passing at this version.",
      },
      {
        ...ctx,
        reviewer: "reviewer",
        assignment: {
          head,
          revision: state.runs.at(-1)!.revision,
          scenarioRevision: state.scenarioRevision,
          effects: [],
        },
      },
    );
    expect(acceptedValidation(state, head)).toMatchObject({
      ready: true,
      label: "Demonstrated for this version",
    });
  });

  // INF-11899 part G: a gap's yes counts after a commit too, while the gap it
  // showed still stands, so a builder's fix need not wait on its gap card.
  it("INF-6250 finding 2: a yes to a check or a standing gap counts after the crewmate commits again", () => {
    // INF-2279: the crewmate committed a repair while its check card waited,
    // and the captain's Allow click approved nothing.
    let state = observed(planned([claudeCheck, codexCheck]), head, "no-sign-ins", [
      claudeCheck.id,
      codexCheck.id,
    ]);
    state = ask(state, gapRequest(state, claudeCheck.id, "claude-gap"));
    state = ask(state, {
      kind: "request",
      request: { kind: "check", id: "codex-run", head, scenario: codexCheck.id },
    });
    for (const [request, card] of [
      ["claude-gap", "gap-card"],
      ["codex-run", "check-card"],
    ] as const)
      state = recordValidation(
        state,
        { kind: "decision", request, card, action: "accept" },
        { ...ctx, decision: { offer: `${card}-offer` } },
      );
    const click = (card: string) =>
      decideValidation(state, {
        card,
        offer: `${card}-offer`,
        action: "accept",
        label: "Allow",
        head: later,
        at: 5,
      });
    state = click("gap-card");
    expect(state.permissions.find((item) => item.request.id === "claude-gap")?.state).toBe(
      "approved",
    );
    state = click("check-card");
    expect(state.permissions.find((item) => item.request.id === "codex-run")).toMatchObject({
      state: "approved",
      yes: "check-card",
    });
    state = observed(state, later, "codex-at-repair", [claudeCheck.id]);
    expect(state.runs.at(-1)?.checkApprovals).toEqual(["codex-run"]);
  });

  // INF-9366 finding 2: on INF-8992 the crewmate reworded only its check's
  // signal while the card waited, and the captain's Allow 37 minutes later
  // was refused over words the card never showed.
  it("INF-9366 finding 2: a check card's yes counts through a rewording of fields it did not show", () => {
    let state = planned([claudeCheck]);
    state = recordValidation(
      ask(state, {
        kind: "request",
        request: { kind: "check", id: "claude-run", head, scenario: claudeCheck.id },
      }),
      { kind: "decision", request: "claude-run", card: "check-card", action: "accept" },
      { ...ctx, decision: { offer: "check-card-offer" } },
    );
    const reworded = planned(
      [
        {
          ...claudeCheck,
          signal: "The saved sheet's picture matches the copied one.",
          expected: "The copied sheet saves as a picture.",
        },
      ],
      state,
    );
    expect(retiredCheckAsks(state, reworded)).toEqual([]);
    state = decideValidation(reworded, {
      card: "check-card",
      offer: "check-card-offer",
      action: "accept",
      label: "Allow the check",
      head,
      at: 5,
    });
    expect(state.permissions.find((item) => item.request.id === "claude-run")).toMatchObject({
      state: "approved",
      yes: "check-card",
    });
    expect(observed(state, head, "after-rewording").runs.at(-1)?.checkApprovals).toEqual([
      "claude-run",
    ]);
  });

  it("INF-9366 finding 2: a plan that changes what a waiting check card showed, or drops the check, expires its ask then", () => {
    let state = planned([claudeCheck, codexCheck]);
    for (const [request, check, card] of [
      ["claude-run", claudeCheck, "claude-card"],
      ["codex-run", codexCheck, "codex-card"],
    ] as const)
      state = recordValidation(
        ask(state, {
          kind: "request",
          request: { kind: "check", id: request, head, scenario: check.id },
        }),
        { kind: "decision", request, card, action: "accept" },
        { ...ctx, decision: { offer: `${card}-offer` } },
      );
    const replanned = planned(
      [{ ...claudeCheck, action: "Run two crewmate turns on a real Claude model." }],
      state,
    );
    expect(retiredCheckAsks(state, replanned)).toEqual([
      {
        request: "claude-run",
        scenario: claudeCheck.id,
        card: { id: "claude-card", offer: "claude-card-offer" },
        changed: ["action"],
      },
      {
        request: "codex-run",
        scenario: codexCheck.id,
        card: { id: "codex-card", offer: "codex-card-offer" },
        changed: [],
      },
    ]);
    expect(replanned.permissions.map((item) => [item.request.id, item.state, item.answer])).toEqual(
      [
        ["claude-run", "expired", undefined],
        ["codex-run", "expired", undefined],
      ],
    );
    // A late click on the old card approves nothing.
    const late = decideValidation(replanned, {
      card: "claude-card",
      offer: "claude-card-offer",
      action: "accept",
      label: "Allow the check",
      head,
      at: 5,
    });
    expect(late.permissions.find((item) => item.request.id === "claude-run")?.state).toBe(
      "expired",
    );
    // A cost change is a shown field too.
    const costlier = planned(
      [{ ...claudeCheck, cost: "Two crewmate turns of your Claude plan's allowance" }, codexCheck],
      state,
    );
    expect(retiredCheckAsks(state, costlier).map((item) => [item.request, item.changed])).toEqual([
      ["claude-run", ["cost"]],
    ]);
  });

  // Formal verification, bounded check: every subset of five fields reworded
  // while the card waits, three the card shows and two it does not.
  it("INF-9366 finding 2: a waiting check card's yes counts exactly when no field it showed changed", () => {
    const rewordings: [keyof ValidationScenario, string][] = [
      ["action", "Run two crewmate turns on a real Claude model."],
      ["resources", "Your Claude and Codex sign-ins, through the app"],
      ["cost", "Two crewmate turns of your Claude plan's allowance"],
      ["signal", "The saved transcript names the typed request."],
      ["expected", "The crewmate records the request on its first turn."],
    ];
    const shown = new Set(["action", "resources", "cost"]);
    const asked = recordValidation(
      ask(planned([claudeCheck]), {
        kind: "request",
        request: { kind: "check", id: "claude-run", head, scenario: claudeCheck.id },
      }),
      { kind: "decision", request: "claude-run", card: "check-card", action: "accept" },
      { ...ctx, decision: { offer: "check-card-offer" } },
    );
    for (let mask = 0; mask < 1 << rewordings.length; mask++) {
      const changed = rewordings.filter((_, bit) => mask & (1 << bit));
      const reworded = planned(
        [{ ...claudeCheck, ...Object.fromEntries(changed) } as ValidationScenario],
        asked,
      );
      const changedShown = changed.map(([key]) => key).filter((key) => shown.has(key));
      expect(retiredCheckAsks(asked, reworded).map((item) => item.changed)).toEqual(
        changedShown.length ? [changedShown] : [],
      );
      const clicked = decideValidation(reworded, {
        card: "check-card",
        offer: "check-card-offer",
        action: "accept",
        label: "Allow the check",
        head,
        at: 5,
      });
      expect(clicked.permissions[0]?.state, `rewording ${changed.map(([key]) => key)}`).toBe(
        changedShown.length ? "expired" : "approved",
      );
    }
  });

  it("INF-9366 finding 2: a gap's click still compares every field of its check", () => {
    let state = observed(planned([claudeCheck]), head, "no-sign-in", [claudeCheck.id]);
    state = recordValidation(
      ask(state, gapRequest(state, claudeCheck.id, "claude-gap")),
      { kind: "decision", request: "claude-gap", card: "gap-card", action: "accept" },
      { ...ctx, decision: { offer: "gap-card-offer" } },
    );
    const reworded = planned(
      [{ ...claudeCheck, signal: "The saved sheet's picture matches the copied one." }],
      state,
    );
    expect(() =>
      decideValidation(reworded, {
        card: "gap-card",
        offer: "gap-card-offer",
        action: "accept",
        label: "Accept",
        head,
        at: 5,
      }),
    ).toThrow("The validation scenario changed");
  });

  it("FIRS-3: four gaps of one version share one checklist and the next round's gap takes a second card", () => {
    const checks = [
      "outside-prs-quick",
      "full-ci-label",
      "other-labels-inert",
      "main-newest-only",
    ].map((id) => ({ ...scenario, id, action: `Prove ${id} on the real repository's workflows.` }));
    let state = observed(
      planned(checks),
      head,
      "r1",
      checks.map((check) => check.id),
    );
    for (const check of checks) state = ask(state, gapRequest(state, check.id, `gap-${check.id}`));
    const ids = checks.map((check) => `gap-${check.id}`);
    // The captain unticks one row: it stays held.
    const partial = decide(state, "gaps-r1", ids, head, ids.slice(0, 3));
    expect(partial.permissions.map((item) => item.state)).toEqual([
      "approved",
      "approved",
      "approved",
      "declined",
    ]);
    state = decide(state, "gaps-r1", ids, head, ids);
    expect(state.permissions.every((item) => item.state === "approved")).toBe(true);
    const fork = { ...scenario, id: "trusted-write-fork", action: "Prove a fork cannot write." };
    state = observed(planned([...checks, fork], state, later), later, "r2", [
      ...checks.map((check) => check.id),
      fork.id,
    ]);
    state = decide(
      ask(state, gapRequest(state, fork.id, "gap-fork", later), later),
      "gaps-r2",
      ["gap-fork"],
      later,
    );
    expect(answeredCards(state)).toBe(2);
    expect(acceptedValidation(review(state, later), later).label).toBe(
      "Proceeding without live proof",
    );
    // An effect never rides a gap checklist.
    const single = observed(planned([checks[0]!]), head, "single", [checks[0]!.id]);
    const withGap = ask(single, gapRequest(single, checks[0]!.id, "gap-one"));
    const effect = recordValidation(
      withGap,
      {
        kind: "request",
        request: {
          kind: "effect",
          id: "shared-comment",
          head,
          scenario: checks[0]!.id,
          action: "Comment once on a test pull request",
          destination: "The project's repository",
          audience: "Project collaborators",
          visibility: "others",
          persistent: true,
          purpose: "Check the real workflow trigger",
          lastingEffects: "One comment",
          cleanup: "Delete the comment",
          access: "The app's GitHub sign-in",
          preChange: true,
          prerequisitePublication: false,
        },
      },
      ctx,
    );
    expect(() => decide(effect, "both", ["gap-one", "shared-comment"])).toThrow("only one");
  });

  it("INF-1731: a reworded check keeps its accepted gap, so the gap is asked about once", () => {
    const twoComputers = {
      ...scenario,
      id: "gap-two-computers",
      action: "Place a task on a second computer and read its result at home.",
      boundary: "Two real computers paired with each other",
    };
    let state = observed(planned([twoComputers]), head, "r1", [twoComputers.id]);
    state = decide(
      ask(state, gapRequest(state, twoComputers.id, "gap-two-computers")),
      "accept-4pm",
      ["gap-two-computers"],
    );
    state = planned(
      [
        {
          ...twoComputers,
          expected: "The result arrives.",
          signal: "It arrives.",
          boundary: "Two computers",
        },
      ],
      state,
      later,
    );
    state = review(observed(state, later, "r2", [twoComputers.id]), later);
    expect(acceptedValidation(state, later).label).toBe("Proceeding without live proof");
    expect(() =>
      ask(state, gapRequest(state, twoComputers.id, "gap-two-computers-r4", later), later),
    ).toThrow("stays accepted");
    expect(state.permissions.filter((item) => item.request.kind === "gap")).toHaveLength(1);
  });

  // INF-3751: an approval covers the captain's own words for what a run uses
  // and costs. Built from INF-3565's record, whose third plan paraphrased its
  // two approved checks' words and whose fourth put them back word for word.
  const forkCheck: ValidationScenario = {
    id: "reviewed-fork-approval",
    source:
      "Accepted piece A: a crewmate reads a fork and the captain's merge click queues that exact source/version.",
    importance: "required",
    action:
      "In the isolated actual app, review the fixture contribution, verify no queue mark before the captain's key, queue it and observe the approved version's later merge.",
    expected:
      "Only the reviewed source/version is queued and merged, with the approval durably retained.",
    adverse: "A changed source or later push cannot reuse the old approval.",
    environment:
      "Actual Electron app and git with scripted model and private HTTP host stand-ins on Linux.",
    signal: "Saved approval and receipt, exact-head queue mark and one merge payload.",
    boundary:
      "The app's review, consent, persistence and forge adapters; not real-host permissions or real-model judgment.",
    resources:
      "One task-branch journeys.yml request selecting only tests/e2e/request-merge.spec.ts on the project's existing Linux CI route, with disposable app homes, authored git data, local HTTP stand-ins and retained recordings/transcripts. The workflow run and artifacts are visible to project collaborators; no real contributor project, account data, signing or release resource is used.",
    cost: "One selected Linux journey workflow run and its artifact storage, using the project's existing runner capacity and CI allowance. No purchase, new paid service or release job is authorized. Exact dispatch requires separate reviewed effect consent.",
  };
  const storyCheck: ValidationScenario = {
    id: "contributor-story-preservation",
    source:
      "Accepted piece A and crew-title choice: keep contributor words and put the crew story in a comment and merged commit.",
    importance: "required",
    action:
      "Use the actual app on both host stand-ins to prepare and publish the fork story, queue the reviewed version and observe the final squash payload.",
    expected:
      "Contributor title/description stay unchanged, one story comment is confirmed, and the squash uses the crew story's title and summary.",
    adverse:
      "Lost publication responses are reconciled without duplicate comments; another source or version is refused.",
    environment:
      "Actual Electron app, git and publisher with private GitHub/GitLab HTTP stand-ins on Linux.",
    signal:
      "Host snapshots of request text, comments, queue mark, saved approval/receipt and squash payload.",
    boundary:
      "Actual app publication and approval paths with host stand-ins, not real-host authorization/event delivery.",
    resources:
      "The same single selected Linux journey run declared by reviewed-fork-approval, not a second request, plus local edited-test rounds under a declared load. It uses only disposable app data and local host stand-ins; workflow artifacts are visible to project collaborators.",
    cost: "No additional workflow request beyond the shared selected run. Local test rounds consume this computer's declared capacity. No purchase, real host project creation, signing or release job is authorized.",
  };
  const paraphrased = [
    {
      ...forkCheck,
      resources:
        "Existing approved isolated Linux workflow resources for this task; no real contributor account or request.",
      cost: "No more than one previously approved selected workflow run per execution.",
    },
    {
      ...storyCheck,
      resources:
        "Same previously approved isolated Linux resources and per-run cost for this task.",
      cost: "No more than one previously approved selected workflow run per execution.",
    },
  ];
  const checkAsk = (id: string, check: ValidationScenario, at = head): KeptValidationInput => ({
    kind: "request",
    request: { kind: "check", id, head: at, scenario: check.id },
  });
  const approvalStates = (state: LiveValidation) =>
    state.permissions.filter((item) => item.request.kind === "check").map((item) => item.state);
  const approvedThenParaphrased = () => {
    let state = planned([forkCheck, storyCheck]);
    state = decide(ask(state, checkAsk("piece-a-fork-proof-resources", forkCheck)), "fork", [
      "piece-a-fork-proof-resources",
    ]);
    state = decide(ask(state, checkAsk("piece-a-story-proof-resources", storyCheck)), "story", [
      "piece-a-story-proof-resources",
    ]);
    return planned(paraphrased, state);
  };

  it("INF-3751: a plan that puts the approved words back restores both approvals, with no new question", () => {
    const paraphrase = approvedThenParaphrased();
    expect(approvalStates(paraphrase)).toEqual(["expired", "expired"]);
    expect(() => observed(paraphrase, head, "paraphrased")).toThrow(forkCheck.id);
    const restored = planned([forkCheck, storyCheck], paraphrase, later);
    expect(approvalStates(restored)).toEqual(["approved", "approved"]);
    expect(observed(restored, later, "restored-words").runs.at(-1)?.id).toBe("restored-words");
    expect(() => ask(restored, checkAsk("fork-asked-again", forkCheck, later), later)).toThrow(
      "without asking again",
    );
    expect(answeredCards(restored)).toBe(2);
  });

  it("INF-3751: a record an earlier build left expired heals on its next write", () => {
    // The earlier build's fourth plan put the words back and left both
    // approvals expired, as INF-3565's saved record holds them.
    const saved = structuredClone(approvedThenParaphrased());
    saved.scenarioRevision += 1;
    saved.scenarios = [forkCheck, storyCheck];
    saved.plans.push({
      revision: saved.scenarioRevision,
      reason: "Restore the exact resource/cost wording for the two already approved checks.",
      scenarios: saved.scenarios,
      at: 1,
    });
    expect(approvalStates(saved)).toEqual(["expired", "expired"]);
    const healed = observed(saved, later, "after-restore");
    expect(approvalStates(healed)).toEqual(["approved", "approved"]);
    expect(healed.scenarioRevision).toBe(saved.scenarioRevision);
    expect(healed.stateRevision).toBeGreaterThan(saved.stateRevision ?? 0);
  });

  it("INF-3751: a newer no to the same words, the no itself and an ask whose card ended are never restored", () => {
    let state = planned([forkCheck, storyCheck]);
    for (const [id, check] of [
      ["fork-yes", forkCheck],
      ["fork-no", forkCheck],
      ["story-withdrawn", storyCheck],
    ] as const)
      state = recordValidation(
        ask(state, checkAsk(id, check)),
        { kind: "decision", request: id, card: id, action: "accept" },
        { ...ctx, decision: { offer: `${id}-offer` } },
      );
    const answered = (card: string, action: string, at: number) =>
      decideValidation(state, { card, offer: `${card}-offer`, action, label: action, head, at });
    state = answered("fork-yes", "accept", 5);
    state = answered("fork-no", "keep-held", 6);
    // As TaskDeliveries.expireValidationDecision leaves an ask whose card ended unanswered.
    const withdrawn = state.permissions.find((item) => item.request.id === "story-withdrawn");
    if (withdrawn) withdrawn.state = "expired";
    const restored = planned([forkCheck, storyCheck], planned(paraphrased, state));
    expect(approvalStates(restored)).toEqual(["expired", "declined", "expired"]);
    expect(() => observed(restored, head, "unapproved")).toThrow(forkCheck.id);
  });

  it("records repeated runner use under the same current direction, then refuses a revised direction even in the same timestamp", () => {
    const yes = {
      card: "d:windows-runners",
      at: 2,
      revision: 1,
      words: "Use the project's Windows runners without asking",
    };
    const approved = recordValidation(
      planned([claudeCheck]),
      {
        kind: "request",
        request: {
          kind: "check",
          id: "runner-approval",
          head,
          scenario: claudeCheck.id,
          allowance: yes.card,
        },
      },
      { ...ctx, allowances: [yes] },
    );
    expect(approved.permissions[0]?.decision).toBeUndefined();
    const first = observed(approved, head, "runner-one", [], [yes]);
    const second = observed(first, later, "runner-two", [], [yes]);
    expect(second.runs.map((run) => run.checkApprovals)).toEqual([
      ["runner-approval"],
      ["runner-approval"],
    ]);
    expect(() => observed(second, later, "revised", [], [{ ...yes, revision: 2 }])).toThrow(
      "captain still keeps",
    );
  });

  // INF-18616: a plan that changes one check of a waiting list takes the
  // card's buttons, so its other asks must be able to go up again as they are.
  it("INF-18616: a changed check on a list leaves the other ask waiting, and both go back up on that card after a commit", () => {
    const bind = (state: LiveValidation, requests: string[], at: string, offer: string) =>
      requests.reduce(
        (bound, request) =>
          recordValidation(
            bound,
            { kind: "decision", request, card: "list-card", action: "accept" },
            { ...ctx, head: at, decision: { offer } },
          ),
        state,
      );
    const request = (state: LiveValidation, id: string, check: ValidationScenario, at = head) =>
      ask(
        state,
        { kind: "request", request: { kind: "check", id, head: at, scenario: check.id } },
        at,
      );
    let state = request(planned([claudeCheck, codexCheck]), "claude-run", claudeCheck);
    state = bind(
      request(state, "codex-run", codexCheck),
      ["claude-run", "codex-run"],
      head,
      "first-offer",
    );
    const costlier = { ...claudeCheck, cost: "Two crewmate turns of your Claude plan's allowance" };
    const replanned = planned([costlier, codexCheck], state, later);
    expect(retiredCheckAsks(state, replanned)).toEqual([
      {
        request: "claude-run",
        scenario: claudeCheck.id,
        card: { id: "list-card", offer: "first-offer", waiting: ["codex-run"] },
        changed: ["cost"],
      },
    ]);
    const again = bind(
      request(replanned, "claude-twice", costlier, later),
      ["claude-twice", "codex-run"],
      later,
      "second-offer",
    );
    const answered = decideValidation(again, {
      card: "list-card",
      offer: "second-offer",
      action: "accept",
      label: "Approve",
      head: later,
      at: 5,
      ticked: ["claude-twice", "codex-run"],
    });
    expect(answered.permissions.map((item) => [item.request.id, item.state])).toEqual([
      ["claude-run", "expired"],
      ["codex-run", "approved"],
      ["claude-twice", "approved"],
    ]);
  });

  // INF-4446: a yes the captain already gave approves the check a crewmate
  // names it for, never past what the captain said since or a costlier run.
  it("INF-4446: a kept yes approves its named check only for the declared cost, and never over the captain's newer no", () => {
    const yes = { card: "card-yes", words: "Use my plan for real turns", at: 2 };
    const named = (state: LiveValidation, id: string) =>
      recordValidation(
        state,
        {
          kind: "request",
          request: { kind: "check", id, head, scenario: claudeCheck.id, allowance: yes.card },
        },
        { ...ctx, allowances: [yes] },
      );
    const approved = named(planned([claudeCheck]), "claude-yes");
    expect(checkApproval(approved, claudeCheck, [yes])?.answer?.label).toBe(yes.words);
    // A run that costs more than the check declared is not what the yes was named for.
    const costlierCheck = { ...claudeCheck, cost: "Ten turns of your plan" };
    const costlier = planned([costlierCheck], approved);
    expect(checkApproval(costlier, costlierCheck, [yes])).toBeUndefined();
    // The captain declined this check on a card after the yes.
    const asked = recordValidation(
      ask(planned([claudeCheck]), {
        kind: "request",
        request: { kind: "check", id: "claude-asked", head, scenario: claudeCheck.id },
      }),
      { kind: "decision", request: "claude-asked", card: "ask", action: "accept" },
      { ...ctx, decision: { offer: "ask-offer" } },
    );
    const declined = decideValidation(asked, {
      card: "ask",
      offer: "ask-offer",
      action: "keep-held",
      label: "Not now",
      head,
      at: yes.at + 1,
    });
    expect(() => named(declined, "claude-yes")).toThrow("declined this check after that yes");
  });
});
