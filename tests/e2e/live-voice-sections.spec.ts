import { expect, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import {
  moveRefusedResult,
  SECTION_REFUSALS,
  sectionShownResult,
} from "../../src/core/prompts/liveVoiceCall";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { cardHandle, cardInFront, resultOf, seedGrokVoicePicked } from "../helpers/liveVoiceHome";
import { MARKER_ROWS, PLAN_CARD, REVISED_WORDS } from "../helpers/planCard";
import { scratchDir } from "../helpers/scratchDirs";
import { voiceSettled } from "./dictation";
import { cardBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { REVISE_PLAN_REQUEST, revisedPlan } from "./scenarios/revisedPlan";
import { belowTop, cardNow, SPACE_OVER } from "./sectionCard";
import { shownCard } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * INF-16689's approved plan, part section-moves-desktop, from the captain's
 * words: "scroll more precisely to a specific section of a card, not by
 * pixels but by portion, like in a way that would have helped just now to
 * show the storage format for the markers"; its submitted answers: the voice
 * reads "The whole card by section, up to 16,000 characters" and the screen
 * moves "Only when you ask to see or show a section".
 *
 * The voice is a stand-in that presses as a real voice would, so this shows
 * what the app sends a voice and does with its press, never which section a
 * real voice model picks.
 */

const LONG = "Every sounding of the harbour";
const LONG_PARTS = 60;
/** About 24,000 characters in sixty headed parts, so the last ones come by name alone. */
const LONG_BODY = Array.from(
  { length: LONG_PARTS },
  (_, i) =>
    `<h2>Sounding ${i + 1}</h2><p>${`Depth ${i + 1} was read twice at slack water. `.repeat(9)}</p>`,
).join("");

let launched: LaunchedApp | undefined;
let standIn: VoiceStandIn | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await standIn?.stop();
  standIn = undefined;
});

/** What the voice was told of the card in front, from its title to its buttons. */
const noteOf = (voice: VoiceStandIn, title: string): string => {
  const [, note = ""] = (voice.instructions() ?? "").split(cardInFront(title));
  const [words = "", buttons = ""] = note.split(" Buttons: ");
  return `${cardInFront(title)}${words} Buttons: ${buttons.split("\n")[0]}`;
};

/** The handle the note gives a section, as a real voice reads it there. */
const sectionHandle = (note: string, named: string): string =>
  new RegExp(`(s\\d+) ${named}`).exec(note)?.[1] ?? "";

