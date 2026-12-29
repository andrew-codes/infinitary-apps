import { offeringKey, type Slot } from "@shared/modelSlots";
import { CREW_NEAR_FLOOR_PERCENT } from "@shared/quotaSignals";
import { describe, expect, it } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest, setup } from "../../../tests/helpers/crewHarness";
import {
  grok,
  HARD_MODELS,
  levelPoolRouter,
  mini,
  routedAt,
  slotsOf,
  sonnet,
} from "../../../tests/helpers/levelPool";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

// Bounded checks of the two rules INF-17071's approved plan (#657) names for
// its carry-on move, run on the real router and TaskMoves over every
// allowance band of the pool #657 met: spent, at the near-floor, with room.
const BANDS = [0, CREW_NEAR_FLOOR_PERCENT / 2, 60] as const;
const MOVES = [
  { name: "off its provider", args: [] },
  { name: "to its level", args: [undefined, "high"] },
  { name: "carry-on", args: [undefined, undefined, "carry-on"] },
] as const;

function bandsOf(count: number): number[][] {
  if (count === 0) return [[]];
  return bandsOf(count - 1).flatMap((rest) => BANDS.map((band) => [band, ...rest]));
}

function world() {
  const left = new Map<string, number>();
  const h = setup(fakeCrewmate(), { realRouter: (db) => levelPoolRouter(db, left) });
  return { h, left };
}

/** Each Hard model's allowance left, in `HARD_MODELS` order. */
function spend(left: Map<string, number>, hard: number[]) {
  for (const [i, model] of HARD_MODELS.entries()) left.set(offeringKey(model), hard[i] as number);
}

let seq = 0;
function startedOn(
  h: ReturnType<typeof world>["h"],
  model: { provider: string; id: string },
  shape: Parameters<typeof seedTask>[1]["shape"],
) {
  const id = `t-${++seq}`;
  seedTask(h.tasks, {
    id,
    title: "Build the meter",
    branch: `fm/task-${id}`,
    worktreeDir: `/work/${id}`,
    sessionFile: `/sessions/${id}.jsonl`,
    model,
    status: "completed",
    shape,
  });
  routedAt(h.db, id, model, "high");
  return id;
}

type Plan = {
  refused?: string;
  choice?: { provider: string; id: string };
  preview?: { reasons: string[] };
};

describe("a carry-on move never serves below the task's level", () => {
  // Every band of each Hard model and the Normal model spent or with room:
  // 3^3 x 2 = 54 pools, the task on Grok at Hard.
  it("lands only on a Hard model, and moves whenever another Hard model has any room", async () => {
    const { h, left } = world();
    let cases = 0;
    for (const hard of bandsOf(3))
      for (const normal of [0, 90]) {
        spend(left, hard);
        left.set(offeringKey(mini), normal);
        const id = startedOn(h, grok, { intelligence: "high", kind: "implement" });
        const plan = (await h.supervisor.moves.planMove(
          id,
          undefined,
          undefined,
          "carry-on",
        )) as Plan;
        const at = `grok ${hard[0]}, sol ${hard[1]}, sonnet ${hard[2]}, mini ${normal}`;
        if (plan.choice && !plan.refused)
          expect(slotsOf(plan.choice) as Slot[], at).toContain("high");
        const otherRoom = (hard[1] as number) > 0 || (hard[2] as number) > 0;
        if (otherRoom && hard[0] === 0) expect(plan.refused, at).toBeUndefined();
        if (!otherRoom && hard[0] === 0)
          expect(plan.refused, at).toMatch(/^No model for high work can take /);
        cases++;
      }
    expect(cases).toBe(54);
  });
});

describe("a moved review never lands on its builder's provider while another provider's model at its level is above the near-floor", () => {
  // Every band of the three Hard models, for each of the three moves and the
  // record menu's Auto pick at Hard: 108 cases. The review runs on Copilot,
  // its builder was served Grok. A move off its provider leaves Copilot, so
  // only Codex counts as another provider it may land on there; the other
  // moves and the menu may keep Copilot.
  it("goes to another provider's model above the near-floor whenever one is there", async () => {
    const { h, left } = world();
    const builder = startedOn(h, grok, { intelligence: "high", kind: "implement" });
    let cases = 0;
    let placed = 0;
    for (const hard of bandsOf(3))
      for (const move of MOVES) {
        spend(left, hard);
        left.set(offeringKey(mini), 90);
        const id = startedOn(h, sonnet, { intelligence: "high", kind: "review", basis: builder });
        const plan = (await (
          h.supervisor.moves.planMove as (id: string, ...rest: unknown[]) => Promise<Plan>
        )(id, ...move.args)) as Plan;
        const at = `${move.name}: grok ${hard[0]}, sol ${hard[1]}, sonnet ${hard[2]}`;
        const leaves = move.name === "off its provider";
        const elsewhere =
          (hard[1] as number) > CREW_NEAR_FLOOR_PERCENT ||
          (!leaves && (hard[2] as number) > CREW_NEAR_FLOOR_PERCENT);
        if (elsewhere && plan.choice) {
          expect(plan.choice.provider, at).not.toBe(grok.provider);
          if (!plan.refused) {
            expect(plan.preview?.reasons, at).toContainEqual(
              expect.stringMatching(/^rule R9: reviewer placement away from xai/),
            );
            placed++;
          }
        }
        cases++;
      }
    for (const hard of bandsOf(3)) {
      spend(left, hard);
      left.set(offeringKey(mini), 90);
      const id = startedOn(h, sonnet, { intelligence: "high", kind: "review", basis: builder });
      const menu = await h.supervisor.moves.switchOptions(id);
      const at = `menu: grok ${hard[0]}, sol ${hard[1]}, sonnet ${hard[2]}`;
      const auto = menu.ok ? menu.levels.find((row) => row.level === "high")?.auto : undefined;
      const elsewhere =
        (hard[1] as number) > CREW_NEAR_FLOOR_PERCENT ||
        (hard[2] as number) > CREW_NEAR_FLOOR_PERCENT;
      if (elsewhere && auto) expect(auto.key.split("/")[0], at).not.toBe(grok.provider);
      cases++;
    }
    expect(cases).toBe(108);
    expect(placed).toBeGreaterThan(0);
  });
});

// Review INF-17099 (named-move-label): a review switched to a named model is
// placed by rule R0 alone, so Why this model keeps "You asked for this model".
describe("a review moved to a named model", () => {
  it("is routed by rule R0, not reviewer placement", async () => {
    const { h, left } = world();
    spend(left, [5, 60, 0]);
    left.set(offeringKey(mini), 90);
    const builder = startedOn(h, grok, { intelligence: "high", kind: "implement" });
    const id = startedOn(h, sonnet, { intelligence: "high", kind: "review", basis: builder });
    const plan = (await h.supervisor.moves.planMove(id, offeringKey(grok))) as Plan;
    expect(plan.choice).toEqual({ provider: grok.provider, id: grok.id });
    expect(plan.preview?.reasons).toContainEqual(expect.stringMatching(/^rule R0/));
    expect(plan.preview?.reasons).not.toContainEqual(expect.stringMatching(/^rule R9/));
  });
});
