import { expect, type Locator, test } from "@playwright/test";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { videoModelLabel } from "../../src/shared/videoModelLabel";
import { scratchDir } from "../helpers/scratchDirs";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountRoot,
  seedAccountStore,
} from "./accountFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { readSavedData } from "./savedData";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/**
 * The approved video plan's item 8: the Video generation list in Settings >
 * Intelligence (docs/video-generation.md). Its one row, Grok, shows after
 * Image generation while a Grok subscription is connected; the switch
 * starts on and the model starts at the full one, both change by keyboard
 * and stay after a restart; a Grok API key shows no list.
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

function seedGrok(userDataDir: string, kind: "subscription_oauth" | "api_key"): void {
  seedAccountRoot(userDataDir);
  seedAccountStore(userDataDir, "xai", "acct-grok");
  seedAccountAuth(userDataDir, "xai", "acct-grok", {
    xai:
      kind === "subscription_oauth"
        ? {
            type: "oauth",
            access: "a",
            refresh: "r",
            expires: Date.now() + 30 * 24 * 60 * 60 * 1000,
          }
        : { type: "api_key", key: "xai-invented-key-for-tests" },
  });
  seedAccountRegistry(userDataDir, [
    {
      id: "acct-grok",
      providerId: "xai",
      kind,
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
  ]);
}

async function openIntelligence(app: LaunchedApp): Promise<Locator> {
  await pressWindowKey(app.app, ",", ["meta"]);
  const tab = app.page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(tab);
  await pressKey(tab, "Enter");
  await expect(app.page.locator("[data-intelligence-block='web-search']")).toBeVisible();
  return app.page.locator("[data-intelligence-block='video-generation']");
}

const grokSwitch = (list: Locator) =>
  list.getByRole("switch", { name: m.settingsVideoGenerationAllow({ source: "Grok" }) });
const modelMenu = (list: Locator) =>
  list.getByRole("combobox", { name: m.settingsVideoGenerationModel() });

const savedChoice = (userDataDir: string) =>
  readSavedData(userDataDir, (db) => new SettingsStore(db).getVideoGeneration());

test("a connected Grok subscription shows the Video generation list after Image generation, and its model and switch changed by keyboard stay changed", async () => {
  const userDataDir = scratchDir("infinitary-video-generation-list-");
  seedGrok(userDataDir, "subscription_oauth");
  launched = await launchApp({ userDataDir, withMockProvider: true });
  const { homeDir } = launched;
  await resizeWindow(launched.app, launched.page, { width: 1440, height: 900 });
  let list = await openIntelligence(launched);
  await expect(list).toBeVisible();
  await expect(
    launched.page.locator(
      "[data-intelligence-block='image-generation'] + [data-intelligence-block='video-generation']",
    ),
  ).toHaveCount(1);
  await expect(list).toContainText(m.settingsVideoGenerationHeading());
  await expect(list).toContainText(m.settingsVideoGenerationIntro());
  await expect(list.locator("[data-setting-row]")).toHaveCount(1);
  await expect(list).toContainText(m.settingsImageGenerationGrokWhere());
  await expect(grokSwitch(list)).toHaveAttribute("aria-checked", "true");
  const menu = modelMenu(list);
  await expect(menu.locator("option:checked")).toHaveText(videoModelLabel("full"));
  const images = launched.page.locator("[data-intelligence-block='image-generation']");
  await regionShot(list, test.info().outputPath("evidence", "video-list-on.png"));
  await heroShot(launched.app, launched.page, {
    region: list,
    anchors: [images],
    name: "video-generation",
    dir: test.info().outputPath("evidence"),
  });

  // On a Mac an arrow key opens the system's menu, which the page cannot
  // drive; type-ahead moves a closed menu to the next option on every system.
  await pressKey(menu, "g");
  await expect(menu.locator("option:checked")).toHaveText(videoModelLabel("lite"));
  await expect.poll(() => savedChoice(userDataDir)).toEqual({ model: "lite" });

  await focusOn(grokSwitch(list));
  await pressKey(grokSwitch(list), "Space");
  await expect(grokSwitch(list)).toHaveAttribute("aria-checked", "false");
  await expect(modelMenu(list)).toHaveCount(0);
  await expect.poll(() => savedChoice(userDataDir)).toEqual({ model: "lite", grok: false });
  await regionShot(list, test.info().outputPath("evidence", "video-list-off.png"));

  await launched.close();
  launched = await launchApp({ userDataDir, homeDir, withMockProvider: true });
  list = await openIntelligence(launched);
  await expect(grokSwitch(list)).toHaveAttribute("aria-checked", "false");
  await focusOn(grokSwitch(list));
  await pressKey(grokSwitch(list), "Space");
  await expect(modelMenu(list).locator("option:checked")).toHaveText(videoModelLabel("lite"));
});

test("a Grok API key alone shows no Video generation list", async () => {
  const userDataDir = scratchDir("infinitary-video-generation-key-");
  seedGrok(userDataDir, "api_key");
  launched = await launchApp({ userDataDir, withMockProvider: true });
  const list = await openIntelligence(launched);
  await expect(list).toBeAttached();
  await expect(list).toBeHidden();
  await expect(list.locator("[data-setting-row]")).toHaveCount(0);
});
