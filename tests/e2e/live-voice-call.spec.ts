import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { TAKEN_BACK_REF } from "../../src/core/orchestrator/takeBack";
import { coversEarlier } from "../../src/core/prompts/liveVoiceCall";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { OPENROUTER_PROVIDER_ID } from "../../src/shared/budgetProviders";
import type { Card } from "../../src/shared/cards";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  GPT_LIVE_MODEL,
  GROK_VOICE_MODEL,
  GROK_VOICE_NAME,
  LIVE_VOICE_APPROVAL_VERSION,
} from "../../src/shared/liveVoice";
import {
  BEDROCK_PROVIDER_ID,
  CODEX_PROVIDER_ID,
  GROK_PROVIDER_ID,
} from "../../src/shared/providers";
import { cardInFront, seedGrokSubscription } from "../helpers/liveVoiceHome";
import { seedOpenAiConnection } from "../helpers/openAiConnection";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { DICTATION_KEY, holdPastTheHold, voiceSettled } from "./dictation";
import {
  bubbleWords,
  conversation,
  conversationReplies,
  conversationYou,
  mateBubble,
  olderRound,
  yourBubble,
} from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { readSavedData } from "./savedData";
import {
  CALL_ANSWER_REPLY,
  CALL_ANSWER_TITLE,
  CALL_REQUEST,
  callAnswer,
} from "./scenarios/callAnswer";
import {
  CALL_FIRST_PART,
  CALL_WHOLE,
  CALL_WHOLE_REPLY,
  callFinished,
} from "./scenarios/callFinished";
import { shownCard } from "./stack";
import {
  commandSearch,
  focusOn,
  pressKey,
  pressWindowKey,
  runFromSearch,
  showKeyless,
  typeInto,
} from "./windowKeys";

/**
 * INF-13678, from the captain's words: "we should have a type of models
 * called 'live voice models', just like how we have 'decision models'" and
 * "a real time continuous chat experience ... like a phone call with the
 * first mate". With a Grok subscription sign-in, Settings > Intelligence >
 * Models lists Grok Voice under Live voice; picking it goes through its
 * approval screen and one test call, by keyboard alone; then ⌥⌘C starts a
 * call whose microphone asks for echo cancellation, whose spoken request
 * reaches the first mate as a message marked spoken, and ⌥⌘C again hangs up.
 *
 * The voice is a stand-in for xAI's realtime address (docs/live-voice.md,
 * "Stand-ins"), so this shows what the app sends and does, never what a
 * real voice model says. The microphone is Chromium's fake device.
 */

let launched: LaunchedApp | undefined;
let standIn: VoiceStandIn | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await standIn?.stop();
  standIn = undefined;
});

/** A ready voice's radio row, named by its model and provider. */
const choiceOf = (group: Locator, model: string, provider: string) =>
  group.getByRole("radio", { name: m.settingsLiveVoiceLine({ model, provider }) });

/** Picks a listed voice with the keyboard, through its approval screen and test call. */
async function pick({ page }: LaunchedApp, group: Locator, name: string, provider: string) {
  const choice = choiceOf(group, name, provider);
  await focusOn(choice);
  await pressKey(choice, "Enter");
  const approval = page.getByRole("dialog", {
    name: m.settingsLiveVoiceTurnOnTitle({ model: name }),
  });
  await expect(approval).toBeVisible();
  const turnOn = approval.getByRole("button", { name: m.settingsLiveVoiceTurnOn() });
  await focusOn(turnOn);
  await pressKey(turnOn, "Enter");
  await expect(choice).toHaveAttribute("aria-checked", "true");
}

/**
 * Keeps the first mate on the stand-in model, which answers its turns: the
 * Grok sign-in these journeys seed would otherwise take it, and the launcher
 * sends Grok's turns to a closed port.
 */
async function keepFirstmateOnStandIn(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
  );
}

async function openIntelligence(app: LaunchedApp): Promise<Locator> {
  await pressWindowKey(app.app, ",", ["meta"]);
  const tab = app.page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(tab);
  await pressKey(tab, "Enter");
  const group = app.page.locator('[data-slot-group="live-voice"]');
  await expect(group).toBeVisible();
  return group;
}

const savedPick = (userDataDir: string) =>
  readSavedData(userDataDir, (db) => new SettingsStore(db).getLiveVoice().pick);

const spokenMessages = (userDataDir: string) =>
  readSavedData(
    userDataDir,
    (db) =>
      db.prepare("SELECT text FROM captain_asks WHERE spoken = 1 ORDER BY at").all() as {
        text: string;
      }[],
  );

