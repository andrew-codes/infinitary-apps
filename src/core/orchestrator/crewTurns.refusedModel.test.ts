/**
 * A crewmate's task stuck on a model its account refuses, moved to another
 * model of that account when no other provider can take it. The captain's
 * pick: "Cover both: one rule everywhere, a little more to build"
 * (docs/inbox.md, "Stuck at its provider"). Each case runs a real
 * CrewSupervisor over its inbox (tests/helpers/idleLadderHarness.ts).
 */
import { describe, expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  type SetupExtras,
} from "../../../tests/helpers/crewHarness";
import { LUNA, notServed, SOL, TERRA } from "../../../tests/helpers/firstmateRefusal";
import { failTurn, idleLadderHarness, settle } from "../../../tests/helpers/idleLadderHarness";
import { CLAUDE_BYPASS_WITHHELD_TEXT } from "../claude/claudeAccess";
import { STUCK_REFUSAL_LIMIT } from "../storage/inboxStore";

fakeCrewTimersEachTest();

const OPUS = { provider: "anthropic-claude", id: "claude-opus-5-5" };
const NAMES: Record<string, string> = {
  [SOL.id]: "GPT-6.1 Sol",
  [TERRA.id]: "GPT-6.1 Terra",
  [LUNA.id]: "GPT-6.1 Luna",
  [OPUS.id]: "Claude Opus 5.5",
};

/** A router whose sign-ins serve `models`, best first. */
const serving = (models: { provider: string; id: string }[]): SetupExtras => ({
  routedModel: SOL,
  accounts: {
    selectForSpawn: (_taskId, provider) => `acct_${provider}`,
    reselectForResume: () => ({ changed: false }),
    labelOf: () => undefined,
  },
  movePick: (_shape, { withoutProvider, only }) =>
    models.find((model) => model.provider !== withoutProvider && (!only || only(model))),
  modelName: (model) => NAMES[model.id] ?? model.id,
});

describe("a crewmate stuck on a model its account refuses", () => {
  const { stopped, sweepWhenDue } = idleLadderHarness();
  const stuckWakes = (ops: string[]) => ops.filter((op) => op.includes("is stuck at its provider"));

  async function stuckOn(
    harness: Awaited<ReturnType<typeof stopped>>,
    crewmate = harness.crewmate,
    model = SOL,
  ) {
    for (let refusal = 1; refusal <= STUCK_REFUSAL_LIMIT; refusal += 1) {
      if (refusal > 1) await sweepWhenDue(harness, harness.taskId);
      await failTurn(crewmate, harness.taskId, notServed(model));
    }
  }

  it("is offered another model of the account when no other provider can take it, and moves there only when asked", async () => {
    const onTerra = fakeCrewmate({ model: TERRA });
    const harness = await stopped(
      { ...serving([SOL, TERRA]), crewmates: [onTerra] },
      fakeCrewmate({ model: SOL }),
    );
    const { supervisor, taskId, tasks, inbox, ops } = harness;
    await supervisor.steer.steerCrewmate(taskId, "carry on with the review");
    await settle();
    await stuckOn(harness);
    expect(stuckWakes(ops)).toHaveLength(1);
    expect(stuckWakes(ops)[0]).toContain(
      "unstick move, to move it to GPT-6.1 Terra, another Codex model, since no other provider can take it.",
    );
    expect(tasks.get(taskId)?.model).toBe("openai-codex/gpt-6.1-sol");

    expect(await supervisor.turns.unstick(taskId, "move")).toMatchObject({ ok: true });
    await settle();
    await settle();
    expect(tasks.get(taskId)?.model).toBe("openai-codex/gpt-6.1-terra");
    expect(onTerra.promptCalls.join("\n")).toContain("carry on with the review");
    await endTurn(onTerra, taskId, "Finished the review.");
    expect(inbox.allFor(taskId)).toEqual([]);
  });

  it("is offered another provider first, even when the account's other model ranks above it", async () => {
    const harness = await stopped(serving([SOL, TERRA, OPUS]), fakeCrewmate({ model: SOL }));
    const { supervisor, taskId, ops } = harness;
    await supervisor.steer.steerCrewmate(taskId, "carry on with the review");
    await settle();
    await stuckOn(harness);
    expect(stuckWakes(ops)[0]).toContain("unstick move, to move it to Claude Opus 5.5 off Codex");
  });

  it("is never offered a model the account refused before", async () => {
    const onTerra = fakeCrewmate({ model: TERRA });
    const harness = await stopped(
      { ...serving([SOL, TERRA]), crewmates: [onTerra] },
      fakeCrewmate({ model: SOL }),
    );
    const { supervisor, taskId, tasks, ops } = harness;
    await supervisor.steer.steerCrewmate(taskId, "carry on with the review");
    await settle();
    await stuckOn(harness);
    await supervisor.turns.unstick(taskId, "move");
    await settle();
    await settle();
    await stuckOn(harness, onTerra, TERRA);
    expect(stuckWakes(ops)).toHaveLength(2);
    expect(stuckWakes(ops)[1]).not.toContain("unstick move");
    expect(await supervisor.turns.unstick(taskId, "move")).toMatchObject({ ok: false });
    expect(tasks.get(taskId)?.model).toBe("openai-codex/gpt-6.1-terra");
  });

  it("is still offered a model that declined one conversation, since the account runs it", async () => {
    const onTerra = fakeCrewmate({ model: TERRA });
    const harness = await stopped(
      { ...serving([SOL, TERRA]), crewmates: [onTerra] },
      fakeCrewmate({ model: SOL }),
    );
    const { supervisor, crewmate, taskId, ops } = harness;
    await supervisor.steer.steerCrewmate(taskId, "carry on with the review");
    await settle();
    for (let refusal = 1; refusal <= STUCK_REFUSAL_LIMIT; refusal += 1) {
      if (refusal > 1) await sweepWhenDue(harness, taskId);
      await failTurn(crewmate, taskId, "The model declined to answer this conversation.", {
        refused: { category: "reasoning_extraction" },
      });
    }
    await supervisor.turns.unstick(taskId, "move");
    await settle();
    await settle();
    await stuckOn(harness, onTerra, TERRA);
    expect(stuckWakes(ops)[1]).toContain("unstick move, to move it to GPT-6.1 Sol");
  });

  it("is offered no other model of the account for a policy that stops every one of them", async () => {
    const harness = await stopped(serving([SOL, TERRA]), fakeCrewmate({ model: SOL }));
    const { supervisor, crewmate, taskId, ops } = harness;
    await supervisor.steer.steerCrewmate(taskId, "carry on with the review");
    await settle();
    await failTurn(crewmate, taskId, CLAUDE_BYPASS_WITHHELD_TEXT, { bypassWithheld: true });
    expect(stuckWakes(ops)).toHaveLength(1);
    expect(stuckWakes(ops)[0]).not.toContain("unstick move");
  });
});