test("a call's voice reads the whole card by section and brings the one it names into view, or moves nothing", async () => {
  test.setTimeout(180_000);
  standIn = new VoiceStandIn();
  const voice = standIn;
  const url = await voice.start();
  const userDataDir = scratchDir("infinitary-call-sections-");
  seedGrokVoicePicked(userDataDir);
  const db = openDatabase(userDataDir);
  try {
    const cards = new CardStore(db);
    cards.upsert(PLAN_CARD);
    cards.upsert({
      ...PLAN_CARD,
      id: "soundings",
      title: LONG,
      body: LONG_BODY,
      offerId: "soundings-1",
      priority: 10,
    });
  } finally {
    db.close();
  }
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [revisedPlan],
    env: { INFINITARY_LIVE_VOICE_GROK_URL: url },
  });
  const { page } = launched;
  await voiceSettled(page);
  await expect(shownCard(page, PLAN_CARD.title)).toBeVisible();
  const call = page.locator("[data-prompt-dock]").getByRole("button", { name: m.uiCallStart() });
  await focusOn(call);
  await pressKey(call, "Enter");
  const note = () => noteOf(voice, PLAN_CARD.title);
  await expect.poll(note).toContain('"Storage format"');
  const storage = sectionHandle(note(), 'folded section "Storage format"');

  await test.step("the note names every section by handle, kind and name, with the words under it", async () => {
    const sections = [
      'heading "What changes": Each marker keeps its place in the chapter, point 1.',
      'folded section "For the builder": Read the store before the window.',
      'folded section "Storage format": Column Holds',
      'question "Which day ships it?"',
      `figure "A marker's life"`,
      'heading "Left for later": Sharing a marker waits for its own plan, point 1.',
    ];
    const told = note().split("\n");
    const at = sections.map((section, i) =>
      told.findIndex((line) => line.startsWith(`s${i + 1} ${section}`)),
    );
    expect(at).not.toContain(-1);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    // The card's last words, far past the 1,200 characters of the note without sections.
    expect(note()).toContain("Sharing a marker waits for its own plan, point 20.");
  });

  await test.step("a section inside closed folds comes to the top with its own words lit, not the same words above it", async () => {
    expect(await cardNow(page)).toEqual({ scrolled: 0, open: [], lit: [] });
    const press = voice.press("cards.show-section", undefined, {
      section: storage,
      words: MARKER_ROWS.toLowerCase(),
    });
    await expect
      .poll(() => resultOf(voice, press))
      .toBe(sectionShownResult("Storage format", "lit"));
    await expect.poll(() => belowTop(page, "storage")).toBe(SPACE_OVER);
    const now = await cardNow(page);
    expect(now.open).toEqual(["builder", "storage"]);
    expect(now.lit).toEqual([{ words: MARKER_ROWS, inside: ["rows", "storage", "builder"] }]);
    await page.screenshot({ path: test.info().outputPath("evidence", "voice-storage-format.png") });
  });

  await test.step("words another section holds are not looked for there: the section shows from its top, unlit", async () => {
    const press = voice.press("cards.show-section", undefined, {
      section: sectionHandle(note(), 'heading "Left for later"'),
      words: MARKER_ROWS,
    });
    await expect
      .poll(() => resultOf(voice, press))
      .toBe(sectionShownResult("Left for later", "missing"));
    await expect.poll(() => belowTop(page, "later")).toBe(SPACE_OVER);
    expect((await cardNow(page)).lit).toEqual([]);
  });

  await test.step("a handle the voice was never given moves nothing and says why", async () => {
    const before = await cardNow(page);
    const press = voice.press("cards.show-section", undefined, { section: "s99" });
    await expect
      .poll(() => resultOf(voice, press))
      .toBe(moveRefusedResult(SECTION_REFUSALS.noHandle("s99")));
    expect(await cardNow(page)).toEqual(before);
  });

  await test.step("a handle read before the card was revised moves nothing, though the section is still there by name", async () => {
    voice.askForWork(REVISE_PLAN_REQUEST);
    await expect(cardBody(page, PLAN_CARD.title).getByText(REVISED_WORDS)).toBeAttached({
      timeout: 30_000,
    });
    await expect.poll(note).toContain(REVISED_WORDS);
    expect(sectionHandle(note(), 'folded section "Storage format"')).not.toBe("");
    const before = await cardNow(page);
    const stale = voice.press("cards.show-section", undefined, { section: storage });
    await expect
      .poll(() => resultOf(voice, stale))
      .toBe(moveRefusedResult(SECTION_REFUSALS.changed));
    expect(await cardNow(page)).toEqual(before);

    const again = voice.press("cards.show-section", undefined, {
      section: sectionHandle(note(), 'folded section "Storage format"'),
    });
    await expect.poll(() => resultOf(voice, again)).toBe(sectionShownResult("Storage format"));
    await expect.poll(() => belowTop(page, "storage")).toBe(SPACE_OVER);
  });

  await test.step("a card too long for the note keeps its first words and names its later sections alone", async () => {
    voice.press("cards.go-to", cardHandle(voice, LONG));
    await expect(shownCard(page, LONG)).toBeVisible();
    const long = () => noteOf(voice, LONG);
    await expect.poll(long).toContain('heading "Sounding 1": Depth 1 was read twice');
    expect(long().length).toBeLessThanOrEqual(16_000);
    expect(long().length).toBeGreaterThan(15_000);
    const last = long()
      .split("\n")
      .find((line) => line.includes(`"Sounding ${LONG_PARTS}"`));
    expect(last).toMatch(new RegExp(`^s\\d+ heading "Sounding ${LONG_PARTS}"`));
    expect(long()).not.toContain(`Depth ${LONG_PARTS} was read`);
  });
});
