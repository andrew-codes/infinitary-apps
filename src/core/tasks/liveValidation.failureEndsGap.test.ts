/**
 * INF-17655: a release's crash showed in the store's vitals while the check
 * that reads them had an accepted gap and no approval of its sign-in yet.
 * The failure could only be recorded as untested, so the gap outlived it and
 * the next build was refused a new question. The task's goal, as two rules
 * checked over every order of steps up to a bound on the real transitions:
 *
 * 1. Once a run records a check failing, no gap accepted before then stands
 *    for that check, whatever approval its resources have, and a later run
 *    that leaves it untested is held until the captain is asked again.
 * 2. A check is recorded passing only under an approval that covers it. A
 *    failure recorded without one names none, and one approved action backs
 *    one live observation.
 */
import {
  acceptedGap,
  type LiveValidation,
  proofReadHold,
  type ValidationObservation,
  type ValidationScenario,
} from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { approve, review } from "../../../tests/helpers/keyboardCloseValidation";
import { recordValidation } from "./liveValidation";

const HEADS = ["a", "b", "c", "d", "e", "f"].map((letter) => letter.repeat(40));
const headAt = (version: number) => HEADS[version] as string;

const VITALS: ValidationScenario = {
  id: "store-vitals",
  source: "Look at the store's crash reports before promoting a build.",
  importance: "required",
  action: "Read the store's vitals for the build testers use.",
  expected: "No crash is reported for the build.",
  adverse: "A crash the store reports for the build is a failure.",
  environment: "The store's console",
  signal: "The vitals page's crash list for the build",
  boundary: "The store's live console",
  resources: "Store console sign-in, read-only",
  cost: "No charge or store change",
};
/** Uses nothing to approve; its gap is accepted throughout and no step runs it. */
const READINGS: ValidationScenario = {
  id: "physical-readings",
  source: "Install the build on a real phone.",
  importance: "required",
  action: "Install the build from the store on a phone and read its version.",
  expected: "The phone shows the build's version.",
  adverse: "A phone left on the older build is a failure.",
  environment: "A tester's phone",
  signal: "The app's version screen",
  boundary: "A real phone",
};
const MISSING = "A report for this build";
const WHY = "The store shows nothing for this build yet.";

const ctx = (version: number) => ({ head: headAt(version), deviceId: null, at: 1 });
/** The yeses the task keeps, none taken back, which a check's approval rests on (INF-4446). */
const kept = (state: LiveValidation) =>
  state.permissions.flatMap((item) =>
    item.yes ? [{ card: item.yes, words: item.answer?.label ?? "", at: item.answer?.at ?? 0 }] : [],
  );

function planned(state: LiveValidation | undefined, version: number, resources: string) {
  return recordValidation(
    state,
    {
      kind: "plan",
      previousRevision: state?.scenarioRevision ?? 0,
      reason: "Release the phone app to testers.",
      scenarios: [{ ...VITALS, resources }, READINGS],
    },
    ctx(version),
  );
}

type Result = ValidationObservation["result"];

/** A run at `version` where the vitals check has `result` and the phone check stays untested. */
function ran(state: LiveValidation, version: number, result: Result, id: string) {
  const untested = (scenario: ValidationScenario): ValidationObservation => ({
    scenario: scenario.id,
    result: "untested",
    live: false,
    actual: "Nothing to read yet.",
    evidence: [],
    standIns: [],
    unproven: [scenario.expected],
    attempted: ["The automated checks"],
    missingCapability: MISSING,
    reason: WHY,
  });
  const seen = result !== "untested";
  return recordValidation(
    state,
    {
      kind: "run",
      id,
      head: headAt(version),
      scenarioRevision: state.scenarioRevision,
      completion: "complete",
      verdict: result === "fail" ? "no-go" : "inconclusive",
      reason: "Read what the store shows.",
      observations: [
        seen
          ? {
              scenario: VITALS.id,
              result,
              live: true,
              actual: result === "fail" ? "The store lists one crash in use." : VITALS.expected,
              evidence: ["vitals"],
              standIns: [],
              unproven: [],
              attempted: [],
            }
          : untested(VITALS),
        untested(READINGS),
      ],
      evidence: seen
        ? [
            {
              id: "vitals",
              description: "The store's vitals page for the build",
              file: "vitals.png",
              digest: "e".repeat(64),
              bytes: 2048,
            },
          ]
        : [],
    },
    { ...ctx(version), allowances: kept(state) },
  );
}

