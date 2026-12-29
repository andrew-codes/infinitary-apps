/**
 * The model menu on Critique (INF-17040's plan, part review-model-menu;
 * docs/delivery-rigor.md, "Choosing the model that reviews"). The captain's
 * words: "i want these critique, advise and review carefully button to all
 * have a dropdown that can allow the user to specify what model to use".
 * The plan: the menu lists each level's pick and models where the run would
 * go, the planner's model tagged and one that cannot take the run marked
 * with why; a press with a pick runs on it, skipping the reviewer question;
 * and a picked model that can no longer take the run starts nothing, while
 * the Critique line says it did not run on that model and why.
 */

import * as m from "@shared/i18n/messages.generated";
import { isPlanCritique, PLAN_CRITIQUE_ACTION } from "@shared/planCritique";
import type { ReviewModelPick } from "@shared/reviewModels";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { initOverflowDir } from "../overflow";
import { seedProject } from "../workspace/seedProject";

fakeCrewTimersEachTest();
initOverflowDir(scratchDir("review-model-menu-overflow-"));

/** The planner's model, which routing also gives each level's Auto. */
const PLANNER = { provider: "fm-mock", id: "mock-1" };
/** Another model placed at Hard that can take the critique. */
const OTHER = { provider: "fm-mock", id: "other-1" };
/** A model placed at Hard whose allowance is spent. */
const SPENT = { provider: "fm-mock", id: "spent-1" };

const PLAN = {
  id: "meter-plan",
  title: "Plan: read the meter on its first paint",
  body: "<p>The plan reads the meter once on the first paint.</p>",
  actions: [
    { id: "build", label: "Build it", default: true },
    { id: "later", label: "Save and defer" },
  ],
};

async function planned() {
  const planner = fakeCrewmate();
  const decided: { override_model_id?: string; level_ask?: string }[] = [];
  const reviewerPick = vi.fn(async () => undefined);
  const h = setup(planner, {
    crewmates: [fakeCrewmate()],
    routedModel: PLANNER,
    onRouteDecide: ({ shape }) => decided.push(shape),
    movePick: () => PLANNER,
    reviewerChooser: { pick: reviewerPick },
    reviewerModels: [
      { ref: PLANNER, slots: ["medium"] },
      { ref: OTHER, slots: ["high"] },
      { ref: SPENT, slots: ["high"], miss: "its allowance is spent", missKind: "spent" },
    ],
  });
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/meter-co/meter.git",
    delivery: "direct-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Plan the meter's first paint",
    intent: {
      ...intentOf("plan reading the meter on its first paint"),
      constraints: [{ kind: "read-only" }],
    },
    repoId: "meter",
    shape: { kind: "plan" },
  });
  await tick();
  await h.specs[0]?.onCard?.(PLAN as never);
  await endTurn(planner, taskId, "The plan is up.");
  await tick();
  decided.length = 0;
  const shown = () => h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
  const cardId = () => {
    const card = shown();
    if (!card) throw new Error("no plan card");
    return card.id;
  };
  const critiques = () =>
    h.tasks.graph.children(taskId).filter((child) => isPlanCritique(child.shape));
  const starts = vi.spyOn(h.supervisor.intake, "commissionCritique");
  const press = async (reviewModel: ReviewModelPick) => {
    h.supervisor.cardActions.act(cardId(), PLAN_CRITIQUE_ACTION, "chrome", {
      answers: [],
      reviewModel,
    });
    for (let round = 0; round < 20; round += 1) await tick();
    // A critique's start copies the plan card into its hand-over folder on the real disk, which the
    // fake clock never waits for: a case that ended first had its removed folder made again.
    await Promise.all(starts.mock.results.map((start) => start.value));
  };
  return { ...h, taskId, shown, cardId, critiques, press, decided, reviewerPick };
}

