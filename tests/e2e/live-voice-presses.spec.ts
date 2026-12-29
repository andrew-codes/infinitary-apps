import { expect, type Page, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { CardDrafts } from "../../src/core/orchestrator/cardDrafts";
import {
  CARD_ACT_REFUSALS,
  CARD_REPLIED_RESULT,
  cardActRefusedResult,
  cardArmedResult,
  cardChangedResult,
  cardPressedResult,
} from "../../src/core/prompts/liveVoiceCall";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import type { Card } from "../../src/shared/cards";
import * as m from "../../src/shared/i18n/messages.generated";
import { GROK_VOICE_MODEL, LIVE_VOICE_APPROVAL_VERSION } from "../../src/shared/liveVoice";
import { cardInFront, seedGrokSubscription } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry } from "./accountFixtures";
import { voiceSettled } from "./dictation";
import { bubbleWords, yourBubble } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { readSavedData } from "./savedData";
import { cardReply, cardThread, shownCard, shownCardFrame } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * INF-15545, part voice-picks-buttons of INF-15533's approved plan, from the
 * captain's words: "let the first mate directly handle common UI-only
 * operations ... without going through the first mate agent, while keeping
 * all task and persistent state changes going through the first mate." On a
 * desktop call the voice answers the card in front as the captain's hand
 * would: picks and words go into the card's draft, which every window shows;
 * a press goes through the card's choice marked as spoken on a call.
 * INF-15546, part voice-held-presses: a button held for the captain's click
 * only gets ready (lit in the window) on the voice's first press, and runs
 * only when the voice confirms after reading it back and hearing the
 * captain's yes.
 *
 * The voice is a stand-in for xAI's realtime address (docs/live-voice.md,
 * "Stand-ins") that presses as a real voice would, so this shows what the app
 * does with each act, never whether a real voice model picks the right one.
 */

const RELEASE = "Pick the release day";
const FOOTER = "Ship the footer fix?";
const SOMETHING_ELSE = "Friday after lunch";
const RELEASE_NAME = "Blue";
const REPLY_FIELD = "Tell support first";
const SHIP_IT = "Ship it, please.";
const THREAD_LINE = "Can it wait for the docs?";
const BODY = `<p>The release is ready. Which day should it go out, and under what name?</p>
<fieldset><legend>Release day</legend>
<label><input type="radio" name="day" value="tuesday" data-inf-recommended> Tuesday</label>
<label><input type="radio" name="day" value="thursday"> Thursday</label>
<label><input type="radio" name="day" data-inf-write-in> Something else</label></fieldset>
<p><label>Release name <input type="text" name="release_name"></label></p>`;

let launched: LaunchedApp | undefined;
let standIn: VoiceStandIn | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await standIn?.stop();
  standIn = undefined;
});

/** The result the app gave the voice for one press, once given. */
const resultOf = (voice: VoiceStandIn, callId: string) =>
  voice.received.flatMap((message) => {
    const item = message.item as { type?: string; call_id?: string; output?: string } | undefined;
    return message.type === "conversation.item.create" &&
      item?.type === "function_call_output" &&
      item.call_id === callId
      ? [item.output ?? ""]
      : [];
  })[0];

/**
 * Whether the app asked the stand-in to speak after the result of `callId`,
 * which it then says on the same socket before any later press of the voice:
 * the read-back of an armed press.
 */
const spokeAfter = (voice: VoiceStandIn, callId: string) => {
  const at = voice.received.findIndex(
    (message) => (message.item as { call_id?: string } | undefined)?.call_id === callId,
  );
  return at >= 0 && voice.received.slice(at + 1).some((one) => one.type === "response.create");
};

/** The version the voice was last told for the card in front, as it names it back. */
const versionTold = (voice: VoiceStandIn) =>
  /Version: (\S+)\. /.exec(voice.instructions() ?? "")?.[1] ?? "";

async function keepFirstmateOnStandIn(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
  );
}