test("a Grok subscription's Grok Voice is picked by keyboard after its test call, and ⌥⌘C holds a call with it", async () => {
  standIn = new VoiceStandIn();
  const url = await standIn.start();
  const userDataDir = scratchDir("infinitary-live-voice-call-");
  seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
  });
  const app = launched;
  const { page } = app;
  await keepFirstmateOnStandIn(page);

  await test.step("with no voice picked, Call lands on the first voice to pick, and calls nobody", async () => {
    const call = page.getByRole("button", { name: m.uiCallStart() });
    await focusOn(call);
    await pressKey(call, "Enter");
    const choose = page.locator("[data-live-voice-land]");
    await expect(choose).toBeFocused();
    await expect(choose).toHaveAccessibleName(
      m.settingsLiveVoiceLine({ model: GROK_VOICE_NAME, provider: "Grok" }),
    );
    expect(standIn?.urls).toEqual([]);
  });

  // Live voice is a section beside Models (INF-17677, candidate 23), so a closed Models hides none of it.
  await test.step("with the Models heading closed in Settings, ⌥⌘C still lands on the first voice to pick", async () => {
    const heading = page.locator('button[aria-controls="fm-subs-models-panel"]');
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await focusOn(heading);
    await pressKey(heading, "Enter");
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await pressWindowKey(app.app, "C", ["meta", "alt"]);
    const choose = page.locator("[data-live-voice-land]");
    await expect(choose).toBeFocused();
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await expect(choose).toHaveAccessibleName(
      m.settingsLiveVoiceLine({ model: GROK_VOICE_NAME, provider: "Grok" }),
    );
    expect(standIn?.urls).toEqual([]);
    await pressKey(choose, "Escape");
    await expect(promptInput(page)).toBeVisible();
  });

  const group = await openIntelligence(launched);
  await expect(group.locator("[data-live-voice-off]")).toHaveAttribute("aria-checked", "true");

  await test.step("pick Grok Voice through its approval screen and test call", async () => {
    await pick(app, group, GROK_VOICE_NAME, "Grok");
    await expect
      .poll(() => savedPick(userDataDir))
      .toEqual({ source: "xai", model: GROK_VOICE_MODEL });
    // The test call opened one session and closed it.
    expect(standIn?.urls).toEqual([`/v1/realtime?model=${GROK_VOICE_MODEL}`]);
    await expect.poll(() => standIn?.closes).toBe(1);
    await group.screenshot({ path: test.info().outputPath("live-voice-group.png") });
  });

  await test.step("⌥⌘C starts a call with echo cancellation and hangs up", async () => {
    await pressKey(page.locator("body"), "Escape");
    await page.evaluate(() => {
      const asked: MediaStreamConstraints[] = [];
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      (window as { callMicrophone?: MediaStreamConstraints[] }).callMicrophone = asked;
      navigator.mediaDevices.getUserMedia = (constraints) => {
        if (constraints) asked.push(constraints);
        return real(constraints);
      };
    });
    await pressWindowKey(app.app, "C", ["meta", "alt"]);

    await expect.poll(() => standIn?.urls.length).toBe(2);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as { callMicrophone?: MediaStreamConstraints[] }).callMicrophone?.[0]?.audio,
        ),
      )
      .toMatchObject({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
    // The fake microphone's sound reaches the voice.
    await expect
      .poll(() => standIn?.received.some((message) => message.type === "input_audio_buffer.append"))
      .toBe(true);

    standIn?.askForWork("Show me the board");
    await expect
      .poll(() => spokenMessages(userDataDir), { timeout: 30_000 })
      .toEqual([{ text: "Show me the board" }]);

    await pressWindowKey(app.app, "C", ["meta", "alt"]);
    await expect.poll(() => standIn?.closes).toBe(2);
  });
});

// INF-13679: "we simply list all the models that are capable of this
// scenario that are made available through their sign-ins".
test("an OpenAI connection's voices are listed, and GPT-Live is picked by keyboard after its test call", async () => {
  standIn = new VoiceStandIn();
  await standIn.start();
  const userDataDir = scratchDir("infinitary-live-voice-openai-");
  // Its one text model is unchecked, and the Models part shows only with a
  // model to use, which the Grok sign-in brings.
  const grok = seedGrokSubscription(userDataDir);
  const { providerId } = seedOpenAiConnection(join(userDataDir, "accounts"), "acct-openai");
  seedAccountRegistry(userDataDir, [
    grok,
    {
      id: "acct-openai",
      providerId,
      kind: "api_key",
      label: "OpenAI",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
  ]);
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_LIVE_VOICE_OPENAI_URL: standIn.openAi },
  });
  const group = await openIntelligence(launched);
  await expect(choiceOf(group, "GPT-Live 1.2", "OpenAI")).toBeVisible();
  await expect(choiceOf(group, "GPT-Realtime-2.1", "OpenAI")).toBeVisible();
  await pick(launched, group, "GPT-Live 1.2", "OpenAI");
  await expect
    .poll(() => savedPick(userDataDir))
    .toEqual({ source: "openai", model: GPT_LIVE_MODEL });
  expect(standIn.urls).toEqual(["/v1/live/sessions"]);
  await expect.poll(() => standIn?.closes).toBe(1);
});

