import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { OUTSIDE_CARD_FOLDERS } from "../../src/core/pi/cardImages";
import { CARD_PICTURE_HOST } from "../../src/shared/cardPictures";
import { APP_FRAME_SCHEME } from "../../src/shared/csp";
import { DEMO_POSTER, DEMO_RECORDING } from "./demoFixtures";
import { cardBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { encodePng } from "./pictureFixtures";
import { promptInput } from "./prompt";
import {
  FM_REACH_ALT,
  FM_REACH_CARD_TITLE,
  FM_REACH_DEMO,
  FM_REACH_END_MARKER,
  FM_REACH_LOG,
  FM_REACH_OUTSIDE_MARKER,
  FM_REACH_PICTURE,
  FM_REACH_POSTER,
  FM_REACH_PROMPT_MARKER,
  FM_REACH_REFUSED_TITLE,
  firstmateCardReach,
} from "./scenarios/firstmateCardReach";
import { expectCardSeen, expectEndedCard, showCard, shownCard } from "./stack";

/**
 * The first mate's card reaches what a crewmate's does (INF-16652's
 * approved plan, part 1). The captain's words: "your cards should be able
 * to, like, pretty much do everything the crewmate's cards can do".
 *
 * Promised result: a first mate card naming a task reads the record live
 * through the reads it declared and refuses one it did not; it shows a
 * picture and a demo recording, which the host's own decoder played, and
 * keeps a file from that task's evidence folder, each copy
 * under that task's id; once the first mate ends it, it stops updating and
 * keeps what it drew; a picture outside that folder is refused with words
 * naming the folder it accepts. Data: the app's own record, its tasks made
 * by commissioning crewmates through the stand-in, and files the journey
 * writes where that task's crewmate keeps its evidence. Completion signals:
 * the lines the card's script fills, the picture's served address, the
 * card's file row, the kept copies, the refusal's words. Platform
 * prerequisites: none beyond the hermetic launch. Shared resources: none.
 */

let launched: LaunchedApp;

async function liveLines(page: Page) {
  const body = cardBody(page, FM_REACH_CARD_TITLE);
  const line = (name: string) => body.locator(`[data-${name}]`).textContent();
  return {
    count: Number(await line("count")),
    updates: Number(await line("updates")),
    undeclared: await line("undeclared"),
    stopped: await line("stopped"),
  };
}

async function board(page: Page) {
  return (await page.evaluate(() => window.infinitary.tasks.board())).tasks;
}

async function send(page: Page, words: string): Promise<void> {
  const input = promptInput(page);
  await input.click();
  await input.fill(words);
  await input.press("Enter");
}

test.beforeAll(async () => {
  launched = await launchApp({ withMockProvider: true, scenarios: [firstmateCardReach] });
});

test.afterAll(async () => {
  await launched.close();
});

test("the first mate's card reads live, shows a task's picture and file, and stops once ended", async () => {
  const { page, userDataDir } = launched;
  let taskId = "";
  let evidence = "";

  await test.step("a crewmate's task keeps a picture and a log in its evidence folder", async () => {
    await send(page, `${SPAWN_PROMPT_MARKER} the settings screen proof`);
    await expect
      .poll(async () => (await board(page)).length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    taskId = ((await board(page))[0] as { id: string }).id;
    const folder = join(userDataDir, "crewmates", taskId);
    evidence = join(folder, "evidence");
    mkdirSync(evidence, { recursive: true });
    mkdirSync(join(folder, "temp"), { recursive: true });
    const png = encodePng(320, 200, (x) => [40 + (x % 200), 90, 160]);
    writeFileSync(join(evidence, FM_REACH_PICTURE), png);
    // e2e-fixture: input -- the crewmate's own evidence and temp files, which the first mate's card names.
    writeFileSync(join(folder, "temp", FM_REACH_PICTURE), png);
    writeFileSync(join(evidence, FM_REACH_LOG), "run 1: 12 passed, 0 failed\n");
    writeFileSync(join(evidence, FM_REACH_DEMO), DEMO_RECORDING.bytes);
    if (!DEMO_POSTER.bytes) throw new Error("The demo poster fixture has no bytes");
    writeFileSync(join(evidence, FM_REACH_POSTER), DEMO_POSTER.bytes);
  });

  await test.step("the first mate's card draws the task count, its picture, its demo and its file", async () => {
    await send(page, `${FM_REACH_PROMPT_MARKER} ${taskId} in ${evidence}.`);
    await expect(() => showCard(page, FM_REACH_CARD_TITLE)).toPass({ timeout: 45_000 });
    await expect.poll(async () => (await liveLines(page)).count).toBeGreaterThan(0);
    await expect.poll(async () => (await liveLines(page)).undeclared).toBe("read_not_declared");
    const picture = cardBody(page, FM_REACH_CARD_TITLE).getByAltText(FM_REACH_ALT);
    await expect(picture).toBeVisible();
    // Served from the copy the home kept under the task's own id, never the path.
    const src = (await picture.getAttribute("src")) ?? "";
    expect(src.startsWith(`${APP_FRAME_SCHEME}://${CARD_PICTURE_HOST}/${taskId}-`), src).toBe(true);
    await expect
      .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(320);
    // The demo passed the host's decoder and is served under the task's id.
    const demo = cardBody(page, FM_REACH_CARD_TITLE).locator("figure[data-inf-demo]");
    await expect(demo).toHaveAttribute(
      "data-inf-demo",
      new RegExp(`^${APP_FRAME_SCHEME}://media/${taskId}-[0-9a-f]{32}\\.mp4$`),
    );
    await expect(demo.getByRole("img", { name: DEMO_POSTER.alt })).toBeVisible();
    await expect(demo.getByRole("button", { name: /^Play the demo/ })).toBeVisible();
    const row = shownCard(page, FM_REACH_CARD_TITLE).locator("[data-card-file]");
    await expect(row).toHaveCount(1);
    await expect(row.getByText(FM_REACH_LOG, { exact: true })).toBeVisible();
    const fileId = (await row.getAttribute("data-card-file")) ?? "";
    expect(fileId.startsWith(`${taskId}-`), fileId).toBe(true);
    expect(readdirSync(join(userDataDir, "crewmates", taskId, "cards"))).toContain(
      `${fileId}.file`,
    );
  });

  await test.step("a new task redraws the count", async () => {
    const before = await liveLines(page);
    const tasks = (await board(page)).length;
    await send(page, `${SPAWN_PROMPT_MARKER} count me too`);
    await expect.poll(async () => (await board(page)).length, { timeout: 30_000 }).toBe(tasks + 1);
    await showCard(page, FM_REACH_CARD_TITLE);
    await expect.poll(async () => (await liveLines(page)).count).toBe(before.count + 1);
    expect((await liveLines(page)).updates).toBeGreaterThan(before.updates);
  });

  await test.step("ended by the first mate, it stops updating and keeps what it drew", async () => {
    await showCard(page, FM_REACH_CARD_TITLE);
    await expectCardSeen(page, FM_REACH_CARD_TITLE);
    await send(page, FM_REACH_END_MARKER);
    await expectEndedCard(page, FM_REACH_CARD_TITLE, { timeout: 30_000 });
    await expect.poll(async () => (await liveLines(page)).stopped).toBe("read_not_declared");
    const kept = await liveLines(page);
    const tasks = (await board(page)).length;
    await send(page, `${SPAWN_PROMPT_MARKER} one more after it ended`);
    // The board's push and the count's read ride the same app events, so
    // once the board holds the new task a live count would have moved too.
    await expect.poll(async () => (await board(page)).length, { timeout: 30_000 }).toBe(tasks + 1);
    await showCard(page, FM_REACH_CARD_TITLE);
    expect(await liveLines(page)).toEqual(kept);
  });

  await test.step("a picture outside the task's evidence folder is refused, naming that folder", async () => {
    await send(page, `${FM_REACH_OUTSIDE_MARKER} ${taskId} in ${evidence}.`);
    await expect(() => showCard(page, FM_REACH_REFUSED_TITLE)).toPass({ timeout: 45_000 });
    const refusal = cardBody(page, FM_REACH_REFUSED_TITLE).locator("[data-refusal]");
    await expect(refusal).toContainText(OUTSIDE_CARD_FOLDERS);
    await expect(refusal).toContainText(`${taskId} (${evidence})`);
    await expect(shownCard(page, "A stray picture")).toHaveCount(0);
  });
});
