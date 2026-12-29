import type { AccountView } from "@shared/accounts";
import { type ComputerSignIns, signInPlace } from "@shared/signIns";
import { expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { PlacedAccounts } from "../placed/placedAccounts";
import type { QuotaService } from "../quota/quotaService";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { AccountSelector } from "./accountRouter";
import { ModelSlots } from "./modelSlots";
import { Router } from "./router";

/**
 * Use on and the levels together (docs/subscriptions-tab.md, "Use on"; docs/routing.md): a task
 * never routes to a model only a left-out account serves, and leaving accounts out never sends
 * it to a model under Not in use while the person placed others: it waits on Use on instead.
 *
 * A bounded check on the real code: one account each of Codex, Grok and Claude, every
 * combination of their Use on, every choice of which of their models hold a level, and work in
 * either project or in none, on the first mate's computer (`Router.servesProject` over
 * `AccountSelector`) and on one that runs work (`PlacedAccounts.served`). Every allowance is
 * ample and every account on, so nothing but Use on keeps a model from a task.
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const MODELS = [
  { account: "codex", ref: { provider: "openai-codex", id: "gpt-6.1-terra" }, quota: "codex" },
  { account: "grok", ref: { provider: "xai", id: "grok-4.7" }, quota: "grok" },
  {
    account: "claude",
    ref: { provider: "anthropic-claude", id: "claude-sonnet-5-5" },
    quota: "claude",
  },
] as const;
/** Each Use on with the work it may take, typed from the ask: Selected projects takes only its own. */
const USE_ONS: readonly { useOn?: string[]; takes: (string | null)[] }[] = [
  { takes: ["p1", "p2", null] },
  { useOn: ["p1"], takes: ["p1"] },
  { useOn: ["p2"], takes: ["p2"] },
  { useOn: ["p1", "p2"], takes: ["p1", "p2"] },
];
const WORK = [
  { task: "task-p1", project: "p1" },
  { task: "task-p2", project: "p2" },
  { task: "task-none", project: null },
] as const;
const projectOf = (taskId: string) => WORK.find(({ task }) => task === taskId)?.project ?? null;
const catalog = MODELS.map(({ ref, quota }) => ({
  provider: quota,
  id: ref.id,
  label: ref.id,
  effectivePercentRemaining: 80,
}));

/** The router over one set of placed models, here and on a computer that runs work. */
function placing(placed: readonly number[]) {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const slots = new ModelSlots({
    settings,
    accounts: () =>
      MODELS.map(({ account, ref }) => ({
        accountId: account,
        accountLabel: account,
        providerId: ref.provider,
        models: [ref],
      })),
    quotaModels: () => undefined,
  });
  for (const index of placed) {
    const { ref } = MODELS[index] as (typeof MODELS)[number];
    slots.setSlotMembership(`${ref.provider}/${ref.id}`, "medium", true);
  }
  let useOns: readonly (typeof USE_ONS)[number][] = [];
  const limitOf = (id: string) => useOns[MODELS.findIndex(({ account }) => account === id)]?.useOn;
  const decisions = new DecisionStore(db);
  const accounts = new AccountSelector({
    pool: {
      list: (providerId?: string) =>
        MODELS.filter(({ ref }) => providerId === undefined || ref.provider === providerId).map(
          ({ account, ref }) => ({
            id: account,
            providerId: ref.provider,
            label: account,
            enabled: true,
          }),
        ),
      pinnedAccount: () => undefined,
      connectedSync: () => true,
      withheldReason: () => undefined,
      markSelected: () => {},
      limitedToSync: limitOf,
    },
    quota: { latest: () => undefined },
    accountModels: () => MODELS.map(({ account, ref }) => ({ accountId: account, models: [ref] })),
    flagshipAccountId: () => null,
    decisions,
    projectOf,
  });
  const router = new Router({
    decisions,
    settings,
    quota: {
      latestModels: () => ({ generatedAt: "now", models: catalog }),
      latest: () => undefined,
    } as unknown as QuotaService,
    availableModels: () => MODELS.map(({ ref }) => ref),
    slots,
    servesProject: (provider, taskId, modelId, data) =>
      accounts.servesProject(provider, taskId, modelId, data),
  });
  const said = (): ComputerSignIns => ({
    providers: [],
    accounts: MODELS.map(({ account, ref }): AccountView => {
      const useOn = limitOf(account);
      return {
        id: account,
        providerId: ref.provider,
        kind: "subscription_oauth",
        label: account,
        enabled: true,
        connected: true,
        pinned: false,
        createdAt: 1,
        ...(ref.provider === "anthropic-claude" ? { claudeLogin: "own-folder" as const } : {}),
        ...(useOn ? { useOn } : {}),
      };
    }),
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: MODELS.map(({ account, quota }) => ({
        provider: quota,
        label: quota,
        accountId: account,
        status: "ok" as const,
        stale: false,
        windows: [{ id: "weekly", label: "weekly", percentRemaining: 80 }],
      })),
    },
    served: MODELS.map(({ account, ref }) => ({ accountId: account, models: [ref] })),
  });
  const there = new PlacedAccounts({
    signIns: async () => said(),
    catalogModels: () => MODELS.map(({ ref }) => ({ ...ref, name: ref.id })),
    placeOf: () => signInPlace({ name: "Mac mini", onThisMac: false }),
    selectors: () => computerSelectors(said, { now: () => NOW, projectOf }),
    now: () => NOW,
  });
  const shape = { kind: "unclear", kind_source: "none" } as const;
  const placedWork = { work: [], samples: [], charges: {} };
  return {
    limit: (next: typeof useOns) => {
      useOns = next;
    },
    here: async (taskId: string) =>
      router.preview("trim the log", shape, { taskId, placed: placedWork }).result,
    there: async (taskId: string) =>
      router.preview("trim the log", shape, {
        taskId,
        pool: await there.served("mac-mini", false, taskId),
        placed: placedWork,
      }).result,
  };
}

it("routes a task only to a model its project may use, and to none at no level while the person placed others", async () => {
  let checked = 0;
  let waited = 0;
  for (const placed of [[], [0], [1], [2], [0, 1], [0, 2], [1, 2], [0, 1, 2]]) {
    const routing = placing(placed);
    for (const a of USE_ONS)
      for (const b of USE_ONS)
        for (const c of USE_ONS) {
          const useOns = [a, b, c];
          routing.limit(useOns);
          for (const { task, project } of WORK)
            for (const where of ["here", "there"] as const) {
              const result = await routing[where](task);
              const context = `${where} ${task} placed:${placed.join("+") || "none"} useOn:${useOns
                .map(({ useOn }) => useOn?.join("+") ?? "all")
                .join(" ")}`;
              // Placing nothing leaves the starter levels, which hold all three.
              const atLevels = placed.length > 0 ? placed : [0, 1, 2];
              const may = atLevels.filter((index) => useOns[index]?.takes.includes(project));
              const chosen = MODELS.findIndex(({ ref }) => ref.id === result.choice?.id);
              if (may.length > 0) expect(may, `chose ${chosen} ${context}`).toContain(chosen);
              else expect(result.choice, context).toBeUndefined();
              expect(result.useOnOnly === true, `Use on wait ${context}`).toBe(may.length === 0);
              if (may.length === 0) waited += 1;
              checked += 1;
            }
        }
  }
  expect(checked).toBe(8 * 64 * 3 * 2);
  expect(waited).toBeGreaterThan(0);
});
