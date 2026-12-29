import { chmodSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { windowShot } from "./pictures";
import { promptInput } from "./prompt";
import { settingRow } from "./settings";
import { expectNoCard, showCard, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

const MESSAGE = "Keep Friday free for the launch review";
const CARD_TITLE = "Choose the launch window";
const CHOICE = "Friday morning";

/**
 * INF-19703's ask, "Once the app answers a write as saved ... that write is on disk", and its
 * review: a change that is made while the disk refuses was told as a refusal, so the message box
 * put back words the first mate was already acting on, and a card's press said nothing.
 */
// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a message, a card's press and a setting made while the disk refuses stay made, and the window says a power cut could undo them", async ({}, testInfo) => {
  const userDataDir = scratchDir("infinitary-save-unconfirmed-");
  const db = openDatabase(userDataDir);
  new CardStore(db).upsert({
    id: "card-launch-window",
    title: CARD_TITLE,
    body: "<p>Both mornings are free, and the review takes an hour.</p>",
    author: "firstmate",
    meta: "firstmate",
    priority: 20,
    status: "ready",
    actions: [
      { id: "friday", label: CHOICE, default: true },
      { id: "monday", label: "Monday morning" },
    ],
    createdAt: Date.now(),
  });
  db.close();
  const { app, page, mockProvider, close } = await launchApp({
    withMockProvider: true,
    userDataDir,
  });
  const disk = (answers: boolean) =>
    // e2e-fixture: mutation -- The app syncs the record's log through a handle it opens for each sync, so this refuses the sync while SQLite, which keeps its own handle, still commits.
    chmodSync(join(userDataDir, "firstmate.db-wal"), answers ? 0o600 : 0o000);
  const notice = page.locator('[data-composer-notice="not-on-disk"]');
  const dismissed = async () => {
    await notice.getByRole("button", { name: m.shellComposerNoticeDismiss() }).click();
    await expect(notice).toHaveCount(0);
  };
  try {
    await resizeWindow(app, page, { width: 1280, height: 800 });
    await showCard(page, CARD_TITLE);
    await expect(notice).toHaveCount(0);

    disk(false);
    await shownCard(page, CARD_TITLE).getByRole("button", { name: CHOICE }).click();
    await expect(notice).toContainText(m.recordNotOnDisk());
    await expectNoCard(page, CARD_TITLE);
    // The click that brought the line brings the button's key too, at the same place.
    await expect(page.locator("[data-key-reminder]")).toHaveCount(0);
    await windowShot(page, testInfo.outputPath("card-press.png"));
    disk(true);
    await dismissed();

    disk(false);
    await promptInput(page).fill(MESSAGE);
    await promptInput(page).press("Enter");
    await expect(notice).toContainText(m.recordNotOnDisk());
    await expect(promptInput(page)).toHaveValue("");
    await expect(page.locator('[data-composer-notice="not-sent"]')).toHaveCount(0);
    await windowShot(page, testInfo.outputPath("message.png"));
    disk(true);
    await expect
      .poll(() => mockProvider?.requestBodies().some((body) => body.includes(MESSAGE)))
      .toBe(true);
    await dismissed();

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Runbooks", exact: true }).click();
    const batches = settingRow(page, "runbook-batches").getByRole("switch");
    await expect(batches).toHaveAttribute("aria-checked", "false");
    disk(false);
    await pressKey(batches, "Space");
    await expect(notice).toContainText(m.recordNotOnDisk());
    await expect(notice).toBeVisible();
    await expect(batches).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("[data-settings-error]")).toHaveCount(0);
    await windowShot(page, testInfo.outputPath("setting.png"));
    disk(true);
    await dismissed();

    // The disk answers again, so the next change says nothing.
    await pressKey(batches, "Space");
    await expect(batches).toHaveAttribute("aria-checked", "false");
    await expect(notice).toHaveCount(0);
  } finally {
    disk(true);
    await close();
  }
});
