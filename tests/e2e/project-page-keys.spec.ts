import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { launchApp } from "./launch";
import { projectSettings } from "./projects";
import {
  focusOn,
  pressKey,
  pressWindowKey,
  runFromSearch,
  typeInto,
  untilFocused,
} from "./windowKeys";

/**
 * The captain's ask: a project's settings open on a page of their own, not
 * inline in an open row, and every feature works from the keyboard. A person
 * opens a project of two repositories from its line, moves between the
 * repositories' tabs with the arrows, chooses one with Enter, and goes back
 * to the list and out of Settings with Escape. Its data is two disposable
 * repositories made in the launcher's private home; completion is focus and
 * which repository's settings the page shows.
 */
test("a project's page opens, moves between its repositories and goes back by keys alone", async () => {
  const launched = await launchApp({ withMockProvider: true });
  try {
    const { app, page } = launched;
    const { repo: wallet } = await page.evaluate(() =>
      window.infinitary.repos.setup({ kind: "init", name: "wallet", key: "WAL" }),
    );
    const { repo: api } = await page.evaluate(() =>
      window.infinitary.repos.setup({ kind: "init", name: "wallet-api", project: "WAL" }),
    );

    await pressWindowKey(app, ",", ["meta"]);
    const projectsTab = page.locator('[role="tab"][id$="-tab-projects"]');
    await focusOn(projectsTab);
    await pressKey(projectsTab, "Enter");

    const line = page.locator('[data-project-group="WAL"]').getByRole("button");
    await pressKey(line, "Enter");
    const back = page.locator("[data-project-back]");
    await expect(back).toBeFocused();
    await expect(back).toHaveText(m.settingsProjectsLabel());
    await expect(projectSettings(page, wallet.id)).toBeVisible();

    const walletTab = page.locator(`[data-repository-tab="${wallet.id}"]`);
    const apiTab = page.locator(`[data-repository-tab="${api.id}"]`);
    // The settings follow the project's name at once: the tabs are the next Tab stop (INF-17677, candidate 17).
    await pressKey(back, "Tab");
    await expect(walletTab).toBeFocused();
    await expect(walletTab).toHaveAttribute("aria-selected", "true");

    await pressKey(walletTab, "ArrowRight");
    await expect(apiTab).toBeFocused();
    await expect(walletTab).toHaveAttribute("aria-selected", "true");
    await pressKey(apiTab, "Enter");
    await expect(apiTab).toHaveAttribute("aria-selected", "true");
    await expect(projectSettings(page, api.id)).toBeVisible();
    await expect(projectSettings(page, wallet.id)).toHaveCount(0);

    // The last tab, Whole project, holds the project's own name and tags.
    const wholeTab = page.locator("[data-whole-project-tab]");
    const whole = page.locator("[data-whole-project]");
    await pressKey(apiTab, "ArrowRight");
    await expect(wholeTab).toBeFocused();
    await expect(whole).toHaveCount(0);
    await pressKey(wholeTab, "Enter");
    await expect(wholeTab).toHaveAttribute("aria-selected", "true");
    await expect(projectSettings(page, api.id)).toHaveCount(0);
    await expect(whole.getByLabel(m.settingsProjectsNameLabel(), { exact: true })).toHaveValue(
      "wallet",
    );
    await expect(whole.locator("[data-tag-add]")).toBeVisible();
    await pressKey(wholeTab, "ArrowRight");
    await expect(walletTab).toBeFocused();
    await pressKey(walletTab, "End");
    await expect(wholeTab).toBeFocused();
    await pressKey(wholeTab, "ArrowLeft");
    await expect(apiTab).toBeFocused();
    await pressKey(apiTab, "Enter");
    await expect(projectSettings(page, api.id)).toBeVisible();

    const addTab = page.locator("[data-add-repository-tab]");
    await pressKey(apiTab, "Tab");
    await expect(addTab).toBeFocused();
    await pressKey(addTab, "Shift+Tab");
    await expect(apiTab).toBeFocused();

    await pressKey(addTab, "Enter");
    await expect(addTab).toHaveAttribute("aria-expanded", "true");
    const cancel = page.locator("[data-add-repository-cancel]");
    await pressKey(cancel, "Enter");
    await expect(addTab).toBeFocused();
    await expect(projectSettings(page, api.id)).toBeVisible();
    await pressKey(addTab, "Shift+Tab");
    await expect(apiTab).toBeFocused();

    await pressKey(apiTab, "Escape");
    await expect(line).toBeFocused();
    await expect(back).toHaveCount(0);

    // Find a setting opens the project on its Whole project tab.
    await runFromSearch(app, page, "settings.find");
    const search = page.getByRole("dialog", { name: m.shellSettingSearchLabel(), exact: true });
    await untilFocused(search.getByRole("combobox"));
    await typeInto(search.getByRole("combobox"), "whole project");
    await expect(search.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(search).toHaveCount(0);
    await expect(whole).toBeVisible();
    await expect(wholeTab).toBeFocused();
    await pressKey(wholeTab, "Escape");
    await expect(line).toBeFocused();

    await pressKey(line, " ");
    await expect(back).toBeFocused();
    await pressKey(back, "Escape");
    await expect(line).toBeFocused();

    await pressKey(line, "Escape");
    await expect(projectsTab).toHaveCount(0);
  } finally {
    await launched.close();
  }
});
