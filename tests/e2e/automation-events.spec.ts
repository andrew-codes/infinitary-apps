import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { eventsWords } from "@shared/automation";
import { automationEventWords } from "@shared/automationWords";
import { INTEGRATION_KIND_NAMES } from "@shared/integrations";
import { fencedSpans } from "@shared/outsideData";
import { STAND_IN_COUNT, STAND_IN_EVENT } from "../../src/core/integrations";
import { NOTICE_WORDS } from "../../src/core/orchestrator/noticeWakes";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { readSavedData } from "./savedData";
import { type AutomationEventsSeen, automationEvents } from "./scenarios/automationEvents";
import { settingsSection } from "./settings";
import { focusOn, pressKey, runFromSearch, typeInto, untilFocused } from "./windowKeys";

/**
 * INF-775 piece 3: an Automation rule fires on an integration's event, and
 * the app looks on its one tick (the captain's q6).
 *
 * - Promised result: a rule saved and turned on from Settings → Automation
 *   by keys alone, listening for the stand-in's "An item arrives"; three
 *   items arriving at once reach the first mate as one turn naming all
 *   three, and the rule's saved history holds one run of those three.
 * - Data: the stand-in integration over a scratch folder's items file, the
 *   way a mail account's new messages would arrive; three items appended
 *   in one write after the rule found its place.
 * - Completion signal: the rule's saved cursor (its first look), then the
 *   first mate turn the stand-in model served, then the rule's saved runs.
 * - Platform prerequisites: none beyond the hermetic launcher, its stand-in
 *   model and the shortened tick.
 * - Shared resources: none; its own userData, HOME and items folder.
 */

const ITEMS = [
  { id: "m1", summary: "From Ada Park: Lunch on Friday?" },
  { id: "m2", summary: "From Build Bot: The nightly build failed" },
  { id: "m3", summary: "From Cy Moreno: Contract signed" },
];

let launched: LaunchedApp | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test("a rule saved by keys fires once for three items that arrive together", async () => {
  const userDataDir = scratchDir("infinitary-automation-events-");
  const standIn = scratchDir("infinitary-stand-in-integration-");
  const items = join(standIn, "items.jsonl");
  writeFileSync(items, "");
  const seen: AutomationEventsSeen = { turns: [] };
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [automationEvents(seen)],
    env: { ...SHORT_TICK, INFINITARY_STAND_IN_INTEGRATION: standIn },
  });
  const { app, page } = launched;

  // Open Automation puts the keyboard on New automation.
  await runFromSearch(app, page, "settings.automation");
  const tab = settingsSection(page, "automation");
  const create = tab.locator("[data-automation-new]");
  await untilFocused(create);
  await pressKey(create, "Enter");
  const sheet = tab.locator('[data-automation-sheet="new"]');
  const name = sheet.locator("#automation-name");
  await focusOn(name);
  await typeInto(name, "Triage new items");
  // A letter picks "When something happens", which starts at the first event listed.
  const when = sheet.locator("#automation-when");
  await pressKey(when, "w");
  await expect(when).toHaveValue("event");
  const what = sheet.locator("[data-automation-event]");
  await expect(what).toHaveValue(`stand-in/${STAND_IN_EVENT.name}`);
  const prompt = sheet.locator("#automation-prompt");
  await focusOn(prompt);
  await typeInto(prompt, "Sort these by urgency: {{events}}");
  await pressKey(sheet.locator("[data-automation-enable]"), "Enter");
  const turnOn = sheet.locator("[data-automation-turn-on]");
  await untilFocused(turnOn);
  const listening = automationEventWords(STAND_IN_EVENT.label, INTEGRATION_KIND_NAMES["stand-in"]);
  await expect(sheet.locator("[data-automation-review]")).toContainText(listening);
  await pressKey(turnOn, "Enter");

  const rules = () => page.evaluate(async () => (await window.infinitary.automation.list()).rules);
  await expect
    .poll(async () => (await rules()).map((rule) => [rule.state, rule.when]))
    .toEqual([["enabled", listening]]);
  const [rule] = await rules();
  if (!rule) throw new Error("the rule was not saved");

  // Its first look finds its place, so only what arrives after it fires.
  await expect
    .poll(
      () =>
        readSavedData(
          userDataDir,
          (db) =>
            (
              db.prepare("SELECT event_cursor FROM schedules WHERE id = ?").get(rule.id) as
                | { event_cursor: string | null }
                | undefined
            )?.event_cursor ?? null,
        ),
      { timeout: 30_000 },
    )
    .not.toBeNull();

  appendFileSync(items, ITEMS.map((item) => `${JSON.stringify(item)}\n`).join(""));
  await expect.poll(() => seen.turns.length, { timeout: 30_000 }).toBe(1);
  const asked = `Sort these by urgency: ${eventsWords(ITEMS)}`;
  expect(seen.turns[0]).toContain(asked);
  const wake = NOTICE_WORDS.scheduled(
    {
      kind: "scheduled",
      prompt: asked,
      catchUp: false,
      captainRequested: rule.captainRequested,
      events: {
        integration: INTEGRATION_KIND_NAMES["stand-in"],
        label: STAND_IN_EVENT.label,
        count: ITEMS.length,
      },
      rule: { id: rule.id, ...(rule.name ? { name: rule.name } : {}) },
    },
    { ways: [], text: "" },
  );
  expect(seen.turns[0]).toContain(wake);

  const runs = () =>
    readSavedData(userDataDir, (db) =>
      (
        db.prepare("SELECT events FROM schedule_runs WHERE schedule_id = ?").all(rule.id) as {
          events: string;
        }[]
      ).map((run) => (JSON.parse(run.events) as { id: string }[]).map((item) => item.id)),
    );
  await expect.poll(runs).toEqual([ITEMS.map((item) => item.id)]);
  expect(seen.turns).toHaveLength(1);
});