function gapAsked(state: LiveValidation, version: number, scenario: string, id: string) {
  return recordValidation(
    state,
    {
      kind: "request",
      request: {
        kind: "gap",
        id,
        head: headAt(version),
        scenario,
        missingCapability: MISSING,
        reason: WHY,
        alternatives: [{ attempted: "Read the vitals page", result: "No data yet." }],
        remedies: ["Read it again once testers have used the build."],
      },
    },
    ctx(version),
  );
}

function checkApproved(state: LiveValidation, version: number, id: string) {
  const asked = recordValidation(
    state,
    { kind: "request", request: { kind: "check", id, head: headAt(version), scenario: VITALS.id } },
    ctx(version),
  );
  return approve(asked, id, headAt(version));
}

/** An exact action for the vitals check, reviewed, approved and started at `version`. */
function actionStarted(state: LiveValidation, version: number, id: string) {
  const asked = recordValidation(
    state,
    {
      kind: "request",
      request: {
        kind: "effect",
        id,
        head: headAt(version),
        scenario: VITALS.id,
        action: "Ask the store for a fresh pre-launch report once",
        destination: "The store's console",
        audience: "The store's reviewers",
        visibility: "others",
        persistent: true,
        purpose: "Get a report for this build",
        lastingEffects: "One report kept in the console",
        cleanup: "None; the report stays",
        access: "Store console sign-in",
        preChange: false,
        prerequisitePublication: false,
      },
    },
    ctx(version),
  );
  const cleared = review(asked, headAt(version));
  return actionMoved(approve(cleared, id, headAt(version)), version, id, "started");
}

function actionMoved(
  state: LiveValidation,
  version: number,
  request: string,
  to: "started" | "succeeded" | "unknown",
) {
  return recordValidation(
    state,
    { kind: "effect-state", request, state: to, evidence: `The store's answer: ${to}.` },
    ctx(version),
  );
}

const FIRST = VITALS.resources as string;
const SECOND = "Store console sign-in and the crash service's sign-in, both read-only";

/** The first build, with the phone check's gap accepted and nothing approved for the vitals check. */
function released(): LiveValidation {
  const first = ran(planned(undefined, 0, FIRST), 0, "untested", "first");
  return approve(gapAsked(first, 0, READINGS.id, "gap-readings"), "gap-readings", headAt(0));
}
function vitalsGapAccepted(): LiveValidation {
  return approve(gapAsked(released(), 0, VITALS.id, "gap-vitals"), "gap-vitals", headAt(0));
}

describe("INF-17655: a check seen to fail ends its accepted gap, approved or not", () => {
  it("records the crash with no approval of the check's sign-in, and asks again for the next build", () => {
    const crashed = ran(vitalsGapAccepted(), 1, "fail", "crash-seen");
    expect(crashed.runs.at(-1)).toMatchObject({ id: "crash-seen", verdict: "no-go" });
    expect(crashed.runs.at(-1)?.checkApprovals).toBeUndefined();
    expect(acceptedGap(crashed, VITALS.id)).toBeUndefined();

    const next = ran(crashed, 2, "untested", "next-build");
    expect(proofReadHold(next)?.scenarios).toEqual([VITALS.id]);
    const asked = gapAsked(next, 2, VITALS.id, "gap-vitals-next");
    expect(asked.permissions.at(-1)).toMatchObject({ state: "requested" });
    expect(acceptedGap(asked, VITALS.id)).toBeUndefined();
  });

  it("says how a failure ends the gap when a crewmate asks about it again", () => {
    const next = ran(vitalsGapAccepted(), 1, "untested", "next-build");
    expect(() => gapAsked(next, 1, VITALS.id, "gap-vitals-next")).toThrow(
      /store-vitals.*record a run with its result fail.*whatever approval/,
    );
  });

  it("takes a failure while an approved action's outcome is unknown, as that action's one run", () => {
    const started = actionStarted(vitalsGapAccepted(), 0, "fresh-report");
    const unknown = actionMoved(started, 0, "fresh-report", "unknown");
    const crashed = ran(unknown, 0, "fail", "crash-seen");
    expect(crashed.runs.at(-1)?.checkApprovals).toEqual(["fresh-report"]);
    expect(acceptedGap(crashed, VITALS.id)).toBeUndefined();
    const settled = actionMoved(crashed, 0, "fresh-report", "succeeded");
    expect(() => ran(settled, 0, "pass", "second-reading")).toThrow("already observed in run");
  });
});

const STEPS = [
  "commit",
  "reword resources",
  "approve check",
  "start action",
  "settle action",
  "accept gap",
  "run untested",
  "run pass",
  "run fail",
] as const;
type Step = (typeof STEPS)[number];