// INF-16350, from the captain's words: "it looks like supported model
// choices don't show up until the user signs in to the right providers. but
// the selection UX doesn't even tell them what providers we can work with".
test("Live voice lists every provider with no voice to pick, and a sign-in turned on with Settings open lists its voice", async () => {
  const userDataDir = scratchDir("infinitary-live-voice-catalog-");
  // A Codex subscription, paused so the Models board stays empty, is the sign-in people
  // took for OpenAI's voices.
  seedAccountStore(userDataDir, CODEX_PROVIDER_ID, "acct-codex");
  seedAccountAuth(userDataDir, CODEX_PROVIDER_ID, "acct-codex", {
    [CODEX_PROVIDER_ID]: {
      type: "oauth",
      access: "made-up-access",
      refresh: "made-up-refresh",
      expires: Date.now() + 60 * 60 * 1000,
      accountId: "made-up-codex-account",
    },
  });
  seedAccountRegistry(userDataDir, [
    { ...seedGrokSubscription(userDataDir), enabled: false },
    {
      id: "acct-codex",
      providerId: CODEX_PROVIDER_ID,
      kind: "subscription_oauth",
      label: "Work",
      enabled: false,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
  ]);
  launched = await launchApp({ userDataDir, withMockProvider: true });
  const { page } = launched;
  await keepFirstmateOnStandIn(page);
  // With its one sign-in paused, the Models board has nothing to show; Live voice still shows.
  const group = await openIntelligence(launched);
  await expect(page.locator('button[aria-controls="fm-subs-models-panel"]')).toHaveCount(0);
  const grok = group.locator('[data-live-voice-source="xai"]');

  await test.step("every provider is listed, each saying what it needs, with nothing to pick", async () => {
    await expect(
      group
        .locator("[data-live-voice-source]")
        .evaluateAll((sections) =>
          sections.map((section) => section.getAttribute("data-live-voice-source")),
        ),
    ).resolves.toEqual(["xai", "gemini", "openai", "bedrock", "openrouter"]);
    await expect(group.locator('[data-state="ready"]')).toHaveCount(0);
    await expect(grok.locator('[data-live-voice-locked="paused"]')).toContainText(
      m.settingsLiveVoiceWhyPaused({ provider: "Grok" }),
    );
    await expect(
      group.locator('[data-live-voice-source="openai"] [data-live-voice-locked="other-plan"]'),
    ).toContainText(m.settingsLiveVoiceWhyOtherPlan());
    await expect(group.getByRole("radio")).toHaveCount(1);
    await regionShot(group, test.info().outputPath("live-voice-every-provider.png"));
  });

  await test.step("Grok's step, with its subscription paused, opens Grok's sign-ins in Intelligence", async () => {
    const step = grok.locator('[data-live-voice-unlock="xai"]');
    await focusOn(step);
    await pressKey(step, "Enter");
    await expect(
      page.locator(`[data-arrived] [data-connect-provider="${GROK_PROVIDER_ID}"]`),
    ).toBeFocused();
  });

  await test.step("turning the Grok sign-in on lists Grok Voice without reopening Settings", async () => {
    const actions = page
      .locator('[data-account-row="acct-grok"]')
      .getByRole("button", { name: m.settingsSubscriptionsRowActions({ account: "Personal" }) });
    await focusOn(actions);
    await pressKey(actions, "Enter");
    const paused = page.getByRole("menuitemcheckbox", {
      name: m.settingsMenuPaused(),
      exact: true,
    });
    await focusOn(paused);
    await pressKey(paused, "Enter");
    await expect(choiceOf(group, GROK_VOICE_NAME, "Grok")).toBeVisible();
    await expect(grok).toHaveAttribute("data-state", "ready");
  });

  await test.step("each locked provider's sign-in step opens Add account for it in Intelligence", async () => {
    // Landing on a new account starts connecting it (accountArrival.ts). Bedrock's start opens a
    // sign-in step a round trip later, which takes focus from the chip; its cancel runs before the
    // next landing, so that late focus cannot fall in OpenRouter's turn. OpenRouter offers two
    // ways in, so it shows its how-to-connect choice and focus stays on its chip.
    const bedrockStep = group.locator('[data-live-voice-unlock="bedrock"]');
    await focusOn(bedrockStep);
    await pressKey(bedrockStep, "Enter");
    const bedrockSignIn = page.locator(`[data-sign-in-step="${BEDROCK_PROVIDER_ID}"]`);
    await expect(bedrockSignIn).toBeVisible();
    await expect(bedrockSignIn.locator(":focus")).toHaveCount(1);
    const bedrockCancel = bedrockSignIn.getByRole("button", {
      name: m.accountsConnectCancel(),
      exact: true,
    });
    await focusOn(bedrockCancel);
    await pressKey(bedrockCancel, "Enter");
    await expect(bedrockSignIn).toHaveCount(0);

    const openRouterStep = group.locator('[data-live-voice-unlock="openrouter"]');
    await focusOn(openRouterStep);
    await pressKey(openRouterStep, "Enter");
    await expect(
      page.locator(`[data-arrived] [data-connect-provider="${OPENROUTER_PROVIDER_ID}"]`),
    ).toBeFocused();
    const openRouterChoice = page.locator(`[data-connect-method="${OPENROUTER_PROVIDER_ID}"]`);
    await expect(openRouterChoice).toBeVisible();
    const openRouterCancel = openRouterChoice.getByRole("button", {
      name: m.accountsConnectCancel(),
      exact: true,
    });
    await focusOn(openRouterCancel);
    await pressKey(openRouterCancel, "Enter");
    await expect(openRouterChoice).toHaveCount(0);
  });
});

/** What the provider first wrote for the request, and the words added after its pause. */
const MISHEARD = "Show me the necks";
const ADDED = "important card";
const OPENING = "All calm here. Three";
const SMALL_TALK = "And how are you today?";
const LONG_REPLY =
  "All calm here. Three tasks are running, two are done since breakfast, and nothing waits on you but the release card.";
const HEARD = "What is left for today?";
const SAID = "Two cards wait for you.";
/** A second response in the same reply, which the provider writes with no space before it. */
const SAID_NEXT = "Both are in the release plan.";
const TYPED = "Typed on the call";
const FIRST = "Pick the launch day";
const SECOND = "Name the release";

const card = (id: string, title: string, priority: number): Card => ({
  id,
  author: "firstmate",
  meta: "firstmate",
  priority,
  title,
  body: `<p>${title}, whenever it suits you.</p>`,
  status: "ready",
  createdAt: Date.now(),
  actions: [{ id: "go", label: "Approve", variant: "primary", default: true }],
});

/** Keeps every microphone the window opens, so the journey can ask whether one is still live. */
async function watchMicrophones(page: Page): Promise<void> {
  await page.evaluate(() => {
    const opened: MediaStream[] = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    (window as { openedMicrophones?: MediaStream[] }).openedMicrophones = opened;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await real(constraints);
      opened.push(stream);
      return stream;
    };
  });
}

