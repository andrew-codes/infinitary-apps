import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { appPathsFor } from "../../src/core/paths";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { TIERED_STORY_HEADINGS } from "../../src/shared/cardHeadings";
import { scratchDir } from "../helpers/scratchDirs";
import { baseEnv } from "../helpers/standInGh";
import { cardBody, cardBodyIn } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { FIX_KIND_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  FORMAL_ASKED_MARKER,
  FORMAL_ASKED_TITLE,
  FORMAL_COPY_MARKER,
  FORMAL_COPY_TITLE,
  FORMAL_NO_RULE_MARKER,
  FORMAL_NO_RULE_REASON,
  FORMAL_NO_RULE_TITLE,
  FORMAL_RULE,
  FORMAL_RULE_EARLIER,
  FORMAL_RULE_MARKER,
  FORMAL_RULE_TITLE,
  FORMAL_WORDED_MARKER,
  FORMAL_WORDED_TITLE,
  FREE_SECTION_MARKER,
  FREE_SECTION_TITLE,
  formalVerificationStory,
} from "./scenarios/formalVerificationStory";
import { clickInBody, factsStrip, showCard, shownCard, stageAtRest } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * INF-8227, the captain's ask to make it obvious that formal verification
 * ran: a merge card names a checked rule in a labeled block and in its foot,
 * and a change with no rule says so in one line. With the
 * formal-verification runbook on, a fix whose story says nothing of it is
 * refused and shown again with its reason. In another language, the foot
 * names the rule in that language while the story's block keeps the
 * English it was saved with.
 *
 * INF-8259 moved the block into the runbook's own card section files
 * (docs/runbooks.md, "Card sections"), and INF-8540's approved plan redrew it
 * as a list of rules: each rule a row led by its method label and what the
 * check covered, closed until a press or Enter, each point not checked its
 * own row shown without a press, and one Your part row. A story in the data
 * shape older builds send draws in the same rows. The words expected here are
 * typed from that plan, never computed from those files. A person's copy of
 * the runbook with an edited card template draws the edited block, and the
 * crewmate's own section draws at its place.
 *
 * Its data is a disposable local project and the scripted crewmate in
 * `scenarios/formalVerificationStory.ts`. Its completion signals are the
 * merge cards' bodies, read in their frames, and their foot strips.
 */

// e2e-typed-words: typed from INF-8540's approved plan card, so this journey fails if the
// runbook's own files ever draw different words.
const APPROVED = {
  count: "1 rule that must always hold",
  label: "Property test",
  covered: "2,000 cases tried",
  strength: "Property test: 2,000 cases tried",
  found: "The rule held in each of 2,000 generated cases.",
  seed: "20261201 makes the same cases again.",
  yourPart:
    "Confirm the rule says what you want. Ask for a check of any point marked Not checked that matters to you.",
  noRule: "Formal verification: no rule.",
};
/** The heading the person's copy of the runbook draws in its edited card template. */
const MY_HEADING = "Formal verification, my way";
const MY_CARD = `<section data-my-checks><h4>{{title}}, my way</h4>{{#rules}}<p data-my-rule>{{rule}} ({{>strength}})</p>{{/rules}}</section>\n`;
/** The crewmate's own section, as its scenario writes it to the card body folder. */
const LOAD_TEST_WORDS = "Held 200 readings a second for ten minutes with no reading lost.";

