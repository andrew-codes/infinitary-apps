import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { runCardIdOf } from "../../src/core/orchestrator/runCards";
import {
  GO_TO_REFUSALS,
  movedResult,
  moveRefusedResult,
  NOT_A_MOVE_RESULT,
} from "../../src/core/prompts/liveVoiceCall";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import type { Card } from "../../src/shared/cards";
import * as m from "../../src/shared/i18n/messages.generated";
import { GROK_VOICE_MODEL, LIVE_VOICE_APPROVAL_VERSION } from "../../src/shared/liveVoice";
import { VOICE_MOVE_REFUSALS } from "../../src/shared/voiceMoves";
import { cardHandle, cardInFront, resultOf, seedGrokSubscription } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry } from "./accountFixtures";
import { voiceSettled } from "./dictation";
import { bubbleWords, mateBubble } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { recordTab } from "./rails";
import { readSavedData } from "./savedData";
import { cardScroller, cardThread, shownCard, stagePrepared } from "./stack";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * INF-15533's approved plan, part voice-card-moves, from the captain's words:
 * "let the first mate directly handle common UI-only operations like putting
 * a card aside, moving to the next card, and other card navigation, without
 * going through the first mate agent, while keeping all task and persistent
 * state changes going through the first mate." INF-15559's approved plan adds
 * that going to a card put aside brings it forward and the voice names where
 * it was.
 *
 * SCR-2865's approved plan, part voice-picks-card: the voice picks the card
 * from the cards list the call gives it and names its handle, and the window
 * brings that card forward by id.
 *
 * The voice is a stand-in for xAI's realtime address (docs/live-voice.md,
 * "Stand-ins") that presses as a real voice would, so this shows what the app
 * does with a press, never whether a real voice model presses.
 */

const LAUNCH = "Pick the launch day";
const NAME = "Name the release";
const PICTURE = "Choose the release notes picture";
const LONG = "Read the launch checklist";
const CHART = "Chart the harbour soundings";
const BUDGET = "Approve the harbour budget";

const card = (id: string, title: string, priority: number, body?: string): Card => ({
  id,
  author: "firstmate",
  meta: "firstmate",
  priority,
  title,
  body: body ?? `<p>${title}, whenever it suits you.</p>`,
  status: "ready",
  createdAt: Date.now(),
  actions: [{ id: "go", label: "Approve", variant: "primary", default: true }],
});

/** A checklist long enough that the card's body scrolls in the launcher's window. */
const CHECKLIST = `<ol>${Array.from(
  { length: 60 },
  (_, i) => `<li>Step ${i + 1}: check the launch item and note who owns it.</li>`,
).join("")}</ol>`;

let launched: LaunchedApp | undefined;
let standIn: VoiceStandIn | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await standIn?.stop();
  standIn = undefined;
});

/** The card's handle once the cards list names it. */
async function handleOf(voice: VoiceStandIn, title: string): Promise<string> {
  const read = () => cardHandle(voice, title);
  await expect.poll(read, { message: `the cards list names the card "${title}"` }).not.toBe("");
  return read();
}

/** Asked aloud for the card titled `title`, the voice goes to it by its handle on the cards list. */
async function goTo(voice: VoiceStandIn, title: string): Promise<string> {
  const handle = await handleOf(voice, title);
  voice.hears(`Show me ${title}`);
  return voice.press("cards.go-to", handle);
}

const minimizedOf = (userDataDir: string, id: string) =>
  readSavedData(userDataDir, (db) => new CardStore(db).get(id)?.minimized === true);

const spokenMessages = (userDataDir: string) =>
  readSavedData(
    userDataDir,
    (db) => (db.prepare("SELECT COUNT(*) AS n FROM captain_asks").get() as { n: number }).n,
  );

/** Keeps the first mate on the stand-in model: the seeded Grok sign-in would otherwise take it. */
async function keepFirstmateOnStandIn(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
  );
}