/** What the steps so far say must hold, worked out without reading the record. */
type Facts = {
  version: number;
  resources: string;
  /** Each approved check request, by the resources it was shown with. */
  approved: Record<string, string>;
  gap: boolean;
  actions: {
    id: string;
    version: number;
    resources: string;
    settled: boolean;
    observed: boolean;
  }[];
};

/** Takes one step on the record and checks both rules; a step with nothing to do changes nothing. */
function taken(
  state: LiveValidation,
  facts: Facts,
  step: Step,
  path: string,
): { state: LiveValidation; facts: Facts } {
  const { version, resources, approved, gap, actions } = facts;
  const id = `at-${path.split(" > ").length}`;
  const open = actions.find((action) => !action.settled);
  const gapStands = (next: LiveValidation, stands: boolean) => {
    expect(acceptedGap(next, VITALS.id) !== undefined, path).toBe(stands);
    expect(acceptedGap(next, READINGS.id)?.request.id, path).toBe("gap-readings");
  };
  const leftUntested = () => {
    const next = ran(state, version, "untested", `run-${id}`);
    gapStands(next, gap);
    expect(proofReadHold(next)?.scenarios, path).toEqual(gap ? undefined : [VITALS.id]);
    return next;
  };
  switch (step) {
    case "commit":
      return { state, facts: { ...facts, version: version + 1 } };
    case "reword resources": {
      const other = resources === FIRST ? SECOND : FIRST;
      const next = planned(state, version, other);
      gapStands(next, gap);
      return { state: next, facts: { ...facts, resources: other } };
    }
    case "approve check": {
      if (approved[resources]) return { state, facts };
      const next = checkApproved(state, version, `check-${id}`);
      gapStands(next, gap);
      return {
        state: next,
        facts: { ...facts, approved: { ...approved, [resources]: `check-${id}` } },
      };
    }
    case "start action": {
      if (open) return { state, facts };
      const started = { id: `action-${id}`, version, resources, settled: false, observed: false };
      return {
        state: actionStarted(state, version, started.id),
        facts: { ...facts, actions: [...actions, started] },
      };
    }
    case "settle action":
      if (!open) return { state, facts };
      return {
        state: actionMoved(state, version, open.id, "succeeded"),
        facts: {
          ...facts,
          actions: actions.map((action) => (action === open ? { ...open, settled: true } : action)),
        },
      };
    case "accept gap": {
      const next = leftUntested();
      const ask = () => gapAsked(next, version, VITALS.id, `gap-${id}`);
      if (gap) {
        expect(ask, path).toThrow("stays accepted");
        return { state: next, facts };
      }
      const accepted = approve(ask(), `gap-${id}`, headAt(version));
      gapStands(accepted, true);
      return { state: accepted, facts: { ...facts, gap: true } };
    }
    case "run untested":
      return { state: leftUntested(), facts };
    case "run pass":
    case "run fail": {
      const failed = step === "run fail";
      const action = actions.find(
        (item) =>
          item.version === version &&
          item.resources === resources &&
          !item.observed &&
          (item.settled || failed),
      );
      const covering = approved[resources] ?? action?.id;
      const run = () => ran(state, version, failed ? "fail" : "pass", `run-${id}`);
      if (!failed && !covering) {
        expect(run, path).toThrow("Live validation refused");
        return { state, facts };
      }
      const next = run();
      expect(next.runs.at(-1)?.checkApprovals, path).toEqual(covering ? [covering] : undefined);
      gapStands(next, gap && !failed);
      return {
        state: next,
        facts: {
          ...facts,
          gap: gap && !failed,
          actions: approved[resources]
            ? actions
            : actions.map((item) => (item === action ? { ...item, observed: true } : item)),
        },
      };
    }
  }
}

describe("INF-17655: both rules, over every order of steps", () => {
  it("holds for every order of up to four commits, rewordings, approvals, actions, gaps and runs", () => {
    let orders = 0;
    const walk = (state: LiveValidation, facts: Facts, path: string[]) => {
      if (path.length === 4) return;
      for (const step of STEPS) {
        orders += 1;
        const order = [...path, step];
        const next = taken(state, facts, step, order.join(" > "));
        walk(next.state, next.facts, order);
      }
    };
    const facts = { version: 0, resources: FIRST, approved: {}, actions: [] };
    walk(released(), { ...facts, gap: false }, []);
    walk(vitalsGapAccepted(), { ...facts, gap: true }, []);
    expect(orders).toBe(2 * (9 + 81 + 729 + 6561));
  }, 60_000);
});