/** Each microphone the window opened, oldest first: `live` until it is given back. */
const microphones = (page: Page) =>
  page.evaluate(() =>
    ((window as { openedMicrophones?: MediaStream[] }).openedMicrophones ?? []).map(
      (stream) => stream.getTracks()[0]?.readyState,
    ),
  );

/**
 * INF-13692, the look the captain approved for a call: it sits in the
 * message box, its words show as they are heard and said, "the dictation key
 * mutes and unmutes during a call", Escape never ends it, the top bar holds
 * it while a view covers the box, a dropped call says so once under the box,
 * and every hang-up gives the microphone back.
 */
test("a whole call by keys: its words, mute, the card in front, the top bar and a dropped call", async () => {
  test.setTimeout(180_000);
  standIn = new VoiceStandIn();
  const voice = standIn;
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-call-look-");
  seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
  const db = openDatabase(userDataDir);
  try {
    new SettingsStore(db).setLiveVoice({
      version: 1,
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
    });
    const cards = new CardStore(db);
    cards.upsert(card("card-first", FIRST, 30));
    cards.upsert(card("card-second", SECOND, 20));
  } finally {
    db.close();
  }
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [callAnswer],
    env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
  });
  const { app, page, mockProvider } = launched;
  await keepFirstmateOnStandIn(page);
  await voiceSettled(page);
  await watchMicrophones(page);
  const box = page.locator("[data-prompt-dock]");
  const call = box.getByRole("button", { name: m.uiCallStart() });
  const row = box.locator("[data-call-row]");
  const mute = row.locator("[data-call-mute]");
  const chip = page.locator("[data-call-chip]");
  const picture = (name: string) => page.screenshot({ path: test.info().outputPath(name) });

  const pieces = () =>
    voice.received.filter((message) => message.type === "input_audio_buffer.append").length;
  /** Whether speech still goes out, judged over more time than one piece holds. */
  const sending = async () => {
    const before = pieces();
    await holdPastTheHold(page);
    return pieces() > before;
  };

  await test.step("the Call button starts a call that knows the card in front, and follows it", async () => {
    await expect(shownCard(page, FIRST)).toBeVisible();
    await focusOn(call);
    await pressKey(call, "Enter");
    await expect(row).toHaveAttribute("data-call-row", "live");
    await expect(row.locator("[data-call-timer]")).toHaveText(/^\d+:\d\d$/);
    await expect(promptInput(page)).toBeFocused();
    await expect.poll(() => voice.instructions()).toContain(cardInFront(FIRST));
    await expect.poll(sending).toBe(true);
    await runFromSearch(app, page, "cards.next");
    await expect(shownCard(page, SECOND)).toBeVisible();
    await expect.poll(() => voice.instructions()).toContain(cardInFront(SECOND));
    expect(voice.instructions()).not.toContain(cardInFront(FIRST));
  });

  await test.step("words show as heard and said, a second response spaced from the first, and the spoken request takes their place with its mark", async () => {
    voice.hears(HEARD);
    await expect(bubbleWords(yourBubble(page))).toHaveText(HEARD);
    voice.say(SAID, 1);
    voice.say(SAID_NEXT);
    await expect(bubbleWords(mateBubble(page))).toContainText(SAID_NEXT);
    await expect(bubbleWords(mateBubble(page))).not.toHaveClass(/arriving/);
    await regionShot(
      page.locator("[data-last-turn]"),
      test.info().outputPath("evidence/call-two-responses.png"),
    );
    await expect(bubbleWords(mateBubble(page))).toHaveText(`${SAID} ${SAID_NEXT}`);
    await picture("call-words.png");

    voice.hears(`${CALL_REQUEST}, please.`);
    voice.askForWork(CALL_REQUEST);
    await expect(bubbleWords(yourBubble(page))).toHaveText(CALL_REQUEST);
    await expect(yourBubble(page).getByRole("img", { name: m.uiCallSpoken() })).toBeVisible();
    await expect(row.locator("[data-call-wave]")).toHaveAttribute("data-call-wave", "working");
    await expect.poll(() => mockProvider?.heldThreadAnswers(), { timeout: 45_000 }).toBe(1);
    await picture("call-working.png");
  });

  await test.step("the answer's card is the one the voice knows, and the box still takes typing", async () => {
    mockProvider?.releaseThreadAnswer();
    await expect(bubbleWords(mateBubble(page))).toHaveText(CALL_ANSWER_REPLY, { timeout: 45_000 });
    // A new card waits behind the shown one, and the voice knows it only once it is in front.
    await runFromSearch(app, page, "cards.next");
    await expect(shownCard(page, CALL_ANSWER_TITLE)).toBeVisible();
    await expect.poll(() => voice.instructions()).toContain(cardInFront(CALL_ANSWER_TITLE));
    await expect(row.locator("[data-call-wave]")).toHaveAttribute("data-call-wave", "talking");
    await typeInto(promptInput(page), TYPED);
    await pressKey(promptInput(page), "Enter");
    await expect(bubbleWords(yourBubble(page))).toHaveText(TYPED);
    await expect(yourBubble(page).getByRole("img", { name: m.uiCallSpoken() })).toHaveCount(0);
  });

  await test.step("mute stops the captain's voice; the dictation key mutes, and opens a muted microphone only while held", async () => {
    await page.keyboard.press(DICTATION_KEY);
    await expect(mute).toHaveAttribute("aria-pressed", "true");
    await expect.poll(sending).toBe(false);
    await picture("call-muted.png");

    await page.keyboard.down(DICTATION_KEY);
    await expect.poll(sending).toBe(true);
    await expect(mute).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.up(DICTATION_KEY);
    await expect.poll(sending).toBe(false);

    await page.keyboard.press(DICTATION_KEY);
    await expect(mute).toHaveAttribute("aria-pressed", "false");
    await focusOn(mute);
    await pressKey(mute, "Enter");
    await expect(mute).toHaveAttribute("aria-pressed", "true");
    await runFromSearch(app, page, "call.mute");
    await expect(mute).toHaveAttribute("aria-pressed", "false");
    await expect.poll(sending).toBe(true);
  });

  await test.step("the top bar holds the call while a view covers the box, and Escape never ends it", async () => {
    await expect(chip).toHaveCount(0);
    await pressWindowKey(app, ",", ["meta"]);
    await expect(chip).toHaveAttribute("data-call-chip", "live");
    const chipMute = chip.locator("[data-call-mute]");
    await focusOn(chipMute);
    await pressKey(chipMute, "Enter");
    await expect(chipMute).toHaveAttribute("aria-pressed", "true");
    await picture("call-settings.png");
    await pressKey(chipMute, "Escape");
    await expect(chip).toHaveCount(0);
    await expect(mute).toHaveAttribute("aria-pressed", "true");
    await runFromSearch(app, page, "call.mute");

    await runFromSearch(app, page, "cards.maximize");
    await expect(chip).toBeVisible();
    await picture("call-maximized.png");
    await page.keyboard.press("Escape");
    await expect(chip).toHaveCount(0);
    await focusOn(promptInput(page));
    await pressKey(promptInput(page), "Escape");
    await expect(row).toHaveAttribute("data-call-row", "live");
  });

  await test.step("a dropped call gives the microphone back and says so once, and Call again calls", async () => {
    voice.hangUp();
    const notice = page.locator('[data-call-notice="dropped"]');
    await expect(notice).toContainText(m.shellCallDropped());
    await expect(row).toHaveCount(0);
    await expect.poll(() => microphones(page)).toEqual(["ended"]);
    await picture("call-dropped.png");
    const again = notice.getByRole("button", { name: m.shellCallAgain() });
    await focusOn(again);
    await pressKey(again, "Enter");
    await expect(row).toHaveAttribute("data-call-row", "live");
    await expect(notice).toHaveCount(0);
    expect(await microphones(page)).toEqual(["ended", "live"]);
  });

  await test.step("End hangs up, gives the microphone back and leaves the keyboard in the box", async () => {
    const end = row.locator("[data-call-end]");
    await focusOn(end);
    await pressKey(end, "Enter");
    await expect(row).toHaveCount(0);
    await expect(promptInput(page)).toBeFocused();
    await expect.poll(() => microphones(page)).toEqual(["ended", "ended"]);
    await expect.poll(() => voice.closes).toBe(2);
    await expect(page.locator("[data-call-notice]")).toHaveCount(0);
  });

  // The captain's ask of the dropped call's line: "this banner should have a dismiss button, right?"
  await test.step("Dismiss takes a dropped call's line down, calls nobody and leaves the keyboard in the box", async () => {
    await focusOn(call);
    await pressKey(call, "Enter");
    await expect(row).toHaveAttribute("data-call-row", "live");
    voice.hangUp();
    const notice = page.locator('[data-call-notice="dropped"]');
    await expect(notice).toContainText(m.shellCallDropped());
    await expect.poll(() => microphones(page)).toEqual(["ended", "ended", "ended"]);
    const dismiss = notice.getByRole("button", { name: m.shellCallDismiss() });
    await focusOn(dismiss);
    await pressKey(dismiss, "Enter");
    await expect(notice).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect(promptInput(page)).toBeFocused();
    expect(await microphones(page)).toEqual(["ended", "ended", "ended"]);
  });

  await test.step("the conversation keeps the mark on what was spoken", async () => {
    await runFromSearch(app, page, "firstmate.reply");
    await expect(conversation(page).getByRole("img", { name: m.uiCallSpoken() })).toHaveCount(1);
  });
});

