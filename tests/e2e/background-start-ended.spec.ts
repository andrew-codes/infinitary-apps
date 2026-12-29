import { existsSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { HOST_CARD_PRIORITY } from "../../src/core/orchestrator/hostCards";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { START_HERE_ARG } from "../../src/main/besideRun";
import { RUN_MARKER, RunMarkerSchema } from "../../src/main/runCommand";
import { runLabelOf } from "../../src/shared/codeNames";
import { COMMAND_NOTICE_WORDS } from "../../src/shared/commandNotice";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { seedMockModelCatalog } from "./accountFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { mockModelsJson } from "./mockModels";
import { startMockProvider } from "./mockProvider";
import {
  afterStandIn,
  type ServiceManagerStandIn,
  serviceManagerStandIn,
} from "./serviceManagerStandIn";
import { shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * Promised result (issue #2940): on a computer whose background run keeps being ended, or never
 * launches, Start it here runs the first mate in this window and the start finishes, with one
 * holder of the data folder throughout.
 * Data: a throwaway data folder with one card, and the stand-in for this account's service manager.
 */

const LABEL = runLabelOf("dev");
const CARD_TITLE = "A card the first mate in this window shows";

let standIn: ServiceManagerStandIn | null = null;
test.afterEach(() => {
  const testInfo = test.info();
  const kept = standIn;
  standIn = null;
  afterStandIn(kept, testInfo.status !== testInfo.expectedStatus, () =>
    testInfo.outputPath("service-manager"),
  );
});

function seededDataDir(port: number): string {
  const userDataDir = scratchDir("infinitary-background-ended-");
  seedMockModelCatalog(userDataDir, mockModelsJson(port));
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: "run-card",
      author: "host",
      priority: HOST_CARD_PRIORITY,
      title: CARD_TITLE,
      meta: "Infinitary",
      body: "<p>Shown once a first mate runs.</p>",
      actions: [],
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }
  return userDataDir;
}

const noticeOver = (page: Page) => page.locator("[data-command-stopped=stopped]");

/** Ends each run the job starts once it notes itself, before it can welcome the window. */
function endEveryRun(manager: ServiceManagerStandIn, userDataDir: string): () => Promise<void> {
  let on = true;
  const ending = (async () => {
    while (on) {
      const marker = join(userDataDir, RUN_MARKER);
      const pid = manager.runs(LABEL).at(-1);
      const noted = existsSync(marker)
        ? RunMarkerSchema.safeParse(JSON.parse(readFileSync(marker, "utf8")))
        : null;
      if (pid !== undefined && noted?.success && noted.data.pid === pid)
        await manager.signal(LABEL, "SIGKILL", pid);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  })();
  return async () => {
    on = false;
    await ending;
  };
}

for (const how of ["is ended every time", "never launches"] as const)
  test(`Start it here finishes the start in this window where the background run ${how}`, async () => {
    test.setTimeout(240_000);
    const provider = await startMockProvider();
    const relaunchNote = join(scratchDir("infinitary-background-ended-relaunch-"), "relaunch.json");
    let stopEnding: (() => Promise<void>) | null = null;
    let opened: LaunchedApp | null = null;
    try {
      const userDataDir = seededDataDir(provider.port);
      const homeDir = scratchDir("infinitary-background-ended-home-");
      const manager = serviceManagerStandIn(homeDir);
      standIn = manager;
      if (how === "never launches") manager.failLaunches();
      else stopEnding = endEveryRun(manager, userDataDir);
      const env = {
        ...manager.env,
        INFINITARY_WINDOW_STARTS_RUN: "1",
        INFINITARY_RELAUNCH_NOTE: relaunchNote,
      };
      opened = await launchApp({ userDataDir, homeDir, env, shell: false });
      const { page } = opened;
      const notice = noticeOver(page).getByRole("alertdialog");
      await expect(notice).toBeVisible({ timeout: 90_000 });
      await expect(notice).toContainText(m.commandNoticeWindowBackground());
      // It stays while the job starts and loses another run, so the button can be pressed.
      const before = manager.runs(LABEL).length;
      await expect
        .poll(() => manager.runs(LABEL).length, { timeout: 60_000 })
        .toBeGreaterThan(before);
      await expect(notice).toBeVisible();

      const ended = new Promise<void>((resolve) =>
        opened?.app.process().once("exit", () => resolve()),
      );
      await pressKey(
        noticeOver(page).getByRole("button", { name: COMMAND_NOTICE_WORDS.startHere }),
        "Enter",
      );
      await ended;
      await opened.close();
      // The job was let go before the app asked to start again here.
      expect(manager.running(LABEL)).toBe(false);
      // Before the next window clears the last run's note, which the ending loop reads.
      await stopEnding?.();
      stopEnding = null;
      const words = JSON.parse(readFileSync(relaunchNote, "utf8")) as string[];
      expect(words).toContain(START_HERE_ARG);
      rmSync(relaunchNote, { force: true });
      const runs = manager.runs(LABEL);

      opened = await launchApp({ userDataDir, homeDir, env, args: [START_HERE_ARG] });
      await expect(shownCard(opened.page, CARD_TITLE)).toBeVisible({ timeout: 60_000 });
      await expect(opened.page.locator("[data-command-stopped]")).toHaveCount(0);
      expect(
        (await opened.page.evaluate(() => window.infinitary.devices.thisMac())) as object,
      ).not.toMatchObject({ byCommand: true });
      // One holder: this window's own program, and the job starts nothing beside it.
      expect(Number(readlinkSync(join(userDataDir, "SingletonLock")).split("-").at(-1))).toBe(
        await opened.app.evaluate(() => process.pid),
      );
      expect(manager.runs(LABEL)).toEqual(runs);
      expect(manager.running(LABEL)).toBe(false);
    } finally {
      await stopEnding?.();
      await opened?.close();
      await provider.close();
    }
  });
