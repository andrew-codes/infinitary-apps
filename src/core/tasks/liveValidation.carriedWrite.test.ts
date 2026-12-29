import type { KeptValidationInput, LiveValidation } from "@shared/liveValidation";
import { validationAssignment } from "@shared/liveValidation";
import type { ReviewFinding } from "@shared/rigor";
import { describe, expect, it } from "vitest";
import {
  createEnvironment,
  environmentScopeScenario as environment,
  replayAgentsScenario as replay,
} from "../../../tests/helpers/liveValidation";
import { decideValidation, effectsAwaitingClearance, recordValidation } from "./liveValidation";

/**
 * INF-16179's goal: "A validation write's reviewer clearance and the captain's approval survive a
 * new commit or scenario revision that leaves the write's request, body and scenario unchanged, so
 * the captain is not asked again." On INF-16040 the captain approved the same two GitHub
 * environment writes four times. This bounded check walks every state an exact forge write reaches
 * from its request, through every order of these steps on the real record: a commit, a rewording of
 * the other check, rewordings of the write's own check, a review that clears the code and names the
 * write, one that clears the code and leaves it out, one with code findings, the card's binding, the
 * captain's yes or no, the start and its outcome, with either the same write asked a second time or
 * a run. Each step is held to these rules, worked out from the model below, never from the code:
 *
 * 1. Binding the card and the captain's yes count while the write's own check reads as it was
 *    asked and the reviewer's newest review cleared the code and named the write, whatever
 *    commits, runs or rewordings of other checks came since.
 * 2. The write starts only under those conditions and once the newest review of the version it
 *    starts at cleared the code there, and never beside an identical write with no outcome.
 * 3. The same write asked again for the same check is refused while an earlier one is asked or
 *    approved, so the captain gets no second card.
 * 4. INF-15068's agreement: a write counts as waiting for a review at a version exactly when the gate
 *    refuses its next step for want of one, the fact the host routes reviews from.
 *
 * Its fixture is INF-16040's environment write and its two checks, at that task's first two
 * versions.
 */
const HEADS = [
  "dd1d8369e4dabcd61f405c83387c6b8c80552e8b",
  "c724ccefc0dfb3c98b9ec9ba6685957e301b1a65",
];
const yes = {
  card: "d:intake-environment",
  at: 2,
  revision: 1,
  words: "Create the intake-agents environment for the shadow without asking",
};
const ownWording = [
  environment,
  { ...environment, expected: "The environment exists, admits only main and names no reviewers." },
];
const otherWording = [
  replay,
  { ...replay, expected: "No applicable case would send a reply its expectation drops." },
];
const finding: ReviewFinding = {
  id: "environment-token-scope",
  severity: "warning",
  text: "The intake plan's token still reaches every environment; scope it to intake-agents.",
  action: "auto-fix",
};

/** A write as the rules see it: how its own check read when asked, at which version, and its answer. */
type Write = {
  id: string;
  asked: number;
  at: number;
  phase: "requested" | "approved" | "declined" | "started" | "succeeded";
  bound: boolean;
  startedAt?: number;
};
type Model = {
  head: number;
  own: number;
  other: number;
  runs: number;
  writes: Write[];
  /** The newest review: its code, the writes it named and how the write's own check read then. */
  last?: { code: "clear" | "findings"; named: string[]; own: number };
  /** The newest review's code at each version. */
  codeAt: ("clear" | "findings" | null)[];
};
type Step = {
  name: string;
  real: (state: LiveValidation) => LiveValidation;
  /** The model after the step, or undefined when the rules refuse it. */
  expected: Model | undefined;
};

const context = (model: Model) => ({
  head: HEADS[model.head]!,
  deviceId: null,
  at: 1,
  allowances: [yes],
});

const cleared = (model: Model, write: Write) =>
  model.last?.code === "clear" &&
  model.last.named.includes(write.id) &&
  model.last.own === write.asked;

function next(model: Model, change: (draft: Model) => void): Model {
  const draft = structuredClone(model);
  change(draft);
  return draft;
}

function plan(
  state: LiveValidation | undefined,
  model: Model,
  own: number,
  other: number,
): LiveValidation {
  return recordValidation(
    state,
    {
      kind: "plan",
      previousRevision: state?.scenarioRevision ?? 0,
      reason: "The shadow needs its environment and its replay.",
      scenarios: [ownWording[own % 2]!, otherWording[other % 2]!],
    },
    context(model),
  );
}

