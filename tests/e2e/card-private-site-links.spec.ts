import { expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { PRIVATE_SITES_WORDS } from "../../src/shared/privateSites";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { leaveSettings } from "./handoverCards";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { settingsSection } from "./settings";
import { cardThread, clickInBody, showCard, shownEntry } from "./stack";
import { pressKey, runFromSearch, typeInto } from "./windowKeys";

/**
 * Outside request #660: a card opens plain http to a name the captain's
 * Private sites list covers, such as a preview on another of their
 * computers, beside https and loopback; an address written out stays words
 * (docs/card-authoring.md, "Links"), and https and loopback links keep
 * opening whatever the list holds. The list lives on the home, so a site
 * added in Settings, or removed, relinks the card's body and thread, and the
 * main process reads it again before it opens. The system browser is a
 * recorder here.
 */

const TITLE = "The preview is up on your MacBook";
const CARD_ID = "card-private-site-660";
const LISTED = "http://macbook:8300/";
const WRITTEN_OUT = "http://192.168.1.20:8300/";
const LOOPBACK = "http://localhost:5173/";
const HTTPS = "https://example.com/preview/";

const recordOpens = (launched: LaunchedApp) =>
  launched.app.evaluate(({ shell }) => {
    const recorded: string[] = [];
    (globalThis as { __fmOpened?: string[] }).__fmOpened = recorded;
    shell.openExternal = async (url: string) => {
      recorded.push(url);
    };
  });

const opened = (launched: LaunchedApp) =>
  launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);

function seedPreviewCard(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const task = seedTask(tasks, {
      id: "preview-660",
      title: "Put the preview up",
      status: "queued",
      startPolicy: "on-request",
    });
    const cards = new CardStore(db);
    cards.upsert({
      id: CARD_ID,
      taskId: task.id,
      author: "crewmate",
      meta: "crewmate 1",
      priority: 30,
      title: TITLE,
      body:
        `<p>The preview runs on your MacBook. Open ${LISTED} on any of your devices.</p>` +
        `<p>Its address on your network is ${WRITTEN_OUT}, and the bare name is macbook:8300.</p>` +
        `<p>On the MacBook itself it is ${LOOPBACK}, and the published copy is ${HTTPS}.</p>`,
      status: "ready",
      createdAt: Date.now(),
      actions: [],
    });
    cards.appendMessage({
      cardId: CARD_ID,
      who: "captain",
      text: "Where can I see it from my phone?",
    });
    cards.appendMessage({
      cardId: CARD_ID,
      who: "crewmate",
      text: `Open ${LISTED} from your phone.`,
    });
  } finally {
    db.close();
  }
}

