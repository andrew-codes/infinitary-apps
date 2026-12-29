import type { ForgesView } from "@shared/forges";
import type { IntegrationsView, IntegrationView } from "@shared/integrations";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// #2834: with two GitHub accounts on one computer, a sign-in under way was
// drawn under each account's row. It is one sign-in, drawn once.
test("a GitHub sign-in under way is drawn once on a computer signed in to two accounts", async () => {
  await openSize();
  const account = (id: string, login: string): IntegrationView =>
    ({
      id,
      kind: "github",
      name: "GitHub",
      host: "github.com",
      account: login,
      health: "ok",
      paused: false,
      actions: [],
    }) as IntegrationView;
  const integrations: IntegrationsView = {
    integrations: [account("github", "octo-home"), account("github-583231", "octo-work")],
    addable: [{ kind: "github", name: "GitHub" }],
  };
  const row = { host: "github.com", name: "GitHub", state: "ok", projects: 0, since: 1 } as const;
  const forges: ForgesView = {
    signIns: [
      { ...row, key: "github.com", user: "1024025", login: "octo-home" },
      { ...row, key: "github.com+96e8e841738464d4", user: "583231", login: "octo-work" },
    ],
    hosts: [],
    flow: {
      host: "github.com",
      userCode: "WDJB-MJHT",
      verificationUri: "https://github.com/login/device",
      expiresAt: Date.now() + 900_000,
    },
    ended: null,
  };
  const bridge = fakeBridge({
    ...freshHome(),
    "inf:integrations:list": integrations,
    "inf:forges:list": forges,
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Integrations", exact: true }));
  await expect.poll(() => document.querySelectorAll("[data-code-step-code]").length).toBe(1);
  expect(document.querySelectorAll('[data-forge-row="github.com"]')).toHaveLength(2);
});
