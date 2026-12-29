import { expect, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { formatList } from "../../src/shared/i18n/format";
import * as m from "../../src/shared/i18n/messages.generated";
import { GROK_VOICE_MODEL, GROK_VOICE_NAME } from "../../src/shared/liveVoice";
import { seedGrokVoicePicked } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { readSavedData } from "./savedData";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/**
 * INF-16688's approved plan, from the captain's ask that people set "how fast
 * it talks and which voice it uses": How it sounds under the picked voice
 * sets a voice and a pace, the choice is saved apart from the pick, a call
 * opens with them in xAI's own fields, a change reaches a call under way at
 * its next pause, and a setup the provider refuses opens the call at
 * Standard with Settings naming the refused setting
 * (docs/live-voice/how-it-sounds.md). The voice is the stand-in for xAI's
 * realtime address.
 */

let launched: LaunchedApp | undefined;
let standIn: VoiceStandIn | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await standIn?.stop();
  standIn = undefined;
});

/** The setup each session of a call opened with, newest last. */
const setups = () =>
  (standIn?.setups ?? []) as { voice?: string; audio?: { output?: { speed?: number } } }[];

test("How it sounds sets Grok Voice's speaker and pace, reaching a call under way and falling back to Standard when refused", async () => {
  standIn = new VoiceStandIn();
  const url = await standIn.start();
  const userDataDir = scratchDir("infinitary-live-voice-style-");
  seedGrokVoicePicked(userDataDir);
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
  });
  const app = launched;
  const { page } = app;

  await pressWindowKey(app.app, ",", ["meta"]);
  const tab = page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(tab);
  await pressKey(tab, "Enter");
  const group = page.locator('[data-slot-group="live-voice"]');
  await expect(
    group.getByRole("radio", {
      name: m.settingsLiveVoiceLine({ model: GROK_VOICE_NAME, provider: "Grok" }),
    }),
  ).toHaveAttribute("aria-checked", "true");
  const sounds = group.getByRole("group", { name: m.settingsLiveVoiceStyleHeading() });

  await test.step("How it sounds opens at Standard on the voice calls used before", async () => {
    await expect(sounds).toBeVisible();
    const pace = sounds.getByRole("radiogroup", { name: m.settingsLiveVoiceStylePace() });
    await expect(
      pace.getByRole("radio", { name: m.settingsLiveVoicePaceStandard() }),
    ).toBeChecked();
    await expect(sounds.locator("[data-live-voice-speaker]")).toHaveValue("");
    const wait = sounds.getByRole("radiogroup", { name: m.settingsLiveVoiceStyleWait() });
    await expect(
      wait.getByRole("radio", { name: m.settingsLiveVoiceWaitStandard() }),
    ).toBeChecked();
    await expect(sounds.locator("[data-live-voice-style-note]")).toHaveCount(0);
  });

  await test.step("the voice Ara is chosen from its list and saved apart from the pick", async () => {
    const speaker = sounds.locator("[data-live-voice-speaker]");
    await expect(speaker.locator("option").first()).toHaveText(
      m.settingsLiveVoiceSpeakerAbout({
        name: m.settingsLiveVoiceSpeakerStandard({ name: "Eve" }),
        about: "English",
      }),
    );
    // A native select's menu is the system's own, which Playwright cannot press keys in.
    await speaker.selectOption("ara");
    await expect(speaker).toHaveValue("ara");
    await expect
      .poll(() => readSavedData(userDataDir, (db) => new SettingsStore(db).getLiveVoiceStyle()))
      .toEqual({
        version: 1,
        pace: "standard",
        wait: "standard",
        speakers: { [`xai/${GROK_VOICE_MODEL}`]: "ara" },
      });
    expect(readSavedData(userDataDir, (db) => new SettingsStore(db).getLiveVoice().pick)).toEqual({
      source: "xai",
      model: GROK_VOICE_MODEL,
    });
  });

  await test.step("the next call's session opens with the speaker and no speed", async () => {
    await pressWindowKey(app.app, "C", ["meta", "alt"]);
    await expect.poll(() => setups().length).toBeGreaterThan(0);
    expect(setups()[0]?.voice).toBe("ara");
    expect(setups()[0]?.audio?.output?.speed).toBeUndefined();
  });

  await test.step("Slower chosen from the keyboard during the call moves it to a session at xAI's speed", async () => {
    const opened = setups().length;
    const slower = sounds.getByRole("radio", { name: m.settingsLiveVoicePaceSlower() });
    await focusOn(slower);
    await pressKey(slower, "Space");
    await expect(slower).toBeChecked();
    await expect.poll(() => setups().length).toBeGreaterThan(opened);
    expect(setups().at(-1)).toMatchObject({ voice: "ara", audio: { output: { speed: 0.85 } } });
    const closed = standIn?.closes ?? 0;
    await pressWindowKey(app.app, "C", ["meta", "alt"]);
    await expect.poll(() => standIn?.closes ?? 0).toBeGreaterThan(closed);
  });

  await test.step("a setup xAI refuses opens the next call live at Standard, and Settings names the voice and pace it carried", async () => {
    const live = standIn as VoiceStandIn;
    live.refusesSetup = (session) =>
      "speed" in ((session.audio as { output?: object } | undefined)?.output ?? {});
    const opened = setups().length;
    await pressWindowKey(app.app, "C", ["meta", "alt"]);
    await expect.poll(() => setups().length).toBeGreaterThan(opened + 1);
    expect(setups()[opened]?.audio?.output?.speed).toBe(0.85);
    expect(setups()[opened + 1]?.audio?.output?.speed).toBeUndefined();
    // Settings reads the list as it opens, so the refusal shows when it opens again.
    await focusOn(tab);
    await pressKey(tab, "Escape");
    await expect(page.locator("[data-prompt-dock] [data-call-row]")).toHaveAttribute(
      "data-call-row",
      "live",
    );
    await pressWindowKey(app.app, ",", ["meta"]);
    await focusOn(tab);
    await pressKey(tab, "Enter");
    await expect(sounds.locator('[data-live-voice-style-note="refused"]')).toHaveText(
      m.settingsLiveVoiceStyleRefused({
        provider: "Grok",
        model: GROK_VOICE_NAME,
        // The provider refused the whole setup, so every setting it carried is named.
        settings: formatList([m.settingsLiveVoiceStyleVoice(), m.settingsLiveVoiceStylePace()]),
      }),
    );
    expect(readSavedData(userDataDir, (db) => new SettingsStore(db).getLiveVoice().pick)).toEqual({
      source: "xai",
      model: GROK_VOICE_MODEL,
    });
    await pressWindowKey(app.app, "C", ["meta", "alt"]);
  });
});