function review(
  state: LiveValidation,
  model: Model,
  code: "clear" | "findings",
  names: boolean,
): LiveValidation {
  const head = HEADS[model.head]!;
  const assignment = validationAssignment(state, head);
  const input: Extract<KeptValidationInput, { kind: "review" }> = {
    kind: "review",
    head,
    revision: assignment.revision,
    code,
    findings: code === "findings" ? [finding] : [],
    coverage: "complete",
    coverageReason: "Both checks cover the captain's words.",
    effects: names ? assignment.effects : [],
    omitted: [],
    verdict: "inconclusive",
    reason: "Proof runs after the code passes.",
  };
  return recordValidation(state, input, {
    head,
    deviceId: null,
    at: 1,
    reviewer: "reviewer",
    assignment,
  });
}

function run(state: LiveValidation, model: Model): LiveValidation {
  const head = HEADS[model.head]!;
  return recordValidation(
    state,
    {
      kind: "run",
      id: `replay-${head.slice(0, 7)}`,
      head,
      scenarioRevision: state.scenarioRevision,
      completion: "complete",
      verdict: "inconclusive",
      reason: "The replay passed; the environment write still waits.",
      observations: [
        {
          scenario: environment.id,
          result: "untested",
          live: false,
          actual: "The intake-agents environment does not exist yet.",
          evidence: [],
          standIns: [],
          unproven: ["The environment admits only main."],
          attempted: ["Read the repository's environments: intake-agents is absent."],
          reason: "The environment write waits for its approval.",
        },
        {
          scenario: otherWording[model.other % 2]!.id,
          result: "pass",
          live: true,
          actual: "Every applicable case met its expectation.",
          evidence: ["replay-scores"],
          standIns: [],
          unproven: [],
          attempted: [],
        },
      ],
      evidence: [
        {
          id: "replay-scores",
          description: "Each case's score and cause from the replay",
          file: "replay-scores.json",
          digest: "e".repeat(64),
          bytes: 4096,
        },
      ],
    },
    context(model),
  );
}

/** How many requests of the write and runs a walk takes; the state space grows past a minute beyond them. */
type Bound = { writes: number; runs: number };

function steps(model: Model, allowance: boolean, bound: Bound): Step[] {
  const all: Step[] = [];
  if (model.head < HEADS.length - 1)
    all.push({
      name: "commit",
      real: (state) => state,
      expected: next(model, (draft) => {
        draft.head++;
      }),
    });
  all.push({
    name: "reword own",
    real: (state) => plan(state, model, model.own + 1, model.other),
    expected: next(model, (draft) => {
      draft.own = (draft.own + 1) % 2;
    }),
  });
  if (model.other < 1)
    all.push({
      name: "reword other",
      real: (state) => plan(state, model, model.own, model.other + 1),
      expected: next(model, (draft) => {
        draft.other++;
      }),
    });
  if (model.runs < bound.runs)
    all.push({
      name: "run",
      real: (state) => run(state, model),
      expected: next(model, (draft) => {
        draft.runs++;
      }),
    });
  for (const [name, code, names] of [
    ["review clears and names", "clear", true],
    ["review clears and leaves out", "clear", false],
    ["review finds", "findings", false],
  ] as const)
    all.push({
      name,
      real: (state) => review(state, model, code, names),
      expected: next(model, (draft) => {
        draft.last = {
          code,
          named: names ? draft.writes.map((write) => write.id) : [],
          own: draft.own,
        };
        draft.codeAt[draft.head] = code;
      }),
    });
  if (model.writes.length < bound.writes) {
    const id = `effect-env-create-${model.writes.length + 1}`;
    const refused =
      model.writes.some(
        (write) =>
          (write.phase === "requested" || write.phase === "approved") && write.asked === model.own,
      ) || model.writes.some((write) => write.phase === "started");
    all.push({
      name: `ask ${id}`,
      real: (state) =>
        recordValidation(
          state,
          {
            kind: "request",
            request: {
              ...createEnvironment(HEADS[model.head]!, id),
              ...(allowance ? { allowance: yes.card } : {}),
            },
          },
          context(model),
        ),
      expected: refused
        ? undefined
        : next(model, (draft) => {
            draft.writes.push({
              id,
              asked: draft.own,
              at: draft.head,
              phase: "requested",
              bound: false,
            });
          }),
    });
  }
  model.writes.forEach((write, index) => {
    const asIs = write.asked === model.own && cleared(model, write);
    const set = (change: (draft: Write) => void) =>
      next(model, (draft) => change(draft.writes[index]!));
    const card = { card: `card-${write.id}`, offer: `offer-${write.id}` };
    if (write.phase === "requested")
      all.push({
        name: `bind ${write.id}`,
        real: (state) =>
          recordValidation(
            state,
            { kind: "decision", request: write.id, card: card.card, action: "create" },
            { ...context(model), decision: { offer: card.offer } },
          ),
        expected:
          !allowance && asIs
            ? set((draft) => {
                draft.bound = true;
              })
            : undefined,
      });
    if (write.phase === "requested" && write.bound)
      for (const action of ["create", "hold"])
        all.push({
          name: `captain ${action} ${write.id}`,
          real: (state) =>
            decideValidation(state, {
              ...card,
              action,
              label: action,
              head: HEADS[model.head]!,
              at: 4,
            }),
          expected:
            action === "hold"
              ? set((draft) => {
                  draft.phase = "declined";
                })
              : asIs
                ? set((draft) => {
                    draft.phase = "approved";
                  })
                : undefined,
        });
    if (write.phase === "approved" || (write.phase === "requested" && allowance))
      all.push({
        name: `start ${write.id}`,
        real: (state) =>
          recordValidation(
            state,
            {
              kind: "effect-state",
              request: write.id,
              state: "started",
              evidence: "Sent the PUT; the response was lost.",
            },
            context(model),
          ),
        expected:
          asIs &&
          model.codeAt[model.head] === "clear" &&
          !model.writes.some((other) => other !== write && other.phase === "started")
            ? set((draft) => {
                draft.phase = "started";
                draft.startedAt = model.head;
              })
            : undefined,
      });
    if (write.phase === "started")
      all.push({
        name: `outcome ${write.id}`,
        real: (state) =>
          recordValidation(
            state,
            {
              kind: "effect-state",
              request: write.id,
              state: "succeeded",
              evidence: "GitHub read back intake-agents admitting only main.",
            },
            context(model),
          ),
        expected: set((draft) => {
          draft.phase = "succeeded";
        }),
      });
  });
  return all;
}

