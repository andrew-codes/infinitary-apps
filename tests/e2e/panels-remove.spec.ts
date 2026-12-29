import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { appPathsFor } from "../../src/core/paths";
import { personalPanelRemovedLine } from "../../src/core/personal/panelLines";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { rowMenu } from "./panelRowMenu";
import { seedClockPanels } from "./personalFixtures";
import { expectRailsDrawn, feedLine } from "./rails";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

const cities = [
  { title: "Tokyo", zone: "Asia/Tokyo" },
  { title: "London", zone: "Europe/London" },
  { title: "Paris", zone: "Europe/Paris" },
];

const RUNBOOK = "reading-desk";
const RUNBOOK_PANEL = `${RUNBOOK}-reading`;

/** A runbook of the captain's own that is on and shows one panel, the panel-cards fixture. */
function seedRunbookPanel(userDataDir: string): void {
  const folder = join(userDataDir, "fleet", "personal", "runbooks", RUNBOOK);
  mkdirSync(folder, { recursive: true });
  // e2e-fixture: input -- Author the person's own runbook and its panel folder, the input this journey shows.
  cpSync(
    join(process.cwd(), "tests", "fixtures", "panel-cards", "reading-list"),
    join(folder, "reading"),
    { recursive: true },
  );
  // e2e-fixture: input -- Author the runbook's manifest that lists the panel folder.
  writeFileSync(
    join(folder, "runbook.json"),
    JSON.stringify({
      id: RUNBOOK,
      name: "Reading desk",
      description: "Keeps a reading list beside your work.",
      author: "You",
      version: "1.0.0",
      panels: ["reading"],
    }),
  );
}

function chevron(page: Page, id: string): Locator {
  return page.locator(`[data-side-panel="${id}"] header [data-side-panel-chevron]`);
}

/** A row whose panel is not removed here: its menu opens, with no Remove. */
async function expectNoRemove(page: Page, id: string, title: string): Promise<void> {
  const menu = rowMenu(row(page, id), title);
  await menu.button.click();
  await expect(menu.item("projects")).toBeVisible();
  await expect(menu.item("remove")).toHaveCount(0);
  await page.keyboard.press("Escape");
}

function row(page: Page, id: string): Locator {
  return page.locator(`[data-panels-settings] [data-panels-row="${id}"]`);
}

/**
 * Picks a panel up by its header on the rails and carries it, in the small
 * steps a hand makes, to the middle of the remove zone above the message box;
 * `release` lets go there, or first carries it back to the rail.
 */
async function carryToZone(page: Page, id: string): Promise<Locator> {
  await expectRailsDrawn(page);
  const header = page.locator(`[data-side-panel="${id}"] [data-panel-handle]`);
  const from = await header.boundingBox();
  if (!from) throw new Error(`${id} has no header on the rails`);
  const start = { x: from.x + 24, y: from.y + from.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 8, start.y + 8);
  const zone = page.locator("[data-panel-remove-zone]");
  await expect(zone).toBeVisible();
  const to = await zone.boundingBox();
  if (!to) throw new Error("the remove zone has no box");
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  for (let step = 1; step <= 12; step++)
    await page.mouse.move(
      start.x + ((end.x - start.x) * step) / 12,
      start.y + ((end.y - start.y) * step) / 12,
    );
  return zone;
}

/**
 * The captain's report: "there's no way for the user to manually remove a
 * custom panel". The approved plan: a remove zone above the message box
 * while one of the captain's own or added panels is held, ⌫ on its chevron,
 * and Remove in its Settings → Panels row's ⋯ menu, each asking first with
 * Cancel focused; the app's own panels are only hidden, and a runbook's
 * shows no zone and leaves with its runbook (the captain's answer). Data: the clock
 * skill fixture with three real cities on the left rail's top group, the
 * app's own Activity, and a runbook's panel, the panel-cards fixture. Completion: the rails, the question, the feed
 * line, focus, and the panel's folder in the personal workspace. Platform:
 * hermetic hidden Electron at the default size; nothing Mac-only.
 */
