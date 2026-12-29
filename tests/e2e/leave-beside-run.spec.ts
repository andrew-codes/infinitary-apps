import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { runLabelOf } from "../../src/shared/codeNames";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { startMockProvider } from "./mockProvider";
import { joinByLink } from "./replacedPage";
import {
  afterStandIn,
  type ServiceManagerStandIn,
  serviceManagerStandIn,
} from "./serviceManagerStandIn";
import { shownCard } from "./stack";

/**
 * Outside report #1721: an installed app opens its window beside the first
 * mate a command runs (docs/run.md, "The window starts it"). Joining another
 * computer's first mate from there stops that command, and Leave then showed
 * a first launch in the window's own browser profile until the app was opened
 * again. Promised result: Leave starts the app again, and that launch starts
 * the command again and shows its first mate's card. Data: two throwaway data
 * folders with one card each, the mock provider, and a stand-in for this
 * account's service manager that runs the job it is given
 * (tests/e2e/serviceManagerStandIn.ts). An isolated window never starts
 * itself again: the development build notes the start it asks for in a file,
 * and the journey starts the app the same way. Completion: the stand-in's
 * record of runs, the noted start, and the card.
 */

const LABEL = runLabelOf("dev");
const OWN_CARD = "Paint the boathouse";
const OTHER_CARD = "Chart the harbour";

let standIn: ServiceManagerStandIn | null = null;
test.afterEach(() => {
  const testInfo = test.info();
  const kept = standIn;
  standIn = null;
  afterStandIn(kept, testInfo.status !== testInfo.expectedStatus, () =>
    testInfo.outputPath("service-manager"),
  );
});

/** A card on a first mate's stage, so its window is told apart and its first mate counts as used. */
function seedCard(dir: string, title: string) {
  const db = openDatabase(dir);
  try {
    new CardStore(db).upsert({
      id: `card-${title.replace(/\W+/g, "-").toLowerCase()}`,
      author: "firstmate",
      priority: 50,
      meta: "harbour",
      status: "ready",
      createdAt: Date.now(),
      title,
      body: "<p>Ready when you are.</p>",
      actions: [],
    });
  } finally {
    db.close();
  }
}

test("Leave after joining from beside the command starts the app again, which starts the command and shows its card", async () => {
  test.setTimeout(300_000);
  const homePro = scratchDir("leave-beside-run-pro-");
  seedCard(homePro, OTHER_CARD);
  const homeMini = scratchDir("leave-beside-run-mini-");
  seedCard(homeMini, OWN_CARD);
  const homeDir = scratchDir("leave-beside-run-mini-home-");
  const relaunchNote = join(scratchDir("leave-beside-run-relaunch-"), "relaunch.json");
  const provider = await startMockProvider();
  const pro = await launchApp({
    userDataDir: homePro,
    reuseMockProvider: provider,
    env: { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_JOINS_FROM_ANOTHER_MAC: "1" },
  });
  try {
    const manager = serviceManagerStandIn(homeDir);
    standIn = manager;
    const open = () =>
      launchApp({
        userDataDir: homeMini,
        homeDir,
        reuseMockProvider: provider,
        env: {
          ...manager.env,
          INFINITARY_WINDOW_STARTS_RUN: "1",
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_RELAUNCH_NOTE: relaunchNote,
        },
      });
    let mini = await open();
    try {
      const { page } = mini;
      await test.step("opens beside the command it started, with its own card", async () => {
        expect(await page.evaluate(() => window.infinitary.devices.thisMac())).toMatchObject({
          role: "home",
          byCommand: true,
        });
        await expect(shownCard(page, OWN_CARD)).toBeVisible({ timeout: 60_000 });
        expect(manager.runs(LABEL)).toHaveLength(1);
      });

      await test.step("joins the other computer, which stops the command", async () => {
        const invite = await pro.page.evaluate(() =>
          window.infinitary.devices.invite({ kind: "mac" }),
        );
        await joinByLink(page, invite.link);
        await expect(shownCard(page, OTHER_CARD)).toBeVisible({ timeout: 60_000 });
        await expect.poll(() => manager.running(LABEL), { timeout: 30_000 }).toBe(false);
      });

      await test.step("Leave starts the app again as it was first started", async () => {
        const firstStart = await mini.app.evaluate(() => process.argv.slice(1));
        const ended = new Promise<void>((resolve) =>
          mini.app.process().once("exit", () => resolve()),
        );
        await page.evaluate(() => {
          void window.infinitary.devices.leave();
        });
        await expect
          .poll(() => existsSync(relaunchNote), {
            message: "Leave asks the app to start again",
            timeout: 30_000,
          })
          .toBe(true);
        await ended;
        expect(JSON.parse(readFileSync(relaunchNote, "utf8"))).toEqual(firstStart);
      });
    } finally {
      await mini.close();
    }

    mini = await open();
    try {
      const { page } = mini;
      await test.step("the app started again starts the command and shows its card", async () => {
        await expect(shownCard(page, OWN_CARD)).toBeVisible({ timeout: 90_000 });
        expect(await page.evaluate(() => window.infinitary.devices.thisMac())).toMatchObject({
          role: "home",
          byCommand: true,
        });
        expect(manager.runs(LABEL)).toHaveLength(2);
        expect(manager.running(LABEL)).toBe(true);
      });
    } finally {
      await mini.close();
    }
  } finally {
    await pro.close();
    await provider.close();
  }
});