describe("Critique's model menu", () => {
  it("lists each level's Auto and models, the planner's tagged and a spent one with why", async () => {
    const h = await planned();
    const read = await h.supervisor.cardActions.reviewModels.read(h.cardId(), PLAN_CRITIQUE_ACTION);
    const auto = { key: "fm-mock/mock-1", name: "mock-1" };
    expect(read).toEqual({
      ok: true,
      levels: [
        { level: "premium", auto, models: [] },
        {
          level: "high",
          auto,
          models: [
            { key: "fm-mock/other-1", name: "other-1", provider: "fm-mock" },
            { key: "fm-mock/spent-1", name: "spent-1", provider: "fm-mock", miss: "spent" },
          ],
        },
        {
          level: "medium",
          auto,
          models: [{ key: "fm-mock/mock-1", name: "mock-1", provider: "fm-mock", tag: "planned" }],
        },
        { level: "low", auto, models: [] },
      ],
    });
  });

  it("answers why for a button that offers no menu", async () => {
    const h = await planned();
    expect(await h.supervisor.cardActions.reviewModels.read(h.cardId(), "build")).toEqual({
      ok: false,
      reason: "no-menu",
    });
  });

  // The stand-in router serves one model, so the pick names it: the claim is that the pick is pinned.
  it("critiques on a picked model, pinned by name, with no reviewer question", async () => {
    const h = await planned();
    await h.press({ model: "fm-mock/mock-1" });
    expect(h.critiques()).toHaveLength(1);
    expect(h.critiques()[0]?.shape?.override_model_id).toBe("fm-mock/mock-1");
    expect(h.decided.at(-1)?.override_model_id).toBe("fm-mock/mock-1");
    expect(h.reviewerPick).not.toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)?.delivery?.planCritique?.run).toMatchObject({
      state: "running",
      model: "mock-1",
    });
  });

  it("critiques at a picked level", async () => {
    const h = await planned();
    await h.press({ level: "low" });
    expect(h.critiques()).toHaveLength(1);
    expect(h.critiques()[0]?.shape).toMatchObject({ level_ask: "low" });
    expect(h.critiques()[0]?.shape?.override_model_id).toBeUndefined();
  });

  it("starts nothing on a picked model that cannot take the run, and the line says why", async () => {
    const h = await planned();
    await h.press({ model: "fm-mock/spent-1" });
    expect(h.critiques()).toEqual([]);
    expect(h.tasks.get(h.taskId)?.delivery?.planCritique?.run).toMatchObject({
      state: "not-run",
      notRun: "picked",
      model: "spent-1",
      miss: "spent",
    });
    expect(h.shown()?.body).toContain(
      m.cardPlanCritiquePickedMiss({ model: "spent-1", reason: m.recordModelMenuMissSpent() }),
    );
    // The planner's timeline words the reason in the reader's language too.
    const note = h.tasks
      .timeline(h.taskId)
      .find((event) => event.text.includes(m.recordModelMenuMissSpent()));
    expect(note?.data?.said).toEqual({
      m: "recordNoteReviewPlanCritiqueNotRun",
      a: { why: { m: "recordModelMenuMissSpent" } },
    });
    // The card keeps its Critique, so another pick or Auto can try again.
    expect(h.shown()?.actions.filter((action) => action.critique)).toHaveLength(1);
  });

  // A model taken off every level after the pick is one the menu no longer
  // lists; the line still names it as the button did, not by its key.
  it("names a picked model the menu no longer lists by its name on the line", async () => {
    const h = await planned();
    await h.press({ model: "fm-mock/gone-1" });
    expect(h.critiques()).toEqual([]);
    expect(h.tasks.get(h.taskId)?.delivery?.planCritique?.run).toMatchObject({
      state: "not-run",
      notRun: "picked",
      model: "gone-1",
      miss: "unserved",
    });
    expect(h.shown()?.body).toContain(
      m.cardPlanCritiquePickedMiss({ model: "gone-1", reason: m.recordModelMenuMissUnserved() }),
    );
  });
});
