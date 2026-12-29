/**
 * A yes the captain gave on a plan reaches the parts its approval filed
 * (INF-15656's finding 2, the captain's pick "Also the parts its approved
 * plan files"; docs/delivery-rigor.md, "What the captain already allowed").
 * On INF-15578 the captain allowed a lab copy on the plan's own consent
 * card, and the two parts its approval filed asked again for the same copy.
 * Each case approves a plan through its card and start_plan, the door the
 * first mate uses, and reads what a part is served and may name.
 */
import { alreadyAllowedWords } from "@shared/captainAllowances";
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, intentOf, tick } from "../../../tests/helpers/crewHarness";
import { GUARD, PRIVACY, plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { alreadyAllowed, keptYeses } from "../tasks/alreadyAllowed";

fakeCrewTimersEachTest();

const CARD = "card-3085235b-lab-copy-consent";
const WORDS = 'Allow the lab copy on "Copy your record for a lab run"';
const COVERS = "One lab copy of your task record, read-only, deleted when the plan's parts finish";
const TWO_PARTS = { parts: [PRIVACY, GUARD], required_actions: [] };

type Harness = Awaited<ReturnType<typeof plannerWithPlanCard>>;

/** The yes as the captain's click records it on the plan task. */
function allowOnPlan(h: Harness) {
  h.tasks.delivery.recordAllowance(h.taskId, { words: WORDS, covers: COVERS, card: CARD, at: 1 });
}

async function approveAndFile(h: Harness) {
  h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
  await tick();
  const started = h.supervisor.startPlan(h.taskId);
  if ("refused" in started) throw new Error(started.refused);
  return started.filed.flatMap((entry) => (entry.kind === "part" ? [entry.task.id] : []));
}

function served(h: Harness, id: string) {
  const record = h.tasks.get(id);
  if (!record) throw new Error(`no task ${id}`);
  return alreadyAllowed(h.tasks, record).allowances.map((entry) => ({
    card: entry.card,
    from: entry.from?.key,
  }));
}

describe("a yes on a plan", () => {
  it("reaches each part its approval filed, labeled with the plan, and a check may name it", async () => {
    const h = await plannerWithPlanCard(TWO_PARTS);
    allowOnPlan(h);
    const parts = await approveAndFile(h);
    expect(parts).toHaveLength(2);
    const plan = h.tasks.get(h.taskId);
    const planKey = plan?.key ?? "";
    for (const id of parts) {
      expect(served(h, id)).toEqual([{ card: CARD, from: planKey }]);
      const record = h.tasks.get(id);
      if (!record) throw new Error(`no part ${id}`);
      expect(
        alreadyAllowedWords(
          alreadyAllowed(h.tasks, record),
          "crewmate",
          "infinitary-forge-axi write",
        ),
      ).toContain(
        `- The captain's yes on ${planKey} "Plan the Gemini sign-in", whose approved plan filed this task (${CARD}): "${WORDS}". What it covers, as its card said it: "${COVERS}".`,
      );
      expect(keptYeses(h.tasks, record).map((yes) => yes.card)).toContain(CARD);
    }
  });

  it("stops serving every part once the captain takes it back through either part", async () => {
    const h = await plannerWithPlanCard(TWO_PARTS);
    allowOnPlan(h);
    const [first, second] = await approveAndFile(h);
    if (!first || !second) throw new Error("the plan filed fewer than two parts");
    expect(h.supervisor.overrides.withdrawAllowance(first, CARD)).toMatchObject({ ok: true });
    expect(h.tasks.get(h.taskId)?.delivery?.captainAllowances).toBeUndefined();
    expect(served(h, first)).toEqual([]);
    expect(served(h, second)).toEqual([]);
  });

  it("stays on a part it was given on, never reaching the plan or the plan's other parts", async () => {
    const h = await plannerWithPlanCard(TWO_PARTS);
    const [first, second] = await approveAndFile(h);
    if (!first || !second) throw new Error("the plan filed fewer than two parts");
    h.tasks.delivery.recordAllowance(first, { words: WORDS, covers: COVERS, card: CARD, at: 1 });
    expect(served(h, first)).toEqual([{ card: CARD, from: undefined }]);
    expect(served(h, h.taskId)).toEqual([]);
    expect(served(h, second)).toEqual([]);
  });

  it("carries nothing to a follow-up a part files", async () => {
    const h = await plannerWithPlanCard(TWO_PARTS);
    allowOnPlan(h);
    const [part] = await approveAndFile(h);
    if (!part) throw new Error("the plan filed no part");
    const followUp = h.supervisor.intake.plan({
      title: "Tidy the privacy page's wording",
      intent: intentOf("tidy the privacy page's wording"),
    });
    h.tasks.graph.link(followUp.id, part, "discovered-from", "crewmate");
    expect(served(h, followUp.id)).toEqual([]);
  });

  it("carries nothing while the plan is saved and deferred, though a build names it as its basis", async () => {
    const h = await plannerWithPlanCard(TWO_PARTS);
    allowOnPlan(h);
    h.supervisor.cardActions.act(h.plan.id, "defer");
    await tick();
    const build = h.supervisor.intake.plan({
      title: "Build the saved plan: Gemini sign-in",
      intent: intentOf("plan a Google sign-in for Gemini plans"),
      shape: { kind: "implement", basis: h.taskId },
    });
    expect(served(h, build.id)).toEqual([]);
  });
});