/** What the voice was handed for each of its work calls, in order. */
const workResults = (voice: VoiceStandIn) =>
  voice.received.flatMap((message) => {
    const item = message.item as { type?: string; call_id?: string; output?: string } | undefined;
    return message.type === "conversation.item.create" && item?.type === "function_call_output"
      ? [{ callId: item.call_id, output: item.output }]
      : [];
  });

/** How many undo wakes were ever queued for taken-back messages (`queueTakenBackWake`). */
const undoWakes = (userDataDir: string) =>
  readSavedData(
    userDataDir,
    (db) =>
      (
        db
          .prepare("SELECT COUNT(*) AS count FROM inbox_once WHERE ref = ?")
          .get(TAKEN_BACK_REF) as {
          count: number;
        }
      ).count,
  );

const spokenRows = (userDataDir: string) =>
  readSavedData(userDataDir, (db) =>
    (
      db
        .prepare(
          "SELECT id, text, taken_back_at, correction_of FROM captain_asks WHERE spoken = 1 ORDER BY at, rowid",
        )
        .all() as {
        id: string;
        text: string;
        taken_back_at: number | null;
        correction_of: string | null;
      }[]
    ).map((row) => ({
      id: row.id,
      text: row.text,
      takenBack: row.taken_back_at !== null,
      replaces: row.correction_of,
    })),
  );

