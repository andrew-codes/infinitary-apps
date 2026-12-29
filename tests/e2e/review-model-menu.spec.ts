import { execFileSync } from "node:child_process";
import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { type GitHubStub, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import {
  GROK,
  HEAVY,
  MINI,
  placeModels,
  GROK_NAME as RUNNING,
  MINI_NAME as SPENT,
  xaiWorld,
} from "./grokWorld";
import { joinAsView } from "./joinView";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { REVIEW_CAREFULLY_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { regionShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  PLAN_CRITIQUE_CARD_TITLE,
  PLAN_CRITIQUE_MARKER,
  planCritique,
} from "./scenarios/planCritique";
import {
  MOCK_CAREFUL_CARD_TITLE,
  REVIEW_CAREFULLY_WORDS,
  reviewCarefully,
} from "./scenarios/reviewCarefully";
import { MOCK_REVIEWED_CHANGE, reviewedTier } from "./scenarios/reviewedTier";
import { expectNoCard, putAwayAndRestore, showCard, shownCard } from "./stack";
import { pressKey, pressWindowKey, untilWindowCommands } from "./windowKeys";

/**
 * The model menu on Critique and Review carefully (INF-17040's plan, part
 * review-model-menu; docs/delivery-rigor.md, "Choosing the model that
 * reviews"). The captain's words: "i want these critique, advise and review
 * carefully button to all have a dropdown that can allow the user to
 * specify what model to use", and on the thread, "how do we remove the
 * manual selection though?". The chevron beside the button opens a menu of
 * Auto, then each Difficulty level's Auto and models; a pick only sets the
 * model on the button, Auto and Delete clear it, ⌥⌘2 and ↓ open the menu,
 * the pick stays while the card is put aside, and the press runs on it.
 * A pick shows in every window that shows the card, another Mac's included.
 *
 * Real: the app, the card footer, the menu, the keys, the press, routing,
 * the critique's and the review's start and record, a second app joined
 * over 127.0.0.1 and the card's shared draft. Stand-ins: the models
 * (the mock provider, serving a stand-in xAI catalog of three models, the
 * Mini's allowance read as used up) and GitHub (`./githubStub.ts`).
 *
 * Pictures land in SHOT_DIR when it is set.
 */

const SHOTS = process.env.SHOT_DIR;
/**
 * The pick is the model the planner and the builder ran on: Auto never
 * chooses it, since a review avoids its author's model, so only the pick
 * can route there.
 */
const PICK = RUNNING;

let launched: LaunchedApp | undefined;
let joined: LaunchedApp | undefined;
let github: GitHubStub | undefined;
test.afterEach(async () => {
  await joined?.close();
  await launched?.close();
  await github?.close();
  launched = undefined;
  joined = undefined;
  github = undefined;
});

const menus = (page: Page) => page.getByRole("menu");
const item = (page: Page, id: string) => page.locator(`[data-menu-item="${id}"]`);

async function board(page: Page): Promise<TaskView[]> {
  return (await page.evaluate(() => window.infinitary.tasks.board())).tasks;
}

async function taskRow(page: Page, match: (task: TaskView) => boolean): Promise<TaskView> {
  const find = async () => (await board(page)).find(match) ?? null;
  await expect.poll(find, { timeout: 60_000 }).not.toBeNull();
  return (await find()) as TaskView;
}

/** The model a task runs on, as its record names it; null until it is assigned. */
async function modelOf(page: Page, id: string): Promise<string | null> {
  return (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id)).modelLabel;
}

/** Opens the chevron's menu by pointer, opens Normal and picks the running model there. */
async function pickRunning(page: Page, chevron: ReturnType<Page["locator"]>): Promise<void> {
  await chevron.click();
  await item(page, "level:medium").hover();
  await item(page, `model:medium:xai/${GROK}`).click();
  await expect(menus(page)).toHaveCount(0);
}

test("Critique's model menu: a pick sets the button and starts nothing, Auto and Delete clear it, keys open it, and the press critiques on the pick", async () => {
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-review-model-menu-plan-");
  const repo = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repo.repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: null,
    runsOn: null,
    delivery: "local-only",
    rigor: "standard",
  });
  db.close();
  const world = xaiWorld(userDataDir);
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [planCritique],
    userDataDir,
    modelsJson: world.modelsJson,
    env: { INFINITARY_QUOTA_FIXTURE_DIR: world.quotaDir },
  });
  const { page, app } = launched;
  await resizeWindow(app, page, { width: 1200, height: 900 });
  const input = promptInput(page);
  await input.click();
  await input.fill(`${PLAN_CRITIQUE_MARKER} meterlab first paint`);
  await input.press("Enter");
  const card = shownCard(page, PLAN_CRITIQUE_CARD_TITLE);
  await expect(card).toBeVisible({ timeout: 60_000 });
  const critique = card.getByRole("button", { name: m.cardPlanCritique(), exact: true });
  const chevron = card.locator("[data-review-model-menu]");
  await expect(critique).toBeVisible();
  await expect(chevron).toHaveAccessibleName(
    m.cardReviewModelChevron({ button: m.cardPlanCritique() }),
  );
  await expect(chevron).toHaveAttribute("aria-haspopup", "menu");
  // Placed once the planner runs on the starter Grok 5: placed earlier, the planner itself would take Heavy.
  await placeModels(page);
  if (SHOTS) await regionShot(card, `${SHOTS}/plan-card-rest.png`);

  await test.step("keys: ⌥⌘2 and ↓ open the menu with Auto checked, and Esc returns to the chevron", async () => {
    await untilWindowCommands(page);
    await pressWindowKey(app, "2", ["meta", "alt"]);
    await expect(menus(page)).toHaveCount(1);
    await expect(menus(page).first()).toHaveAccessibleName(
      m.cardReviewModelHead({ button: m.cardPlanCritique() }),
    );
    await expect(item(page, "auto")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(menus(page)).toHaveCount(0);
    await expect(chevron).toBeFocused();
    await pressKey(chevron, "ArrowDown");
    await expect(menus(page)).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(chevron).toBeFocused();
  });

  await test.step("contents: the levels, each level's Auto and models, the planner's tagged and a spent one dim", async () => {
    await chevron.click();
    await expect(menus(page).first().locator('[data-menu-item^="level:"]')).toHaveText([
      /On demand/,
      /Hard/,
      /Normal/,
      /Simple/,
    ]);
    await item(page, "level:medium").hover();
    await expect(item(page, "auto:medium")).toContainText(
      m.recordModelMenuAutoPick({ model: RUNNING }),
    );
    await expect(item(page, `model:medium:xai/${GROK}`)).toContainText(m.cardReviewModelPlanned());
    await item(page, "level:high").hover();
    await expect(item(page, `model:high:xai/${HEAVY}`)).toContainText("Grok");
    await expect(item(page, `model:high:xai/${HEAVY}`)).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(item(page, `model:high:xai/${MINI}`)).toHaveAttribute("aria-disabled", "true");
    await expect(item(page, `model:high:xai/${MINI}`)).toContainText(m.recordModelMenuMissSpent());
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/plan-menu-hard.png` });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(menus(page)).toHaveCount(0);
  });

  const picked = m.cardReviewModelWith({ button: m.cardPlanCritique(), model: PICK });
  await test.step("a pick sets the model on the button and starts nothing", async () => {
    await pickRunning(page, chevron);
    await expect(card.getByRole("button", { name: picked, exact: true })).toBeVisible();
    await expect(card.locator("[data-review-model-name]")).toHaveText(PICK);
    await expect(chevron).toHaveAccessibleName(
      m.cardReviewModelChevronPicked({ button: m.cardPlanCritique(), model: PICK }),
    );
    if (SHOTS) await regionShot(card, `${SHOTS}/plan-card-picked.png`);
    expect((await board(page)).some((task) => task.title.startsWith("Critique:"))).toBe(false);
  });

  await test.step("Auto and Delete clear the pick", async () => {
    await chevron.click();
    await expect(item(page, "auto")).toHaveAttribute("aria-checked", "false");
    await item(page, "auto").click();
    await expect(critique).toBeVisible();
    await pickRunning(page, chevron);
    await expect(card.getByRole("button", { name: picked, exact: true })).toBeVisible();
    await pressKey(chevron, "Delete");
    await expect(critique).toBeVisible();
    await expect(card.locator("[data-review-model-name]")).toHaveCount(0);
  });

  await test.step("the pick stays while the card is put aside", async () => {
    await pickRunning(page, chevron);
    await putAwayAndRestore(page, PLAN_CRITIQUE_CARD_TITLE);
    await expect(
      shownCard(page, PLAN_CRITIQUE_CARD_TITLE).getByRole("button", { name: picked, exact: true }),
    ).toBeVisible();
  });

  await test.step("⌘2 sends the card away, critiques on the picked model, and the card comes back naming it", async () => {
    await untilWindowCommands(page);
    await pressWindowKey(app, "2", ["meta"]);
    await expect(shownCard(page, PLAN_CRITIQUE_CARD_TITLE)).toHaveCount(0);
    const critic = await taskRow(page, (task) => task.title.startsWith("Critique:"));
    await expect.poll(() => modelOf(page, critic.id), { timeout: 30_000 }).toBe(PICK);
    await expect(shownCard(page, PLAN_CRITIQUE_CARD_TITLE)).toBeVisible({ timeout: 60_000 });
    await expect(
      cardBody(page, PLAN_CRITIQUE_CARD_TITLE).locator("[data-inf-plan-critique]"),
    ).toContainText(new RegExp(`${PICK}(?! Heavy| Mini)`), { timeout: 60_000 });
  });
});

test("Review carefully's model menu: the press reviews on the picked model and the builder's timeline names it", async () => {
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-review-model-menu-merge-");
  const repo = seedRepo(userDataDir);
  const repoDir = repo.repoDir;
  github = await startGitHubStub();
  github.servePull({ number: 57, ...MOCK_REVIEWED_CHANGE });
  github.headOf((branch) =>
    execFileSync("git", ["-C", repoDir, "rev-parse", `refs/heads/${branch}`], {
      encoding: "utf8",
    }).trim(),
  );
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "standard",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const world = xaiWorld(userDataDir);
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [reviewCarefully, reviewedTier],
    userDataDir,
    modelsJson: world.modelsJson,
    env: { ...github.env, INFINITARY_QUOTA_FIXTURE_DIR: world.quotaDir },
  });
  const { page, app } = launched;
  await resizeWindow(app, page, { width: 1200, height: 800 });
  const title = `meterlab ${REVIEW_CAREFULLY_MARKER}`;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
  const builder = await taskRow(page, (task) => task.title === title);
  const card = shownCard(page, MOCK_CAREFUL_CARD_TITLE);
  await expect(card).toBeVisible({ timeout: 60_000 });
  const chevron = card.locator("[data-review-model-menu]");
  await expect(chevron).toHaveAccessibleName(
    m.cardReviewModelChevron({ button: REVIEW_CAREFULLY_WORDS }),
  );
  // Placed once the builder runs on the starter, as for Critique.
  await placeModels(page);
  await chevron.click();
  await item(page, "level:medium").hover();
  await expect(item(page, `model:medium:xai/${GROK}`)).toContainText(m.cardReviewModelBuilt());
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await pickRunning(page, chevron);
  const picked = m.cardReviewModelWith({ button: REVIEW_CAREFULLY_WORDS, model: PICK });
  await expect(card.getByRole("button", { name: picked, exact: true })).toBeVisible();
  if (SHOTS) await regionShot(card, `${SHOTS}/merge-card-picked.png`);

  await untilWindowCommands(page);
  await pressWindowKey(app, "2", ["meta"]);
  await expectNoCard(page, MOCK_CAREFUL_CARD_TITLE);
  const review = await taskRow(page, (task) => task.reviewOf === builder.id);
  await expect.poll(() => modelOf(page, review.id), { timeout: 30_000 }).toBe(PICK);
  const line = m.cardReviewModelStarted({ review: review.key, model: PICK });
  await expect
    .poll(async () =>
      (await page.evaluate((id) => window.infinitary.tasks.detail(id), builder.id)).events.some(
        (event) => event.text === line,
      ),
    )
    .toBe(true);
});

// The captain's choice on the review of this change: "Share the pick with every window in this change".
test("a pick on one Mac's card shows on another Mac controlling the same first mate, and Auto there clears it on both", async () => {
  // Two launches: the first mate's computer and the Mac that joins it.
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-review-model-menu-windows-");
  const repo = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repo.repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: null,
    runsOn: null,
    delivery: "local-only",
    rigor: "standard",
  });
  db.close();
  const world = xaiWorld(userDataDir);
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [planCritique],
    userDataDir,
    modelsJson: world.modelsJson,
    env: { INFINITARY_QUOTA_FIXTURE_DIR: world.quotaDir, INFINITARY_DEVICE_NAME: "MacBook Pro" },
  });
  const { page } = launched;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${PLAN_CRITIQUE_MARKER} meterlab first paint`);
  await input.press("Enter");
  const card = shownCard(page, PLAN_CRITIQUE_CARD_TITLE);
  await expect(card).toBeVisible({ timeout: 60_000 });
  await placeModels(page);
  joined = await joinAsView(launched, { INFINITARY_DEVICE_NAME: "MacBook Air" });
  const view = joined.page;
  await showCard(view, PLAN_CRITIQUE_CARD_TITLE);
  const there = shownCard(view, PLAN_CRITIQUE_CARD_TITLE);
  const picked = m.cardReviewModelWith({ button: m.cardPlanCritique(), model: PICK });

  await test.step("a pick on the first mate's computer shows on the joined Mac's button", async () => {
    await pickRunning(page, card.locator("[data-review-model-menu]"));
    await expect(card.getByRole("button", { name: picked, exact: true })).toBeVisible();
    await expect(there.getByRole("button", { name: picked, exact: true })).toBeVisible();
    await expect(there.locator("[data-review-model-name]")).toHaveText(PICK);
  });

  await test.step("Auto on the joined Mac clears the pick on both", async () => {
    await there.locator("[data-review-model-menu]").click();
    await expect(item(view, "auto")).toHaveAttribute("aria-checked", "false");
    await item(view, "auto").click();
    await expect(
      there.getByRole("button", { name: m.cardPlanCritique(), exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: m.cardPlanCritique(), exact: true }),
    ).toBeVisible();
    await expect(card.locator("[data-review-model-name]")).toHaveCount(0);
  });
});
