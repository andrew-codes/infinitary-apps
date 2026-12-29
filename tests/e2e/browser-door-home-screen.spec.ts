import { type Browser, chromium, expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { claimedPort } from "../helpers/claimedPort";
import { openDevices } from "./deviceFixtures";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import { pressKey } from "./windowKeys";

/**
 * A page on a Home Screen (docs/browser-door.md, "On an iPhone or iPad"),
 * from the approved plan for notifications in a paired browser: an iPhone
 * notifies only a page added to its Home Screen, which keeps its own storage
 * and which no link opens, so the page takes a link pasted into it. The
 * browser here says it draws an installed app, as an iPhone's does.
 */
test("a page on a Home Screen pairs with a pasted link, and says when a link does not work", async () => {
  const port = await claimedPort();
  const origin = `http://localhost:${port}`;
  const launched = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_BROWSER_DOOR_PORT: String(port) },
  });
  let browser: Browser | undefined;
  try {
    const { page } = launched;
    await openDevices(page);
    const add = page.locator('[data-device-add="browser"]');
    await add.scrollIntoViewIfNeeded();
    await pressKey(add, "Enter");
    const shown = page.locator("[data-browser-panel] [data-browser-link]").first();
    await expect(shown).toHaveText(/\/pair#/);
    const link = (await shown.textContent()) ?? "";

    browser = await chromium.launch();
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { value: true });
    });
    const app = await context.newPage();
    await app.goto(origin);
    const field = app.getByRole("textbox", { name: m.devicesBrowserPageHomeScreen() });
    await field.fill("https://example.com/not-a-link");
    await field.press("Enter");
    await expect(app.getByRole("alert")).toHaveText(m.devicesBrowserPageLinkUnread());

    // A code the computer never gave is refused, and the field stays to try again.
    await field.fill(`${origin}/pair#${"A".repeat(43)}`);
    await field.press("Enter");
    await expect(app.getByRole("alert")).toHaveText(m.devicesBrowserPageUnknown());

    await field.fill(link);
    await field.press("Enter");
    await expect(promptInput(app)).toBeEnabled({ timeout: 30_000 });
    await expect(page.locator("[data-browser-row]")).toHaveCount(1);
  } finally {
    await browser?.close();
    await launched.close();
  }
});