test("a private site listed in Settings opens over plain http from a card's body and thread, and stops when removed", async () => {
  const userDataDir = scratchDir("infinitary-card-private-sites-");
  seedPreviewCard(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1640, height: 900 });
    await recordOpens(launched);
    await showCard(page, TITLE);
    const body = cardBody(page, TITLE);
    const cue = shownEntry(page).locator("[data-thread-cue]");
    if ((await cue.count()) > 0) await cue.click();
    const thread = cardThread(page, CARD_ID);
    const bodyLink = body.locator(`a[href="${LISTED}"]`);
    const threadLink = thread.locator(`a[href="${LISTED}"]`);
    const loopbackLink = body.locator(`a[href="${LOOPBACK}"]`);
    const httpsLink = body.locator(`a[href="${HTTPS}"]`);

    await test.step("an unlisted name stays words, while https and loopback links open", async () => {
      await expect(body.getByText(LISTED)).toBeVisible();
      await expect(thread.getByText(`Open ${LISTED} from your phone.`)).toBeVisible();
      await expect(bodyLink).toHaveCount(0);
      await expect(threadLink).toHaveCount(0);
      await expect(body.locator("a[data-inf-address]")).toHaveCount(2);
      await page.evaluate((url) => window.infinitary.app.openExternal(url), LISTED);
      expect(await opened(launched)).toEqual([]);
      await clickInBody(loopbackLink);
      await expect.poll(() => opened(launched)).toEqual([LOOPBACK]);
      await clickInBody(httpsLink);
      await expect.poll(() => opened(launched)).toEqual([LOOPBACK, HTTPS]);
    });

    await test.step("listing the name in Settings links it, and a click or Enter opens it", async () => {
      await runFromSearch(app, page, "settings.integrations");
      const section = settingsSection(page, "integrations").locator("[data-private-sites]");
      const chip = section.getByRole("button", {
        name: PRIVATE_SITES_WORDS.openLabel,
        exact: true,
      });
      const field = section.getByRole("textbox", { name: PRIVATE_SITES_WORDS.field, exact: true });
      // The box's lead says listed sites open from cards too.
      await expect(section.getByText(m.settingsPrivateSitesLead(), { exact: true })).toBeVisible();
      await pressKey(chip, "Enter");
      await typeInto(field, "macbook");
      await pressKey(field, "Enter");
      await expect(section.locator('[data-private-site="macbook"]')).toBeVisible();
      await regionShot(section, test.info().outputPath("settings-private-sites.png"));
      // Settings takes the card stack's place, so the card shows again after it; the step below sees a live add.
      await leaveSettings(page);
      await showCard(page, TITLE);
      if ((await cue.count()) > 0 && (await threadLink.count()) === 0) await cue.click();
      await expect(bodyLink).toBeVisible();
      await expect(threadLink).toBeVisible();
      await clickInBody(bodyLink);
      await expect.poll(() => opened(launched)).toEqual([LOOPBACK, HTTPS, LISTED]);
      await pressKey(bodyLink, "Enter");
      await expect.poll(() => opened(launched)).toEqual([LOOPBACK, HTTPS, LISTED, LISTED]);
      await threadLink.click();
      await expect.poll(() => opened(launched)).toEqual([LOOPBACK, HTTPS, LISTED, LISTED, LISTED]);
    });

    await test.step("an address written out and a bare name:port stay words while the name is listed", async () => {
      await expect(body.locator("a[data-inf-address]")).toHaveCount(3);
      await expect(body.getByText(WRITTEN_OUT, { exact: false })).toBeVisible();
      await page.evaluate((url) => window.infinitary.app.openExternal(url), WRITTEN_OUT);
      expect(await opened(launched)).toEqual([LOOPBACK, HTTPS, LISTED, LISTED, LISTED]);
    });

    await test.step("removing the name turns its links back into words, and the main gate refuses it", async () => {
      await page.evaluate(() => window.infinitary.browser.removePrivateSite("macbook"));
      await expect(bodyLink).toHaveCount(0);
      await expect(threadLink).toHaveCount(0);
      await expect(body.getByText(LISTED)).toBeVisible();
      await expect(body.locator("a[data-inf-address]")).toHaveCount(2);
      await page.evaluate((url) => window.infinitary.app.openExternal(url), LISTED);
      expect(await opened(launched)).toEqual([LOOPBACK, HTTPS, LISTED, LISTED, LISTED]);
      await clickInBody(loopbackLink);
      await expect
        .poll(() => opened(launched))
        .toEqual([LOOPBACK, HTTPS, LISTED, LISTED, LISTED, LOOPBACK]);
    });

    await test.step("listing the name again while the card shows links it at once, without reopening", async () => {
      await page.evaluate(() => window.infinitary.browser.addPrivateSite("macbook"));
      await expect(bodyLink).toBeVisible();
      await expect(threadLink).toBeVisible();
      await clickInBody(bodyLink);
      await expect
        .poll(() => opened(launched))
        .toEqual([LOOPBACK, HTTPS, LISTED, LISTED, LISTED, LOOPBACK, LISTED]);
    });
  } finally {
    await launched.close();
  }
});
