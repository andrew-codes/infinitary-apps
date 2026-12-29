import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { panelAddedLine } from "../../src/core/personal/panelLines";
import { panelConsentTitle } from "../../src/core/plugins/consentWords";
import { runbookAddedLine, runbookConsentTitle } from "../../src/core/runbooks/words";
import * as m from "../../src/shared/i18n/messages.generated";
import { findableListings } from "../helpers/findableListings";
import { scratchDir } from "../helpers/scratchDirs";
import { panelBody } from "./frames";
import { redirectGitClones } from "./homeFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import {
  AUTHOR,
  authorRepository,
  expectListedFiles,
  listing,
  NOTES_GUIDE,
  standInIndex,
} from "./listedItems";
import { recordOpened } from "./openedPages";
import { feedLine } from "./rails";
import { joinByLink } from "./replacedPage";
import { COACH_ID, COACH_SKILLS, COACH_WHEN, QUIZ_TEXT, sharedKinds } from "./sharedKinds";
import { expectNoCard, shownCard } from "./stack";
import { commandSearch, pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

/**
 * Settings, Community's shared runbooks and panels (INF-17153's approved
 * plan, part "community-lists"; docs/personal-panels.md, "In Community"): a
 * listed runbook and a listed panel are found, read and added from there by
 * keys alone, from this window and from one on another computer, and the tab
 * says what it can when the list is slow, empty, out of reach or limited by
 * an organization. A list of thousands opens on the newest, is searched and
 * is read on by pointer and by keys (INF-19239's approved plan, "With
 * thousands shared"; docs/personal-panels.md, "Finding one"). Each item opens
 * on a page of its own, "shown by pointer and keyboard", and goes back to its
 * row (docs/personal-panels.md, "An item's page"). The index and the author's repository are this
 * computer's own (./listedItems.ts).
 */

const NOTES = "Standup notes";
const NOTES_ID = "standup-notes";
const CLOCK = "Tokyo clock";
const CLOCK_ID = "tokyo-clock";
const NOTES_CARD = runbookConsentTitle(NOTES);
const CLOCK_CARD = panelConsentTitle("Tokyo", AUTHOR);

async function shared(kinds = twoAndALostOne()) {
  const { repo, listings } = kinds;
  const index = await standInIndex(listings);
  const homeDir = scratchDir("infinitary-community-home-");
  redirectGitClones(homeDir, [{ origin: repo.address, local: repo.local }]);
  const launch = (env: Record<string, string> = {}) =>
    launchApp({
      withMockProvider: true,
      homeDir,
      env: {
        INFINITARY_LISTINGS_URL: index.url,
        GIT_CONFIG_GLOBAL: join(homeDir, ".gitconfig"),
        GIT_CONFIG_NOSYSTEM: "1",
        ...env,
      },
    });
  return { repo, listings, index, launch };
}

function twoAndALostOne() {
  const repo = authorRepository();
  const v = (commit: string) => ({ version: "1.0.0", commit, listedOn: "2026-12-24" });
  const listings = [
    listing({
      id: NOTES_ID,
      kind: "runbook",
      name: NOTES,
      description: "Gathers what each task did yesterday into one morning note.",
      versions: [v(repo.listed)],
    }),
    listing({ id: CLOCK_ID, kind: "panel", versions: [v(repo.listed)] }),
    listing({
      id: "lost-clock",
      kind: "panel",
      name: "Lost clock",
      versions: [v("0".repeat(40))],
    }),
  ];
  return { repo, listings };
}

const find = (page: Page) => page.locator("[data-community-find]");
const row = (page: Page, id: string) => page.locator(`[data-shared-item="${id}"]`);
const open = (page: Page, id: string) => row(page, id).locator("[data-shared-open]");
/** An item's page, and what its files hold on it. */
const itemPage = (page: Page, id: string) => page.locator(`[data-community-item="${id}"]`);
const inside = (page: Page, mark: string) => page.locator(`[data-inside="${mark}"]`);
const files = (page: Page) =>
  inside(page, "files").getByRole("button", { name: m.communityFileCount({ count: 2 }) });
const add = (page: Page, name: string) =>
  page.getByRole("button", { name: m.communityAddNamed({ name }), exact: true });
const tab = (page: Page, id: "find" | "added" | "mine" | "links") =>
  page.locator(`[data-community-tab="${id}"]`);
const list = (page: Page, kind: "runbooks" | "panels") =>
  page.locator(`[data-setting="community-${kind}"]`);

/** Community from command search, with its field ready to type in. */
async function openCommunity(app: ElectronApplication, page: Page): Promise<void> {
  await runFromSearch(app, page, "settings.community");
  await expect(find(page)).toBeFocused();
}

const kept = (userDataDir: string, id: string) => existsSync(join(userDataDir, "plugins", id));

test("a listed runbook and a listed panel are found, read and added from Community by keys", async () => {
  test.setTimeout(150_000);
  const { repo, index, launch } = await shared();
  const at = await launch();
  const { app, page, userDataDir } = at;
  try {
    const opened = await recordOpened(app);

    await test.step("a runbook's page shows its files as text, its license, its repository and Report", async () => {
      await openCommunity(app, page);
      await expect(row(page, NOTES_ID)).toContainText(
        m.communityBy({ author: AUTHOR, version: "1.0.0" }),
      );
      await find(page).pressSequentially("standup");
      await expect(row(page, CLOCK_ID)).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(open(page, NOTES_ID)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("[data-community-back]")).toBeFocused();
      await expect(files(page)).toBeVisible({ timeout: 30_000 });
      await pressKey(files(page), "Enter");
      const guide = inside(page, "files").getByRole("button", { name: "guide.md", exact: true });
      await expect(guide).toBeVisible({ timeout: 30_000 });
      await pressKey(guide, "Enter");
      const reader = page.locator("[data-runbook-reader]");
      await expect(reader).toContainText(NOTES_GUIDE);
      await page.keyboard.press("Escape");
      await expect(reader).toHaveCount(0);
      await expect(guide).toBeFocused();
      await expect(inside(page, "license")).toHaveText("MIT");
      await pressKey(inside(page, "repository").locator("[data-shared-repository]"), "Enter");
      await pressKey(
        page.getByRole("button", { name: m.communityReportNamed({ name: NOTES }), exact: true }),
        "Enter",
      );
      await expect
        .poll(opened)
        .toEqual([
          `https://github.com/${AUTHOR}/desk/tree/${repo.listed}/${NOTES_ID}`,
          `https://github.com/infinitary-labs/infinitary-apps/issues/new?template=listing-report.yml&listing=${NOTES_ID}&version=1.0.0`,
        ]);
      await page.keyboard.press("Escape");
      await expect(itemPage(page, NOTES_ID)).toHaveCount(0);
      await expect(open(page, NOTES_ID)).toBeFocused();
      await expect(find(page)).toHaveValue("standup");
      expect(kept(userDataDir, NOTES_ID)).toBe(false);
    });

    await test.step("Add asks on the consent card, and keeps nothing until its Add it", async () => {
      await page.keyboard.press("Tab");
      await expect(add(page, NOTES)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(shownCard(page, NOTES_CARD)).toBeVisible({ timeout: 30_000 });
      await pressKey(page.getByRole("button", { name: "Don't add", exact: true }), "Enter");
      await expectNoCard(page, NOTES_CARD);
      expect(kept(userDataDir, NOTES_ID)).toBe(false);

      await openCommunity(app, page);
      await pressKey(add(page, NOTES), "Enter");
      await expect(shownCard(page, NOTES_CARD)).toBeVisible({ timeout: 30_000 });
      await pressKey(page.getByRole("button", { name: "Add it", exact: true }), "Enter");
      await expect(feedLine(page, runbookAddedLine(NOTES, AUTHOR))).toBeVisible({
        timeout: 30_000,
      });
      expectListedFiles(userDataDir, NOTES_ID, repo.local, repo.listed);
    });

    await test.step("a panel's page says what its files reach, and its Add docks it", async () => {
      await openCommunity(app, page);
      await expect(row(page, NOTES_ID)).toContainText(m.communityAdded());
      await expect(add(page, NOTES)).toHaveCount(0);
      await pressKey(open(page, CLOCK_ID), "Enter");
      await expect(inside(page, "reads")).toHaveText("Your tasks", {
        timeout: 30_000,
      });
      expect(kept(userDataDir, CLOCK_ID)).toBe(false);
      await pressKey(add(page, CLOCK), "Enter");
      await expect(shownCard(page, CLOCK_CARD)).toBeVisible({ timeout: 30_000 });
      await pressKey(page.getByRole("button", { name: "Add it", exact: true }), "Enter");
      await expect(feedLine(page, panelAddedLine("Tokyo", AUTHOR))).toBeVisible({
        timeout: 30_000,
      });
      await expect(panelBody(page, CLOCK_ID).locator("body")).toContainText(/\d{2}:\d{2}/);
      expectListedFiles(userDataDir, CLOCK_ID, repo.local, repo.listed);
      await openCommunity(app, page);
      await expect(row(page, CLOCK_ID)).toContainText(m.communityAdded());
    });

    await test.step("Added holds both, with each address a link, and Mine says nothing is made yet", async () => {
      await page.keyboard.press("Shift+Tab");
      await expect(tab(page, "find")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(tab(page, "added")).toBeFocused();
      const was = (await opened()).length;
      for (const id of [NOTES_ID, CLOCK_ID]) {
        const added = page.locator(`[data-setting="community-added-${id}"]`);
        await expect(added.locator("[data-added-from]")).toContainText(
          `github.com/${AUTHOR}/desk/${id}`,
        );
        await pressKey(added.locator("[data-shared-repository]"), "Enter");
      }
      await expect
        .poll(async () => (await opened()).slice(was))
        .toEqual(
          [NOTES_ID, CLOCK_ID].map(
            (id) => `https://github.com/${AUTHOR}/desk/tree/${repo.listed}/${id}`,
          ),
        );
      // What the person added is not what they made.
      await pressKey(tab(page, "added"), "ArrowRight");
      const mine = page.locator('[data-community-panel="mine"]');
      await expect(mine).toContainText(m.communityMineNoRunbooks());
      await expect(mine).toContainText(m.communityMineNoPanels());
      await pressKey(tab(page, "mine"), "Home");
      await expect(tab(page, "find")).toBeFocused();
    });

    await test.step("a listing whose files are gone says so and adds nothing", async () => {
      await pressKey(open(page, "lost-clock"), "Enter");
      await expect(itemPage(page, "lost-clock")).toContainText(m.communityWhyUnfetched(), {
        timeout: 30_000,
      });
      await page.keyboard.press("Escape");
      await pressKey(add(page, "Lost clock"), "Enter");
      await expect(row(page, "lost-clock").getByRole("alert")).toHaveText(
        m.communityWhyUnfetched(),
        { timeout: 30_000 },
      );
      expect(kept(userDataDir, "lost-clock")).toBe(false);
    });
  } finally {
    await at.close();
    await index.close();
  }
});

test("Community says when the list is slow, empty or out of reach, and Runbooks, Panels and command search open it", async () => {
  test.setTimeout(120_000);
  const { listings, index, launch } = await shared();
  index.fail(true);
  const at = await launch();
  const { app, page } = at;
  try {
    // Mine, which reads the same list, says it too.
    const notice = page.locator(
      '[data-community-panel="find"] [data-community-notice="out-of-reach"]',
    );
    await test.step("never read: it says so, and Try again reads it", async () => {
      await openCommunity(app, page);
      await expect(notice).toContainText(m.communityOutOfReachNever());
      index.fail(false);
      index.serve([]);
      const release = index.hold();
      await pressKey(
        notice.getByRole("button", { name: m.communityTryAgain(), exact: true }),
        "Enter",
      );
      await expect(list(page, "runbooks")).toContainText(m.communityReading());
      release();
      await expect(notice).toHaveCount(0);
      await expect(list(page, "runbooks")).toContainText(m.communityNoRunbooks());
      await expect(list(page, "panels")).toContainText(m.communityNoPanels());
    });

    await test.step("each tab's row opens its list, with the links still there when nothing is shared", async () => {
      await runFromSearch(app, page, "settings.runbooks");
      await pressKey(page.locator('[data-setting="runbooks-community"] button'), "Enter");
      await expect(list(page, "runbooks")).toBeInViewport();
      await pressKey(tab(page, "links"), "Enter");
      await expect(page.locator('[data-setting="community-github"]')).toBeVisible();
      index.serve(listings);
      await runFromSearch(app, page, "settings.runbooks");
      await pressKey(page.locator('[data-setting="runbooks-community"] button'), "Enter");
      await expect(open(page, NOTES_ID)).toBeFocused();
      await runFromSearch(app, page, "settings.panels");
      await pressKey(page.locator('[data-setting="panels-community"] button'), "Enter");
      await expect(list(page, "panels").locator("[data-shared-open]").first()).toBeFocused();
    });

    await test.step("command search opens each list by its name", async () => {
      for (const [words, kind] of [
        [m.communityRunbooksPlace(), "runbooks"],
        [m.communityPanelsPlace(), "panels"],
      ] as const) {
        // A list's place shows Find, whichever tab was used last.
        await pressKey(tab(page, "mine"), "Enter");
        await expect(list(page, kind)).toBeHidden();
        await runFromSearch(app, page, "settings.usage");
        const search = commandSearch(page);
        await pressWindowKey(app, "k", ["meta"]);
        await expect(search.field).toBeFocused();
        await search.field.pressSequentially(words);
        await expect(
          search.dialog.locator(`[data-command-setting="community-${kind}"][aria-selected="true"]`),
        ).toBeVisible();
        await page.keyboard.press("Enter");
        await expect(list(page, kind).locator("[data-shared-open]").first()).toBeFocused();
      }
    });

    await test.step("out of reach after a reading: its rows stay, with how old they are", async () => {
      index.fail(true);
      await runFromSearch(app, page, "settings.usage");
      await openCommunity(app, page);
      // Its age is the clock's, so the words before it are what is read.
      const [words = ""] = m.communityOutOfReach({ ago: "|" }).split("|");
      await expect(notice).toContainText(words);
      await expect(row(page, NOTES_ID)).toBeVisible();
    });
  } finally {
    await at.close();
    await index.close();
  }
});

test("Find opens a list of thousands on the newest, searches it and reads on, by pointer and by keys", async () => {
  test.setTimeout(120_000);
  const listings = findableListings(3000);
  const newest = (kind: "runbook" | "panel") =>
    listings
      .filter((one) => one.kind === kind)
      .map(({ id, versions }) => ({ id, day: versions[0]?.listedOn ?? "" }))
      .sort((a, b) => b.day.localeCompare(a.day) || (a.id < b.id ? -1 : 1))
      .map(({ id }) => id);
  const index = await standInIndex(listings);
  const at = await launchApp({ env: { INFINITARY_LISTINGS_URL: index.url } });
  const { app, page } = at;
  const drawn = () =>
    page
      .locator("[data-shared-item]")
      .evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.sharedItem));
  const kind = (value: "all" | "runbook" | "panel") =>
    page.locator(`[data-community-lists] input[value="${value}"]`);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await test.step("it opens on the six newest of each kind", async () => {
      await openCommunity(app, page);
      await expect
        .poll(drawn)
        .toEqual([...newest("runbook").slice(0, 6), ...newest("panel").slice(0, 6)]);
      await expect(list(page, "runbooks")).toContainText(m.communityNewestRunbooks());
      await expect(list(page, "panels")).toContainText(m.communityNewestPanels());
    });

    await test.step("by keys, Show all opens one kind and Show more continues it", async () => {
      await pressKey(button(m.communityShowAllRunbooks({ count: 2000 })), "Enter");
      await expect(kind("runbook")).toBeFocused();
      await expect.poll(drawn).toEqual(newest("runbook").slice(0, 20));
      await expect(list(page, "runbooks")).toContainText(
        m.communityRunbooksNewest({ count: 2000 }),
      );
      await pressKey(button(m.communityShowMoreCount({ count: 20 })), "Enter");
      await expect.poll(drawn).toEqual(newest("runbook").slice(0, 40));
      await expect(open(page, newest("runbook")[20] ?? "")).toBeFocused();
      await pressKey(kind("runbook"), "ArrowRight");
      await expect(kind("panel")).toBeChecked();
      await expect.poll(drawn).toEqual(newest("panel").slice(0, 20));
    });

    await test.step("typing finds the items named so first, in the kind chosen", async () => {
      await find(page).pressSequentially("weekly clock");
      const named = listings.filter(
        (one) => one.kind === "panel" && /weekly/i.test(one.name) && /clock/i.test(one.name),
      );
      expect(named.length).toBeGreaterThan(0);
      await expect
        .poll(async () => (await drawn()).slice(0, named.length).sort())
        .toEqual(named.map(({ id }) => id).sort());
      await page.keyboard.press("Escape");
      await expect.poll(drawn).toEqual(newest("panel").slice(0, 20));
    });

    await test.step("by pointer, All goes back to the newest of both", async () => {
      await page
        .locator("[data-community-lists] label", { hasText: m.communityAllKinds() })
        .click();
      await button(m.communityShowAllPanels({ count: 1000 })).click();
      await expect.poll(drawn).toEqual(newest("panel").slice(0, 20));
      await button(m.communityShowMoreCount({ count: 20 })).click();
      await expect.poll(drawn).toEqual(newest("panel").slice(0, 40));
    });

    await test.step("a landing on a list shows it as Find opens", async () => {
      await find(page).fill("clock");
      await runFromSearch(app, page, "settings.runbooks");
      await pressKey(page.locator('[data-setting="runbooks-community"] button'), "Enter");
      await expect(open(page, newest("runbook")[0] ?? "")).toBeFocused();
      await expect(find(page)).toHaveValue("");
      await expect(kind("all")).toBeChecked();
    });
  } finally {
    await at.close();
    await index.close();
  }
});