/**
 * INF-15560, from the captain's words on a call cut at a pause: "i said
 * "show me the next important card". is there a bug?", their choice to
 * replace the cut-off row with the whole request, and their later choice to
 * show only the whole request and skip the undo turn when nothing came of
 * the first part. The voice sends the whole request flagged as finishing
 * its last one while the first mate's turn still holds the first part: the
 * first part is taken back and the whole request replaces it, so the strip
 * and the conversation show the whole request alone, no turn runs to undo
 * the first part, and the voice is handed one result to say.
 *
 * INF-15922's approved plan, "one bubble and one line per exchange": the
 * bubble opens with the spoken mark, fills as the words are written out,
 * keeps the words added after the first part, dim, and settles to the whole
 * request, one element and one row throughout. The voice's own words show as
 * they are heard and stop where the captain cuts in, on the strip and in the
 * conversation.
 */
test("a call's turn is one round from its first sound to its answer, a request finished after a pause included", async () => {
  standIn = new VoiceStandIn();
  const voice = standIn;
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-call-finished-");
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
    scenarios: [callFinished],
    env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
  });
  const { app, page, mockProvider } = launched;
  await keepFirstmateOnStandIn(page);
  await voiceSettled(page);
  const row = page.locator("[data-prompt-dock] [data-call-row]");
  const call = page.getByRole("button", { name: m.uiCallStart() });
  await focusOn(call);
  await pressKey(call, "Enter");
  await expect(row).toHaveAttribute("data-call-row", "live");

  /** Every round the strip has drawn since the call came on, by its key, however briefly. */
  await page.evaluate(() => {
    const drawn = new Set<string>();
    (window as { drawnRounds?: Set<string> }).drawnRounds = drawn;
    const read = () => {
      for (const round of document.querySelectorAll("[data-last-turn] [data-round]"))
        drawn.add(round.getAttribute("data-round") ?? "");
    };
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true });
    read();
  });
  const drawnRounds = () =>
    page.evaluate(() => (window as { drawnRounds?: Set<string> }).drawnRounds?.size);
  const dim = yourBubble(page).locator("[data-dim]");

  await test.step("the bubble opens with the spoken mark alone, and fills as the words are written out", async () => {
    voice.takesTurn("turn-1");
    await expect(yourBubble(page).getByRole("img", { name: m.uiCallSpoken() })).toBeVisible();
    await expect(bubbleWords(yourBubble(page))).toHaveCount(0);
    await yourBubble(page).evaluate((bubble) => bubble.setAttribute("data-first-bubble", ""));
    voice.writes(MISHEARD, "turn-1");
    await expect(dim).toHaveText(MISHEARD);
    voice.hears(CALL_FIRST_PART, "turn-1");
    await expect(dim).toHaveText(CALL_FIRST_PART);
  });

  const first = voice.askForWork(CALL_FIRST_PART);
  await expect(dim).toHaveCount(0);
  await expect(bubbleWords(yourBubble(page))).toHaveText(CALL_FIRST_PART);
  await expect(mateBubble(page)).toHaveAttribute("data-state", "working");
  await expect.poll(() => mockProvider?.heldThreadAnswers(), { timeout: 45_000 }).toBe(1);
  voice.hears(ADDED, "turn-2");
  await expect(dim).toHaveText(` ${ADDED}`);
  await expect(bubbleWords(yourBubble(page))).toHaveText(`${CALL_FIRST_PART} ${ADDED}`);
  await yourBubble(page).screenshot({ path: test.info().outputPath("call-turn-added.png") });
  const whole = voice.askForWork(CALL_WHOLE, true);
  await expect(bubbleWords(yourBubble(page))).toHaveText(CALL_WHOLE);
  await expect(dim).toHaveCount(0);
  mockProvider?.releaseThreadAnswer();

  await test.step("the voice is handed one result to say, which also covers the first part", async () => {
    await expect
      .poll(() => workResults(voice), { timeout: 45_000 })
      .toEqual([
        { callId: first, output: coversEarlier(CALL_WHOLE_REPLY) },
        { callId: whole, output: CALL_WHOLE_REPLY },
      ]);
  });

  await test.step("the first part is taken back, only the whole request shows, and no undo turn runs", async () => {
    const rows = await spokenRows(userDataDir);
    expect(rows.map(({ text, takenBack }) => ({ text, takenBack }))).toEqual([
      { text: CALL_FIRST_PART, takenBack: true },
      { text: CALL_WHOLE, takenBack: false },
    ]);
    expect(rows[1]?.replaces).toBe(rows[0]?.id);
    await expect(bubbleWords(mateBubble(page))).toHaveText(CALL_WHOLE_REPLY);
    await expect(bubbleWords(yourBubble(page))).toHaveText(CALL_WHOLE);
    await expect(olderRound(page)).toHaveCount(0);
    await expect(yourBubble(page)).toHaveAttribute("data-first-bubble", "");
    expect(await drawnRounds(), "one round, whatever was recorded").toBe(1);
    // The turn that read both parts asked for any undo as it ended, before its line showed.
    expect(await undoWakes(userDataDir)).toBe(0);
  });

  let cutAt = "";
  await test.step("the voice's words show as they are heard, and stop at the last one heard when cut", async () => {
    // A provider says the captain began to speak before it writes their words; that ends the reply
    // still sounding, which the next one would otherwise go on.
    voice.talkOver();
    voice.hears(SMALL_TALK, "turn-3");
    await expect(bubbleWords(yourBubble(page))).toHaveText(SMALL_TALK);
    voice.say(LONG_REPLY, 8);
    const said = async () => (await bubbleWords(mateBubble(page)).textContent()) ?? "";
    await expect(bubbleWords(mateBubble(page))).toContainText(OPENING);
    expect(LONG_REPLY.startsWith(await said())).toBe(true);
    expect((await said()).length, "not the whole reply at once").toBeLessThan(LONG_REPLY.length);
    voice.talkOver();
    await expect(bubbleWords(mateBubble(page))).not.toHaveClass(/arriving/);
    cutAt = await said();
    expect(cutAt.length).toBeLessThan(LONG_REPLY.length);
    await regionShot(page.locator("[data-last-turn]"), test.info().outputPath("call-turn-cut.png"));
  });

  await test.step("the conversation draws each turn once, the whole request alone, with no Edited mark", async () => {
    await runFromSearch(app, page, "firstmate.reply");
    await expect(conversation(page)).toBeVisible();
    await expect(page.locator("[data-last-turn]")).toHaveCount(0);
    await expect(conversationYou(page)).toHaveText([CALL_WHOLE, SMALL_TALK]);
    await expect(conversationReplies(page)).toHaveText([CALL_WHOLE_REPLY, cutAt]);
    await expect(conversation(page).locator("[data-conversation-reverted]")).toHaveCount(0);
    await expect(conversation(page).locator("[data-conversation-edited]")).toHaveCount(0);
    await expect(conversation(page).getByRole("img", { name: m.uiCallSpoken() })).toHaveCount(2);
  });
});