test("a call's voice picks, types and presses on the card in front, and presses a held button only after the captain's yes", async () => {
  test.setTimeout(240_000);
  standIn = new VoiceStandIn();
  const voice = standIn;
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-call-presses-");
  seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
  const db = openDatabase(userDataDir);
  try {
    new SettingsStore(db).setLiveVoice({
      version: 1,
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
    });
    const release: Card = {
      id: "card-release-day",
      author: "firstmate",
      meta: "firstmate",
      priority: 10,
      title: RELEASE,
      body: BODY,
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "go", label: "Ship it", variant: "primary", default: true },
        { id: "hold", label: "Hold the release" },
      ],
    };
    const footer: Card = {
      id: "card-footer",
      author: "firstmate",
      meta: "firstmate",
      priority: 5,
      title: FOOTER,
      body: "<p>The footer no longer overlaps the last card on small windows.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "wait", label: "Not now", default: true },
        {
          id: "monday",
          label: "Ask me Monday",
          until: { kind: "date", at: Date.UTC(2027, 0, 4, 17) },
        },
      ],
    };
    const cards = new CardStore(db);
    cards.upsert(release);
    cards.upsert(footer);
  } finally {
    db.close();
  }
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
  });
  const { page } = launched;
  await keepFirstmateOnStandIn(page);
  await voiceSettled(page);
  const box = page.locator("[data-prompt-dock]");
  const call = box.getByRole("button", { name: m.uiCallStart() });
  const picture = (name: string) => page.screenshot({ path: test.info().outputPath(name) });
  const frame = shownCardFrame(page);

  await test.step("the voice is told the card's version, buttons and questions", async () => {
    await expect(shownCard(page, RELEASE)).toBeVisible();
    await focusOn(call);
    await pressKey(call, "Enter");
    await expect(box.locator("[data-call-row]")).toHaveAttribute("data-call-row", "live");
    await expect.poll(() => voice.instructions()).toContain(cardInFront(RELEASE));
    expect(versionTold(voice)).not.toBe("");
    expect(voice.instructions()).toContain(
      'Buttons: go "Ship it" (recommended); hold "Hold the release"',
    );
    expect(voice.instructions()).toContain(
      'Questions: day (radio, "Release day"): tuesday "Tuesday" (recommended), thursday "Thursday", a Something else row; release_name (text, "Release name").',
    );
  });

  await test.step("a pick, words in a field and in Something else, and words in the reply field show on the card", async () => {
    const pick = voice.press("card.pick", undefined, { question: "day", value: "thursday" });
    await expect(frame.getByLabel("Thursday")).toBeChecked();
    await expect
      .poll(() => resultOf(voice, pick))
      .toBe(cardChangedResult('picked "Thursday" for "Release day"'));
    await expect.poll(() => voice.instructions()).toContain("picked thursday");

    const name = voice.press("card.type", undefined, {
      question: "release_name",
      words: RELEASE_NAME,
    });
    await expect(frame.getByLabel("Release name")).toHaveValue(RELEASE_NAME);
    await expect.poll(() => resultOf(voice, name)).toBeDefined();

    const other = voice.press("card.type", undefined, {
      question: "day",
      words: SOMETHING_ELSE,
    });
    await expect(frame.locator("[data-inf-write-in-field]")).toHaveValue(SOMETHING_ELSE);
    await expect(frame.getByLabel("Thursday")).not.toBeChecked();
    await expect
      .poll(() => resultOf(voice, other))
      .toBe(cardChangedResult('wrote the words in the Something else row of "Release day"'));

    const reply = voice.press("card.type", undefined, { words: REPLY_FIELD });
    await expect(cardReply(page).field).toHaveText(REPLY_FIELD);
    await expect.poll(() => resultOf(voice, reply)).toBeDefined();

    // The draft every window and phone reads holds them, saved at the home.
    expect(
      readSavedData(userDataDir, (saved) => new CardDrafts(saved, () => {}).of("card-release-day")),
    ).toMatchObject({
      answers: [
        { name: "day", values: [], written: SOMETHING_ELSE },
        { name: "release_name", values: [RELEASE_NAME] },
      ],
      words: REPLY_FIELD,
    });
    await picture("after-call-card.png");
  });

  await test.step("the voice presses Ship it at the card's version, marked as spoken on a call", async () => {
    const stale = voice.press("card.press", undefined, { button: "go", version: "offer/old" });
    await expect
      .poll(() => resultOf(voice, stale))
      .toBe(cardActRefusedResult(CARD_ACT_REFUSALS.changed));
    await expect(shownCard(page, RELEASE)).toBeVisible();

    voice.hears(SHIP_IT, "turn-ship");
    const press = voice.press("card.press", undefined, {
      button: "go",
      version: versionTold(voice),
    });
    await expect(shownCard(page, FOOTER)).toBeVisible();
    // INF-15922's plan, rule 9: the pressed button's row sits under the bubble that asked for it,
    // as one round, so both stay with the next card up.
    await expect(bubbleWords(yourBubble(page))).toHaveText(SHIP_IT);
    const pressed = page.locator("[data-last-turn] [data-last-turn-press]");
    await expect(pressed).toHaveCount(1);
    await expect(pressed).toContainText(RELEASE);
    await expect(bubbleWords(pressed.locator('[data-last-turn-bubble="press"]'))).toHaveText(
      m.shellConversationChose({ label: "Ship it" }),
    );
    const [asked, answer] = [await yourBubble(page).boundingBox(), await pressed.boundingBox()];
    expect(answer?.y).toBeGreaterThanOrEqual((asked?.y ?? 0) + (asked?.height ?? 0));
    await expect.poll(() => resultOf(voice, press)).toBe(cardPressedResult("Ship it"));
    const resolution = readSavedData(userDataDir, (saved) =>
      new CardStore(saved).resolutionOf("card-release-day"),
    );
    expect(resolution).toMatchObject({
      action: "go",
      through: "voice",
      answers: expect.arrayContaining([
        expect.objectContaining({ name: "day", written: SOMETHING_ELSE }),
        expect.objectContaining({ name: "release_name", values: [RELEASE_NAME] }),
        expect.objectContaining({ written: REPLY_FIELD }),
      ]),
    });
    await expect.poll(() => voice.instructions()).toContain(cardInFront(FOOTER));
    expect(voice.instructions()).toContain(`monday "Ask me Monday" (needs the captain's yes)`);
  });

  await test.step("a reply goes into the card's thread marked as said on a call, and the card stays up", async () => {
    const reply = voice.press("card.reply", undefined, { words: THREAD_LINE });
    await expect.poll(() => resultOf(voice, reply)).toBe(CARD_REPLIED_RESULT);
    const thread = cardThread(page, "card-footer");
    await expect(thread.getByText(THREAD_LINE)).toBeVisible();
    await expect(thread.locator("[data-thread-through]")).toHaveText(m.uiCallSpoken());
    await expect(shownCard(page, FOOTER)).toBeVisible();
    await picture("after-call-reply.png");
  });

  // The thread beside the card holds its buttons while it is open.
  const monday = page
    .locator("[data-card-layer] [data-stage-entry='shown']")
    .getByRole("button", { name: /^Ask me Monday/ });
  await test.step("a confirm before the voice read the held button back presses nothing and drops it", async () => {
    // Both reach the app before the voice gets the first answer, so before it says anything back.
    const held = voice.press("card.press", undefined, {
      button: "monday",
      version: versionTold(voice),
    });
    const early = voice.press("card.confirm", undefined, {
      button: "monday",
      version: versionTold(voice),
    });
    await expect.poll(() => resultOf(voice, held)).toBe(cardArmedResult("Ask me Monday", FOOTER));
    await expect
      .poll(() => resultOf(voice, early))
      .toBe(cardActRefusedResult(CARD_ACT_REFUSALS.noReadBack));
    await expect(monday).not.toHaveAttribute("data-voice-armed");
    await expect(shownCard(page, FOOTER)).toBeVisible();
  });

  await test.step("a confirm after the read-back but before the captain spoke presses nothing and puts the light out", async () => {
    const held = voice.press("card.press", undefined, {
      button: "monday",
      version: versionTold(voice),
    });
    await expect.poll(() => resultOf(voice, held)).toBe(cardArmedResult("Ask me Monday", FOOTER));
    await expect(monday).toHaveAttribute("data-voice-armed", "");
    await expect.poll(() => spokeAfter(voice, held)).toBe(true);
    const unheard = voice.press("card.confirm", undefined, {
      button: "monday",
      version: versionTold(voice),
    });
    await expect
      .poll(() => resultOf(voice, unheard))
      .toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notHeard));
    await expect(monday).not.toHaveAttribute("data-voice-armed");
    await expect(shownCard(page, FOOTER)).toBeVisible();
  });

  await test.step("another press puts the light out, and a confirm after it presses nothing", async () => {
    const held = voice.press("card.press", undefined, {
      button: "monday",
      version: versionTold(voice),
    });
    await expect.poll(() => resultOf(voice, held)).toBe(cardArmedResult("Ask me Monday", FOOTER));
    await expect(monday).toHaveAttribute("data-voice-armed", "");
    const words = voice.press("card.type", undefined, { words: REPLY_FIELD });
    await expect.poll(() => resultOf(voice, words)).toBeDefined();
    await expect(monday).not.toHaveAttribute("data-voice-armed");
    voice.takesTurn("turn-after-words");
    voice.hears("Yes.", "turn-after-words");
    const late = voice.press("card.confirm", undefined, {
      button: "monday",
      version: versionTold(voice),
    });
    await expect
      .poll(() => resultOf(voice, late))
      .toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notArmed));
    await expect(shownCard(page, FOOTER)).toBeVisible();
  });

  await test.step("a held button's press only gets it ready, lit in the window; after the read-back and the captain's yes the confirm presses it, marked as spoken on a call", async () => {
    const held = voice.press("card.press", undefined, {
      button: "monday",
      version: versionTold(voice),
    });
    await expect.poll(() => resultOf(voice, held)).toBe(cardArmedResult("Ask me Monday", FOOTER));
    await expect(monday).toHaveAttribute("data-voice-armed", "");
    await expect(monday).toHaveAttribute("aria-description", m.uiCallArmed());
    await expect(shownCard(page, FOOTER)).toBeVisible();
    await picture("after-call-press-armed.png");
    voice.say("Put the footer fix off until Monday, are you sure?");
    voice.takesTurn("turn-yes");
    voice.hears("Yes, do it.", "turn-yes");
    const confirm = voice.press("card.confirm", undefined, {
      button: "monday",
      version: versionTold(voice),
    });
    await expect.poll(() => resultOf(voice, confirm)).toBe(cardPressedResult("Ask me Monday"));
    await expect(shownCard(page, FOOTER)).toHaveCount(0);
    expect(
      readSavedData(userDataDir, (saved) => new CardStore(saved).resolutionOf("card-footer")),
    ).toMatchObject({ action: "monday", through: "voice" });
    await picture("after-call-press-confirmed.png");
  });
});