test("a panel of the captain's own is removed from the remove zone, its chevron and its Settings row, each after its question", async () => {
  const userDataDir = scratchDir("infinitary-panels-remove-");
  seedClockPanels(userDataDir, cities);
  seedRunbookPanel(userDataDir);
  const workspace = appPathsFor(userDataDir).personalWorkspaceDir;
  const launched: LaunchedApp = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator('[data-side-panel^="clock-"]')).toHaveCount(cities.length, {
      timeout: 30_000,
    });

    await test.step("holding a panel shows the zone above the message box; over it, it names the panel and the ghost goes", async () => {
      const zone = await carryToZone(page, "clock-0");
      await expect(zone).toHaveAttribute("data-lit", "");
      await expect(zone).toHaveText(m.panelRemoveNamed({ title: "Tokyo" }));
      await expect(page.locator("[data-panel-drag-ghost]")).toBeHidden();
      const [box, prompt] = await Promise.all([
        zone.boundingBox(),
        page.locator("[data-voice-input-shell]").first().boundingBox(),
      ]);
      if (!box || !prompt) throw new Error("no zone or message box drawn");
      expect(box.width).toBeCloseTo(prompt.width, 0);
      expect(box.y + box.height).toBeLessThan(prompt.y);
      // Carried back off the zone, it reads as a zone again.
      await page.mouse.move(box.x + box.width / 2, box.y - 120);
      await expect(zone).not.toHaveAttribute("data-lit", "");
      await expect(zone).toHaveText(m.panelRemoveZone());
      await page.mouse.up();
      await expect(zone).toHaveCount(0);
      await expect(page.locator("[data-panel-remove-question]")).toHaveCount(0);
    });

    await test.step("letting go on the zone asks, with Cancel focused; Escape keeps the panel", async () => {
      await carryToZone(page, "clock-0");
      await page.mouse.up();
      const question = page.locator('[data-panel-remove-question="clock-0"]');
      await expect(question).toContainText(m.panelRemoveQuestion({ title: "Tokyo" }));
      await expect(question.getByRole("button", { name: m.panelRemoveCancel() })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(question).toHaveCount(0);
      await expect(chevron(page, "clock-0")).toBeFocused();
      await expect(page.locator('[data-side-panel="clock-0"]')).toHaveCount(1);
      expect(existsSync(join(workspace, "clock-0"))).toBe(true);
    });

    await test.step("Remove in the question takes the panel away with its folder, and focus goes to the next panel", async () => {
      await carryToZone(page, "clock-0");
      await page.mouse.up();
      const question = page.locator('[data-panel-remove-question="clock-0"]');
      await question.getByRole("button", { name: m.panelRemoveConfirm() }).click();
      await expect(page.locator('[data-side-panel="clock-0"]')).toHaveCount(0);
      await expect(question).toHaveCount(0);
      await expect(chevron(page, "clock-1")).toBeFocused();
      await expect(feedLine(page, personalPanelRemovedLine("Tokyo"))).toBeVisible();
      expect(existsSync(join(workspace, "clock-0"))).toBe(false);
    });

    await test.step("⌫ on a chevron asks the same question; Cancel keeps the panel", async () => {
      await focusOn(chevron(page, "clock-1"));
      await pressKey(chevron(page, "clock-1"), "Backspace");
      const question = page.locator('[data-panel-remove-question="clock-1"]');
      await expect(question).toContainText(m.panelRemoveQuestion({ title: "London" }));
      await question.getByRole("button", { name: m.panelRemoveCancel() }).click();
      await expect(question).toHaveCount(0);
      await expect(page.locator('[data-side-panel="clock-1"]')).toHaveCount(1);
    });

    await test.step("⌫ on an app panel's chevron asks nothing", async () => {
      await pressKey(chevron(page, "activity"), "Backspace");
      await expect(page.locator("[data-panel-remove-question]")).toHaveCount(0);
      await expect(page.locator('[data-side-panel="activity"]')).toHaveCount(1);
    });

    await test.step("holding a runbook's panel shows no zone, and ⌫ on its chevron asks nothing", async () => {
      const header = page.locator(`[data-side-panel="${RUNBOOK_PANEL}"] [data-panel-handle]`);
      await expect(header).toBeVisible({ timeout: 30_000 });
      const [from, prompt] = await Promise.all([
        header.boundingBox(),
        page.locator("[data-voice-input-shell]").first().boundingBox(),
      ]);
      if (!from || !prompt) throw new Error("no runbook panel header or message box drawn");
      const start = { x: from.x + 24, y: from.y + from.height / 2 };
      const end = { x: prompt.x + prompt.width / 2, y: prompt.y - 24 };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      for (let step = 1; step <= 12; step++)
        await page.mouse.move(
          start.x + ((end.x - start.x) * step) / 12,
          start.y + ((end.y - start.y) * step) / 12,
        );
      await expect(page.locator("[data-panel-drag-ghost]")).toBeVisible();
      await expect(page.locator("[data-panel-remove-zone]")).toHaveCount(0);
      await page.mouse.up();
      await expect(page.locator("[data-panel-drag-ghost]")).toHaveCount(0);
      await expect(page.locator("[data-panel-remove-question]")).toHaveCount(0);
      await pressKey(chevron(page, RUNBOOK_PANEL), "Backspace");
      await expect(page.locator("[data-panel-remove-question]")).toHaveCount(0);
      await expect(page.locator(`[data-side-panel="${RUNBOOK_PANEL}"]`)).toHaveCount(1);
    });

    await test.step("in Settings → Panels, an app row has no Remove and ⌫ says it can only be hidden", async () => {
      await runFromSearch(app, page, "settings.panels");
      const london = rowMenu(row(page, "clock-1"), "London");
      await london.button.click();
      await expect(london.item("remove")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(row(page, "clock-1")).toBeFocused();
      await expectNoRemove(page, "activity", m.panelTitleActivity());
      await pressKey(row(page, "activity"), "Backspace");
      await expect(row(page, "activity").locator('[data-panels-kept="app"]')).toHaveText(
        m.settingsPanelsAppOnlyHides(),
      );
    });

    await test.step("a runbook's row has no Remove, and ⌫ says it leaves with its runbook", async () => {
      await expectNoRemove(page, RUNBOOK_PANEL, "Reading list");
      await pressKey(row(page, RUNBOOK_PANEL), "Backspace");
      const kept = row(page, RUNBOOK_PANEL).locator('[data-panels-kept="runbook"]');
      await expect(kept).toContainText(m.settingsPanelsRunbookOnly());
      await expect(kept.getByRole("button", { name: m.settingsPanelsRunbooks() })).toBeVisible();
      await expect(row(page, RUNBOOK_PANEL).locator("[data-remove-words]")).toHaveCount(0);
    });

    await test.step("⌫ on a row asks in the row; Remove takes it, and focus goes to the row in its place", async () => {
      await pressKey(row(page, "clock-1"), "Backspace");
      await expect(row(page, "clock-1").locator("[data-remove-words]")).toHaveText(
        m.panelRemoveQuestion({ title: "London" }),
      );
      const cancel = row(page, "clock-1").getByRole("button", { name: m.panelRemoveCancel() });
      await expect(cancel).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(row(page, "clock-1").locator("[data-remove-words]")).toHaveCount(0);
      await expect(row(page, "clock-1")).toBeFocused();
      await rowMenu(row(page, "clock-1"), "London").pick("remove");
      await row(page, "clock-1").getByRole("button", { name: m.panelRemoveConfirm() }).click();
      await expect(row(page, "clock-1")).toHaveCount(0);
      await expect(row(page, "clock-2")).toBeFocused();
      expect(existsSync(join(workspace, "clock-1"))).toBe(false);
    });

    await test.step("a runbook row's Runbooks button opens Settings → Runbooks", async () => {
      await pressKey(row(page, RUNBOOK_PANEL), "Backspace");
      await row(page, RUNBOOK_PANEL)
        .getByRole("button", { name: m.settingsPanelsRunbooks() })
        .click();
      await expect(page.locator('[role="tab"][id$="-tab-runbooks"]')).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  } finally {
    await launched.close();
  }
});