/**
 * INF-15583, from docs/live-voice.md, "A call": a call "ends when ... the
 * window goes". The window on its first mate's own computer reaches it
 * through the local door, whose connection outlives the window, so a call
 * stayed on at the first mate after its window reloaded or its page died:
 * the voice's session stayed open and the next Call answered that a call was
 * already on in another window.
 */
test("a call ends when its window reloads or its page is killed, and the next Call calls", async () => {
  standIn = new VoiceStandIn();
  const voice = standIn;
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-call-window-gone-");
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
  const { app, page } = launched;
  await keepFirstmateOnStandIn(page);
  const box = page.locator("[data-prompt-dock]");
  const row = box.locator("[data-call-row]");

  const callByKeys = async () => {
    await voiceSettled(page);
    const call = box.getByRole("button", { name: m.uiCallStart() });
    await focusOn(call);
    await pressKey(call, "Enter");
    await expect(row).toHaveAttribute("data-call-row", "live");
    await expect(page.locator("[data-call-notice]")).toHaveCount(0);
  };

  await test.step("a reload during a call ends it at the first mate, and Call calls again", async () => {
    await callByKeys();
    expect(voice.urls).toHaveLength(1);
    expect(voice.closes).toBe(0);
    await page.reload();
    await expect(promptInput(page)).toBeVisible();
    await callByKeys();
    expect(voice.urls).toHaveLength(2);
    await expect.poll(() => voice.closes).toBe(1);
  });

  await test.step("a page killed during a call ends it, though nothing loads the page again", async () => {
    const window = await app.browserWindow(page);
    // A kill, unlike a crash, is no reason for the app to load the page again (rendererRecovery.ts).
    await window.evaluate((win) => win.webContents.forcefullyCrashRenderer());
    await expect.poll(() => voice.closes).toBe(2);
    expect(voice.urls).toHaveLength(2);
  });
});

