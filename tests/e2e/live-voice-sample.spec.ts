import { expect, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { GROK_VOICE_NAME } from "../../src/shared/liveVoice";
import { seedGrokVoicePicked } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { readSavedData } from "./savedData";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/**
 * Hear it, from INF-16688's approved plan and the captain's words on it,
 * "make sure to cache it so we don't repeatedly cost the user": from the
 * keyboard, a source with no approval shows its approval screen before any
 * session opens, the first press opens one short session at the voice and
 * pace chosen and plays it, a second press plays it again with no session,
 * after a restart too, and only the sessions that opened land in usage
 * (docs/live-voice/hear-it.md).
 * The voice is the stand-in for xAI's realtime address.
 */

let launched: LaunchedApp | undefined;
let standIn: VoiceStandIn | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await standIn?.stop();
  standIn = undefined;
});

/** The `session.update` each session opened with, newest last. */
const setups = () =>
  (standIn?.received ?? [])
    .filter((message) => message.type === "session.update")
    .map(
      (message) => message.session as { voice?: string; audio?: { output?: { speed?: number } } },
    );

test("Hear it asks for approval first, plays a voice once it is given, and spends nothing on a second press", async () => {
  standIn = new VoiceStandIn();
  const url = await standIn.start();
  const userDataDir = scratchDir("infinitary-live-voice-sample-");
  seedGrokVoicePicked(userDataDir);
  const db = openDatabase(userDataDir);
  const settings = new SettingsStore(db);
  settings.setLiveVoice({ ...settings.getLiveVoice(), approvals: {} });
  db.close();
  const samples = () =>
    readSavedData(
      userDataDir,
      (saved) =>
        saved
          .prepare("SELECT COUNT(*) AS n FROM usage_events WHERE task_id = 'live-voice-sample'")
          .get() as { n: number },
    ).n;

  /** Starts the app and opens Settings at Live voice, with the parts of How it sounds the steps use. */
  const start = async () => {
    launched = await launchApp({
      userDataDir,
      withMockProvider: true,
      env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
    });
    const { app, page } = launched;
    await pressWindowKey(app, ",", ["meta"]);
    const tab = page.locator('[role="tab"][id$="-tab-subscriptions"]');
    await focusOn(tab);
    await pressKey(tab, "Enter");
    const sounds = page
      .locator('[data-slot-group="live-voice"]')
      .getByRole("group", { name: m.settingsLiveVoiceStyleHeading() });
    return { page, sounds, hear: sounds.locator("[data-live-voice-hear]") };
  };
  let { page, sounds, hear } = await start();
  const plays = async () => {
    await focusOn(hear);
    await pressKey(hear, "Enter");
    await expect(hear).toHaveAttribute("data-live-voice-hear", "playing");
    await expect(hear).toHaveText(m.settingsLiveVoiceHearStop());
  };

  await test.step("the approval screen comes first, and no session opens before it is agreed", async () => {
    await focusOn(hear);
    await expect(hear).toHaveText(m.settingsLiveVoiceHear());
    await pressKey(hear, "Enter");
    const approval = page.getByRole("dialog", {
      name: m.settingsLiveVoiceTurnOnTitle({ model: GROK_VOICE_NAME }),
    });
    await expect(approval).toBeVisible();
    await pressKey(approval.getByRole("button", { name: m.settingsLiveVoiceTurnOn() }), "Escape");
    await expect(approval).toHaveCount(0);
    await expect(hear).toHaveAttribute("data-live-voice-hear", "idle");
    expect(setups()).toEqual([]);

    await focusOn(hear);
    await pressKey(hear, "Enter");
    await expect(approval).toBeVisible();
    expect(setups()).toEqual([]);
    const agree = approval.getByRole("button", { name: m.settingsLiveVoiceTurnOn() });
    await focusOn(agree);
    await pressKey(agree, "Enter");
    await expect(hear).toHaveAttribute("data-live-voice-hear", "playing");
    // It plays to its end by itself.
    await expect(hear).toHaveAttribute("data-live-voice-hear", "idle", { timeout: 15_000 });
    await expect.poll(samples).toBe(1);
  });

  await test.step("a second press plays the kept sample and opens no session", async () => {
    const opened = setups().length;
    await plays();
    await pressKey(hear, "Enter");
    await expect(hear).toHaveAttribute("data-live-voice-hear", "idle");
    expect(setups()).toHaveLength(opened);
    expect(samples()).toBe(1);
  });

  await test.step("another voice at another pace is a sample of its own, read as xAI takes both", async () => {
    const opened = setups().length;
    const speaker = sounds.locator("[data-live-voice-speaker]");
    // A native select's menu is the system's own, which Playwright cannot press keys in.
    await speaker.selectOption("ara");
    await expect(speaker).toHaveValue("ara");
    const slower = sounds.getByRole("radio", { name: m.settingsLiveVoicePaceSlower() });
    await focusOn(slower);
    await pressKey(slower, "Space");
    await expect(slower).toBeChecked();
    await plays();
    expect(setups()).toHaveLength(opened + 1);
    expect(setups().at(-1)).toMatchObject({ voice: "ara", audio: { output: { speed: 0.85 } } });
    await expect.poll(samples).toBe(2);
  });

  await test.step("after a restart it still plays the kept sample and opens no session", async () => {
    const opened = setups().length;
    await launched?.close();
    ({ page, sounds, hear } = await start());
    await plays();
    expect(setups()).toHaveLength(opened);
    expect(samples()).toBe(2);
  });
});
