import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { recordAttentionWaits, taskWaitSummary, taskWaitText } from "../../src/shared/taskWaits";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { overflows } from "./layout";
import { regionShot } from "./pictures";
import { expandDock, expectRecordBody, nowFrame, nowRow, recordCard } from "./rails";
import { boardTile, openBoardButton } from "./taskBoard";
import { focusOn, pressKey } from "./windowKeys";

/** Nightly product audit finding 4: read what a task waits for without asking why it has not started.
 * Real task records, graph links and local timestamps; the model is the launcher's offline stand-in.
 * INF-2215 retains the Tasks line, groups board waits and reconciles full dates into the record.
 * Completion is the prerequisite on every surface, with recorded dates in full detail, reached by keyboard.
 * The hermetic desktop launcher owns the only shared resource, its windowless Electron process.
 */
test("a queued task names its prerequisite and time on every task surface", async () => {
  const userDataDir = scratchDir("infinitary-queue-wait-");
  const db = openDatabase(userDataDir);
  // A wait's time names its day only when that day is not today, and the app reads today from a
  // minute clock (useMinute) that can trail this test's by up to a minute, so around midnight the
  // two could disagree on today (INF-4246). These tasks and their link were written yesterday, so
  // every wait recorded here is off today on both clocks.
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const tasks = new TaskService({
    db,
    repos: { get: () => undefined },
    now: () => yesterday.getTime(),
  });
  const plan = seedTask(tasks, {
    id: "plan",
    title: "Review the project plan",
    status: "queued",
    startPolicy: "on-request",
  });
  const build = seedTask(tasks, {
    id: "build",
    title: "Build the approved project",
    status: "queued",
  });
  tasks.graph.link(plan.id, build.id, "blocks", "firstmate");
  db.close();
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  const { page } = launched;
  try {
    const detail = await page.evaluate((id) => window.infinitary.tasks.detail(id), build.id);
    const line = detail.queueWait?.line;
    expect(line).toContain(plan.key);
    expect(detail.queueWait?.since).toBeGreaterThanOrEqual(build.createdAt);
    expect(line).toBeTruthy();
    if (!line) throw new Error("The queued task has no start-wait fact");
    await expandDock(page, "now");
    await expect(nowRow(page, build.key).locator("[data-now-queue-wait]")).toHaveText(line);
    const backlog = nowFrame(page).locator('[data-now-group-header="backlog"]');
    await focusOn(backlog);
    await pressKey(backlog, "Enter");
    const planDetail = await page.evaluate((id) => window.infinitary.tasks.detail(id), plan.id);
    const go = planDetail.queueWait?.line;
    expect(go).toBeTruthy();
    // Captain's card review: Backlog stays compact; only Queued adds the wait line.
    await expect(nowRow(page, plan.key)).toBeVisible();
    await expect(nowRow(page, plan.key).locator("[data-now-queue-wait]")).toHaveCount(0);
    await expect(nowRow(page, build.key).locator("[data-now-queue-wait]")).toHaveText(line);
    if (test.info().repeatEachIndex === test.info().project.repeatEach - 1) {
      await regionShot(
        page.locator('[data-side-panel="now"]'),
        test.info().outputPath("queued-and-compact-backlog.png"),
      );
    }
    await focusOn(openBoardButton(page));
    await pressKey(openBoardButton(page), "Enter");
    const summary = taskWaitSummary(detail.waits ?? [], Date.now());
    if (!summary) throw new Error("The queued task has no grouped wait facts");
    const tile = boardTile(page, build.key);
    const wait = tile.locator("[data-board-wait]");
    // The captain's pick of the board that opens on its tasks: each fact once, so a tile
    // never repeats its column's name, and backlog work that only waits for Start says neither.
    await expect(wait).toHaveText(summary.names);
    // INF-6805: a wait with no recorded event shows no time, never "time unknown".
    expect(summary.event).toBeNull();
    await expect(wait.locator("[data-board-wait-event]")).toHaveCount(0);
    expect(await overflows(tile.locator("[data-board-status]"))).toBe(0);
    await expect(boardTile(page, plan.key)).toBeVisible();
    await expect(boardTile(page, plan.key).locator("[data-board-status]")).toHaveCount(0);
    await focusOn(boardTile(page, build.key));
    await pressKey(boardTile(page, build.key), "Enter");
    await expectRecordBody(page);
    const waits = recordAttentionWaits(detail);
    expect(waits).toHaveLength(1);
    expect(waits[0]?.taskKeys).toEqual([plan.key]);
    expect(waits[0]?.since).toBe(detail.queueWait?.since);
    await expect(recordCard(page).locator("[data-record-attention-title]")).toHaveText(
      waits.map((wait) => taskWaitText(wait, Date.now())).join("; "),
    );
  } finally {
    await launched.close();
  }
});
