import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { panelAddedLine, panelRemovedLine } from "../../src/core/personal/panelLines";
import { panelConsentTitle } from "../../src/core/plugins/consentWords";
import { YOUR_PANELS_WORDS } from "../../src/renderer/src/settings/generalWords";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { cardBody, frameIn, panelBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";

import { rowMenu } from "./panelRowMenu";
import { seedClockPanels } from "./personalFixtures";
import { regionShot, windowShot } from "./pictures";
import { promptInput } from "./prompt";
import { feedLine } from "./rails";
import { ADD_PANEL_PROMPT_MARKER, installPanel } from "./scenarios/installPanel";
import { PERSONAL_REMOVE_PROMPT_MARKER, personalPanels } from "./scenarios/personalPanels";
import { settingRow } from "./settings";
import { expectNoCard, shownCard } from "./stack";
import { runFromSearch } from "./windowKeys";

/**
 * Install by talking, end to end (one plugin vehicle, Phase A items 2, 3
 * and 5; the captain's A2a and A3a): the captain asks the Firstmate to add
 * a panel someone else made from a folder on his Mac; the real Firstmate
 * session makes ONE install_plugin call through the mock provider; the host
 * fetches, pins and checks the folder and puts its own consent card up -
 * nothing is added until his click on "Add it"; then the panel docks,
 * attributed by its author's name, with one feed line; the one switch in
 * Settings takes it back with his own panels and brings it back;
 * "remove my panel" takes it away with its files; and once added again,
 * its Settings → Panels row removes it too, after asking by its maker.
 *
 * The folder is the `usage` skill's token dashboard, a real multi-file
 * panel on the app's own components, given the name and version an added
 * panel needs. Its code never runs in the app's window: the frame realm
 * (Phase A item 4) draws it in a sandboxed frame, reading the one view it
 * was consented through the host.
 */
type Snapshot = Awaited<ReturnType<Window["firstmate"]["plugins"]["personal"]["list"]>>;

const PANEL_TITLE = "Token meter";
const MAKER = "Acme";
const VERSION = "1.0.0";
const CARD_TITLE = panelConsentTitle(PANEL_TITLE, MAKER);

let launched: LaunchedApp;
let source: string;

async function say(page: Page, words: string): Promise<void> {
  const input = promptInput(page);
  await input.click();
  await input.fill(words);
  await input.press("Enter");
}

function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => window.infinitary.plugins.personal.list());
}

function panelsSwitch(page: Page) {
  return page.locator('[data-setting="your-panels"] [role="switch"]');
}