test("each kind of item opens on a page that says what its files hold, by pointer and by keys", async () => {
  test.setTimeout(180_000);
  const { repo, listings } = sharedKinds();
  const { index, launch } = await shared({ repo, listings });
  const at = await launch();
  const { app, page } = at;
  const ready = (state: "runbook" | "panel" | "refused") =>
    expect(page.locator(`[data-shared-details="${state}"]`)).toBeVisible({ timeout: 30_000 });
  try {
    await test.step("by pointer, a runbook with everything says each part of it, and a skill opens its text", async () => {
      await openCommunity(app, page);
      await open(page, COACH_ID).click();
      await ready("runbook");
      await expect(inside(page, "guide")).toHaveText(COACH_WHEN);
      await expect(inside(page, "crew")).toContainText("lessons/*.md");
      const skills = inside(page, "skills").getByRole("button");
      await expect(skills).toHaveText(COACH_SKILLS.map(({ name, line }) => `${name} ${line}`));
      await expect(inside(page, "parts").getByRole("button")).toHaveAccessibleName(
        "parts/score-table.html",
      );
      await expect(inside(page, "panels")).toHaveText("Study streak");
      await expect(inside(page, "turns-off")).toHaveText("Lessons");
      await expect(inside(page, "versions")).toContainText(/0\.4\.1.*0\.3\.0/s);
      await skills.filter({ hasText: "quiz" }).click();
      await expect(page.locator("[data-runbook-reader]")).toContainText(QUIZ_TEXT);
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-runbook-reader]")).toHaveCount(0);
    });

    await test.step("more by the same person opens in its place, and Back goes to the first row", async () => {
      await page.locator('[data-shared-more-item="standup-notes"]').click();
      await expect(itemPage(page, NOTES_ID)).toBeVisible();
      await ready("runbook");
      await expect(page.locator("[data-inside-runs]")).toHaveText(m.cardConsentGuidanceOnly());
      await expect(inside(page, "skills")).toHaveCount(0);
      await page.locator("[data-community-back]").click();
      await expect(open(page, COACH_ID)).toBeFocused();
    });

    await test.step("by keys, a panel and an item whose files are gone open, and Escape goes back to each row", async () => {
      await pressKey(open(page, CLOCK_ID), "Enter");
      await ready("panel");
      await expect(inside(page, "reads")).toHaveText("Your tasks");
      await page.keyboard.press("Escape");
      await expect(open(page, CLOCK_ID)).toBeFocused();
      await pressKey(open(page, "lost-clock"), "Enter");
      await ready("refused");
      await page.keyboard.press("Escape");
      await expect(open(page, "lost-clock")).toBeFocused();
    });

    await test.step("one taken back after it was added opens from Added, and says so", async () => {
      await pressKey(add(page, NOTES), "Enter");
      await expect(shownCard(page, NOTES_CARD)).toBeVisible({ timeout: 30_000 });
      await pressKey(page.getByRole("button", { name: "Add it", exact: true }), "Enter");
      await expect(feedLine(page, runbookAddedLine(NOTES, AUTHOR))).toBeVisible({
        timeout: 30_000,
      });
      index.serve(
        listings.map((one) =>
          one.id === NOTES_ID ? { ...one, withdrawn: { reason: "author" as const } } : one,
        ),
      );
      await openCommunity(app, page);
      await pressKey(tab(page, "added"), "Enter");
      const added = page.locator(`[data-setting="community-added-${NOTES_ID}"]`);
      await expect(added.locator('[data-added-state="author"]')).toBeVisible({ timeout: 30_000 });
      const title = added.getByRole("button", { name: NOTES, exact: true });
      await pressKey(title, "Enter");
      await ready("refused");
      await expect(add(page, NOTES)).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(title).toBeFocused();
    });
  } finally {
    await at.close();
    await index.close();
  }
});