test("a merge card names the rule formal verification checked, or why there was none", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = scratchDir("infinitary-formal-verification-");
  const dir = join(userDataDir, "meterlab");
  const git = (...args: string[]) =>
    execFileSync("git", args, { env: baseEnv(userDataDir), stdio: "pipe" });
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  git("-C", dir, "commit", "--allow-empty", "-m", "chore: seed the meter");
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: dir,
    name: "meterlab",
    setupKind: "init",
    origin: null,
    runsOn: null,
    delivery: "local-only",
    autonomy: false,
    rigor: "quick",
    addedAt: 1,
  });
  new SettingsStore(db).setRunbookStates({ "formal-verification": true });
  db.close();
  // A person's copy of the runbook, off until a later step, whose card template draws its own block.
  const copy = join(
    appPathsFor(userDataDir).personalWorkspaceDir,
    "runbooks",
    "my-formal-verification",
  );
  cpSync(join(process.cwd(), "resources/runbooks/formal-verification"), copy, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(copy, "runbook.json"), "utf8"));
  writeFileSync(
    join(copy, "runbook.json"),
    JSON.stringify({
      ...manifest,
      id: "my-formal-verification",
      name: "My formal verification",
      author: "You",
      version: "1.0.0",
      replaces: "formal-verification",
    }),
  );
  writeFileSync(join(copy, "sections/rules.card.html"), MY_CARD);
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [formalVerificationStory],
    userDataDir,
  });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 1600 });
    const input = promptInput(page);

    await test.step("a change with a checked rule", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FORMAL_RULE_MARKER}`);
      await input.press("Enter");
      const card = shownCard(page, FORMAL_RULE_TITLE);
      await expect(card).toBeVisible({ timeout: 60_000 });
      const frame = cardBody(page, FORMAL_RULE_TITLE);
      const block = frame.locator("[data-formal-verification]");
      await expect(block).toContainText("Formal verification");
      await expect(block).toContainText(APPROVED.count);
      const row = block.locator("[data-formal-rule] details");
      const summary = row.locator("summary");
      await expect(summary).toContainText(APPROVED.label);
      await expect(summary).toContainText(APPROVED.covered);
      await expect(summary).toContainText(FORMAL_RULE.rule);
      for (const each of FORMAL_RULE.conditions) await expect(summary).toContainText(each);
      // Closed at first, while each point not checked shows without a press.
      await expect(row).not.toHaveAttribute("open", "");
      await expect(row.getByText(APPROVED.found)).toBeHidden();
      await expect(block.locator("[data-formal-gap]")).toHaveText(
        `Not checked${FORMAL_RULE.unknown[0]}`,
      );
      await expect(block.locator("[data-formal-gap]")).toBeVisible();
      await expect(block.locator("[data-formal-your-part]")).toContainText(APPROVED.yourPart);
      await pressKey(summary, "Enter");
      await expect(row).toHaveAttribute("open", "");
      await expect(row.getByText(APPROVED.found)).toBeVisible();
      await expect(row).toContainText(FORMAL_RULE.eachCase);
      for (const each of FORMAL_RULE.breaks) await expect(row).toContainText(each);
      await expect(row).toContainText(FORMAL_RULE.test);
      await expect(row).toContainText(APPROVED.seed);
      await pressKey(summary, "Enter");
      await expect(row).not.toHaveAttribute("open", "");
      const foot = factsStrip(frame);
      await expect(foot.cell("section")).toContainText("Formal verification");
      await expect(foot.section).toHaveText("1 rule");
      await stageAtRest(page);
      await regionShot(card, test.info().outputPath("formal-rule-card.png"));
      if (process.env.INFINITARY_TASK_EVIDENCE_DIR && test.info().repeatEachIndex === 0)
        await heroShot(app, page, {
          region: block,
          // The crop runs from the Checked heading to the merge buttons so each
          // comes in whole, with the foot's Formal verification state between.
          anchors: [
            frame.getByRole("heading", { name: TIERED_STORY_HEADINGS[3], exact: true }),
            card.locator("[data-card-actions]"),
          ],
          name: "formal-verification-rule-list",
        });
    });

    await test.step("a change with no rule", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FORMAL_NO_RULE_MARKER}`);
      await input.press("Enter");
      // The pager pages once through the cards up now; this one joins when its crewmate shows it.
      await expect(() => showCard(page, FORMAL_NO_RULE_TITLE)).toPass({ timeout: 60_000 });
      const card = shownCard(page, FORMAL_NO_RULE_TITLE);
      await expect(card).toBeVisible({ timeout: 60_000 });
      const how = cardBody(page, FORMAL_NO_RULE_TITLE).locator("details", {
        hasText: "How it was checked",
      });
      await clickInBody(how.locator("summary"));
      await expect(how).toHaveAttribute("open", "");
      await expect(how).toContainText(`${APPROVED.noRule} ${FORMAL_NO_RULE_REASON}`);
      const frame = cardBody(page, FORMAL_NO_RULE_TITLE);
      await expect(frame.locator("[data-formal-verification]")).toHaveCount(0);
      await expect(factsStrip(frame).cell("section")).toHaveCount(0);
      await stageAtRest(page);
      await regionShot(card, test.info().outputPath("formal-no-rule-card.png"));
    });

    await test.step("a fix whose story says nothing while the runbook asks", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FORMAL_ASKED_MARKER} ${FIX_KIND_MARKER}`);
      await input.press("Enter");
      // The pager pages once through the cards up now; this one joins when its crewmate shows it.
      await expect(() => showCard(page, FORMAL_ASKED_TITLE)).toPass({ timeout: 60_000 });
      await expect(shownCard(page, FORMAL_ASKED_TITLE)).toBeVisible({ timeout: 60_000 });
      // The scripted crewmate shows this second story only after the refusal of its first.
      await expect(cardBody(page, FORMAL_ASKED_TITLE).locator("body")).toContainText(
        `${APPROVED.noRule} ${FORMAL_NO_RULE_REASON}`,
      );
    });

    await test.step("a rule card in another language", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FORMAL_WORDED_MARKER}`);
      await input.press("Enter");
      await expect(() => showCard(page, FORMAL_WORDED_TITLE)).toPass({ timeout: 60_000 });
      await expect(shownCard(page, FORMAL_WORDED_TITLE)).toBeVisible({ timeout: 60_000 });
      // A change of language draws the window again with the shown card kept.
      await page.evaluate(async () => {
        const appearance = await window.infinitary.settings.getAppearance();
        await window.infinitary.settings.setAppearance({ ...appearance, language: "de" });
      });
      await expect(page.locator("html")).toHaveAttribute("lang", "de");
      const frame = cardBodyIn(page, FORMAL_WORDED_TITLE, "de");
      const block = frame.locator("[data-formal-verification]");
      await expect(block).toContainText("Formal verification");
      // A rule in the earlier data shape draws in the same rows.
      await expect(block.locator("[data-formal-rule] summary")).toContainText(
        `${APPROVED.label}${APPROVED.covered}${FORMAL_RULE_EARLIER.rule}`,
      );
      await expect(block.locator("[data-formal-gap]")).toHaveText(
        `Not checked${FORMAL_RULE_EARLIER.unchecked}`,
      );
      const foot = factsStrip(frame);
      await expect(foot.cell("section")).toContainText("Formale Verifikation");
      await expect(foot.section).toHaveText("1 Regel");
      await page.evaluate(async () => {
        const appearance = await window.infinitary.settings.getAppearance();
        await window.infinitary.settings.setAppearance({ ...appearance, language: "en" });
      });
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
    });

    await test.step("a person's copy of the runbook with an edited card template", async () => {
      // Turning the copy on turns off the built-in it replaces; the app itself is unchanged.
      await page.evaluate(() =>
        window.infinitary.settings.setRunbook("my-formal-verification", true),
      );
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FORMAL_COPY_MARKER}`);
      await input.press("Enter");
      await expect(() => showCard(page, FORMAL_COPY_TITLE)).toPass({ timeout: 60_000 });
      const card = shownCard(page, FORMAL_COPY_TITLE);
      await expect(card).toBeVisible({ timeout: 60_000 });
      const frame = cardBody(page, FORMAL_COPY_TITLE);
      await expect(frame.locator("[data-formal-verification]")).toHaveCount(0);
      await expect(frame.locator("[data-my-checks] h4")).toHaveText(MY_HEADING);
      await expect(frame.locator("[data-my-rule]")).toHaveText(
        `${FORMAL_RULE.rule} (${APPROVED.strength})`,
      );
      const foot = factsStrip(frame);
      await expect(foot.section).toHaveText("1 rule");
      await stageAtRest(page);
      await regionShot(card, test.info().outputPath("formal-copy-card.png"));
      if (process.env.INFINITARY_TASK_EVIDENCE_DIR && test.info().repeatEachIndex === 0)
        await heroShot(app, page, {
          region: frame.locator("[data-my-checks]"),
          // From the Checked heading to the merge buttons, with the foot's state between.
          anchors: [
            frame.getByRole("heading", { name: TIERED_STORY_HEADINGS[3], exact: true }),
            card.locator("[data-card-actions]"),
          ],
          name: "runbook-card-sections",
        });
    });

    await test.step("a section the crewmate writes itself", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FREE_SECTION_MARKER}`);
      await input.press("Enter");
      await expect(() => showCard(page, FREE_SECTION_TITLE)).toPass({ timeout: 60_000 });
      const card = shownCard(page, FREE_SECTION_TITLE);
      await expect(card).toBeVisible({ timeout: 60_000 });
      const frame = cardBody(page, FREE_SECTION_TITLE);
      // It sits under Checked, after the checked facts the app draws.
      const checked = frame.getByRole("heading", { name: TIERED_STORY_HEADINGS[3], exact: true });
      await expect(checked).toBeVisible();
      const own = frame.getByText(LOAD_TEST_WORDS);
      await expect(own).toBeVisible();
      // Its title, as the crewmate gave it, heads its body on the card.
      // e2e-typed-words: the scripted crewmate's own section title
      const title = frame.getByRole("heading", { name: "Load test", exact: true });
      await expect(title).toBeVisible();
      const [headingTop, titleTop, ownTop] = await Promise.all([
        checked.evaluate((node) => node.getBoundingClientRect().top),
        title.evaluate((node) => node.getBoundingClientRect().top),
        own.evaluate((node) => node.getBoundingClientRect().top),
      ]);
      expect(titleTop).toBeGreaterThan(headingTop);
      expect(ownTop).toBeGreaterThan(titleTop);
      await expect(factsStrip(frame).cell("section")).toHaveCount(0);
      await stageAtRest(page);
      await regionShot(card, test.info().outputPath("free-section-card.png"));
    });
  } finally {
    await launched.close();
  }
});
