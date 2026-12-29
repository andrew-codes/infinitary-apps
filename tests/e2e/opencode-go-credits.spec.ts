import { expect, type Page, test } from "@playwright/test";
import { creditsOfferCardId } from "../../src/core/orchestrator/hostCards";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { leaveSettings } from "./handoverCards";
import type { LaunchedApp } from "./launch";
import {
  FALLBACK_KEY,
  HIGH_KEY,
  OPENCODE_GO_ACCOUNT,
  OPENCODE_GO_NAME,
  OpenCode,
} from "./openCodeGoCredits";
import { promptInput } from "./prompt";
import { activityFrame, feedLine } from "./rails";
import { HARD_TASK_PROMPT_MARKER, hardTask } from "./scenarios/hardTask";
import { shownCard, shownCardFrame } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * Keep going on credits for OpenCode Go (docs/quota.md, "OpenCode Go's
 * balance"; the approved plan for its credits): the month's allowance is used
 * up and OpenCode never says whether Use balance is on. The switch is off
 * until the captain turns it on from the run-out card, the balance then pays,
 * OpenCode's first refusal stops it, over a restart too, and only the
 * captain's Refresh has it tried again.
 */

const KEEP_GOING = { name: "Keep going on credits", exact: true };
const SPENDING = new RegExp(`${OPENCODE_GO_NAME} is spending credits now`);

let opencode: OpenCode;
let launched: LaunchedApp | undefined;

test.beforeEach(async () => {
  opencode = new OpenCode();
  await opencode.start([hardTask]);
});
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await opencode.stop();
});

async function say(page: Page, words: string): Promise<void> {
  const input = promptInput(page);
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await focusOn(input);
  await input.fill(words);
  await pressKey(input, "Enter");
}

/** Starts a hard task and waits until it runs on `model`. */
async function hardTaskRunsOn(page: Page, title: string, model: string): Promise<void> {
  await say(page, `${HARD_TASK_PROMPT_MARKER} ${title}`);
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
          (task) => task.title === title,
        )?.model ?? null,
      { timeout: 60_000 },
    )
    .toBe(model);
}

/** OpenCode Go's row in Settings → Intelligence. */
async function openRow(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
  const row = page.locator(`[data-account-row="${OPENCODE_GO_ACCOUNT}"]`);
  await expect(row.getByText("monthly", { exact: true })).toBeVisible({ timeout: 30_000 });
  return row;
}

const cardIds = async (page: Page) =>
  (await page.evaluate(() => window.infinitary.cards.list())).map((card) => card.id);

