import { expect, it } from "vitest";
import type { QuotaService } from "../quota/quotaService";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { ModelSlots } from "./modelSlots";
import { Router } from "./router";

/**
 * docs/routing.md, "A model that left every level", and docs/subscriptions-tab.md, "Use on",
 * where a computer's Use on leaves out the one model the person placed: what still holds a
 * model there. `useOnLevels.bounded.test.ts` owns which model a task then routes to.
 */

const GPT = { provider: "openai-codex", id: "gpt-5.5" };
const GROK = { provider: "xai", id: "grok-4.7" };
const POOL = { available: [GROK], leftOut: [GPT] };

function onlyCodexPlaced() {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const slots = new ModelSlots({
    settings,
    accounts: () => [
      { accountId: "a-codex", accountLabel: "a", providerId: GPT.provider, models: [GPT] },
      { accountId: "a-grok", accountLabel: "b", providerId: GROK.provider, models: [GROK] },
    ],
    quotaModels: () => undefined,
  });
  slots.setSlotMembership(`${GPT.provider}/${GPT.id}`, "medium", true);
  const router = new Router({
    decisions: new DecisionStore(db),
    settings,
    quota: { latestModels: () => undefined, latest: () => undefined } as unknown as QuotaService,
    availableModels: () => [],
    slots,
  });
  return { settings, router };
}

it("runs a task there on a model the person pinned outside the levels, naming no Use on wait", () => {
  const { settings, router } = onlyCodexPlaced();
  const catalog = [
    { provider: "grok", id: GROK.id, label: "Grok 4.7", effectivePercentRemaining: 90 },
  ];
  const sent = () =>
    router.preview(
      "trim the log",
      { kind: "unclear", kind_source: "none" },
      {
        taskId: "task-1",
        pool: { ...POOL, catalog, note: "its own sign-ins" },
        placed: { work: [], samples: [], charges: {} },
      },
    ).result;
  expect(sent()).toMatchObject({ useOnOnly: true });
  settings.setRoutingSettings({ ...settings.getRoutingSettings(), pins: [GROK] });
  expect(sent().choice).toEqual(GROK);
  expect(sent().useOnOnly).toBeUndefined();
});

it("never counts a model at no level as held there while Use on leaves out the placed one", () => {
  const { router } = onlyCodexPlaced();
  expect(router.holdsAtALevel(GROK, POOL)).toBe(false);
  expect(router.holdsAtALevel(GPT, POOL)).toBe(true);
});
