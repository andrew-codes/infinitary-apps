import { type Browser, chromium, expect, type Page, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import * as m from "../../src/shared/i18n/messages.generated";
import { chromiumLaunchOptions } from "../helpers/browserChromiumTemp";
import { claimedPort } from "../helpers/claimedPort";
import { seedGrokVoicePicked } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { dropDoorConnections, pairTab } from "./pairedBrowser";
import { focusOn, pressKey } from "./windowKeys";

/**
 * A call with the first mate from a paired browser (docs/browser-door.md,
 * "Watched pages and calls"), from the careful review's
 * browser-call-hears-nothing finding on the approved plan for opening the
 * first mate in a browser: the tab plays the voice, and gives its microphone
 * back when the voice ends the call, when the person does and when the
 * connection drops.
 *
 * The voice is the stand-in for xAI's realtime address, and the microphone
 * Chromium's fake device.
 */

type Watched = { microphones: MediaStream[]; played: number };

/** Keeps every microphone the tab opens, and counts the pieces of speech it plays. */
const watchSound = (tab: Page) =>
  tab.addInitScript(() => {
    const watched: Watched = { microphones: [], played: 0 };
    Object.assign(window, { watchedSound: watched });
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      watched.microphones.push(stream);
      return stream;
    };
    const play = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...when) {
      if (this.buffer?.getChannelData(0).some((sample) => sample !== 0)) watched.played++;
      return play.apply(this, when);
    };
  });
const watched = (tab: Page) =>
  tab.evaluate(() => {
    const { microphones, played } = (window as unknown as { watchedSound: Watched }).watchedSound;
    return { played, microphones: microphones.map((each) => each.getTracks()[0]?.readyState) };
  });
const microphones = async (tab: Page) => (await watched(tab)).microphones;

test("a paired browser holds a call: it plays the voice, and its microphone closes with the call and with the connection", async () => {
  test.setTimeout(180_000);
  const voice = new VoiceStandIn();
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-browser-call-");
  seedGrokVoicePicked(userDataDir);
  const port = await claimedPort();
  let launched: LaunchedApp | undefined;
  let browser: Browser | undefined;
  try {
    launched = await launchApp({
      userDataDir,
      withMockProvider: true,
      env: { INFINITARY_BROWSER_DOOR_PORT: String(port), INFINITARY_LIVE_VOICE_GROK_URL: url },
    });
    browser = await chromium.launch(
      chromiumLaunchOptions({
        args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
      }),
    );
    const tab = await browser.newPage();
    await watchSound(tab);
    await pairTab(launched.page, tab);
    const row = tab.locator("[data-call-row]");
    const notice = tab.locator('[data-call-notice="dropped"]');
    const call = async () => {
      const button = tab.getByRole("button", { name: m.uiCallStart() });
      await focusOn(button);
      await pressKey(button, "Enter");
      await expect(row).toHaveAttribute("data-call-row", "live", { timeout: 30_000 });
    };

    await test.step("the voice hears the tab, and the tab plays the voice", async () => {
      await call();
      await expect
        .poll(() => voice.received.some((sent) => sent.type === "input_audio_buffer.append"))
        .toBe(true);
      const { played } = await watched(tab);
      voice.say("Two names fit.");
      await expect.poll(async () => (await watched(tab)).played).toBeGreaterThan(played);
      await tab.screenshot({ path: test.info().outputPath("call-in-a-paired-browser.png") });
    });

    await test.step("the voice ends the call: the tab says so and gives the microphone back", async () => {
      expect(await microphones(tab)).toEqual(["live"]);
      voice.hangUp();
      await expect(notice).toContainText(m.shellCallDropped());
      await expect(row).toHaveCount(0);
      expect(await microphones(tab)).toEqual(["ended"]);
    });

    await test.step("End gives the microphone back and ends the call at the voice", async () => {
      await call();
      expect(await microphones(tab)).toEqual(["ended", "live"]);
      const end = row.locator("[data-call-end]");
      await focusOn(end);
      await pressKey(end, "Enter");
      await expect(row).toHaveCount(0);
      expect(await microphones(tab)).toEqual(["ended", "ended"]);
      await expect.poll(() => voice.closes).toBe(2);
    });

    await test.step("a connection that drops ends the call at both ends, and the next call starts", async () => {
      await call();
      expect(await microphones(tab)).toEqual(["ended", "ended", "live"]);
      if (!launched) throw new Error("no app");
      await dropDoorConnections(launched.app, port, tab);
      await expect(notice).toContainText(m.shellCallDropped());
      await expect(row).toHaveCount(0);
      expect(await microphones(tab)).toEqual(["ended", "ended", "ended"]);
      await expect.poll(() => voice.closes).toBe(3);
      await tab.screenshot({
        path: test.info().outputPath("call-dropped-in-a-paired-browser.png"),
      });
      await call();
      expect(await microphones(tab)).toEqual(["ended", "ended", "ended", "live"]);
    });
  } finally {
    await browser?.close();
    await launched?.close();
    await voice.stop();
  }
});
