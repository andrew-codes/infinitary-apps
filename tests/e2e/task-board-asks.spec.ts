import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { writeStarterSession } from "../../src/core/update/devStarter";
import * as m from "../../src/panels/now/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { launchApp } from "./launch";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { recordCard } from "./rails";
import { SHOWN_ENTRY } from "./stack";
import {
  askFoldLine,
  askTaskLine,
  boardEntry,
  boardView,
  boardViewCount,
  boardViewTab,
  focusedAskLine,
  pressInBoard,
} from "./taskBoard";
import { pressKey, runFromSearch, typeInto } from "./windowKeys";

/**
 * The task board's Your asks, driven by keys (INF-16976's approved plan,
 * part 1: "command board-asks, Show your asks, no default key; lines are one
 * Tab stop", "closed tasks fold into one 'N done' line that Enter opens,
 * except a merged task not yet in effect", "Find also matches its words";
 * docs/task-board.md, "Your asks"). The app runs a starter session naming a
 * commit of the seeded project, so the project's history holds the build
 * the app runs and its release lines read from it.
 */

/** The newest message's words, as the seed sends them. */
const ANYWHERE_WORDS =
  "Audit every feature that only works on the first mate's computer, and make all of them work from any computer's window.";

/**
 * A project whose history holds the commit the app runs, three of your
 * messages and the work each started: one with work done, merged and in
 * your app, and merged but not in it yet.
 */
