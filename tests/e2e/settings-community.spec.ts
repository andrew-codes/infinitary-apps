import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { type GitHubStub, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { recordOpened } from "./openedPages";
import { joinByLink } from "./replacedPage";
import { readSavedData } from "./savedData";
import { runFromSearch } from "./windowKeys";

/**
 * Settings → Community (INF-17153's approved plan; docs/release-notes.md
 * "The star ask"): GitHub, Discord and X on their own tab, each opening its page in the
 * browser, and the star's two states. The addresses are typed here, the one
 * place that checks where each button takes the person.
 */
const STAR_READ = "GET /user/starred/infinitary-labs/infinitary-apps";
const PAGES = [
  ["community-github", "https://github.com/infinitary-labs/infinitary-apps"],
  ["community-discord", "https://discord.gg/Wsy2NpnZDu"],
  ["community-x", "https://x.com/getinfinitary"],
] as const;

/** The captain's reply on INF-17177's merge card: every button reads Open, starred or not. */
async function expectOpenButtons(page: Page): Promise<void> {
  for (const [id] of PAGES) await expect(row(page, id).getByRole("button")).toHaveText("Open");
}

const row = (page: Page, id: string) => page.locator(`[data-setting="${id}"]`);
const tab = (page: Page, id: string) => page.locator(`[data-community-tab="${id}"]`);

/** The links' tab by keys: command search opens Find, and Shift+Tab from its field is the tab strip. */
async function openLinks(app: ElectronApplication, page: Page): Promise<void> {
  await runFromSearch(app, page, "settings.community");
  await expect(page.locator("[data-community-find]")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(tab(page, "find")).toBeFocused();
  await page.keyboard.press("End");
  await expect(tab(page, "links")).toBeFocused();
}

const starReads = (github: GitHubStub) =>
  github.signedRequests().filter((entry) => entry.request === STAR_READ).length;

/** When the first visit to the project's page was kept in an app's record, or null before one. */
function visitedAt(userDataDir: string): number | null {
  return readSavedData(
    userDataDir,
    (db) => new SettingsStore(db).getReleaseTracking().starAsk?.openedAt ?? null,
  );
}

/** The app on this computer, signed in to a stand-in GitHub where the person starred `starred`. */
async function signedInApp(starred: readonly string[], env: Record<string, string> = {}) {
  const github = await startGitHubStub();
  try {
    github.setStarred(starred);
    const userDataDir = scratchDir("infinitary-community-");
    seedGitHubSignIn(userDataDir);
    const launched = await launchApp({
      withMockProvider: true,
      userDataDir,
      env: { ...github.env, ...env },
    });
    return { github, launched, userDataDir };
  } catch (error) {
    await github.close();
    throw error;
  }
}

test("Community opens from command search, and each row opens its page by keyboard", async () => {
  const { github, launched } = await signedInApp([]);
  try {
    const { app, page } = launched;
    const opened = await recordOpened(app);
    await openLinks(app, page);
    const star = row(page, "community-github");
    await expect(star).toContainText(m.settingsCommunityGitHubAsk());
    await expect(star).toBeVisible();
    await expectOpenButtons(page);
    await expect(
      star.getByRole("button", { name: m.settingsCommunityGitHubOpen(), exact: true }),
    ).toBeVisible();
    for (const [index, [id]] of PAGES.entries()) {
      await page.keyboard.press("Tab");
      await expect(row(page, id).getByRole("button")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await opened()).length).toBe(index + 1);
    }
    expect(await opened()).toEqual(PAGES.map(([, url]) => url));
    // Opening the page stars nothing: GitHub was only ever asked, and once.
    await expect.poll(() => starReads(github)).toBe(1);
    expect(
      github.signedRequests().filter((entry) => /^(PUT|POST) .*starred/.test(entry.request)),
    ).toEqual([]);
    await expect(star).toContainText(m.settingsCommunityGitHubAsk());
  } finally {
    await launched.close();
    await github.close();
  }
});

test("Community says the person starred the project, there and from a window controlling that computer", async () => {
  test.setTimeout(120_000);
  const {
    github,
    launched: pro,
    userDataDir,
  } = await signedInApp(["infinitary-labs/infinitary-apps"], {
    INFINITARY_DEVICE_NAME: "MacBook Pro",
    INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
  });
  let air: LaunchedApp | undefined;
  try {
    await openLinks(pro.app, pro.page);
    const starred = async (page: Page) => {
      const star = row(page, "community-github");
      await expect(star).toContainText(m.settingsCommunityGitHubStarred());
      await expectOpenButtons(page);
    };
    await starred(pro.page);

    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchApp({ env: { INFINITARY_DEVICE_NAME: "MacBook Air" } });
    const { app, page } = air;
    await joinByLink(page, invite.link);
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    const opened = await recordOpened(app);
    await openLinks(app, page);
    await starred(page);
    for (const [id] of PAGES) await row(page, id).getByRole("button").click();
    await expect.poll(opened).toEqual(PAGES.map(([, url]) => url));
    // The visit is kept where the first mate lives, though only this window opened the page.
    await expect.poll(() => visitedAt(userDataDir)).toEqual(expect.any(Number));
  } finally {
    await air?.close();
    await pro.close();
    await github.close();
  }
});
