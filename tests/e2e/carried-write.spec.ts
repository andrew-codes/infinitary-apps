import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { type GitHubStub, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { readSavedData } from "./savedData";
import {
  APPROVE,
  carriedWrite,
  EFFECT_ID,
  ISSUE_PATH,
  issueBody,
  KEEP_CARD,
  KEEP_MARKER,
  KEEP_TITLE,
  REWORD_CARD,
  REWORD_MARKER,
  REWORD_TITLE,
} from "./scenarios/carriedWrite";
import { expectNoCard, showCard, shownCard } from "./stack";
import { focusOn } from "./windowKeys";

/**
 * INF-16179's goal: "A validation write's reviewer clearance and the
 * captain's approval survive a new commit or scenario revision that leaves
 * the write's request, body and scenario unchanged, so the captain is not
 * asked again."
 *
 * 1. A Careful builder's card asking for an exact GitHub write the reviewer
 *    cleared keeps the captain's click through a fix and another check's
 *    rewording; the write then waits for a review of the fix's version and
 *    sends once there, with no new request or card.
 * 2. A rewording of the write's own check under the waiting card still asks
 *    again.
 *
 * Real: the repository, each task's working copy and commits, the
 * validation record and its one writer, the review handoffs, the card frame,
 * the captain's chrome click and the forge write gate. Stand-ins: the models
 * (`carriedWrite`) and GitHub (`./githubStub.ts`).
 */

const REPO_NAME = "carrylab";
let launched: LaunchedApp;
let github: GitHubStub;
let userDataDir: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  userDataDir = scratchDir("infinitary-carried-write-");
  const repo = seedRepo(userDataDir);
  github = await startGitHubStub();
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-carrylab",
    path: repo.repoDir,
    name: REPO_NAME,
    setupKind: "clone",
    origin: `https://github.com/o/${REPO_NAME}.git`,
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [carriedWrite],
    userDataDir,
    env: github.env,
  });
  await resizeWindow(launched.app, launched.page, { width: 1280, height: 900 });
});

test.afterAll(async () => {
  await launched.close();
  await github.close();
});

async function start(page: Page, title: string): Promise<void> {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
}

async function taskOf(page: Page, marker: string): Promise<string> {
  let id: string | undefined;
  await expect
    .poll(async () => {
      id = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
        (item: TaskView) => item.title.includes(marker),
      )?.id;
      return id;
    })
    .toBeDefined();
  return String(id);
}

/** A task's delivery as the core saved it: the permission states are facts the view does not carry. */
const stored = (id: string) =>
  readSavedData(userDataDir, (db) => new TaskStore(db).get(id)?.delivery);

const writeAsked = (id: string) =>
  stored(id)?.liveValidation?.permissions.find((item) => item.request.id === EFFECT_ID);

/** The issues GitHub opened for one builder's write, which its body names. */
const issuesFor = (marker: string) =>
  github.openedIssues().filter((issue) => issue.body === issueBody(marker));

async function approve(page: Page, title: string): Promise<void> {
  await showCard(page, title);
  const button = page.getByRole("button", { name: APPROVE.label, exact: true });
  await focusOn(button);
  await button.press("Enter");
}

/** Waits for the builder's card and the check it reworded while the card waits. */
async function cardAfterRewording(page: Page, title: string, marker: string): Promise<string> {
  await expect(shownCard(page, title)).toBeVisible({ timeout: 120_000 });
  const id = await taskOf(page, marker);
  await expect
    .poll(() => stored(id)?.liveValidation?.scenarioRevision, { timeout: 60_000 })
    .toBe(2);
  return id;
}

test("the captain's click on a cleared write counts after a fix, and the write sends once its new version is reviewed", async () => {
  const { page } = launched;
  await start(page, KEEP_TITLE);
  const id = await cardAfterRewording(page, KEEP_CARD, KEEP_MARKER);
  const asked = writeAsked(id)?.request.head;
  const fixed = stored(id)?.validationHead;
  expect(asked).toMatch(/^[0-9a-f]{40}$/);
  expect(fixed).toMatch(/^[0-9a-f]{40}$/);
  expect(fixed).not.toBe(asked);

  await approve(page, KEEP_CARD);
  await expectNoCard(page, KEEP_CARD);
  await expect.poll(() => writeAsked(id)?.answer?.action).toBe(APPROVE.id);

  // The builder's first send, before any review of the fix, is refused at that version.
  await expect
    .poll(
      () =>
        (launched.mockProvider?.requestBodies() ?? []).some((body) =>
          body.includes(
            `The reviewer must clear the code at the current version ${fixed} before ${EFFECT_ID} starts there.`,
          ),
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
  // Once the reviewer clears the fix, the same request sends there, once.
  await expect.poll(() => writeAsked(id)?.state, { timeout: 120_000 }).toBe("succeeded");
  expect(writeAsked(id)?.startHead).toBe(fixed);
  expect(stored(id)?.liveValidation?.permissions).toHaveLength(1);
  expect(issuesFor(KEEP_MARKER)).toEqual([{ path: ISSUE_PATH, body: issueBody(KEEP_MARKER) }]);
  await expectNoCard(page, "This validation question needs a new answer");
});

test("a rewording of the write's own check under its waiting card still asks again", async () => {
  const { page } = launched;
  await start(page, REWORD_TITLE);
  const id = await cardAfterRewording(page, REWORD_CARD, REWORD_MARKER);

  await approve(page, REWORD_CARD);
  await expect(shownCard(page, "This validation question needs a new answer")).toBeVisible();
  await expect.poll(() => writeAsked(id)?.state).toBe("expired");
  expect(issuesFor(REWORD_MARKER)).toEqual([]);
});
