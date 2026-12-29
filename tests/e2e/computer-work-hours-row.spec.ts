import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { appPathsFor } from "../../src/core/paths";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { openDevices, selectDevice } from "./deviceFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { setThemeViaSettings } from "./theme";

/**
 * INF-16603's plan, part 1, item 3: every computer that runs work says its
 * hours on its Settings -> Devices row, a joined one as well as this one.
 * The Mac mini joined earlier and holds weeknight hours, saved as the home
 * keeps them; its row says them under Can take work beside its details.
 *
 * Real: the saved list and hours files, the row and its line. Stand-in: the
 * Mac mini itself, which is not running, so its row reads it as away.
 */

const MINI = "4f1c2a9e-6d3b-4e8a-9b7c-2d5e8f1a3c6b";

let launched: LaunchedApp;

test.beforeEach(async () => {
  const userDataDir = scratchDir("infinitary-work-hours-row-");
  const devicesDir = appPathsFor(userDataDir).devicesDir;
  mkdirSync(devicesDir, { recursive: true });
  writeFileSync(
    join(devicesDir, "devices.json"),
    JSON.stringify({
      version: 1,
      devices: [
        {
          id: MINI,
          kind: "work",
          name: "Mac mini",
          pairedAt: Date.UTC(2026, 10, 2, 17, 0),
          user: "builder",
          keyPin: "q8Zt3mW1xV0bN7cK5rD2fH9jL4pS6gA1eY0uI3oTw2E",
        },
      ],
    }),
    { mode: 0o600 },
  );
  writeFileSync(
    join(devicesDir, "work-hours.json"),
    JSON.stringify({
      version: 1,
      devices: {
        [MINI]: {
          zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          windows: [{ days: [1, 2, 3, 4, 5], from: 21 * 60, to: 7 * 60 }],
        },
      },
    }),
    { mode: 0o600 },
  );
  launched = await launchApp({ userDataDir });
});

test.afterEach(async () => {
  await launched.close();
});

test("a joined computer's row says the hours it takes work the app sends it", async () => {
  const { page } = launched;
  const evidence = process.env.INFINITARY_WORK_HOURS_EVIDENCE;
  await resizeWindow(launched.app, page, { width: 1280, height: 860 });
  await openDevices(page);
  await selectDevice(page, MINI);
  const said = page.locator(`[data-device-work-hours="${MINI}"] [data-device-work-hours-line]`);
  await expect(said).toContainText(m.settingsDevicesWorkHoursOnly({ hours: "" }).trim());
  await expect(said).not.toHaveText(m.settingsDevicesWorkHoursAny());
  if (evidence) {
    const inspector = page.locator("[data-device-inspector]");
    await regionShot(inspector, join(evidence, "joined-row-dark.png"));
    await setThemeViaSettings(page, "light");
    await expect(page.locator("[data-devices]")).toBeVisible();
    await selectDevice(page, MINI);
    await regionShot(inspector, join(evidence, "joined-row-light.png"));
  }
});
