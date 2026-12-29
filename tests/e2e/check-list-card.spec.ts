import { expect, type Page, test } from "@playwright/test";
import { CardChoiceUnavailableError } from "../../src/core/orchestrator/cardActions";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { type GitHubStub, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { readSavedData } from "./savedData";
import {
  CHECK_ANSWERS_LEAD,
  CHECK_APPROVE,
  CHECK_LIST_MARKER,
  CHECK_LIST_TITLE,
  CLAUDE_CHECK,
  CODEX_CHECK,
  checkListCard,
  LIST_AGAIN_MARKER,
  LIST_AGAIN_STEER,
  LIST_AGAIN_TITLE,
  LISTED_CHECKS,
  METER_CHECK,
  ONE_CHECK_MARKER,
  ONE_CHECK_TITLE,
  ONE_OF_FOUR_MARKER,
  ONE_OF_FOUR_TITLE,
  TARIFF_CHECK,
  TARIFF_TWENTY,
} from "./scenarios/checkListCard";
import { expectNoCard, showCard, shownCard, shownEntry } from "./stack";
import { focusOn, pressKey, pressWindowKey, untilFocused } from "./windowKeys";

/**
 * INF-18616 (#1331), the captain's picks on INF-18543: one card lists every
 * check a crewmate asks about, a row each, arriving ticked; the click
 * approves exactly the ticked rows and keeps one yes listing them, which
 * covers no other check. The card names each planned check it leaves out, so a
 * card whose words name three checks while it asks about one says so. One
 * check asked alone keeps the panel it had, with no row to tick.
 *
 * Real: the repository and working copy, the validation record and its
 * writer, the drawn list, the card frame's answers and the captain's keys.
 * Stand-ins: the models (`checkListCard`) and GitHub (`./githubStub.ts`),
 * which the record never reaches.
 */

const REPO_NAME = "meterlab";
let launched: LaunchedApp;
let github: GitHubStub;
let userDataDir: string;

test.beforeAll(async () => {
  userDataDir = scratchDir("infinitary-check-list-");
  const repo = seedRepo(userDataDir);
  github = await startGitHubStub();
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repo.repoDir,
    name: REPO_NAME,
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [checkListCard],
    userDataDir,
    env: github.env,
    keys: "vim",
  });
  await resizeWindow(launched.app, launched.page, { width: 1280, height: 900 });
});

test.afterAll(async () => {
  await launched.close();
  await github.close();
});

