import { type Browser, chromium, expect, test } from "@playwright/test";
import { BROWSER_CHALLENGE_PATH } from "@shared/browsers";
import * as m from "@shared/i18n/messages.generated";
import { chromiumLaunchOptions } from "../helpers/browserChromiumTemp";
import { claimedPort } from "../helpers/claimedPort";
import { launchApp } from "./launch";
import { pairTab } from "./pairedBrowser";
import { promptInput } from "./prompt";
import { pressKey } from "./windowKeys";

/**
 * A browser removed while its tab was closed (docs/browser-door.md,
 * "Pairing"), from the careful review's window-draws-over-not-paired finding
 * on the approved plan for opening the first mate in a browser: opened
 * again, the page says it is not paired, and the window never draws over
 * that line, even when its scripts arrive after the door's refusal.
 */
test("a removed browser opened again keeps saying it is not paired once the window's scripts arrive", async () => {
  const port = await claimedPort();
  const launched = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_BROWSER_DOOR_PORT: String(port) },
  });
  let browser: Browser | undefined;
  try {
    const { page } = launched;
    browser = await chromium.launch(chromiumLaunchOptions({}));
    const context = await browser.newContext();
    const paired = await context.newPage();
    await pairTab(page, paired);
    await paired.close();

    // A second link keeps the door open once the only paired browser is gone.
    await pressKey(page.locator('[data-device-add="browser"]'), "Enter");
    await expect(page.locator("[data-browser-panel] [data-browser-link]").first()).toBeVisible();
    await pressKey(page.locator("[data-browser-row]").getByRole("button"), "Enter");
    await expect(page.locator("[data-browser-row]")).toHaveCount(0);

    const tab = await context.newPage();
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await tab.route("**/assets/**", async (route) => {
      await released;
      await route.continue();
    });
    const refused = tab.waitForResponse(
      (answer) => answer.url().includes(BROWSER_CHALLENGE_PATH) && answer.status() === 404,
    );
    const scripts = tab.waitForRequest((asked) => /\/assets\/.*\.js$/.test(asked.url()));
    await tab.goto(`http://localhost:${port}/`, { waitUntil: "commit" });
    const [refusal] = await Promise.all([refused, scripts]);
    const line = tab.getByText(m.devicesBrowserPageNotPaired());
    await expect(line).toBeVisible();
    // A page that leaves the refusal's body unread keeps that request open in Chromium.
    expect(await refusal.finished()).toBeNull();

    // The window's entry stops with this error where its place in the page is gone; were the place
    // still there, the window would draw its message box instead.
    const ended = Promise.race([
      tab.waitForEvent("pageerror", (error) => /root element missing/.test(error.message)),
      promptInput(tab).waitFor(),
    ]);
    release();
    await ended;
    await expect(line).toBeVisible();
    await expect(promptInput(tab)).toHaveCount(0);
  } finally {
    await browser?.close();
    await launched.close();
  }
});