function seed(userDataDir: string): { starter: string } {
  const dir = join(userDataDir, "fm");
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" })
      .toString()
      .trim();
  execFileSync("git", ["init", "--initial-branch=main", dir], { stdio: "pipe" });
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  git("commit", "--allow-empty", "-m", "init");
  git("commit", "--allow-empty", "-m", "feat: secrets setup from approving computers");
  const running = git("rev-parse", "HEAD");
  git("commit", "--allow-empty", "-m", "feat: lasting secrets yeses");
  const later = git("rev-parse", "HEAD");

  const db = openDatabase(userDataDir);
  const now = Date.now();
  seedProject(db, {
    id: "repo-fm",
    path: dir,
    name: "firstmate",
    setupKind: "clone",
    origin: "https://github.com/o/fm.git",
    runsOn: null,
    delivery: "direct-pr",
    addedAt: now,
    key: "FM",
  });
  seedHostedOrigins(db, userDataDir);
  let clock = now - 3 * 24 * 60 * 60_000;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  const task = (fields: Parameters<typeof seedTask>[1]) => {
    clock += 60_000;
    seedTask(tasks, { repoId: "repo-fm", ...fields });
  };
  const worktree = (id: string) => {
    const path = join(userDataDir, "worktrees", id);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const ask = (id: string, text: string, taskIds: string[]) => {
    tasks.capture.openAsk({ id, text, at: clock });
    for (const taskId of taskIds) tasks.capture.attachAsk(id, taskId, "tool:spawn_crewmate", true);
    tasks.capture.closeAsk(id, "closed");
  };
  // FM-1 to FM-3.
  task({
    id: "plan-hours",
    title: "Plan per-computer work hours",
    status: "queued",
    startPolicy: "on-request",
  });
  task({
    id: "hours",
    title: "Each computer's hours for Automatic work",
    status: "completed",
    worktreeDir: worktree("hours"),
  });
  task({
    id: "clock",
    title: "Decision models stop reading the clock",
    status: "queued",
    blockedBy: ["hours"],
  });
  ask(
    "ask-hours",
    "I should be able to tell you which hours I want each computer to take work, and then you set them in my settings for me.",
    ["plan-hours", "hours", "clock"],
  );
  tasks.close("plan-hours", { status: "done", reason: "finished", actor: "host" });
  clock += 20 * 60 * 60_000;
  // FM-4 and FM-5.
  task({
    id: "plan-computers",
    title: "Plan a compact Computers panel",
    status: "queued",
    startPolicy: "on-request",
  });
  task({
    id: "computers",
    title: "Compact Computers rows with disk and details",
    status: "queued",
    startPolicy: "on-request",
  });
  ask(
    "ask-computers",
    "I want a redesign of the Computers panel. I want disk space to show there too so I can keep an eye on it.",
    ["plan-computers", "computers"],
  );
  tasks.close("plan-computers", { status: "done", reason: "finished", actor: "host" });
  clock += 20 * 60 * 60_000;
  // FM-6 to FM-8.
  task({
    id: "setup",
    title: "Secrets setup from approving computers",
    status: "queued",
    startPolicy: "on-request",
  });
  task({
    id: "lasting",
    title: "Lasting Secrets yeses from an approving computer",
    status: "queued",
    startPolicy: "on-request",
  });
  task({
    id: "dictation",
    title: "Dictation in every window",
    status: "completed",
    worktreeDir: worktree("dictation"),
  });
  ask("ask-anywhere", ANYWHERE_WORDS, ["setup", "lasting", "dictation"]);
  for (const [id, sha] of [
    ["setup", running],
    ["lasting", later],
  ] as const) {
    seedDelivery(tasks, id, { mergedSha: sha });
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  }
  clock = now;
  db.close();

  // The app's own build, as a source starter names it.
  const starter = scratchDir("infinitary-task-board-asks-starter-");
  writeStarterSession(starter, { root: dir, commit: running, edited: false, lockDigest: "" });
  return { starter };
}

test("Show your asks opens Your asks on its first line, and the keys walk, fold and open it", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-task-board-asks-");
  const { starter } = seed(userDataDir);
  const { app, page, close } = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_DEV_STARTER: starter },
  });
  try {
    await test.step("Show your asks opens the view after Done · 7d with focus on the newest ask's first line", async () => {
      await runFromSearch(app, page, "panel:now/board-asks");
      await expect(boardEntry(page)).toBeVisible();
      await expect(boardViewTab(page, "asks")).toHaveAttribute("aria-pressed", "true");
      expect(await boardView(page)).toBe("asks");
      const views = await boardEntry(page)
        .locator("[data-board-view-tab]")
        .evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("data-board-view-tab")));
      expect(views.indexOf("asks")).toBe(views.indexOf("landed") + 1);
      await expect(boardViewCount(page, "asks")).toHaveText("3");
      // No Waiting on you strip above it.
      await expect(boardEntry(page).locator('[data-board-lane="waiting"]')).toHaveCount(0);
      await expect.poll(() => focusedAskLine(page)).toBe("ask-anywhere:dictation");
    });

    await test.step("switching to Your asks by a click lands focus on no line; the command lands it again", async () => {
      await pressInBoard(boardViewTab(page, "board"));
      await expect(boardViewTab(page, "board")).toHaveAttribute("aria-pressed", "true");
      await pressInBoard(boardViewTab(page, "asks"));
      await expect(boardViewTab(page, "asks")).toHaveAttribute("aria-pressed", "true");
      await expect(askFoldLine(page, "ask-anywhere")).toBeVisible();
      expect(await focusedAskLine(page)).toBeNull();
      await runFromSearch(app, page, "panel:now/board-asks");
      await expect.poll(() => focusedAskLine(page)).toBe("ask-anywhere:dictation");
    });

    await test.step("each ask reads You asked, its words and its done count; a merge not in your app keeps its own line", async () => {
      const newest = boardEntry(page).locator('[data-board-ask="ask-anywhere"]');
      await expect(newest.locator("[data-board-ask-when]")).toContainText(
        m.nowPanelBoardAskedAt({ when: "" }).trim(),
      );
      await expect(newest.locator("[data-board-ask-words]")).toHaveText(ANYWHERE_WORDS);
      await expect(newest.locator("[data-board-ask-done]")).toHaveText(
        m.nowPanelBoardAskDone({ done: "2", total: "3" }),
      );
      await expect(askTaskLine(page, "ask-anywhere", "FM-7")).toContainText(
        m.nowPanelBoardReleaseNotInApp({ version: "" }).trim(),
      );
      await expect(askTaskLine(page, "ask-anywhere", "FM-6")).toHaveCount(0);
      await expect(askFoldLine(page, "ask-anywhere")).toContainText(
        m.nowPanelBoardAskFold({ count: 1 }),
      );
    });

    await test.step("↓ walks the lines, Enter opens the fold, and the done task shows in your app", async () => {
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => focusedAskLine(page)).toBe("ask-anywhere:lasting");
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => focusedAskLine(page)).toBe("ask-anywhere:done");
      await page.keyboard.press("Enter");
      await expect(askFoldLine(page, "ask-anywhere")).toHaveAttribute("aria-expanded", "true");
      await expect(askTaskLine(page, "ask-anywhere", "FM-6")).toContainText(
        m.nowPanelBoardReleaseInApp(),
      );
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => focusedAskLine(page)).toBe("ask-anywhere:setup");
      await page.keyboard.press("End");
      await expect.poll(() => focusedAskLine(page)).toBe("ask-hours:done");
      await page.keyboard.press("Home");
      await expect.poll(() => focusedAskLine(page)).toBe("ask-anywhere:dictation");
    });

    await test.step("Find keeps an ask whose words match", async () => {
      await runFromSearch(app, page, "panel:now/board-find");
      await typeInto(boardEntry(page).locator("[data-board-find]"), "disk space");
      expect(await boardView(page)).toBe("asks");
      await expect(boardEntry(page).locator("[data-board-ask]")).toHaveCount(1);
      await expect(boardEntry(page).locator('[data-board-ask="ask-computers"]')).toBeVisible();
      await expect(boardViewCount(page, "asks")).toHaveText("1");
    });

    await test.step("Enter on a task line opens its record", async () => {
      await pressKey(askTaskLine(page, "ask-computers", "FM-5"), "Enter");
      await expect(recordCard(page)).toBeVisible();
      await expect(page.locator(SHOWN_ENTRY)).toHaveAttribute(
        "data-stage-entry-id",
        "record:computers",
      );
    });
  } finally {
    await close();
  }
});
