import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { JoinedHome } from "../../src/core/devices/joinedHome";
import * as m from "../../src/shared/i18n/messages.generated";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import { regionShot } from "./pictures";
import { joinByLink } from "./replacedPage";
import { LOFI_STYLE } from "./scenarios/ambientOwn";
import { settingRow } from "./settings";

/**
 * INF-9312's approved plan, part 2: the person's own ambient styles and own
 * color themes are one list kept by the first mate's computer and shown by
 * every window, while each computer keeps its own pick of what plays and
 * what it wears. A computer controlling the first mate's joins its own list
 * once, on its first connect after the update: a theme whose name is taken
 * by different colors joins under a new name, and that computer keeps
 * wearing it. A style the first mate saves shows on every computer. Remove in
 * Settings on any computer takes it off every computer, and one wearing it
 * goes back to its theme's base. Settings says so under Yours.
 * Data: two fresh profiles, the plan's lofi style and two own themes.
 * Completion: each window's look and the first mate's saved list.
 */

const MOSS = {
  name: "Moss",
  colors: {
    background: "#0d1a10",
    text: "#d8f0dc",
    accent: "#7fe08f",
    hot: "#ffd23d",
    danger: "#ff5a4d",
    captain: "#c79bff",
  },
};
/** Studio's own Moss from before the update: the same name, a different accent. */
const STUDIO_MOSS = { ...MOSS, colors: { ...MOSS.colors, accent: "#52d18a" } };
const DUSK = {
  name: "Dusk",
  colors: {
    background: "#1a1020",
    text: "#f0e0f8",
    accent: "#ff9ad5",
    hot: "#ffd23d",
    danger: "#ff5a4d",
    captain: "#7fd6ff",
  },
};

const look = (page: Page) => page.evaluate(() => window.infinitary.settings.getAppearance());
const themeNames = async (page: Page) =>
  ((await look(page)).ownColorThemes ?? []).map((theme) => theme.name);
const styleNames = async (page: Page) =>
  ((await look(page)).ambientOwnStyles ?? []).map((style) => style.name);
const wearing = async (page: Page) => (await look(page)).colorTheme ?? null;

async function openAppearance(page: Page) {
  await page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }).click();
  await page.getByRole("tab", { name: m.panelSettingsAppearance(), exact: true }).click();
}

test("own styles and themes are one list every computer shows, joined once and removed everywhere", async () => {
  test.setTimeout(240_000);
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({
      withMockProvider: true,
      env: { INFINITARY_DEVICE_NAME: "MacBook Pro" },
    });
    opened.push(home);
    const ask = (change: Record<string, unknown>) =>
      askFirstmate(home.page, APP_CATALOG_PROMPT_MARKER + JSON.stringify(change));
    await ask({ action: "own-theme", value: { save: MOSS } });
    await ask({ action: "theme", value: { theme: "own-moss" } });
    await expect.poll(() => wearing(home.page)).toBe("own-moss");

    // Studio joins, then comes back as an app updated with its own list from before.
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    let studio = await launchApp({ env: { INFINITARY_DEVICE_NAME: "Studio" } });
    opened.push(studio);
    await joinByLink(studio.page, invite.link);
    await expect(studio.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await expect.poll(() => themeNames(studio.page)).toEqual(["Moss"]);
    const studioDir = studio.userDataDir;
    await studio.close();
    opened.pop();
    // Studio as an updated app finds it from before: its own themes in its look, not yet joined.
    const joined = new JoinedHome(join(studioDir, "joined"), () => {});
    const kept = joined.look();
    if (!kept) throw new Error("Studio kept no look");
    joined.setLook({
      ...kept,
      appearance: {
        ...kept.appearance,
        theme: "dark",
        colorTheme: "own-moss",
        ownColorThemes: [
          { id: "own-moss", ...STUDIO_MOSS },
          { id: "own-dusk", ...DUSK },
        ],
      },
    });
    // e2e-fixture: mutation -- Remove the joined mark, so this computer meets the update with its own list unjoined.
    rmSync(join(studioDir, "joined", "own-list-joined.json"));
    studio = await launchApp({ userDataDir: studioDir, env: { INFINITARY_DEVICE_NAME: "Studio" } });
    opened.push(studio);

    await test.step("Studio's own themes join once, its taken name renamed, and it keeps wearing its own", async () => {
      await expect.poll(() => themeNames(home.page)).toEqual(["Moss", "Moss 2", "Dusk"]);
      await expect.poll(() => themeNames(studio.page)).toEqual(["Moss", "Moss 2", "Dusk"]);
      await expect.poll(() => wearing(studio.page)).toBe("own-moss-2");
      expect(await wearing(home.page)).toBe("own-moss");
      const studioAccent = await studio.page.evaluate(() =>
        getComputedStyle(document.body).getPropertyValue("--accent").trim(),
      );
      expect(studioAccent).toBe(STUDIO_MOSS.colors.accent);
    });

    await test.step("a style the first mate saves shows on every computer and plays on none", async () => {
      await ask({ action: "ambient-own-style", value: { save: LOFI_STYLE } });
      await expect.poll(() => styleNames(studio.page)).toEqual([LOFI_STYLE.name]);
      expect(await styleNames(home.page)).toEqual([LOFI_STYLE.name]);
      expect((await look(studio.page)).ambientStyle).not.toBe("own-late-shift");
    });

    await test.step("Settings says under Yours that own themes are on every computer", async () => {
      await openAppearance(studio.page);
      const row = settingRow(studio.page, "theme");
      await expect(row).toContainText(m.settingsAppearanceThemeYoursNote());
      await expect(settingRow(studio.page, "ambient-own")).toContainText(
        m.settingsSoundOwnEveryComputer(),
      );
      await regionShot(row, test.info().outputPath("evidence", "studio-theme-joined.png"));
    });

    await test.step("Remove on Studio takes the theme it wears off every computer", async () => {
      await settingRow(studio.page, "theme")
        .getByRole("button", { name: m.settingsAppearanceThemeOwnRemove(), exact: true })
        .click();
      await expect.poll(() => themeNames(home.page)).toEqual(["Moss", "Dusk"]);
      await expect.poll(() => themeNames(studio.page)).toEqual(["Moss", "Dusk"]);
      await expect.poll(() => wearing(studio.page)).toBeNull();
      expect((await look(studio.page)).theme).toBe("dark");
      expect(await wearing(home.page)).toBe("own-moss");
    });

    await test.step("Remove on the first mate's computer takes its theme off Studio too", async () => {
      await openAppearance(home.page);
      await settingRow(home.page, "theme")
        .getByRole("button", { name: m.settingsAppearanceThemeOwnRemove(), exact: true })
        .click();
      await expect.poll(() => themeNames(studio.page)).toEqual(["Dusk"]);
      await expect.poll(() => wearing(home.page)).toBeNull();
      await regionShot(
        settingRow(studio.page, "theme"),
        test.info().outputPath("evidence", "studio-theme-removed.png"),
      );
      await regionShot(
        settingRow(home.page, "theme"),
        test.info().outputPath("evidence", "home-theme-removed.png"),
      );
    });
  } finally {
    for (const app of opened.reverse()) await app.close();
  }
});
