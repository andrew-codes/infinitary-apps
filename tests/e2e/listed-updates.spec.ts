import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  panelAddedLine,
  panelRemovedLine,
  panelUpdatedLine,
} from "../../src/core/personal/panelLines";
import { panelConsentTitle } from "../../src/core/plugins/consentWords";
import {
  runbookAddedLine,
  runbookConsentTitle,
  runbookRemovedLine,
} from "../../src/core/runbooks/words";
import * as m from "../../src/shared/i18n/messages.generated";
import type { Listing } from "../../src/shared/listings";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { cardBody, panelBody, panelElement } from "./frames";
import { redirectGitClones } from "./homeFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { AUTHOR, authorRepository, listing, standInIndex } from "./listedItems";
import { regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { servedInstructions } from "./providerRequest";
import { feedLine } from "./rails";
import { joinByLink } from "./replacedPage";
import { ADD_LISTED_MARKER, listedAdds } from "./scenarios/listedAdds";
import { settingRow } from "./settings";
import { expectNoCard, showCard, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * A listed panel and runbook after they are added (INF-17153's approved plan,
 * part "updates-and-withdrawals"): a newer listed version is one Activity
 * line and Update on the row, never a card by itself; the runbook's card
 * shows each changed file before and after, and the panel's shows only when
 * its reach changes; Remove takes an added one off; a listing withdrawn as
 * harmful stops the copy until its owner turns it back on, across a restart;
 * and all of it works from a window on another computer. The index and the
 * author's GitHub repository are this computer's own (./listedItems.ts).
 */

const PANEL_ID = "tokyo-clock";
const NOTES_ID = "standup-notes";
const CLOCK = "Tokyo";
const NOTES = "Standup notes";
const NEW_GUIDANCE = "Name each blocker first.";
/** How the first mate is told of a runbook it may read: a card may name one while its guidance reaches nobody. */
const GUIDANCE = `${NOTES_ID} (${NOTES})`;
const EXTRA = "Ask before a note leaves this computer.";

const version = (name: string, commit: string) => ({
  version: name,
  commit,
  listedOn: "2026-12-24",
});

async function desk() {
  const repo = authorRepository();
  const change = (path: string, edit: (text: string) => string) => {
    const file = join(repo.local, path);
    writeFileSync(file, edit(existsSync(file) ? readFileSync(file, "utf8") : ""));
  };
  const manifest = (path: string, words: Record<string, unknown>) =>
    change(path, (text) => JSON.stringify({ ...JSON.parse(text), ...words }));

  manifest(`${PANEL_ID}/manifest.json`, { version: "1.1.0" });
  manifest(`${NOTES_ID}/runbook.json`, { version: "1.1.0" });
  change(`${NOTES_ID}/guide.md`, (text) => `${text}${NEW_GUIDANCE}\n`);
  change(`${NOTES_ID}/tone.md`, () => `${EXTRA}\n`);
  const second = repo.commit("Name blockers first");
  manifest(`${PANEL_ID}/manifest.json`, {
    version: "1.2.0",
    reads: ["tasks.board", "feed.recent"],
  });
  const third = repo.commit("Show the newest activity beside the clock");

  const clock = (...versions: Listing["versions"]) =>
    listing({ id: PANEL_ID, kind: "panel", versions });
  const notes = (...versions: Listing["versions"]) =>
    listing({
      id: NOTES_ID,
      kind: "runbook",
      name: NOTES,
      description: "Gathers what each task did yesterday into one morning note.",
      versions,
    });
  const lists = {
    first: [clock(version("1.0.0", repo.listed)), notes(version("1.0.0", repo.listed))],
    second: [
      clock(version("1.0.0", repo.listed), version("1.1.0", second)),
      notes(version("1.0.0", repo.listed), version("1.1.0", second)),
    ],
    third: [
      clock(version("1.0.0", repo.listed), version("1.1.0", second), version("1.2.0", third)),
      notes(version("1.0.0", repo.listed), version("1.1.0", second)),
    ],
  };
  const withdrawn = (reason: "harmful" | "author" | "gone") =>
    lists.third.map((one) => ({ ...one, withdrawn: { reason } }));
  const index = await standInIndex(lists.first);
  const homeDir = scratchDir("infinitary-updates-home-");
  redirectGitClones(homeDir, [{ origin: repo.address, local: repo.local }]);
  const launch = (over: { env?: Record<string, string>; userDataDir?: string } = {}) =>
    launchApp({
      withMockProvider: true,
      scenarios: [listedAdds],
      homeDir,
      ...(over.userDataDir ? { userDataDir: over.userDataDir } : {}),
      env: {
        INFINITARY_LISTINGS_URL: index.url,
        GIT_CONFIG_GLOBAL: join(homeDir, ".gitconfig"),
        GIT_CONFIG_NOSYSTEM: "1",
        ...over.env,
      },
    });
  return { index, lists, withdrawn, launch };
}

/** The first mate's computer reads the list again, as an open Community tab asks it to. */
const readList = (page: Page) => page.evaluate(() => window.infinitary.listings.get(true));

/** Asks the first mate for a listed item, which adds it or, once added, updates it. */
async function askFor(page: Page, id: string) {
  await promptInput(page).fill(ADD_LISTED_MARKER + id);
  await promptInput(page).press("Enter");
}

async function add(page: Page, id: string, title: string, line: string) {
  await askFor(page, id);
  await showCard(page, title);
  await waitForFirstmateIdle(page);
  await pressKey(page.getByRole("button", { name: "Add it", exact: true }), "Enter");
  await expect(feedLine(page, line)).toBeVisible({ timeout: 30_000 });
}

async function addBoth(page: Page) {
  await add(page, PANEL_ID, panelConsentTitle(CLOCK, AUTHOR), panelAddedLine(CLOCK, AUTHOR));
  await add(page, NOTES_ID, runbookConsentTitle(NOTES), runbookAddedLine(NOTES, AUTHOR));
}

async function openSection(page: Page, section: string) {
  await page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }).click();
  await page.getByRole("tab", { name: section, exact: true }).click();
}

