import type { AccountView } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import * as m from "@shared/i18n/messages.generated";
import type { ModelCheck } from "@shared/modelCheck";
import { BEDROCK_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID } from "@shared/providers";
import type { DeviceSignIns } from "@shared/signIns";
import { expect } from "vitest";
import { page, userEvent } from "vitest/browser";
import { type FakeBridge, fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A computer that runs work's rows as a browser test draws them in
 * Settings, for Check for new models there (docs/model-lists.md, "Checking
 * one account now"): the home's answer is the stand-in, since
 * src/core/helper/modelCheckOrders.integration.test.ts owns what the
 * computer answers.
 */

const DAY = 86_400_000;
const row = (id: string, providerId: string, label: string, enabled = true): AccountView => ({
  id,
  providerId,
  kind: providerId === BEDROCK_PROVIDER_ID ? "api_key" : "subscription_oauth",
  label,
  enabled,
  connected: true,
  pinned: false,
  createdAt: Date.now() - DAY,
});
export const CLAUDE = row("acct_claude_mbp", CLAUDE_PROVIDER_ID, "Claude");
export const CODEX = row("acct_codex_mbp", CODEX_PROVIDER_ID, "ChatGPT");
export const AGY = row("acct_agy_mbp", ANTIGRAVITY_PROVIDER_ID, "Antigravity");
export const PAUSED = row("acct_claude_paused", CLAUDE_PROVIDER_ID, "Paused Claude", false);
export const BEDROCK = row("acct_bedrock_mbp", BEDROCK_PROVIDER_ID, "Bedrock");

export function computer(modelCheck: boolean, accounts: AccountView[]): DeviceSignIns {
  return {
    deviceId: "mbp",
    name: "MacBook Pro",
    onThisMac: false,
    reach: "in-reach",
    customApi: true,
    keepGoing: true,
    allowanceReader: true,
    accountSettings: true,
    useOn: true,
    ...(modelCheck ? { modelCheck: true } : {}),
    flows: [],
    signIns: { providers: [], accounts, quota: null },
  };
}

/** A Codex check that found nothing new, as asked of Codex 0.178.0. */
export const CODEX_FOUND: ModelCheck = {
  outcome: "checked",
  list: { client: "codex", clientVersion: "0.178.0", newModels: [] },
};

/** A check that found Claude Sonnet 5.7, as the home answers one for a Claude row there. */
export const FOUND: ModelCheck = {
  outcome: "checked",
  list: {
    client: "claude-code",
    clientVersion: "2.1.356",
    newModels: [{ id: "claude-sonnet-5-7", name: "Claude Sonnet 5.7", slots: [] }],
  },
};

/**
 * Opens Settings on that computer's tab. The home answers a Claude row's
 * check there with Sonnet 5.7 found, a Codex row's with the version its
 * list was asked as, and an Antigravity row's as failed, as it answers a
 * computer that dropped out of reach.
 */
export async function openComputer(device: DeviceSignIns) {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:shown", { shown: true });
  bridge.answer("inf:devices:sign-ins", [device]);
  bridge.answer("inf:quota:opened", null);
  bridge.answer("inf:models:check", (accountId) =>
    accountId === CLAUDE.id ? FOUND : accountId === CODEX.id ? CODEX_FOUND : { outcome: "failed" },
  );
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Intelligence", exact: true }));
  await userEvent.click(await shown(`[data-computer-tab="${device.deviceId}"]`));
  return bridge;
}

/** Opens a row's menu there and gives its Check for new models item, or null when it has none. */
export async function checkItem(account: AccountView) {
  await shown(`[data-device-sign-ins="mbp"] [data-account-row="${account.id}"]`);
  await userEvent.click(
    page
      .getByRole("button", { name: m.settingsSubscriptionsRowActions({ account: account.label }) })
      .first(),
  );
  await expect.element(page.getByRole("menu")).toBeVisible();
  const items = page.getByRole("menuitem", {
    name: new RegExp(m.settingsSubscriptionsMenuCheckModels()),
  });
  return items.elements().length > 0 ? items.first() : null;
}

/** Every Check for new models request the window sent, account id and computer. */
export const sentTo = (bridge: FakeBridge) => bridge.requests("inf:models:check");