test.describe
  .serial("adding a panel someone else made, by talking (Phase A)", () => {
    test.beforeAll(async () => {
      source = join(scratchDir("infinitary-e2e-panel-source-"), "token-meter");
      cpSync(join(process.cwd(), "tests", "fixtures", "personal-skills", "token-watch"), source, {
        recursive: true,
      });
      const manifest = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8")) as Record<
        string,
        unknown
      >;
      writeFileSync(
        join(source, "manifest.json"),
        JSON.stringify({ ...manifest, name: MAKER, version: VERSION, title: PANEL_TITLE }),
      );
      launched = await launchApp({
        scenarios: [installPanel, personalPanels],
        withMockProvider: true,
      });
    });

    test.afterAll(async () => {
      await launched.close();
    });

    test("the ask, the consent card, Add it, the one switch, and remove my panel", async () => {
      const { page, userDataDir } = launched;
      await test.step("the ask becomes one consent card from the host, and nothing is added before the captain says yes", async () => {
        await say(page, `${ADD_PANEL_PROMPT_MARKER}${source}`);
        await expect(shownCard(page, CARD_TITLE)).toBeVisible({ timeout: 30_000 });
        const body = cardBody(page, CARD_TITLE);
        await expect(shownCard(page, CARD_TITLE)).toContainText(`${MAKER} ${VERSION}`);
        const rows = body.locator("dl").first();
        await expect(rows.locator("dd > b").first()).toHaveText(MAKER);
        await expect(rows.locator("dt", { hasText: m.cardConsentReads() })).toBeVisible();
        await expect(rows).toContainText(m.panelViewUsage(), { ignoreCase: true });
        await expect(body.locator("body")).toContainText(
          m.cardConsentPanelNote({ here: m.placeThisComputer() }),
        );
        await page.screenshot({ path: test.info().outputPath("installed-panels-consent.png") });

        // The host's card is the only one about it: the Firstmate authored none.
        const cards = await page.evaluate(() => window.infinitary.cards.list());
        expect(cards.filter((card) => card.author === "host").map((card) => card.title)).toEqual([
          CARD_TITLE,
        ]);
        expect(
          cards.filter(
            (card) => card.author !== "host" && `${card.title} ${card.body}`.includes(PANEL_TITLE),
          ),
        ).toEqual([]);
        expect((await snapshot(page)).extensions).toEqual([]);
        expect(existsSync(join(userDataDir, "plugins", "token-meter"))).toBe(false);
        await expect(page.locator('[data-side-panel="token-meter"]')).toHaveCount(0);
        // The Firstmate's turn has ended; the consent card hides its frame.
        await waitForFirstmateIdle(page);
      });

      await test.step("Add it docks the panel, attributed by its author's name, with one feed line", async () => {
        await page.getByRole("button", { name: "Add it", exact: true }).click();
        await expect(feedLine(page, panelAddedLine(PANEL_TITLE, MAKER))).toBeVisible({
          timeout: 30_000,
        });
        await expectNoCard(page, CARD_TITLE);

        const panel = page.locator('[data-side-panel="token-meter"]');
        await expect(panel).toBeVisible();
        await expect(panel.locator("header")).toContainText(PANEL_TITLE);
        await expect(panel.locator("[data-side-panel-attribution]")).toHaveText(MAKER);
        // Its code never runs in the app's window: the frame realm draws it, in
        // a sandboxed frame at a host of its own, from the app's own components
        // and the one view the captain agreed to.
        await expect(frameIn(panel)).toHaveAttribute("src", /^app-frame:\/\/panel-[0-9a-f-]+\/$/);
        const drawn = panelBody(page, "token-meter");
        await expect(drawn.getByText("Tokens · last hour")).toBeVisible({ timeout: 15_000 });
        await expect(drawn.getByText("Firstmate", { exact: true })).toBeVisible({
          timeout: 15_000,
        });
        await page.screenshot({ path: test.info().outputPath("installed-panels-docked.png") });

        const [view] = (await snapshot(page)).extensions;
        expect(view).toMatchObject({
          id: "token-meter",
          source: "installed",
          by: MAKER,
          present: true,
          sql: ["v_usage_v1"],
          panel: null,
          server: null,
          error: null,
        });
        expect(existsSync(join(userDataDir, "plugins", "token-meter", "panel.tsx"))).toBe(true);
        expect(existsSync(join(userDataDir, "plugins", "token-meter", "tokens.ts"))).toBe(true);
      });

      await test.step("the one switch takes it back with the captain's own panels, and brings it back", async () => {
        const panel = page.locator('[data-side-panel="token-meter"]');
        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await expect(settingRow(page, "your-panels").getByText(YOUR_PANELS_WORDS.on)).toBeVisible();
        await panelsSwitch(page).click();
        await expect(panelsSwitch(page)).toHaveAttribute("aria-checked", "false");
        await expect.poll(async () => (await snapshot(page)).extensions).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(panel).toHaveCount(0);

        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await panelsSwitch(page).click();
        await expect(panelsSwitch(page)).toHaveAttribute("aria-checked", "true");
        await page.keyboard.press("Escape");
        await expect(panel).toBeVisible({ timeout: 15_000 });
        await expect(panel.locator("[data-side-panel-attribution]")).toHaveText(MAKER);
      });

      await test.step("remove my panel takes it away with its files", async () => {
        await say(page, `${PERSONAL_REMOVE_PROMPT_MARKER}token-meter`);
        await expect(feedLine(page, panelRemovedLine(PANEL_TITLE, MAKER))).toBeVisible({
          timeout: 30_000,
        });
        await expect(page.locator('[data-side-panel="token-meter"]')).toHaveCount(0);
        expect((await snapshot(page)).extensions).toEqual([]);
        expect(existsSync(join(userDataDir, "plugins", "token-meter"))).toBe(false);
        // The words plugin and extension reached no surface along the way.
        // biome-ignore lint/plugin/e2e-text-lookup: a vocabulary boundary - these words must reach no surface anywhere
        await expect(page.getByText(/extension|plugin/i)).toHaveCount(0);
      });

      // The approved plan for removing a panel by hand: an added panel's
      // Settings → Panels row asks by its maker, says adding it again asks
      // again, and its Remove takes it away through the window's one request.
      await test.step("adding it again asks again, with the host's consent card", async () => {
        await say(page, `${ADD_PANEL_PROMPT_MARKER}${source}`);
        await expect(shownCard(page, CARD_TITLE)).toBeVisible({ timeout: 30_000 });
        await waitForFirstmateIdle(page);
        await page.getByRole("button", { name: "Add it", exact: true }).click();
        await expect(page.locator('[data-side-panel="token-meter"]')).toBeVisible({
          timeout: 30_000,
        });
      });

      await test.step("its Settings → Panels row asks by its maker, and Remove takes it away with its files", async () => {
        const row = page.locator('[data-panels-settings] [data-panels-row="token-meter"]');
        await runFromSearch(launched.app, page, "settings.panels");
        await rowMenu(row, PANEL_TITLE).pick("remove");
        await expect(row.locator("[data-remove-words]")).toHaveText(
          m.panelRemoveQuestionAdded({ title: PANEL_TITLE, maker: MAKER }),
        );
        await expect(row.getByRole("button", { name: m.panelRemoveCancel() })).toBeFocused();
        await row.getByRole("button", { name: m.panelRemoveConfirm() }).click();
        await expect(row).toHaveCount(0);
        await expect.poll(async () => (await snapshot(page)).extensions).toEqual([]);
        expect(existsSync(join(userDataDir, "plugins", "token-meter"))).toBe(false);
        await page.keyboard.press("Escape");
        await expect(page.locator('[data-side-panel="token-meter"]')).toHaveCount(0);
        await expect(feedLine(page, panelRemovedLine(PANEL_TITLE, MAKER))).toHaveCount(2);
      });
    });
  });