test("a spent OpenCode Go account works on the balance only once the switch is on, stops at the first refusal, and tries again on Refresh", async () => {
  test.setTimeout(5 * 60_000);
  const userDataDir = scratchDir("infinitary-e2e-");
  launched = await opencode.launch(userDataDir);
  let { page } = launched;
  const offer = creditsOfferCardId(OPENCODE_GO_ACCOUNT);

  await test.step("the switch is off: a hard task goes elsewhere, OpenCode hears nothing, and the card offers it", async () => {
    await hardTaskRunsOn(page, "Audit the rivet ledger", FALLBACK_KEY);
    await expect.poll(() => cardIds(page), { timeout: 30_000 }).toContain(offer);
    expect(opencode.asked()).toBe(0);
    const day = new Date(opencode.resetsAt).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
    const title = (await page.evaluate(() => window.infinitary.cards.list())).find(
      (card) => card.id === offer,
    )?.title as string;
    expect(title).toContain(`${OPENCODE_GO_NAME} has used up its allowance until ${day}`);
    await expect(shownCard(page, title)).toBeVisible();
    await expect(shownCardFrame(page).getByText(m.cardCreditsUnknownCrew())).toBeVisible();
  });

  await test.step("the card's switch: the next hard task is served on the balance, and only then does the feed say so", async () => {
    await pressKey(page.getByRole("button", KEEP_GOING), "Enter");
    await expect.poll(() => cardIds(page)).not.toContain(offer);
    expect(opencode.asked()).toBe(0);
    // Once the feed is drawn, so its silence is its own.
    await expect(activityFrame(page).locator("[data-feed-row]").first()).toBeVisible();
    await expect(feedLine(page, SPENDING)).toHaveCount(0);
    await hardTaskRunsOn(page, "Audit the hull ledger", HIGH_KEY);
    await expect(feedLine(page, SPENDING)).toHaveCount(1, { timeout: 30_000 });
    expect(opencode.asked()).toBeGreaterThan(0);
  });

  let worked = 0;
  let heard = 0;
  await test.step("the first refusal is the last request, and the row says what OpenCode said", async () => {
    opencode.answer = "Use balance off";
    worked = opencode.askedForWork();
    await say(page, `${HARD_TASK_PROMPT_MARKER} Audit the mast ledger`);
    await expect.poll(() => opencode.askedForWork(), { timeout: 60_000 }).toBe(worked + 1);
    const row = await openRow(page);
    await expect(row).toContainText(m.settingsSubscriptionsCreditsOpenCodeOff());
    heard = opencode.asked();
    await pressKey(row.getByRole("button", { name: /actions$/ }), "Enter");
    const item = page.locator('[data-menu-item="keep-going"]');
    await expect(item).toHaveAttribute("aria-checked", "true");
    await expect(item).not.toHaveAttribute("aria-disabled", "true");
    await leaveSettings(page);
    await hardTaskRunsOn(page, "Audit the keel ledger", FALLBACK_KEY);
    expect(opencode.asked()).toBe(heard);
    expect(opencode.askedForWork()).toBe(worked + 1);
    expect(await cardIds(page)).not.toContain(offer);
  });

  await test.step("a restart keeps the refusal, though OpenCode would serve again", async () => {
    await launched?.close();
    opencode.answer = "serves";
    launched = await opencode.launch(userDataDir);
    page = launched.page;
    await hardTaskRunsOn(page, "Audit the sail ledger", FALLBACK_KEY);
    expect(opencode.asked()).toBe(heard);
  });

  await test.step("Refresh ends it: the task that waited is tried and served, and so is the next hard task", async () => {
    const row = await openRow(page);
    await expect(row).toContainText(m.settingsSubscriptionsCreditsOpenCodeOff());
    await page
      .getByRole("button", { name: m.settingsSubscriptionsRefresh(), exact: true })
      .first()
      .click();
    await expect
      .poll(() => opencode.askedForWork(), { timeout: 30_000 })
      .toBeGreaterThan(worked + 1);
    await expect(row).toContainText(m.settingsSubscriptionsCreditsOpenCodeInUse());
    await leaveSettings(page);
    await hardTaskRunsOn(page, "Audit the deck ledger", HIGH_KEY);
  });
});

test("a first mate on a spent OpenCode Go account is offered the balance, answers on it, and is not offered it again after a refusal", async () => {
  test.setTimeout(3 * 60_000);
  launched = await opencode.launch(scratchDir("infinitary-e2e-"), true);
  const { page } = launched;
  opencode.answer = "Use balance off";
  await say(page, "sound the channel");
  const keepGoing = page.getByRole("button", KEEP_GOING);
  await expect(keepGoing).toBeVisible({ timeout: 45_000 });
  await expect(shownCardFrame(page).getByText(m.cardCreditsUnknownFirstmate())).toBeVisible();
  const before = opencode.asked();
  opencode.answer = "serves";
  await pressKey(keepGoing, "Enter");
  await expect.poll(() => opencode.asked(), { timeout: 30_000 }).toBeGreaterThan(before);
  await expect(feedLine(page, SPENDING)).toHaveCount(1, { timeout: 30_000 });

  opencode.answer = "balance spent";
  await say(page, "sound the harbor");
  await expect(
    shownCardFrame(page).getByText(/No connected account has allowance left/),
  ).toBeVisible({ timeout: 45_000 });
  await expect(keepGoing).toHaveCount(0);
});
