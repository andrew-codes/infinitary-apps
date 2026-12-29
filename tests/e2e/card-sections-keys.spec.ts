import { expect, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { PLAN_CARD, PLAN_SECTIONS } from "../helpers/planCard";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import { belowTop, cardNow, SPACE_OVER } from "./sectionCard";
import { shownCard } from "./stack";
import { commandSearch, focusOn, pressWindowKey, runFromSearch, typeInto } from "./windowKeys";

/**
 * INF-16689's approved plan, part section-moves-desktop: "Go to a section",
 * with no default key, opens command search over the shown card's sections,
 * for the captain's ask to go to "a specific section of a card, not by pixels
 * but by portion" without a call, by keys alone.
 */

const GO = "cards.show-section";

function sectionPicker(page: Page) {
  const dialog = page.getByRole("dialog", { name: m.shellSectionSearchLabel(), exact: true });
  return { dialog, field: dialog.getByRole("combobox"), rows: dialog.getByRole("option") };
}

test("Go to a section lists the shown card's sections and Enter brings the chosen one to the top", async () => {
  const userDataDir = scratchDir("infinitary-card-sections-");
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert(PLAN_CARD);
  } finally {
    db.close();
  }
  const { app, page, close } = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await expect(shownCard(page, PLAN_CARD.title)).toBeVisible();
    await focusOn(promptInput(page));
    const picker = sectionPicker(page);
    const start = { scrolled: 0, open: [], lit: [] };

    await test.step("the list names each section in reading order with its kind", async () => {
      await runFromSearch(app, page, GO);
      await expect(picker.field).toBeFocused();
      await expect(picker.rows).toHaveText([
        PLAN_SECTIONS.changes + m.shellSectionHeading(),
        PLAN_SECTIONS.builder + m.shellSectionFold(),
        PLAN_SECTIONS.storage + m.shellSectionFold(),
        PLAN_SECTIONS.day + m.shellSectionQuestion(),
        PLAN_SECTIONS.life + m.shellSectionFigure(),
        PLAN_SECTIONS.later + m.shellSectionHeading(),
      ]);
      await page.screenshot({ path: test.info().outputPath("evidence", "section-search.png") });
    });

    await test.step("Escape leaves the card as it was", async () => {
      await page.keyboard.press("Escape");
      await expect(picker.dialog).toHaveCount(0);
      expect(await cardNow(page)).toEqual(start);
    });

    await test.step("part of a name and Enter open its folds and bring it to the top", async () => {
      await runFromSearch(app, page, GO);
      await typeInto(picker.field, "storage");
      await expect(picker.rows).toHaveText([PLAN_SECTIONS.storage + m.shellSectionFold()]);
      await page.keyboard.press("Enter");
      await expect(picker.dialog).toHaveCount(0);
      await expect.poll(() => belowTop(page, "storage")).toBe(SPACE_OVER);
      expect(await cardNow(page)).toMatchObject({ open: ["builder", "storage"], lit: [] });
    });
  } finally {
    await close();
  }
});

test("Go to a section says why it cannot run with no card shown", async () => {
  const { app, page, close } = await launchApp({ withMockProvider: true });
  try {
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await expect(search.field).toBeFocused();
    await search.field.fill(m.commandCardsShowSection());
    await expect(search.row(GO).locator("[data-command-refusal]")).toHaveText(
      m.refuseNoCardIsShown(),
    );
    await page.keyboard.press("Enter");
    await expect(search.dialog).toBeVisible();
  } finally {
    await close();
  }
});
