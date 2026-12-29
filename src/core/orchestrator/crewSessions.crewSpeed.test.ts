import { expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";

/**
 * The speed a crewmate's session opens with (docs/model-lists.md, "Crew
 * speed"). Intent: a user's report that Grok set to Fast ran every crewmate
 * at Standard, its Activity naming Codex. What a session then sends xAI is
 * `src/core/pi/crewSpeed.test.ts`'s; what an older computer is told is
 * `src/core/placed/placedOpens.test.ts`'s.
 */

fakeCrewTimersEachTest();

const GROK = { provider: "xai", id: "grok-4.7" };
const GROK_NAMED = { ...GROK, name: "Grok 4.7" };
const ASTRA = { provider: "openai-codex", id: "gpt-6.3-astra" };
const ASTRA_NAMED = { ...ASTRA, name: "GPT-6.3 Astra" };
const KIMI = { provider: "kimi-coding", id: "k3" };

function speedLines(tasks: ReturnType<typeof setup>["tasks"], taskId: string): string[] {
  return tasks
    .timeline(taskId)
    .filter((entry) => entry.data && "speed" in entry.data)
    .map((entry) => entry.text);
}

async function startedOn(model: { provider: string; id: string }) {
  const crewmate = fakeCrewmate({ model });
  const h = setup(crewmate, { routedModel: model });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project and report"),
    shape: { override_speed: "fast" },
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  return { h, taskId };
}

it("opens a Grok crewmate with the Fast its task asked for", async () => {
  const { h, taskId } = await startedOn(GROK);
  expect(h.sessionSpecs[0]?.model).toEqual(GROK);
  expect(await h.sessionSpecs[0]?.speed?.requested(GROK)).toBe("fast");
  expect(speedLines(h.tasks, taskId)).toEqual([]);
});

it("opens a crewmate at Standard where its provider sells no faster speed, and says so", async () => {
  const { h, taskId } = await startedOn(KIMI);
  expect(h.sessionSpecs[0]?.model).toEqual(KIMI);
  expect(h.sessionSpecs[0]?.speed).toBeUndefined();
  expect(speedLines(h.tasks, taskId)).toEqual([
    "Crew speed: Fast requested. Using Standard on the same model and account because this model's provider does not offer that speed.",
  ]);
});

// A user's report that Fast does not work: the record read "Provider
// confirmed Standard" from OpenAI's `default`, which it sends at every speed.
// A work computer on an older version still sends that as a confirmation.
it("says Codex does not name the speed it used, once, whichever version sent the reply", async () => {
  const { h, taskId } = await startedOn(ASTRA);
  const speed = h.sessionSpecs[0]?.speed;
  speed?.record(ASTRA_NAMED, { requested: "fast", sent: "fast" });
  speed?.record(ASTRA_NAMED, { requested: "fast", sent: "fast", confirmed: "default" });
  expect(speedLines(h.tasks, taskId)).toEqual([
    "GPT-6.3 Astra: Fast requested and sent. Codex does not say which speed it used.",
  ]);
});

it("records the speed a reply names, on Codex and on Grok", async () => {
  const codex = await startedOn(ASTRA);
  codex.h.sessionSpecs[0]?.speed?.record(ASTRA_NAMED, {
    requested: "fast",
    sent: "fast",
    confirmed: "priority",
  });
  expect(speedLines(codex.h.tasks, codex.taskId)).toEqual([
    "GPT-6.3 Astra: Fast requested. Provider confirmed Fast.",
  ]);
  const grok = await startedOn(GROK);
  grok.h.sessionSpecs[0]?.speed?.record(GROK_NAMED, {
    requested: "fast",
    sent: "fast",
    confirmed: "default",
  });
  expect(speedLines(grok.h.tasks, grok.taskId)).toEqual([
    "Grok 4.7: Fast requested. Provider confirmed Standard.",
  ]);
});
