import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { type LaunchedApp, launchApp } from "./launch";

/**
 * Intent: issue #616 & idea #513 (INF-9630) - when the system browser opener
 * fails during Codex browser sign-in, the step stays alive, shows a clear alert
 * that no browser opened pointing to the device code, displays the
 * full authorize address with a working Copy address button, and keeps the
 * paste box usable. On Linux, the real electronHost -> openExternalOnLinux ->
 * hostEnv() -> xdg-open path runs without stubbing shell.openExternal.
 */

async function openerThatFails(launched: LaunchedApp) {
  await launched.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] };
    g.__opened = [];
    shell.openExternal = async (url: string) => {
      g.__opened.push(url);
      throw new Error("Could not open a browser for this link.");
    };
  });
}

const opened = (launched: LaunchedApp) =>
  launched.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);

test("Codex browser sign-in keeps copyable address and shows alert when opener fails", async () => {
  process.env.PI_OFFLINE = "1";
  const launched = await launchApp({});
  try {
    const { page } = launched;
    await openerThatFails(launched);

    const gate = page.locator("[data-first-run-gate]");
    await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
    await page.locator('[data-gate-choice="here"]').click();
    await gate.locator('[data-connect-provider="openai-codex"]').click();

    const step = gate.locator('[data-sign-in-step="openai-codex"]');
    await step.getByRole("button", { name: m.accountsConnectBrowser(), exact: true }).click();

    await expect.poll(async () => (await opened(launched)).length).toBe(1);
    const address = (await opened(launched))[0] ?? "";
    expect(address).toContain("https://auth.openai.com/oauth/authorize");

    // The step stays alive with the alert, the full address, Copy address, and the paste box.
    const alert = step.locator("[data-sign-in-open-failed]");
    await expect(alert).toBeVisible();
    await expect(alert).toHaveAttribute("role", "alert");
    await expect(alert).toHaveText(m.accountsConnectNoBrowserCodex());

    await expect(step.locator("[data-sign-in-url]")).toHaveText(address);
    await step.getByRole("button", { name: m.accountsConnectCopyAddress() }).click();
    await expect(step).toContainText(m.accountsConnectAddressCopied());
    await expect(step.locator("input")).toBeVisible();
  } finally {
    await launched.close();
  }
});

test("Linux app detects failing xdg-open through real host.openExternal wiring", async () => {
  test.skip(process.platform !== "linux", "Linux xdg-open opener runs only on Linux");
  const binDir = mkdtempSync(join(tmpdir(), "inf-xdg-open-"));
  const recorded = join(binDir, "opened.txt");
  const script = join(binDir, "xdg-open");
  writeFileSync(
    script,
    `#!/bin/sh\nprintf '%s' "$1" > "${recorded}"\necho "xdg-open: no method available" >&2\nexit 3\n`,
    "utf8",
  );
  chmodSync(script, 0o755);

  process.env.PI_OFFLINE = "1";
  const launched = await launchApp({
    env: { PATH: `${binDir}:${process.env.PATH ?? ""}` },
  });
  try {
    const { page } = launched;
    const gate = page.locator("[data-first-run-gate]");
    await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
    await page.locator('[data-gate-choice="here"]').click();
    await gate.locator('[data-connect-provider="openai-codex"]').click();

    const step = gate.locator('[data-sign-in-step="openai-codex"]');
    await step.getByRole("button", { name: m.accountsConnectBrowser(), exact: true }).click();

    const alert = step.locator("[data-sign-in-open-failed]");
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(alert).toHaveAttribute("role", "alert");
    await expect(alert).toHaveText(m.accountsConnectNoBrowserCodex());

    const address = readFileSync(recorded, "utf8");
    expect(address).toContain("https://auth.openai.com/oauth/authorize");
    await expect(step.locator("[data-sign-in-url]")).toHaveText(address);
    await expect(step.locator("input")).toBeVisible();
  } finally {
    await launched.close();
    rmSync(binDir, { recursive: true, force: true });
  }
});