test("what the organization does not allow reads Blocked by your organization, with no Add", async () => {
  const { index, launch } = await shared();
  const policyDir = scratchDir("infinitary-community-policy-");
  writeFileSync(
    join(policyDir, "managed-policy.json"),
    JSON.stringify({ allowedInstallSources: ["git:github.com/sam-r"] }),
  );
  const at = await launch({ INFINITARY_MANAGED_POLICY_DIR: policyDir });
  try {
    await openCommunity(at.app, at.page);
    await expect(row(at.page, CLOCK_ID)).toContainText(m.settingsPolicyBlocked());
    await expect(add(at.page, CLOCK)).toHaveCount(0);
    await pressKey(open(at.page, CLOCK_ID), "Enter");
    await expect(itemPage(at.page, CLOCK_ID).locator("[data-shared-details]")).toHaveText(
      m.settingsPolicyBlocked(),
    );
    await expect(inside(at.page, "reads")).toHaveCount(0);
  } finally {
    await at.close();
    await index.close();
  }
});

test("a window on another computer reads and adds what the first mate's computer lists", async () => {
  test.setTimeout(150_000);
  const { repo, index, launch } = await shared();
  const home = await launch({
    INFINITARY_DEVICE_NAME: "Mac mini",
    INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
  });
  let air: LaunchedApp | undefined;
  try {
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    // Its own list address answers nothing, so what it shows is the home's.
    air = await launchApp({ env: { INFINITARY_DEVICE_NAME: "MacBook Air" } });
    const { app, page } = air;
    await joinByLink(page, invite.link);
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await openCommunity(app, page);
    await pressKey(open(page, NOTES_ID), "Enter");
    await expect(files(page)).toBeVisible({ timeout: 30_000 });
    await pressKey(files(page), "Enter");
    const guide = inside(page, "files").getByRole("button", { name: "guide.md", exact: true });
    await expect(guide).toBeVisible({ timeout: 30_000 });
    await pressKey(guide, "Enter");
    await expect(page.locator("[data-runbook-reader]")).toContainText(NOTES_GUIDE);
    await page.keyboard.press("Escape");
    await expect(guide).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(open(page, NOTES_ID)).toBeFocused();
    await pressKey(add(page, CLOCK), "Enter");
    await expect(shownCard(page, CLOCK_CARD)).toBeVisible({ timeout: 30_000 });
    await pressKey(page.getByRole("button", { name: "Add it", exact: true }), "Enter");
    await expect(panelBody(page, CLOCK_ID).locator("body")).toContainText(/\d{2}:\d{2}/, {
      timeout: 30_000,
    });
    expectListedFiles(home.userDataDir, CLOCK_ID, repo.local, repo.listed);
    expect(kept(air.userDataDir, CLOCK_ID)).toBe(false);
  } finally {
    await air?.close();
    await home.close();
    await index.close();
  }
});