test("a call's voice moves through the cards, puts one aside and brings it back, with no first mate turn", async () => {
  test.setTimeout(180_000);
  standIn = new VoiceStandIn();
  const voice = standIn;
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-call-moves-");
  seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
  const db = openDatabase(userDataDir);
  try {
    new SettingsStore(db).setLiveVoice({
      version: 1,
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
    });
    const cards = new CardStore(db);
    cards.upsert(card("card-first", LAUNCH, 30));
    cards.upsert(card("card-second", NAME, 20));
    cards.upsert(card("card-third", PICTURE, 10));
    cards.upsert(card("card-long", LONG, 5, CHECKLIST));
    cards.appendMessage({ cardId: "card-long", who: "captain", text: "Who owns step 12?" });
    cards.appendMessage({ cardId: "card-long", who: "firstmate", text: "The release crew does." });
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, {
      id: "harbour",
      title: CHART,
      intent: { goal: "Chart the harbour's soundings.", userWords: "Chart the harbour for me." },
      status: "idle",
    });
    cards.upsert({ ...card("card-chart", CHART, 4), taskId: "harbour" });
    // Sent back to its author, so it waits off the stack.
    cards.upsert({ ...card("card-budget", BUDGET, 3), awaiting: "answer" });
  } finally {
    db.close();
  }
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
  });
  const { page, app } = launched;
  await keepFirstmateOnStandIn(page);
  await voiceSettled(page);
  const box = page.locator("[data-prompt-dock]");
  const call = box.getByRole("button", { name: m.uiCallStart() });
  const picture = (name: string) => page.screenshot({ path: test.info().outputPath(name) });
  const asksBefore = spokenMessages(userDataDir);

  await test.step("a call from the window offers the voice press beside work", async () => {
    await expect(shownCard(page, LAUNCH)).toBeVisible();
    await focusOn(call);
    await pressKey(call, "Enter");
    await expect(box.locator("[data-call-row]")).toHaveAttribute("data-call-row", "live");
    await expect.poll(() => voice.tools()).toEqual(["work", "press"]);
  });

  await test.step("putting the card in front aside saves it aside, as its minus does", async () => {
    voice.hears("Put this card aside.");
    const press = voice.press("cards.minimize");
    await expect(shownCard(page, NAME)).toBeVisible();
    await expect.poll(() => minimizedOf(userDataDir, "card-first")).toBe(true);
    await expect.poll(() => resultOf(voice, press)).toBe(movedResult("cards.minimize", NAME));
    await expect.poll(() => voice.instructions()).toContain(cardInFront(NAME));
    // The stand-in speaks the result as given, where a real voice says it in its own words.
    await expect(bubbleWords(mateBubble(page))).toContainText(movedResult("cards.minimize", NAME));
    await stagePrepared(page);
    await picture("after-call-stack-aside.png");
  });

  await test.step("the next card comes to the front and the voice is told which", async () => {
    const press = voice.press("cards.next");
    await expect(shownCard(page, PICTURE)).toBeVisible();
    await expect.poll(() => resultOf(voice, press)).toBe(movedResult("cards.next", PICTURE));
  });

  await test.step("going to the card put aside brings it forward and says where it was", async () => {
    const press = await goTo(voice, LAUNCH);
    await expect(shownCard(page, LAUNCH)).toBeVisible();
    await expect.poll(() => minimizedOf(userDataDir, "card-first")).toBe(false);
    await expect
      .poll(() => resultOf(voice, press))
      .toBe(movedResult("cards.go-to", LAUNCH, "aside"));
  });

  await test.step("a go-to naming no handle on the cards list moves nothing and tells the voice to pick one", async () => {
    const words = voice.press("cards.go-to", "launch day");
    await expect
      .poll(() => resultOf(voice, words))
      .toBe(moveRefusedResult(GO_TO_REFUSALS.noHandle("launch day")));
    await expect(shownCard(page, LAUNCH)).toBeVisible();
  });

  await test.step("bringing every card back says so when none is aside, and brings back those that are", async () => {
    const none = voice.press("cards.minimize-all");
    await expect
      .poll(() => resultOf(voice, none))
      .toBe(moveRefusedResult(VOICE_MOVE_REFUSALS.nothingPutAside));

    const aside = voice.press("cards.minimize");
    await expect.poll(() => minimizedOf(userDataDir, "card-first")).toBe(true);
    await expect.poll(() => resultOf(voice, aside)).toBeDefined();
    const back = voice.press("cards.minimize-all");
    await expect.poll(() => minimizedOf(userDataDir, "card-first")).toBe(false);
    // Which card the stage brings to the front is the minus's own choice, which this leaves alone.
    const brought = movedResult("cards.minimize-all", "\u0000").split("\u0000")[0] ?? "";
    await expect.poll(() => resultOf(voice, back)?.startsWith(brought)).toBe(true);
  });

  await test.step("the voice scrolls a long card's body", async () => {
    const go = await goTo(voice, LONG);
    await expect(shownCard(page, LONG)).toBeVisible();
    await expect.poll(() => resultOf(voice, go)).toBeDefined();
    const top = () => cardScroller(page).evaluate((element) => element.scrollTop);
    expect(await top()).toBe(0);
    const down = voice.press("message.scroll-card-down");
    await expect.poll(top).toBeGreaterThan(0);
    await expect
      .poll(() => resultOf(voice, down))
      .toBe(movedResult("message.scroll-card-down", LONG));
  });

  await test.step("the voice maximizes the card in front and restores it", async () => {
    const chip = page.locator("[data-call-chip]");
    await expect(chip).toHaveCount(0);
    const maximize = voice.press("cards.maximize");
    // A maximized card covers the message box, so the call moves to the top bar.
    await expect(chip).toBeVisible();
    await expect.poll(() => resultOf(voice, maximize)).toBe(movedResult("cards.maximize", LONG));
    const restore = voice.press("cards.maximize");
    await expect(chip).toHaveCount(0);
    await expect.poll(() => resultOf(voice, restore)).toBeDefined();
  });

  await test.step("a press that names no move moves nothing, and nothing reached the first mate", async () => {
    const press = voice.press("cards.done");
    await expect.poll(() => resultOf(voice, press)).toBe(NOT_A_MOVE_RESULT);
    await expect(shownCard(page, LONG)).toBeVisible();
    expect(spokenMessages(userDataDir)).toBe(asksBefore);
  });

  await test.step("the voice hides and shows the card's thread", async () => {
    const thread = cardThread(page, "card-long");
    const shown = (await thread.count()) > 0;
    const first = voice.press("cards.thread");
    await expect(thread).toHaveCount(shown ? 0 : 1);
    await expect.poll(() => resultOf(voice, first)).toBe(movedResult("cards.thread", LONG));
    const second = voice.press("cards.thread");
    await expect(thread).toHaveCount(shown ? 1 : 0);
    await expect.poll(() => resultOf(voice, second)).toBeDefined();
  });

  await test.step("the voice shows a task card's tab, and hears the window's refusal on a card about no task", async () => {
    const other = voice.press("cards.show-timeline");
    await expect
      .poll(() => resultOf(voice, other))
      .toBe(moveRefusedResult(m.refuseThisCardIsNotAboutATask()));
    const go = await goTo(voice, CHART);
    await expect(shownCard(page, CHART)).toBeVisible();
    await expect.poll(() => resultOf(voice, go)).toBe(movedResult("cards.go-to", CHART));
    const tab = voice.press("cards.show-timeline");
    await expect(recordTab(page, "timeline")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => resultOf(voice, tab)).toBeDefined();
  });

  await test.step("going to a card waiting on its author moves nothing and says when it comes back", async () => {
    const go = await goTo(voice, BUDGET);
    await expect
      .poll(() => resultOf(voice, go))
      .toBe(moveRefusedResult(VOICE_MOVE_REFUSALS.waitsOnItsAuthor(BUDGET)));
    await expect(recordTab(page, "timeline")).toHaveAttribute("aria-selected", "true");
  });

  await test.step("a move with Settings open returns the window to its cards", async () => {
    const general = page.locator("[data-settings-column]");
    await runFromSearch(app, page, "settings.open");
    await expect(general).toBeVisible();
    const go = await goTo(voice, LONG);
    await expect(general).toHaveCount(0);
    await expect(shownCard(page, LONG)).toBeVisible();
    await expect.poll(() => resultOf(voice, go)).toBe(movedResult("cards.go-to", LONG));
    await runFromSearch(app, page, "settings.open");
    await expect(general).toBeVisible();
    const previous = voice.press("cards.previous");
    await expect(general).toHaveCount(0);
    // The card before the checklist on the stack, by priority.
    await expect(shownCard(page, PICTURE)).toBeVisible();
    await expect.poll(() => resultOf(voice, previous)).toBe(movedResult("cards.previous", PICTURE));
    expect(spokenMessages(userDataDir)).toBe(asksBefore);
  });
});

