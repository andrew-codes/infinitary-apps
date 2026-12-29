import type { AccountView } from "@shared/accounts";
import * as m from "@shared/i18n/messages.generated";
import { OPENCODE_GO_PROVIDER_ID } from "@shared/providers";
import type { QuotaSnapshotView } from "@shared/quota";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { computer, openComputer } from "./computerModelCheck";
import { shown } from "./devicesTab";

const THERE: AccountView = {
  id: "acct_opencode_mbp",
  providerId: OPENCODE_GO_PROVIDER_ID,
  kind: "api_key",
  label: "Work",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: Date.parse("2026-11-20T00:00:00Z"),
  keepGoingOnCredits: true,
};
/** That computer's own reading, after OpenCode refused with Use balance off. */
const REFUSED: QuotaSnapshotView = {
  generatedAt: "2026-12-27T15:00:00.000Z",
  fetchedAt: Date.parse("2026-12-27T15:00:00Z"),
  providers: [
    {
      provider: "opencode-go",
      label: "OpenCode Go",
      accountId: THERE.id,
      status: "ok",
      stale: false,
      credits: { state: "off" },
      windows: [
        { id: "monthly", label: "monthly", percentRemaining: 0, resetText: "resets Jan 14" },
      ],
    },
  ],
};

// The approved plan for OpenCode Go's credits: pressing Recheck allowance is
// the way back after a refusal, on other computers too, so Refresh shows
// though the first mate's computer has no account of its own to read.
test("an account signed in only on a computer that runs work has Refresh to press", async () => {
  const there = computer(true, [THERE]);
  const bridge = await openComputer({
    ...there,
    signIns: { providers: [], accounts: [THERE], quota: REFUSED },
  });
  bridge.answer("inf:quota:refresh", null);
  await shown(`[data-device-sign-ins="mbp"] [data-account-row="${THERE.id}"]`);
  const refresh = page.getByRole("button", {
    name: m.settingsSubscriptionsRefresh(),
    exact: true,
  });
  await userEvent.click(refresh);
  await expect.poll(() => bridge.requests("inf:quota:refresh")).toHaveLength(1);
});
