import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { englishOf, said } from "../../src/shared/i18n/said";
import { scratchDir } from "../helpers/scratchDirs";
import { openDevices } from "./deviceFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { pressKey } from "./windowKeys";

/**
 * INF-16396, from INF-16387's approved plan and the captain's words "make that
 * off by default, and give a per-machine setting to turn it on. call it
 * "system resource scheduler"": the first mate's computer's row in Settings ->
 * Devices holds the switch in its While it works group, off on a fresh
 * install; Space turns it on, Activity says so, and it stays on after a restart.
 */

const group = (page: Page) => page.locator('[data-device-while="this"]');
const toggle = (page: Page) => group(page).locator('[data-device-scheduler] [role="switch"]');

async function ownName(page: Page): Promise<string> {
  const names = await page.evaluate(() => window.infinitary.devices.ownName());
  return names.chosen ?? names.name;
}

test.describe("the System resource scheduler on this computer's row", () => {
  let launched: LaunchedApp | undefined;
  test.afterEach(async () => {
    await launched?.close();
    launched = undefined;
  });

  test("is off on a fresh install, turns on from the keyboard, says so in Activity and stays on", async () => {
    const userDataDir = scratchDir("infinitary-e2e-scheduler-");
    launched = await launchApp({ userDataDir, withMockProvider: true });
    const { page } = launched;
    const name = await ownName(page);

    await test.step("the row shows the switch off, with its line, under While it works", async () => {
      await openDevices(page);
      await expect(group(page).locator("legend")).toHaveText(m.settingsDevicesWhileItWorks());
      await expect(group(page)).toContainText(m.settingsDevicesSchedulerLine({ device: name }));
      await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
    });

    await test.step("Space on the focused switch turns it on, and Activity says so", async () => {
      await pressKey(toggle(page), "Space");
      await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
      const line = englishOf(said("feedComputerSchedulerOn", { name, where: "" }));
      await expect
        .poll(async () =>
          (await page.evaluate(() => window.infinitary.feed.recent())).map((each) => each.text),
        )
        .toContain(line);
    });

    await test.step("it stays on after the app restarts", async () => {
      await launched?.close();
      launched = await launchApp({ userDataDir, withMockProvider: true });
      await openDevices(launched.page);
      await expect(toggle(launched.page)).toHaveAttribute("aria-checked", "true");
    });
  });
});