/**
 * INF-15566's goal, from the captain's ask to "move the cards either from put
 * aside to in front of the user or the other way": a move on a row moves its
 * automation card, from every surface, the call's voice included. The voice
 * goes to the row by its own handle, puts the automation card in front aside,
 * and brings it forward again by the row's handle, saying where it was.
 *
 * - Data: one automation run's crew task with one question, which the rule's
 *   card draws as its row, beside a first mate's card in front.
 * - Signal: the window's card in front, every card's place as the home reads
 *   it, and the result each press gave the voice.
 */
test("a call's voice goes to a row by its handle, bringing the automation card that draws it", async () => {
  test.setTimeout(180_000);
  standIn = new VoiceStandIn();
  const voice = standIn;
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-call-row-");
  seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
  const rule = "r-weekly-reach";
  const runCard = runCardIdOf(rule);
  const row = "card-export-send";
  const db = openDatabase(userDataDir);
  try {
    new SettingsStore(db).setLiveVoice({
      version: 1,
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
    });
    const tasks = new TaskService({ db, strict: true });
    const worktreeDir = join(userDataDir, "worktrees", "export");
    mkdirSync(worktreeDir, { recursive: true });
    seedTask(tasks, {
      id: "export",
      title: "Send the weekly reach export",
      status: "idle",
      worktreeDir,
      shape: { kind: "implement", internal_step: true },
    });
    tasks.capture.saveOrigin(
      "export",
      { kind: "automation", ruleId: rule, name: "Weekly reach export", run: 7 },
      true,
    );
    const cards = new CardStore(db);
    cards.upsert(card("card-first", LAUNCH, 90));
    cards.upsert({
      ...card(row, "Send this week's reach export?", 30),
      taskId: "export",
      author: "crewmate",
      meta: "crewmate",
    });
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
  const placeOf = async (id: string) =>
    (await page.evaluate(() => window.infinitary.cards.places())).places.find(
      (entry) => entry.id === id,
    )?.place;
  const runTitle = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (open) => open.id === runCard,
  )?.title;
  if (!runTitle) throw new Error("the automation drew no card for its run");
  const box = page.locator("[data-prompt-dock]");
  await expect(shownCard(page, LAUNCH)).toBeVisible();
  await focusOn(box.getByRole("button", { name: m.uiCallStart() }));
  await pressKey(box.getByRole("button", { name: m.uiCallStart() }), "Enter");
  await expect.poll(() => voice.tools()).toEqual(["work", "press"]);

  await test.step("going to the row by its handle shows its automation card", async () => {
    const go = await goTo(voice, "Send this week's reach export?");
    await expect(shownCard(page, runTitle)).toBeVisible();
    await expect.poll(() => resultOf(voice, go)).toBe(movedResult("cards.go-to", runTitle));
  });

  await test.step("putting the card in front aside puts the automation card aside, not the row alone", async () => {
    const aside = voice.press("cards.minimize");
    await expect(shownCard(page, LAUNCH)).toBeVisible();
    await expect.poll(() => placeOf(runCard)).toEqual({ place: "aside" });
    expect(await placeOf(row)).toEqual({
      place: "inside",
      holder: runCard,
      holderPlace: { place: "aside" },
    });
    expect(minimizedOf(userDataDir, row)).toBe(false);
    await expect.poll(() => resultOf(voice, aside)).toBe(movedResult("cards.minimize", LAUNCH));
  });

  await test.step("going to the row again brings its automation card forward and says it was aside", async () => {
    const go = await goTo(voice, "Send this week's reach export?");
    await expect(shownCard(page, runTitle)).toBeVisible();
    await expect.poll(() => placeOf(runCard)).toEqual({ place: "on_stack" });
    await expect
      .poll(() => resultOf(voice, go))
      .toBe(movedResult("cards.go-to", runTitle, "aside"));
    await page.screenshot({ path: test.info().outputPath("after-call-row-forward.png") });
  });
});
