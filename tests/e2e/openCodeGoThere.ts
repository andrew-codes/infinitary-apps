import { expect, type Locator, type Page } from "@playwright/test";
import { CONTRACT_CHANGES } from "../../src/core/connection/contractChanges";
import { OPENCODE_GO_PROVIDER_ID } from "../../src/shared/providers";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { pressKey } from "./windowKeys";

/** An OpenCode Go account of a computer that runs work, its month used up. */
const ACCOUNT = "acct_opencode_there";

/** What a computer from before OpenCode Go's credits says it takes. */
export const olderChanges = CONTRACT_CHANGES.names.filter((name) => name !== "opencode-go-credits");

/**
 * Saves the account in that computer's data folder, before it starts.
 * @journey-area src/core/helper/accounts.ts
 */
export function seedAccount(dataDir: string): void {
  seedAccountStore(dataDir, OPENCODE_GO_PROVIDER_ID, ACCOUNT);
  seedAccountAuth(dataDir, OPENCODE_GO_PROVIDER_ID, ACCOUNT, {
    [OPENCODE_GO_PROVIDER_ID]: { type: "api_key", key: "e2e-opencode-key-7731" },
  });
  seedAccountRegistry(dataDir, [
    {
      id: ACCOUNT,
      providerId: OPENCODE_GO_PROVIDER_ID,
      kind: "api_key",
      label: "Builder",
      enabled: true,
      createdAt: 1,
    },
  ]);
}

/** OpenCode's documented usage answer (opencode.ai/docs/go, "Usage") with the month used up. */
export function monthSpent() {
  const resetsAt = new Date(Date.now() + 20 * 86_400_000).toISOString();
  return {
    status: 200,
    json: { usage: { monthly: { status: "rate-limited", percent: 100, resetsAt } } },
  };
}

/** Opens the account's menu by keys once its reading is in: its row and Keep going on credits. */
export async function openKeepGoing(page: Page): Promise<{ row: Locator; item: Locator }> {
  const row = page.locator(`[data-account-row="${ACCOUNT}"]`);
  await expect(row.getByText("monthly", { exact: true })).toBeVisible({ timeout: 25_000 });
  await pressKey(row.getByRole("button", { name: /actions$/ }), "Enter");
  return { row, item: page.locator('[data-menu-item="keep-going"]') };
}