async function askedOn(page: Page, marker: string, title: string) {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${REPO_NAME} ${marker}`);
  await input.press("Enter");
  await expect(shownCard(page, title)).toBeVisible({ timeout: 60_000 });
  await showCard(page, title);
  return cardBody(page, title);
}

/** A task's delivery as the core saved it: which check was declined is a fact the view does not carry. */
async function stored(page: Page, marker: string) {
  const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
  const id = tasks.find((item: TaskView) => item.title.includes(marker))?.id;
  return id ? readSavedData(userDataDir, (db) => new TaskStore(db).get(id)?.delivery) : undefined;
}

/** What the crewmate reported the app answered; the timeline's other row for that report cuts its words. */
const answers = (page: Page, marker: string) =>
  page.evaluate(
    async ([mark, lead]) => {
      const { tasks } = await window.infinitary.tasks.board();
      const task = tasks.find((item: TaskView) => item.title.includes(mark as string));
      const detail = task ? await window.infinitary.tasks.detail(task.id) : undefined;
      return (
        detail?.events.find(
          (event) => event.kind === "report" && event.text.startsWith(lead as string),
        )?.text ?? ""
      );
    },
    [marker, CHECK_ANSWERS_LEAD],
  );

test("the keys untick one check of three, and the yes covers the other two alone", async () => {
  const { page, app } = launched;
  const frame = await askedOn(page, CHECK_LIST_MARKER, CHECK_LIST_TITLE);
  const row = (check: { action: string }) => frame.getByRole("checkbox", { name: check.action });
  const approve = page.getByRole("button", { name: CHECK_APPROVE.label, exact: true });

  await expect(frame.getByRole("checkbox")).toHaveCount(LISTED_CHECKS.length);
  for (const check of LISTED_CHECKS) {
    await expect(row(check)).toBeChecked();
    const drawn = frame.getByRole("listitem").filter({ has: row(check) });
    await expect(drawn).toContainText(check.resources);
    await expect(drawn).toContainText(check.cost);
  }
  const leftOut = frame.locator("[data-inf-checks-left-out]");
  await expect(leftOut).toContainText(METER_CHECK.action);
  await expect(leftOut).not.toContainText(TARIFF_CHECK.action);

  await focusOn(shownEntry(page));
  await pressWindowKey(app, "}", ["shift"]);
  await untilFocused(row(CLAUDE_CHECK));
  await row(CLAUDE_CHECK).press("Tab");
  await untilFocused(row(CODEX_CHECK));
  // A step shows the row it lands on, never the whole list.
  await pressWindowKey(app, "J", ["meta"]);
  await untilFocused(row(TARIFF_CHECK));
  await expect(frame.locator("[data-inf-revision-highlight]")).toHaveAccessibleName(
    TARIFF_CHECK.action,
  );

  // With no row ticked there is nothing to approve, so the click is refused and the card stays.
  for (const check of LISTED_CHECKS) await pressKey(row(check), "Space");
  for (const check of LISTED_CHECKS) await expect(row(check)).not.toBeChecked();
  await focusOn(approve);
  await approve.press("Enter");
  await expect(shownEntry(page).getByRole("alert")).toHaveText(
    new CardChoiceUnavailableError("nothing-ticked").message,
  );
  await expect(shownCard(page, CHECK_LIST_TITLE)).toBeVisible();

  await focusOn(row(CLAUDE_CHECK));
  await pressKey(row(CLAUDE_CHECK), "Space");
  await pressKey(row(TARIFF_CHECK), "Space");
  await expect(row(CODEX_CHECK)).not.toBeChecked();
  await focusOn(approve);
  await approve.press("Enter");
  await expectNoCard(page, CHECK_LIST_TITLE);

  await expect
    .poll(async () => {
      const delivery = await stored(page, CHECK_LIST_MARKER);
      return {
        checks: delivery?.liveValidation?.permissions.map((item) => [
          item.request.scenario,
          item.state,
        ]),
        yeses: delivery?.captainAllowances?.map((yes) => yes.checks),
      };
    })
    .toEqual({
      checks: [
        [CLAUDE_CHECK.id, "approved"],
        [CODEX_CHECK.id, "declined"],
        [TARIFF_CHECK.id, "approved"],
      ],
      yeses: [[CLAUDE_CHECK, TARIFF_CHECK]],
    });

  // The crewmate named that yes for the check left out and the one unticked.
  const listed = [CLAUDE_CHECK, TARIFF_CHECK]
    .map(({ id, resources, cost }) => `${id} (uses "${resources}", one run costs "${cost}")`)
    .join("; ");
  for (const refused of [METER_CHECK, CODEX_CHECK])
    await expect
      .poll(() => answers(page, CHECK_LIST_MARKER), { timeout: 30_000 })
      .toContain(
        `lists these checks and covers no other: ${listed}. It does not list ${refused.id} as planned now`,
      );
  // Its card's answer named the check left out, and that check's passing run is refused.
  const answered = await answers(page, CHECK_LIST_MARKER);
  expect(answered).toContain(
    `holding no current yes: ${METER_CHECK.id} (uses "${METER_CHECK.resources}"`,
  );
  expect(answered).toContain(
    `The check ${METER_CHECK.id} declares what it uses, and its run needs your approval`,
  );
  expect((await stored(page, CHECK_LIST_MARKER))?.liveValidation?.runs).toEqual([]);
});

// The captain's pick that rows arrive ticked, on a list asked again: a changed
// or added check came back unticked, struck through as if the captain refused it.
test("a list asked again ticks its changed and added checks, and keeps the captain's own untick", async () => {
  const { page } = launched;
  const frame = await askedOn(page, LIST_AGAIN_MARKER, LIST_AGAIN_TITLE);
  const row = (check: { action: string }) => frame.getByRole("checkbox", { name: check.action });
  await focusOn(row(CODEX_CHECK));
  await pressKey(row(CODEX_CHECK), "Space");
  await expect(row(CODEX_CHECK)).not.toBeChecked();

  const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
  const id = tasks.find((item: TaskView) => item.title.includes(LIST_AGAIN_MARKER))?.id as string;
  await page.evaluate(([task, words]) => window.infinitary.task.steer(task, words), [
    id,
    LIST_AGAIN_STEER,
  ] as const);
  await expect(frame.getByText(TARIFF_TWENTY.cost)).toBeVisible({ timeout: 60_000 });
  for (const check of [CLAUDE_CHECK, TARIFF_TWENTY, METER_CHECK])
    await expect(row(check)).toBeChecked();
  await expect(row(CODEX_CHECK)).not.toBeChecked();

  const approve = page.getByRole("button", { name: CHECK_APPROVE.label, exact: true });
  await focusOn(approve);
  await approve.press("Enter");
  await expectNoCard(page, LIST_AGAIN_TITLE);
  await expect
    .poll(async () =>
      (await stored(page, LIST_AGAIN_MARKER))?.captainAllowances?.map((yes) => yes.checks),
    )
    .toEqual([[CLAUDE_CHECK, TARIFF_TWENTY, METER_CHECK]]);
});

// The request itself (#1331): its card's words named checks its approval did not cover.
test("a card asking about one of four checks names the three it does not cover", async () => {
  const { page } = launched;
  const frame = await askedOn(page, ONE_OF_FOUR_MARKER, ONE_OF_FOUR_TITLE);
  await expect(frame.getByRole("heading", { name: "Check approval" })).toBeVisible();
  await expect(frame.getByRole("checkbox")).toHaveCount(0);
  const leftOut = frame.locator("[data-inf-checks-left-out]");
  for (const check of [CODEX_CHECK, TARIFF_CHECK, METER_CHECK])
    await expect(leftOut).toContainText(check.action);
  await expect(leftOut).not.toContainText(CLAUDE_CHECK.action);
  const approve = page.getByRole("button", { name: CHECK_APPROVE.label, exact: true });
  await focusOn(approve);
  await approve.press("Enter");
  await expectNoCard(page, ONE_OF_FOUR_TITLE);
  await expect
    .poll(async () =>
      (await stored(page, ONE_OF_FOUR_MARKER))?.captainAllowances?.map((yes) => yes.checks),
    )
    .toEqual([[CLAUDE_CHECK]]);
});

test("one check asked alone keeps its panel, with no row to tick", async () => {
  const { page } = launched;
  const frame = await askedOn(page, ONE_CHECK_MARKER, ONE_CHECK_TITLE);
  await expect(frame.getByRole("heading", { name: "Check approval" })).toBeVisible();
  for (const words of [CLAUDE_CHECK.action, CLAUDE_CHECK.resources, CLAUDE_CHECK.cost])
    await expect(frame.getByText(words, { exact: true })).toBeVisible();
  await expect(frame.getByRole("checkbox")).toHaveCount(0);
  await expect(frame.locator("[data-inf-checks-left-out]")).toHaveCount(0);
  const approve = page.getByRole("button", { name: CHECK_APPROVE.label, exact: true });
  await focusOn(approve);
  await approve.press("Enter");
  await expectNoCard(page, ONE_CHECK_TITLE);
});