/**
 * Outside request #422 (INF-16089): a watch wakes the first mate only when
 * a read's answer changes.
 *
 * - Promised result: a rule saved and turned on from Settings → Automation
 *   by keys alone on the stand-in's "Its answer changes", reading
 *   `count_items`; its first look only finds its place, and one item added
 *   later reaches the first mate as one turn carrying the new count fenced
 *   as data from outside, with the line that went.
 * - Data: the stand-in integration over a scratch folder's items file
 *   holding two items; one more appended after the rule found its place.
 * - Completion signal: the rule's saved cursor (its first look), then the
 *   first mate turn the stand-in model served, then the rule's saved runs.
 * - Platform prerequisites: none beyond the hermetic launcher, its stand-in
 *   model and the shortened tick.
 * - Shared resources: none; its own userData, HOME and items folder.
 */
test("a watch saved by keys wakes the first mate once when its answer changes", async () => {
  const userDataDir = scratchDir("infinitary-automation-watch-");
  const standIn = scratchDir("infinitary-stand-in-integration-");
  const items = join(standIn, "items.jsonl");
  writeFileSync(
    items,
    ITEMS.slice(0, 2)
      .map((item) => `${JSON.stringify(item)}\n`)
      .join(""),
  );
  const seen: AutomationEventsSeen = { turns: [] };
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [automationEvents(seen)],
    env: { ...SHORT_TICK, INFINITARY_STAND_IN_INTEGRATION: standIn },
  });
  const { app, page } = launched;

  await runFromSearch(app, page, "settings.automation");
  const tab = settingsSection(page, "automation");
  const create = tab.locator("[data-automation-new]");
  await untilFocused(create);
  await pressKey(create, "Enter");
  const sheet = tab.locator('[data-automation-sheet="new"]');
  const name = sheet.locator("#automation-name");
  await focusOn(name);
  await typeInto(name, "Count the stand-in");
  const when = sheet.locator("#automation-when");
  await pressKey(when, "w");
  await expect(when).toHaveValue("event");
  // A letter picks "Its answer changes in Stand-in" in the second choice.
  const what = sheet.locator("[data-automation-event]");
  await pressKey(what, "i");
  await expect(what).toHaveValue("stand-in/answer_changed");
  const read = sheet.locator("#automation-filter-read");
  await focusOn(read);
  await typeInto(read, STAND_IN_COUNT.name);
  // Tell and After a run are choices that start at their defaults.
  await expect(sheet.locator("#automation-filter-tell")).toHaveValue("any");
  await expect(sheet.locator("#automation-filter-burst")).toHaveValue("wait-15");
  const prompt = sheet.locator("#automation-prompt");
  await focusOn(prompt);
  await typeInto(prompt, "The stand-in's count changed: {{events}}");
  await pressKey(sheet.locator("[data-automation-enable]"), "Enter");
  const turnOn = sheet.locator("[data-automation-turn-on]");
  await untilFocused(turnOn);
  const watching = automationEventWords("Its answer changes", INTEGRATION_KIND_NAMES["stand-in"]);
  // The review shows the exact read before Turn on.
  await expect(sheet.locator("[data-automation-review]")).toContainText(watching);
  await expect(sheet.locator("[data-automation-review]")).toContainText(STAND_IN_COUNT.name);
  await pressKey(turnOn, "Enter");

  const rules = () => page.evaluate(async () => (await window.infinitary.automation.list()).rules);
  await expect
    .poll(async () => (await rules()).map((rule) => [rule.state, rule.when]))
    .toEqual([["enabled", watching]]);
  const [rule] = await rules();
  if (!rule) throw new Error("the rule was not saved");
  await expect
    .poll(
      () =>
        readSavedData(
          userDataDir,
          (db) =>
            (
              db.prepare("SELECT event_cursor FROM schedules WHERE id = ?").get(rule.id) as
                | { event_cursor: string | null }
                | undefined
            )?.event_cursor ?? null,
        ),
      { timeout: 30_000 },
    )
    .not.toBeNull();
  expect(seen.turns).toEqual([]);

  appendFileSync(items, `${JSON.stringify(ITEMS[2])}\n`);
  await expect.poll(() => seen.turns.length, { timeout: 30_000 }).toBe(1);
  // The new count is fenced as data from outside; the line that went is the app's own words.
  expect(fencedSpans(seen.turns[0] as string).map((span) => [span.label, span.words])).toEqual([
    ["answer-data", "The stand-in holds 3 items."],
  ]);
  expect(seen.turns[0]).toContain("1 line of the earlier answer went.");

  const runs = () =>
    readSavedData(
      userDataDir,
      (db) =>
        db
          .prepare("SELECT COUNT(*) AS n FROM schedule_runs WHERE schedule_id = ?")
          .get(rule.id) as {
          n: number;
        },
    );
  await expect.poll(async () => (await runs()).n).toBe(1);
  expect(seen.turns).toHaveLength(1);
});
