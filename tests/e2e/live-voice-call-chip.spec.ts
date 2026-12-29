import { expect, type Page, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { CALL_CHIP_ATTRIBUTE } from "../../src/shared/callShare";
import * as m from "../../src/shared/i18n/messages.generated";
import { GROK_VOICE_MODEL, LIVE_VOICE_APPROVAL_VERSION } from "../../src/shared/liveVoice";
import { seedGrokSubscription } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry } from "./accountFixtures";
import { voiceSettled } from "./dictation";
import { type LaunchedApp, launchApp } from "./launch";
import { MAC_ONLY_TAG } from "./tags";
import { focusOn, pressKey } from "./windowKeys";

/**
 * INF-15581's approved plan, item 5: during a call held in Infinitary's
 * window, with cards over other apps on, a small chip shows the call over
 * the app in front - its state and time, display only - and goes when
 * Infinitary comes to the front, while the screen is locked, and at the
 * call's end.
 * Infinitary coming to the front is `src/main/callChip.test.ts`'s: macOS
 * refuses to make an app it did not see the person choose the active one,
 * so a journey cannot bring it there.
 *
 * The voice is a stand-in for xAI's realtime address (docs/live-voice.md,
 * "Stand-ins"). The overlay's key and the mute key are chords no person
 * uses, so a run on a person's Mac takes none of their keys.
 */

const OVERLAY_KEY = { key: "j", ctrl: true, alt: true, shift: true };
const MUTE_KEY = { key: "u", ctrl: true, alt: true, shift: true };

let launched: LaunchedApp | undefined;
let standIn: VoiceStandIn | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await standIn?.stop();
  standIn = undefined;
});

/** The chip's page, once its window exists. */
async function chipPage(app: LaunchedApp): Promise<Page | null> {
  for (const page of app.app.windows()) {
    if (page.isClosed()) continue;
    const chip = await page
      .evaluate(
        (attribute) => document.documentElement.hasAttribute(attribute),
        CALL_CHIP_ATTRIBUTE,
      )
      .catch(() => false);
    if (chip) return page;
  }
  return null;
}

/** Whether the chip's window is on screen: none at all, hidden, or shown. */
async function chipShown(app: LaunchedApp): Promise<"none" | "hidden" | "shown"> {
  const page = await chipPage(app);
  if (!page) return "none";
  const window = await app.app.browserWindow(page);
  return (await window.evaluate((win) => win.isVisible())) ? "shown" : "hidden";
}

function lockScreen(app: LaunchedApp, locked: boolean) {
  return app.app.evaluate(
    ({ powerMonitor }, event) => powerMonitor.emit(event),
    locked ? "lock-screen" : "unlock-screen",
  );
}

test("a window's call shows a chip over other apps, which goes while the screen is locked and at the call's end", {
  tag: MAC_ONLY_TAG,
}, async () => {
  test.skip(
    process.platform !== "darwin",
    "the chip shows only with cards over other apps on, which only a Mac and a Windows PC have",
  );
  standIn = new VoiceStandIn();
  const voice = standIn;
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-call-chip-");
  seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
  const db = openDatabase(userDataDir);
  try {
    new SettingsStore(db).setLiveVoice({
      version: 1,
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
    });
  } finally {
    db.close();
  }
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
  });
  const app = launched;
  const { page } = app;
  await page.evaluate(() =>
    window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
  );
  const set = await page.evaluate(
    ([key, muteKey]) => window.infinitary.cardOverlay.set({ on: true, key, muteKey }),
    [OVERLAY_KEY, MUTE_KEY] as const,
  );
  expect(set.refused).toBe(null);
  const box = page.locator("[data-prompt-dock]");
  const row = box.locator("[data-call-row]");

  await test.step("a call in the window while another app is in front shows the chip with the call's time and state, taking no clicks", async () => {
    // The launcher keeps a Mac journey's window hidden and Infinitary not the active app, as when a
    // person started the call and then clicked a game.
    expect(await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow())).toBe(
      null,
    );
    expect(await chipShown(app)).toBe("none");
    await voiceSettled(page);
    const call = box.getByRole("button", { name: m.uiCallStart() });
    await focusOn(call);
    await pressKey(call, "Enter");
    await expect(row).toHaveAttribute("data-call-row", "live");
    await expect.poll(() => chipShown(app), { timeout: 10_000 }).toBe("shown");
    const chip = (await chipPage(app)) as Page;
    const drawn = chip.locator("[data-call-chip-display]");
    await expect(drawn).toHaveAttribute("role", "status");
    await expect(drawn).toContainText(/\d+:\d\d/);
    await expect(drawn.locator("button")).toHaveCount(0);
    const window = await app.app.browserWindow(chip);
    const facts = await window.evaluate((win) => ({
      focusable: win.isFocusable(),
      onTop: win.isAlwaysOnTop(),
      everySpace: win.isVisibleOnAllWorkspaces(),
    }));
    expect(facts).toEqual({ focusable: false, onTop: true, everySpace: true });
    await chip.screenshot({ path: test.info().outputPath("call-chip.png") });
  });

  await test.step("a mute pressed elsewhere shows on the chip", async () => {
    await row.locator("[data-call-mute]").evaluate((button: HTMLElement) => button.click());
    const chip = (await chipPage(app)) as Page;
    await expect(chip.locator("[data-call-chip-display]")).toHaveAttribute(
      "data-call-chip-muted",
      "",
    );
    await expect(chip.locator("[data-call-chip-display]")).toContainText(m.uiCallMuted());
    await chip.screenshot({ path: test.info().outputPath("call-chip-muted.png") });
  });

  await test.step("the chip goes while the screen is locked and comes back at the unlock", async () => {
    await lockScreen(app, true);
    await expect.poll(() => chipShown(app)).toBe("hidden");
    await lockScreen(app, false);
    await expect.poll(() => chipShown(app)).toBe("shown");
  });

  await test.step("the call's end takes the chip's window away", async () => {
    await row.locator("[data-call-end]").evaluate((button: HTMLElement) => button.click());
    await expect.poll(() => voice.closes).toBe(1);
    await expect.poll(() => chipShown(app), { timeout: 10_000 }).toBe("none");
  });
});