const CLEARANCE =
  /must clear the code, or keep open the finding|Code clearance for this exact effect changed|must clear this exact action|must clear the code at the current version/;

/** Whether the gate refuses a write's next step at `at` for want of a review clearing it there. */
function gateHolds(state: LiveValidation, id: string, at: string): boolean {
  const ctx = { head: at, deviceId: null, at: 1, allowances: [yes] };
  const refusedForClearance = (attempt: () => unknown) => {
    try {
      attempt();
      return false;
    } catch (caught) {
      return caught instanceof Error && CLEARANCE.test(caught.message);
    }
  };
  const permission = state.permissions.find((item) => item.request.id === id);
  const bind = refusedForClearance(() =>
    recordValidation(
      state,
      { kind: "decision", request: id, card: "ask-again", action: "create" },
      { ...ctx, decision: { offer: "offer-again" } },
    ),
  );
  const click =
    permission?.decision !== undefined &&
    refusedForClearance(() =>
      decideValidation(state, {
        card: permission.decision?.card ?? "",
        offer: permission.decision?.offer ?? "",
        action: permission.decision?.action ?? "",
        label: "Create it",
        head: at,
        at: 9,
      }),
    );
  const start = refusedForClearance(() =>
    recordValidation(
      state,
      { kind: "effect-state", request: id, state: "started", evidence: "Sent the PUT." },
      ctx,
    ),
  );
  return bind || click || start;
}