async function closeSettings(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-screen-label="Settings"]')).toHaveCount(0);
}

const clockRow = (page: Page) => settingRow(page, `added-panel-${PANEL_ID}`);
const notesRow = (page: Page) => settingRow(page, `runbook-${NOTES_ID}`);
const keptVersion = (userDataDir: string, id: string, file: string) =>
  JSON.parse(readFileSync(join(userDataDir, "plugins", id, file), "utf8")).version;

/**
 * Waits for an update to put `version` in place. The app moves the old folder
 * away before it moves the new one in (`PluginInstaller.commit`), so a read
 * between the two finds no file, and `expect.poll` stops at a read that throws.
 * Only that missing file is waited out; any other failed read throws.
 */
const untilKept = (userDataDir: string, id: string, file: string, version: string) =>
  expect
    .poll(
      () => {
        try {
          return keptVersion(userDataDir, id, file);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return "no file";
          throw error;
        }
      },
      { timeout: 30_000 },
    )
    .toBe(version);

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture argument before testInfo.
test("an added panel and runbook are marked, updated on a click and removed", async ({}, testInfo) => {
  test.setTimeout(240_000);
  const { index, lists, withdrawn, launch } = await desk();
  const at = await launch();
  const { page, userDataDir } = at;
  try {
    await addBoth(page);

    await test.step("a newer version is one Activity line and Update on each row, and nothing else", async () => {
      index.serve(lists.second);
      await readList(page);
      await readList(page);
      for (const title of [CLOCK, NOTES])
        await expect(
          feedLine(page, m.feedAddedUpdateListed({ title, version: "1.1.0" })),
        ).toHaveCount(1);
      await expect(page.locator("[data-card-layer] [data-stage-entry]")).toHaveCount(0);
      await openSection(page, m.panelSettingsRunbooks());
      await expect(notesRow(page).locator("[data-added-from]")).toContainText(
        m.settingsAddedFrom({
          author: AUTHOR,
          source: `https://github.com/${AUTHOR}/desk/${NOTES_ID}`,
          version: "1.0.0",
        }),
      );
      await expect(notesRow(page).locator("[data-added-state]")).toHaveText(
        m.settingsAddedUpdateListed({ version: "1.1.0" }),
      );
      await regionShot(notesRow(page), testInfo.outputPath("runbook-update-mark.png"));
      expect(keptVersion(userDataDir, NOTES_ID, "runbook.json")).toBe("1.0.0");
      expect(keptVersion(userDataDir, PANEL_ID, "manifest.json")).toBe("1.0.0");
    });

    await test.step("a runbook's Update shows every changed file before and after, and Keep the old one changes nothing", async () => {
      await pressKey(
        notesRow(page).getByRole("button", {
          name: m.settingsAddedUpdateNamed({ name: NOTES, version: "1.1.0" }),
        }),
        "Enter",
      );
      const title = m.cardUpdateTitle({ name: NOTES });
      await expect(shownCard(page, title)).toBeVisible({ timeout: 30_000 });
      const body = cardBody(page, title);
      await expect(body.locator("[data-inf-changed-file]")).toHaveCount(3);
      const guide = body.locator('[data-inf-changed-file="guide.md"]');
      await expect(guide.locator("[data-inf-before]")).not.toContainText(NEW_GUIDANCE);
      await expect(guide.locator("[data-inf-after]")).toContainText(NEW_GUIDANCE);
      await expect(body.locator('[data-inf-changed-file="tone.md"]')).toContainText(EXTRA);
      await regionShot(shownCard(page, title), testInfo.outputPath("runbook-update-card.png"));
      await pressKey(page.getByRole("button", { name: m.cardUpdateKeep(), exact: true }), "Enter");
      await expectNoCard(page, title);
      expect(keptVersion(userDataDir, NOTES_ID, "runbook.json")).toBe("1.0.0");
      expect(existsSync(join(userDataDir, "plugins", NOTES_ID, "tone.md"))).toBe(false);
      await openSection(page, m.panelSettingsRunbooks());
      await expect(notesRow(page).locator("[data-added-state]")).toHaveText(
        m.settingsAddedUpdateListed({ version: "1.1.0" }),
      );
      await closeSettings(page);
    });

    await test.step("asking the first mate raises the same card, and Update it takes it", async () => {
      await askFor(page, NOTES_ID);
      const title = m.cardUpdateTitle({ name: NOTES });
      await showCard(page, title);
      await waitForFirstmateIdle(page);
      await expect(cardBody(page, title).locator("[data-inf-changed-file]")).toHaveCount(3);
      expect(keptVersion(userDataDir, NOTES_ID, "runbook.json")).toBe("1.0.0");
      await pressKey(page.getByRole("button", { name: m.cardUpdateIt(), exact: true }), "Enter");
      await expect(
        feedLine(page, m.feedRunbookUpdated({ title: NOTES, author: AUTHOR, version: "1.1.0" })),
      ).toBeVisible({
        timeout: 30_000,
      });
      expect(readFileSync(join(userDataDir, "plugins", NOTES_ID, "guide.md"), "utf8")).toContain(
        NEW_GUIDANCE,
      );
    });

    await test.step("a panel's Update goes straight in while it reaches the same", async () => {
      await openSection(page, m.panelSettingsPanels());
      await expect(clockRow(page).locator("[data-added-from]")).toContainText("version 1.0.0");
      await clockRow(page).scrollIntoViewIfNeeded();
      await regionShot(
        page.locator("[data-panels-added]"),
        testInfo.outputPath("panel-update-mark.png"),
      );
      await pressKey(clockRow(page).locator("[data-added-update]"), "Enter");
      await expect(clockRow(page).locator("[data-added-from]")).toContainText("version 1.1.0", {
        timeout: 30_000,
      });
      await expect(clockRow(page).locator("[data-added-update]")).toHaveCount(0);
      expect(keptVersion(userDataDir, PANEL_ID, "manifest.json")).toBe("1.1.0");
      await closeSettings(page);
      await expect(feedLine(page, panelUpdatedLine(CLOCK, AUTHOR, "1.1.0"))).toBeVisible();
      await expect(page.locator("[data-card-layer] [data-stage-entry]")).toHaveCount(0);
    });

    await test.step("a panel's Update that reaches more asks on a card naming it", async () => {
      index.serve(lists.third);
      await readList(page);
      await openSection(page, m.panelSettingsPanels());
      await pressKey(clockRow(page).locator("[data-added-update]"), "Enter");
      const title = panelConsentTitle(CLOCK, AUTHOR, true);
      await expect(shownCard(page, title)).toBeVisible({ timeout: 30_000 });
      await expect(cardBody(page, title).locator("dl").first()).toContainText(
        m.panelReadsActivity(),
      );
      expect(keptVersion(userDataDir, PANEL_ID, "manifest.json")).toBe("1.1.0");
      await pressKey(page.getByRole("button", { name: "Update it", exact: true }), "Enter");
      await untilKept(userDataDir, PANEL_ID, "manifest.json", "1.2.0");
    });

    await test.step("a listing its author took back, or one gone, is a quiet line and nothing more", async () => {
      for (const [reason, line] of [
        ["author", m.settingsAddedWithdrawnAuthor()],
        ["gone", m.settingsAddedWithdrawnGone()],
      ] as const) {
        index.serve(withdrawn(reason));
        await readList(page);
        await openSection(page, m.panelSettingsPanels());
        await expect(clockRow(page).locator("[data-added-state]")).toHaveText(line);
        await regionShot(clockRow(page), testInfo.outputPath(`panel-withdrawn-${reason}.png`));
        await page.getByRole("tab", { name: m.panelSettingsRunbooks(), exact: true }).click();
        await expect(notesRow(page).locator("[data-added-state]")).toHaveText(line);
        await expect(notesRow(page).getByRole("switch")).toBeChecked();
        await closeSettings(page);
      }
      await expect(page.locator("[data-card-layer] [data-stage-entry]")).toHaveCount(0);
      await expect(panelBody(page, PANEL_ID).locator("body")).toContainText(/\d{2}:\d{2}/);
    });

    await test.step("Remove asks once in the row, then takes the panel and the runbook off", async () => {
      await openSection(page, m.panelSettingsPanels());
      const remove = clockRow(page).locator("[data-added-remove]");
      await pressKey(remove, "Enter");
      await expect(clockRow(page).locator("[data-runbook-remove-confirm]")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(remove).toBeFocused();
      await pressKey(remove, "Enter");
      await page.keyboard.press("Enter");
      await expect(page.locator("[data-panels-added]")).toHaveCount(0);
      expect(existsSync(join(userDataDir, "plugins", PANEL_ID))).toBe(false);
      await page.getByRole("tab", { name: m.panelSettingsRunbooks(), exact: true }).click();
      await pressKey(notesRow(page).locator("[data-runbook-remove]"), "Enter");
      await expect(notesRow(page).locator("[data-runbook-remove-confirm]")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(notesRow(page)).toHaveCount(0);
      expect(existsSync(join(userDataDir, "plugins", NOTES_ID))).toBe(false);
      await closeSettings(page);
      await expect(feedLine(page, panelRemovedLine(CLOCK, AUTHOR))).toBeVisible();
      await expect(feedLine(page, runbookRemovedLine(NOTES, AUTHOR))).toBeVisible();
      await expect(panelElement(page, PANEL_ID)).toHaveCount(0);
    });
  } finally {
    await at.close();
    await index.close();
  }
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture argument before testInfo.
test("a listing withdrawn as harmful stops the copy until its owner turns it back on", async ({}, testInfo) => {
  test.setTimeout(240_000);
  const { index, withdrawn, launch } = await desk();
  let at = await launch();
  const { userDataDir } = at;
  const clockCard = m.cardWithdrawnTitle({ title: CLOCK });
  const notesCard = m.cardWithdrawnTitle({ title: NOTES });
  const served = (from: number) =>
    (at.mockProvider?.requestBodies() ?? [])
      .slice(from)
      .map(servedInstructions)
      .filter((text) => text.length > 0);
  /** What the first mate is told on its next message. */
  const nextInstructions = async (words: string) => {
    const from = at.mockProvider?.requestBodies().length ?? 0;
    await promptInput(at.page).fill(words);
    await promptInput(at.page).press("Enter");
    await expect.poll(() => served(from).length).toBeGreaterThan(0);
    await waitForFirstmateIdle(at.page);
    return served(from).join("\n");
  };
  try {
    await addBoth(at.page);
    expect(await nextInstructions("good morning")).toContain(GUIDANCE);

    await test.step("the read that learns it stops both, with one card each", async () => {
      index.serve(withdrawn("harmful"));
      await readList(at.page);
      await expect(panelElement(at.page, PANEL_ID)).toHaveCount(0);
      await showCard(at.page, clockCard);
      await expect(cardBody(at.page, clockCard).locator("body")).toContainText(
        m.cardWithdrawnPanel({ title: CLOCK, author: AUTHOR }),
      );
      await regionShot(
        shownCard(at.page, clockCard),
        testInfo.outputPath("panel-withdrawn-card.png"),
      );
      await showCard(at.page, notesCard);
      expect(await nextInstructions("thanks")).not.toContain(GUIDANCE);
      expect(existsSync(join(userDataDir, "plugins", PANEL_ID))).toBe(true);
    });

    await test.step("a restart with no network keeps both stopped, and raises no second card", async () => {
      await at.close();
      await index.close();
      at = await launch({ userDataDir });
      await openSection(at.page, m.panelSettingsPanels());
      await expect(clockRow(at.page).locator("[data-added-state]")).toHaveText(
        m.settingsAddedStopped(),
      );
      await regionShot(clockRow(at.page), testInfo.outputPath("panel-stopped-row.png"));
      await at.page.getByRole("tab", { name: m.panelSettingsRunbooks(), exact: true }).click();
      await expect(notesRow(at.page).locator("[data-added-state]")).toHaveText(
        m.settingsAddedStopped(),
      );
      await expect(notesRow(at.page).getByRole("switch")).toHaveCount(0);
      await closeSettings(at.page);
      await expect(panelElement(at.page, PANEL_ID)).toHaveCount(0);
      const cards = await at.page.evaluate(() => window.infinitary.cards.list());
      expect(cards.filter((card) => card.title === clockCard)).toHaveLength(1);
    });

    await test.step("Turn back on serves the copy again, on the card and in Settings", async () => {
      await showCard(at.page, clockCard);
      await pressKey(
        at.page.getByRole("button", { name: m.settingsAddedTurnOn(), exact: true }),
        "Enter",
      );
      await expect(panelBody(at.page, PANEL_ID).locator("body")).toContainText(/\d{2}:\d{2}/, {
        timeout: 30_000,
      });
      await expectNoCard(at.page, clockCard);
      await openSection(at.page, m.panelSettingsRunbooks());
      await pressKey(notesRow(at.page).locator("[data-added-turn-on]"), "Enter");
      await expect(notesRow(at.page).getByRole("switch")).toBeChecked();
      await expect(notesRow(at.page).locator("[data-added-state]")).toHaveText(
        m.settingsAddedWithdrawnHarmful(),
      );
      await closeSettings(at.page);
      await expectNoCard(at.page, notesCard);
      expect(await nextInstructions("good evening")).toContain(GUIDANCE);
    });
  } finally {
    await at.close();
    await index.close().catch(() => undefined);
  }
});

test("a window on another computer updates, turns back on and removes at the first mate's computer", async () => {
  test.setTimeout(240_000);
  const { index, lists, withdrawn, launch } = await desk();
  const home = await launch({
    env: { INFINITARY_DEVICE_NAME: "Mac mini", INFINITARY_JOINS_FROM_ANOTHER_MAC: "1" },
  });
  let air: LaunchedApp | undefined;
  try {
    await addBoth(home.page);
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    air = await launchApp({ env: { INFINITARY_DEVICE_NAME: "MacBook Air" } });
    const { page } = air;
    await joinByLink(page, invite.link);
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    index.serve(lists.second);
    await readList(page);

    await openSection(page, m.panelSettingsRunbooks());
    await pressKey(notesRow(page).locator("[data-added-update]"), "Enter");
    const update = m.cardUpdateTitle({ name: NOTES });
    await showCard(page, update);
    await pressKey(page.getByRole("button", { name: m.cardUpdateIt(), exact: true }), "Enter");
    await untilKept(home.userDataDir, NOTES_ID, "runbook.json", "1.1.0");

    index.serve(withdrawn("harmful"));
    await readList(page);
    await expect(panelElement(page, PANEL_ID)).toHaveCount(0);
    await openSection(page, m.panelSettingsPanels());
    await pressKey(clockRow(page).locator("[data-added-turn-on]"), "Enter");
    await expect(clockRow(page).locator("[data-added-state]")).toHaveText(
      m.settingsAddedWithdrawnHarmful(),
    );
    await closeSettings(page);
    await expect(panelElement(page, PANEL_ID)).toHaveCount(1);

    await showCard(page, m.cardWithdrawnTitle({ title: NOTES }));
    await pressKey(
      page.getByRole("button", { name: m.cardWithdrawnRemove(), exact: true }),
      "Enter",
    );
    await expect
      .poll(() => existsSync(join(home.userDataDir, "plugins", NOTES_ID)), { timeout: 30_000 })
      .toBe(false);
  } finally {
    await air?.close();
    await home.close();
    await index.close();
  }
});
