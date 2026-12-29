/**
 * The accounts a recording says its crewmates ran on (`allowances` in its
 * `tables.json`), each serving one model at one level with a share of its
 * allowance left, and some of them running out at a recorded moment
 * (`./engine.ts`). The real router, level board and cut-off contract read
 * them, so a spent allowance pauses, names and moves started work as it
 * does live. A recording with none routes nothing, as before.
 */

import type { CrewSupervisorOptions } from "../../src/core/orchestrator/crewSupervisorOptions.ts";
import type { QuotaService } from "../../src/core/quota/quotaService.ts";
import { ModelSlots } from "../../src/core/routing/modelSlots.ts";
import { Router } from "../../src/core/routing/router.ts";
import type { DecisionStore } from "../../src/core/storage/decisionStore.ts";
import type { SettingsStore } from "../../src/core/storage/settingsStore.ts";
import { offeringKey, type Slot, SLOTS, slotSchema } from "../../src/shared/modelSlots.ts";
import { numberColumn, type RecordedTables, stringColumn } from "../recorded-tables.ts";

type Allowance = {
  accountId: string;
  /** The provider as the captain names it. */
  label: string;
  model: { provider: string; id: string };
  slot: Slot;
  /** Percent left until it runs out. */
  left: number;
  spent?: { at: number; resetsAt: number };
};

function readAllowances(tables: RecordedTables): Allowance[] {
  return tables.allowances.map((row) => {
    const provider = stringColumn(row, "provider");
    const id = stringColumn(row, "model");
    const left = numberColumn(row, "left_percent");
    if (!provider || !id || left === null)
      throw new Error("An allowances row needs a provider, a model and left_percent");
    const at = numberColumn(row, "spent_at");
    const resetsAt = numberColumn(row, "resets_at");
    return {
      accountId: `acct-${provider}`,
      label: stringColumn(row, "label") ?? provider,
      model: { provider, id },
      slot: slotSchema.parse(row.slot),
      left,
      ...(at !== null && resetsAt !== null ? { spent: { at, resetsAt } } : {}),
    };
  });
}

export function recordedAllowances(
  tables: RecordedTables,
  stores: { settings: SettingsStore; decisions: DecisionStore },
): Pick<CrewSupervisorOptions, "router" | "accounts" | "serveability"> {
  const rows = readAllowances(tables);
  if (rows.length === 0) return {};
  const slots = new ModelSlots({
    settings: stores.settings,
    accounts: () =>
      rows.map(({ accountId, label, model }) => ({
        accountId,
        accountLabel: label,
        providerId: model.provider,
        models: [model],
      })),
    quotaModels: () => undefined,
  });
  slots.reconcile();
  for (const { model, slot } of rows)
    for (const each of SLOTS) slots.setSlotMembership(offeringKey(model), each, each === slot);
  const spentNow = ({ spent }: Allowance) =>
    spent && Date.now() >= spent.at && Date.now() < spent.resetsAt ? spent : undefined;
  const latestModels = () => ({
    generatedAt: new Date().toISOString(),
    models: rows.map((row) => ({
      ...row.model,
      label: row.model.id,
      effectivePercentRemaining: spentNow(row) ? 0 : row.left,
    })),
  });
  return {
    router: new Router({
      ...stores,
      slots,
      availableModels: () => rows.map(({ model }) => model),
      // The replay reads no meter: the recorded shares stand in for its two readings.
      quota: { latest: () => undefined, latestModels } as unknown as QuotaService,
    }),
    accounts: {
      selectForSpawn: (_taskId, provider) =>
        rows.find((row) => row.model.provider === provider)?.accountId,
      reselectForResume: (_taskId, accountId) => ({
        ...(accountId ? { accountId } : {}),
        changed: false,
      }),
      labelOf: (accountId) => rows.find((row) => row.accountId === accountId)?.label,
    },
    serveability: {
      cutOff: (accountId) => {
        const row = rows.find((each) => each.accountId === accountId);
        const spent = row && spentNow(row);
        return spent
          ? { class: "no_headroom", since: spent.at, resetsAt: spent.resetsAt }
          : undefined;
      },
      providerName: (accountId) =>
        rows.find((row) => row.accountId === accountId)?.label ?? accountId,
    },
  };
}