/**
 * The captain, ending the alpha gate on calls: "make a change to make it
 * available in every build". The emulated installed build reports the
 * version the launcher stamps, a stable's or an alpha's. No model is picked,
 * so a call opens Settings and reaches no provider.
 */
for (const version of ["0.1.30", "0.1.31-alpha.4"])
  test(`an installed ${version} offers calls`, async () => {
    const userDataDir = scratchDir("infinitary-call-gate-");
    // Settings draws its Models card for a pin kept from before every choice was automatic, with no
    // sign-in: an installed build would ask a seeded one's real provider for its allowance.
    const db = openDatabase(userDataDir);
    db.prepare("INSERT INTO settings (key, value) VALUES ('routing', ?)").run(
      JSON.stringify({
        dynamicRouting: true,
        pins: [],
        dormantPins: [{ provider: "xai", id: "alternate" }],
      }),
    );
    db.close();
    launched = await launchApp({ userDataDir, withMockProvider: true, packaged: true, version });
    const { app, page } = launched;
    const search = commandSearch(page);
    const liveVoice = page.locator('[data-slot-group="live-voice"]');
    await expect
      .poll(() => page.evaluate(() => window.infinitary.voice.callShown()))
      .toEqual({ shown: true });
    await expect(promptInput(page)).toBeVisible();

    await test.step("the message box and its key", async () => {
      await expect(page.getByRole("button", { name: m.uiCallStart() })).toHaveCount(1);
      await pressWindowKey(app, "C", ["meta", "alt"]);
      await expect(liveVoice).toBeVisible();
      // Asked directly, past every surface, the call gets as far as the picked model. Its answer
      // also comes after the answer to any call the key started.
      expect(await page.evaluate(() => window.infinitary.voice.callStart({}))).toEqual({
        started: false,
        reason: "no-model",
      });
      // Command search opens over whatever the key did, so that is drawn by now.
      await pressWindowKey(app, "k", ["meta"]);
      await expect(search.dialog).toBeVisible();
      await expect(page.locator("[data-settings-tabs]")).toHaveCount(1);
      await expect(page.locator("[data-call-notice]")).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath("after-call-key.png") });
    });

    await test.step("command search", async () => {
      await typeInto(search.field, "conversation");
      await expect(search.row("firstmate.reply")).toBeVisible();
      await search.field.fill("voice");
      await expect(search.row("firstmate.reply")).toHaveCount(0);
      await expect(search.row("call.toggle")).toHaveCount(1);
      await expect(search.row("call.mute")).toHaveCount(1);
      await page.screenshot({ path: test.info().outputPath("command-search.png") });
      await pressKey(search.field, "Escape");
      await expect(search.dialog).toHaveCount(0);
    });

    await test.step("Settings: Keyboard and Intelligence", async () => {
      await runFromSearch(app, page, "settings.keyboard");
      await showKeyless(page, "firstmate.reply");
      await showKeyless(page, "call.toggle");
      const tab = page.locator('[role="tab"][id$="-tab-subscriptions"]');
      await focusOn(tab);
      await pressKey(tab, "Enter");
      await expect(page.locator('[data-decision-choice="auto"]')).toBeVisible();
      await expect(liveVoice).toHaveCount(1);
      await page.screenshot({ path: test.info().outputPath("intelligence.png") });
    });
  });
