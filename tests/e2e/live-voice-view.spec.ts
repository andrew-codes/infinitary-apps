import { expect, type Locator, type Page, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import type { CallLive } from "../../src/shared/liveVoice";
import { cardInFront, seedGrokVoicePicked } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { DICTATION_KEY, holdPastTheHold, voiceSettled } from "./dictation";
import { type LaunchedApp, launchApp } from "./launch";
import { startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { joinByLink } from "./replacedPage";
import { provideSpeech, waitForSpeechCapture } from "./speech";
import { cardReply, shownCard } from "./stack";
import { focusOn, pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

/**
 * A call with the first mate from another computer (docs/live-voice.md, "From
 * another computer"), from the approved call plan: the person's other
 * computers "start the same call with the home computer's first mate, using
 * the live voice model picked on the home computer", and "each view sends its
 * own card in front to the same call bridge". Two copies of the app joined
 * over the real paired connection: Call in this window opens the voice from
 * the first mate's computer alone, which hears this window and knows its card,
 * its words reach this window and not the first mate's own, a second call is
 * refused while one is on, and a connection that drops ends the call at both
 * ends with this window's microphone no longer allowed with dictation off, and its line saying
 * "The call dropped" (the captain's pick when a link drops mid-call: end the
 * call and say so), until a new call starts once the first mate's computer is
 * back.
 *
 * The voice is the stand-in for xAI's realtime address, and the microphone
 * Chromium's fake device, under the app's own permission answer.
 */

const CARDS = { harbour: "Name the harbour", tide: "The evening tide is in" } as const;

function seedHome(dir: string): void {
  const db = openDatabase(dir);
  const cards = new CardStore(db);
  for (const [index, [id, title]] of Object.entries(CARDS).entries())
    cards.upsert({
      id,
      title,
      body: "<p>Two choices fit.</p>",
      actions: [{ id: "ok", label: "Use it", default: true }],
      author: "firstmate",
      priority: 50 - index,
      meta: "harbour",
      status: "ready",
      createdAt: Date.now(),
    });
  db.close();
  seedGrokVoicePicked(dir);
}

type Heard = { callHeard?: CallLive[] };

const listen = (page: Page) =>
  page.evaluate(() => {
    const heard: CallLive[] = [];
    (window as unknown as Heard).callHeard = heard;
    window.infinitary.voice.onCall((live) => heard.push(live));
  });
const heard = (page: Page) => page.evaluate(() => (window as unknown as Heard).callHeard ?? []);
const startCall = (page: Page) =>
  page.evaluate(() => window.infinitary.voice.callStart({ cardId: "harbour" }));
const callButton = (page: Page) => page.getByRole("button", { name: m.uiCallStart() });
const callRow = (page: Page) => page.locator("[data-call-row]");
async function press(control: Locator): Promise<void> {
  await focusOn(control);
  await pressKey(control, "Enter");
}
/** Joins `view` to `home`, as a link pasted in Devices does; joining starts the window over. */
async function joinTo(view: Page, home: Page): Promise<void> {
  const invite = await home.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
  await joinByLink(view, invite.link);
  await expect(contactOf(view)).toHaveAttribute("data-remote-control", "in-reach");
}
const contactOf = (view: Page) => view.locator("[data-remote-control]");
const freshness = (view: Page, said: string) =>
  expect(contactOf(view)).toHaveAttribute("data-freshness", said, { timeout: 30_000 });
/** Whether the app lets this window open its microphone now. */
const microphoneOpens = (page: Page) =>
  page.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      (stream) => {
        for (const track of stream.getTracks()) track.stop();
        return true;
      },
      () => false,
    ),
  );

test("another computer holds the same call with its own card, and loses it with the connection", async () => {
  test.setTimeout(180_000);
  const voice = new VoiceStandIn();
  const url = await voice.start();
  const proDir = scratchDir("infinitary-call-home-");
  seedHome(proDir);
  const provider = await startMockProvider();
  const launchPro = () =>
    launchApp({
      userDataDir: proDir,
      reuseMockProvider: provider,
      env: { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_LIVE_VOICE_GROK_URL: url },
    });
  let pro = await launchPro();
  let air: LaunchedApp | undefined;
  try {
    // No voice address of its own: a call this window opened itself would reach a closed port.
    const transcript = "Shelter Bay";
    air = await launchApp({
      useAppMediaPermissions: true,
      voiceTranscript: transcript,
      env: { INFINITARY_DEVICE_NAME: "MacBook Air" },
    });
    const view = air.page;
    const airApp = air.app;
    await joinTo(view, pro.page);
    // Dictation in every window (docs/composer.md): a hold stays local and writes into the focused reply, never the call.
    await test.step("dictate a reply on the other computer, then leave only calls allowed to use its microphone", async () => {
      await expect(shownCard(view, CARDS.harbour)).toBeVisible();
      await provideSpeech(view);
      await voiceSettled(view);
      const reply = cardReply(view);
      await focusOn(reply.field);
      await view.keyboard.down(DICTATION_KEY);
      await waitForSpeechCapture(view);
      await holdPastTheHold(view);
      await view.keyboard.up(DICTATION_KEY);
      await expect(reply.field).toHaveValue(`${transcript} `);
      await expect(reply.field).toBeFocused();
      await expect(promptInput(view)).toHaveValue("");
      expect(voice.urls).toHaveLength(0);
      await view.evaluate(async () => {
        const settings = window.infinitary.settings;
        await settings.setDictation({ ...(await settings.getDictation()), enabled: false });
      });
      // The call uses the fake device alone, not the worklet supplying speech for dictation.
      await view.reload();
      await expect(shownCard(view, CARDS.harbour)).toBeVisible();
      expect(await microphoneOpens(view)).toBe(false);
      expect(
        (await pro.page.evaluate(() => window.infinitary.settings.getDictation())).enabled,
      ).toBe(true);
    });
    await listen(pro.page);
    await listen(view);

    // INF-16350: Live voice lists every provider wherever the person picks one.
    await test.step("Settings here lists every provider the first mate's computer can call through", async () => {
      await pressWindowKey(airApp, ",", ["meta"]);
      const tab = view.locator('[role="tab"][id$="-tab-subscriptions"]');
      await press(tab);
      const group = view.locator('[data-slot-group="live-voice"]');
      await expect(
        group.getByRole("radio", {
          name: m.settingsLiveVoiceLine({ model: "Grok Voice", provider: "Grok" }),
        }),
      ).toHaveAttribute("aria-checked", "true");
      await expect(group.locator("[data-live-voice-source]")).toHaveCount(5);
      // A run on a chosen data folder offers no Secrets (docs/secrets.md), so Google says it
      // cannot keep a key here and offers no step; the other three each offer theirs.
      await expect
        .poll(() =>
          group
            .locator("[data-live-voice-unlock]")
            .evaluateAll((buttons) =>
              buttons.map((button) => button.getAttribute("data-live-voice-unlock")),
            ),
        )
        .toEqual(["openai", "bedrock", "openrouter"]);
      await expect(group.locator('[data-live-voice-source="gemini"]')).toContainText(
        m.settingsLiveVoiceWhyNoStorage(),
      );
      await pressKey(tab, "Escape");
      await expect(promptInput(view)).toBeVisible();
    });

    await test.step("Call opens the call from here, on this window's card", async () => {
      await expect(shownCard(view, CARDS.harbour)).toBeVisible();
      await press(callButton(view));
      await expect(callRow(view)).toHaveAttribute("data-call-row", "live");
      expect(voice.urls).toHaveLength(1);
      await expect.poll(() => voice.instructions()).toContain(cardInFront(CARDS.harbour));
      expect(await microphoneOpens(view)).toBe(true);
    });

    await test.step("speech, words and the card in front pass between this window and the voice", async () => {
      await expect
        .poll(() => voice.received.some((sent) => sent.type === "input_audio_buffer.append"))
        .toBe(true);
      voice.say("Two names fit.");
      await expect
        .poll(() => heard(view))
        .toContainEqual(
          expect.objectContaining({ kind: "words", who: "first-mate", text: "Two names fit." }),
        );
      await runFromSearch(airApp, view, "cards.next");
      await expect(shownCard(view, CARDS.tide)).toBeVisible();
      await expect.poll(() => voice.instructions()).toContain(cardInFront(CARDS.tide));
      expect(voice.instructions()).not.toContain(cardInFront(CARDS.harbour));
      expect(await heard(pro.page)).toEqual([]);
      await view.screenshot({ path: test.info().outputPath("call-from-another-computer.png") });
    });

    await test.step("a second call from the first mate's own window is refused and ends nothing", async () => {
      await press(callButton(pro.page));
      await expect(pro.page.locator('[data-call-notice="busy"]')).toContainText(m.shellCallBusy());
      expect(voice.closes).toBe(0);
      await expect(callRow(view)).toHaveAttribute("data-call-row", "live");
    });

    await test.step("a dropped connection ends the call here and at the voice, and shuts the microphone", async () => {
      await pro.close();
      await expect
        .poll(() => heard(view))
        .toContainEqual(
          expect.objectContaining({ kind: "state", state: "ended", ended: "listener-gone" }),
        );
      const notice = view.locator('[data-call-notice="dropped"]');
      await expect(notice).toContainText(m.shellCallDropped());
      await expect(notice.getByRole("button", { name: m.shellCallAgain() })).toBeVisible();
      await expect(callRow(view)).toHaveCount(0);
      await view.screenshot({ path: test.info().outputPath("call-dropped-joined.png") });
      expect(await microphoneOpens(view)).toBe(false);
      await expect.poll(() => voice.closes).toBe(1);
      await freshness(view, "out-of-reach");
    });

    await test.step("the first mate's computer is back, and the next call starts and ends from here", async () => {
      pro = await launchPro();
      await freshness(view, "live");
      await press(callButton(view));
      await expect(callRow(view)).toHaveAttribute("data-call-row", "live");
      expect(voice.urls).toHaveLength(2);
      await press(callRow(view).locator("[data-call-end]"));
      await expect(callRow(view)).toHaveCount(0);
      await expect.poll(() => voice.closes).toBe(2);
      expect(await microphoneOpens(view)).toBe(false);
    });

    // INF-15583: the connection outlives this window, so the first mate never hears it go.
    await test.step("a reload of this window ends its call at the voice, and the next call starts", async () => {
      await press(callButton(view));
      await expect(callRow(view)).toHaveAttribute("data-call-row", "live");
      expect(voice.urls).toHaveLength(3);
      await view.reload();
      await expect(promptInput(view)).toBeVisible();
      await expect.poll(() => voice.closes).toBe(3);
      await expect.poll(() => microphoneOpens(view)).toBe(false);
      await press(callButton(view));
      await expect(callRow(view)).toHaveAttribute("data-call-row", "live");
      await expect(view.locator("[data-call-notice]")).toHaveCount(0);
      expect(voice.urls).toHaveLength(4);
    });
  } finally {
    // This window goes first: one that has lost its home keeps listening for it (docs/devices.md, "Finding the home again").
    await air?.close();
    await pro.close();
    await provider.close();
    await voice.stop();
  }
});

/**
 * The captain, ending the alpha gate on calls: "make a change to make it
 * available in every build". The call runs on the first mate's computer, so
 * that computer's build decides, never this window's own: one on a stable
 * release gives this window a call, and so does one on an alpha. The emulated
 * installed builds report the version the launcher stamps; no model is picked,
 * so a call gets as far as asking for one and reaches no provider.
 */
test("a first mate's computer on a stable release gives another computer a call", async () => {
  test.setTimeout(180_000);
  const proDir = scratchDir("infinitary-call-stable-home-");
  const provider = await startMockProvider();
  const launchPro = (version: string) =>
    launchApp({
      userDataDir: proDir,
      reuseMockProvider: provider,
      packaged: true,
      version,
      env: { INFINITARY_DEVICE_NAME: "MacBook Pro" },
    });
  let pro = await launchPro("0.1.30");
  let air: LaunchedApp | undefined;
  try {
    air = await launchApp({
      withMockProvider: true,
      env: { INFINITARY_DEVICE_NAME: "MacBook Air" },
    });
    const { page: view } = air;
    await expect(callButton(view)).toBeVisible();
    await joinTo(view, pro.page);

    await test.step("on a stable release: Call is offered, and a direct start gets as far as the picked model", async () => {
      await freshness(view, "live");
      await expect(promptInput(view)).toBeVisible();
      await expect(callButton(view)).toBeVisible();
      expect(await startCall(view)).toEqual({ started: false, reason: "no-model" });
      await view.screenshot({ path: test.info().outputPath("view-of-a-stable-release.png") });
    });

    await test.step("on an alpha: Call is offered too", async () => {
      await pro.close();
      await freshness(view, "out-of-reach");
      pro = await launchPro("0.1.31-alpha.4");
      await freshness(view, "live");
      await expect(callButton(view)).toBeVisible();
      expect(await startCall(view)).toEqual({ started: false, reason: "no-model" });
    });
  } finally {
    await air?.close();
    await pro.close();
    await provider.close();
  }
});