describe("INF-16179: an exact write's clearance and yes carry across changes that leave it alone", () => {
  it("holds the record to the rules in every state the steps reach", () => {
    const reached = {
      states: 0,
      steps: 0,
      refused: 0,
      clickAfterCommit: 0,
      clickAfterRewording: 0,
      clickAfterRun: 0,
      startLater: 0,
      startRefusedForCode: 0,
      askAgainRefused: 0,
      waiting: 0,
    };
    for (const bound of [
      { writes: 2, runs: 0 },
      { writes: 1, runs: 1 },
    ])
      for (const allowance of [false, true]) {
        const initial: Model = {
          head: 0,
          own: 0,
          other: 0,
          runs: 0,
          writes: [
            { id: "effect-env-create-1", asked: 0, at: 0, phase: "requested", bound: false },
          ],
          codeAt: HEADS.map(() => null),
        };
        const planned = plan(undefined, initial, 0, 0);
        const asked = recordValidation(
          planned,
          {
            kind: "request",
            request: {
              ...createEnvironment(HEADS[0]!),
              ...(allowance ? { allowance: yes.card } : {}),
            },
          },
          context(initial),
        );
        const seen = new Set<string>();
        const queue: { model: Model; state: LiveValidation; path: string[] }[] = [
          { model: initial, state: asked, path: [] },
        ];
        while (queue.length) {
          const { model, state, path } = queue.shift()!;
          const key = JSON.stringify(model);
          if (seen.has(key)) continue;
          seen.add(key);
          reached.states++;
          const where = `allowance ${allowance}, after ${path.join(", ") || "the request"}`;

          // Rule 4 at the version the next step acts at.
          const at = HEADS[model.head]!;
          const waiting = effectsAwaitingClearance(state, at).map((item) => item.request.id);
          const held = model.writes
            .map((write) => write.id)
            .filter((id) => gateHolds(state, id, at));
          expect(waiting, where).toEqual(held);
          reached.waiting += waiting.length;

          for (const step of steps(model, allowance, bound)) {
            reached.steps++;
            let after: LiveValidation | undefined;
            let refusal = "";
            try {
              after = step.real(state);
            } catch (caught) {
              refusal = caught instanceof Error ? caught.message : String(caught);
            }
            const label = `${where}: ${step.name}`;
            expect(after === undefined ? `refused: ${refusal}` : "accepted", label).toEqual(
              step.expected ? "accepted" : expect.stringMatching(/^refused/),
            );
            if (!step.expected || !after) {
              reached.refused++;
              if (step.name.startsWith("start") && /current version/.test(refusal))
                reached.startRefusedForCode++;
              if (step.name.startsWith("ask")) reached.askAgainRefused++;
              continue;
            }
            const id = step.name.split(" ").at(-1);
            if (step.name.startsWith("captain create")) {
              const write = model.writes.find((item) => item.id === id)!;
              if (model.head !== write.at) reached.clickAfterCommit++;
              if (model.other > 0) reached.clickAfterRewording++;
              if (model.runs > 0) reached.clickAfterRun++;
            }
            if (step.name.startsWith("start")) {
              const write = model.writes.find((item) => item.id === id)!;
              const permission = after.permissions.find((item) => item.request.id === id);
              // The version it started at is kept when it is not the one it was asked at.
              expect(permission?.startHead, label).toBe(
                model.head === write.at ? undefined : HEADS[model.head],
              );
              if (model.head !== write.at) reached.startLater++;
            }
            if (!seen.has(JSON.stringify(step.expected)))
              queue.push({ model: step.expected, state: after, path: [...path, step.name] });
          }
        }
      }
    // Every rule is reached both ways, so the agreement never rests only on cases where nothing
    // could happen.
    for (const [name, count] of Object.entries(reached)) expect(count, name).toBeGreaterThan(0);
  });
});

describe("INF-18704: a write's path is read as the gateway sends it", () => {
  const model: Model = { head: 0, own: 0, other: 0, runs: 0, writes: [], codeAt: [null, null] };
  const planned = () => plan(undefined, model, 0, 0);
  const slashless = (id: string) => {
    const asked = createEnvironment(HEADS[0]!, id);
    return {
      ...asked,
      forgeWrite: { ...asked.forgeWrite, path: asked.forgeWrite.path.slice(1) },
    };
  };

  it("keeps a write asked without its leading slash as the path that is sent", () => {
    const state = recordValidation(
      planned(),
      { kind: "request", request: slashless("effect-env-create-1") },
      context(model),
    );
    const kept = state.permissions[0]?.request;
    expect(kept?.kind === "effect" && kept.forgeWrite?.path).toBe(
      createEnvironment(HEADS[0]!).forgeWrite.path,
    );
    // The same request sent again under its id is the same request, not a changed one.
    const again = recordValidation(
      state,
      { kind: "request", request: slashless("effect-env-create-1") },
      context(model),
    );
    expect(again.permissions).toEqual(state.permissions);
  });

  it("matches a write recorded before paths were kept as sent", () => {
    const state = planned();
    const older = recordValidation(
      state,
      { kind: "request", request: createEnvironment(HEADS[0]!) },
      context(model),
    );
    const request = older.permissions[0]!.request;
    if (request.kind !== "effect" || !request.forgeWrite) throw new Error("an effect");
    request.forgeWrite.path = request.forgeWrite.path.slice(1);
    expect(() =>
      recordValidation(
        older,
        { kind: "request", request: createEnvironment(HEADS[0]!, "effect-env-create-2") },
        context(model),
      ),
    ).toThrow("effect-env-create-1 already asks about this same write");
  });
});