/**
 * Outside issue #2052, and the person's answer to it: a panel added from a
 * folder of their own that names no maker is titled as one the crew built,
 * with nothing after its title and no "yours" in its place, on Windows and
 * the Mac alike, while one that names its maker still shows it.
 */
test("a panel from your own folder that names no maker is titled like one built for you", async () => {
  const OWN = "Berlin";
  const FOLDER_PANEL = "Tokyo";
  const id = "my-clock";
  const userDataDir = scratchDir("infinitary-e2e-own-folder-");
  seedClockPanels(userDataDir, [{ title: OWN, zone: "Europe/Berlin" }]);
  const folder = join(scratchDir("infinitary-e2e-own-panels-"), id);
  cpSync(join(process.cwd(), "tests/fixtures/personal-skills/tokyo-clock"), folder, {
    recursive: true,
  });
  const file = join(folder, "manifest.json");
  const nameless = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  expect(Object.keys(nameless)).not.toContain("name");
  const names = (named: Record<string, unknown>) =>
    writeFileSync(file, JSON.stringify({ ...nameless, ...named }));

  let app = await launchApp({
    scenarios: [installPanel, personalPanels],
    withMockProvider: true,
    userDataDir,
  });
  try {
    const { page } = app;
    const header = (panel: string, at = page) =>
      at.locator(`[data-side-panel="${panel}"] header`).first();
    const maker = header(id).locator("[data-side-panel-attribution]");
    const likeYours = async (at = page) => {
      await expect(header(id, at)).toBeVisible({ timeout: 30_000 });
      const drawn = (await header(id, at).ariaSnapshot()).replaceAll(FOLDER_PANEL, OWN);
      expect(drawn).toBe(await header("clock-0", at).ariaSnapshot());
      await expect(header(id, at)).toHaveText(FOLDER_PANEL);
    };
    const ask = async () => {
      await waitForFirstmateIdle(page);
      await say(page, `${ADD_PANEL_PROMPT_MARKER}${folder}`);
    };

    await test.step("its card names the whole folder and says in a sentence that it shows as your own", async () => {
      await ask();
      const title = panelConsentTitle(FOLDER_PANEL, null);
      expect(title).toBe("Add the Tokyo panel?");
      await expect(shownCard(page, title)).toBeVisible({ timeout: 30_000 });
      const from = cardBody(page, title).locator("dl").first().locator("dd").first();
      await expect(from).toContainText(folder);
      await expect(from).toContainText(m.cardConsentNoMaker());
      await windowShot(page, test.info().outputPath("own-folder-consent.png"));
      await page.getByRole("button", { name: "Add it", exact: true }).click();
      await expectNoCard(page, title);
    });

    await test.step("its header matches the one built for you, and so does its feed line", async () => {
      await expect(feedLine(page, panelAddedLine(FOLDER_PANEL, null))).toBeVisible();
      await likeYours();
      await windowShot(page, test.info().outputPath("own-folder-docked.png"));
    });

    await test.step("its row in Settings names no maker and offers Remove without Share", async () => {
      await runFromSearch(app.app, page, "settings.panels");
      const row = (panel: string) =>
        page.locator(`[data-panels-settings] [data-panels-row="${panel}"]`);
      const own = rowMenu(row("clock-0"), OWN);
      await own.button.click();
      await expect(own.item("share")).toBeVisible();
      await page.keyboard.press("Escape");
      const from = settingRow(page, `added-panel-${id}`).locator("[data-added-from]");
      await expect(from).toHaveText(folder);
      await regionShot(
        page.locator("[data-panels-added]"),
        test.info().outputPath("own-folder-added.png"),
      );
      const added = rowMenu(row(id), FOLDER_PANEL);
      await added.button.click();
      await expect(added.item("remove")).toBeVisible();
      await expect(added.item("share")).toHaveCount(0);
      await added.item("remove").click();
      await expect(row(id).locator("[data-remove-words]")).toHaveText(
        m.panelRemoveQuestion({ title: FOLDER_PANEL }),
      );
      await regionShot(row(id), test.info().outputPath("own-folder-remove.png"));
      await row(id).getByRole("button", { name: m.panelRemoveCancel() }).click();
      await page.keyboard.press("Escape");
    });

    await test.step("once its folder names a maker, its title shows that maker", async () => {
      names({ name: MAKER, version: VERSION });
      await ask();
      await expect(maker).toHaveText(MAKER, { timeout: 30_000 });
    });

    await test.step("deleting the name line and adding the folder again takes the maker off on one click", async () => {
      names({});
      await ask();
      const title = panelConsentTitle(FOLDER_PANEL, null, true);
      await expect(shownCard(page, title)).toBeVisible({ timeout: 30_000 });
      await expect(cardBody(page, title).locator("body")).toContainText(
        m.cardConsentUpdateDropsMaker({ title: FOLDER_PANEL, maker: MAKER }),
      );
      await windowShot(page, test.info().outputPath("own-folder-drops-maker.png"));
      await expect(maker).toHaveText(MAKER);
      await page.getByRole("button", { name: "Update it", exact: true }).click();
      await expect(maker).toHaveCount(0, { timeout: 30_000 });
      await likeYours();
    });

    await test.step("it is titled the same after a restart", async () => {
      await waitForFirstmateIdle(page);
      await app.close();
      app = await launchApp({ withMockProvider: true, userDataDir });
      await likeYours(app.page);
    });
  } finally {
    await app.close();
  }
});
