import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import {
  expandDock,
  expectRecordBody,
  hideRecord,
  pressRow,
  recordBar,
  recordBarButton,
  recordCard,
} from "./rails";
import {
  NAMED_WAKE_CARD_ID,
  NAMED_WAKE_HEARD,
  NAMED_WAKE_PROMPT,
  NAMED_WAKE_REPORT,
  NAMED_WAKE_TITLE,
  namedTaskWake,
} from "./scenarios/namedTaskWake";

/**
 * INF-16227, part card-facts-wake, from the captain's chair: a crewmate's open
 * decision card says a task waits for other work. When the captain drops that
 * task from its record, the card's crewmate hears once which task changed and
 * how, and nothing is drawn on the card. The served words are the unit tests'
 * to own; this reads that the running app delivers them to the card's author.
 */

async function openRecord(page: Page, key: string, id: string): Promise<void> {
  await pressRow(page, key);
  await expect(recordCard(page)).toHaveAttribute("data-task-record", id);
  await expect(recordCard(page)).toHaveCSS("opacity", "1");
  await expectRecordBody(page);
}

test("a task an open card names is dropped, and the card's crewmate hears it once", async () => {
  const userDataDir = scratchDir("infinitary-named-task-wake-");
  const db = openDatabase(userDataDir);
  // TaskService performs boot recovery in its constructor, so construct it only before launch.
  const tasks = new TaskService({ db });
  const worktreeDir = join(userDataDir, "worktrees", "named");
  mkdirSync(worktreeDir, { recursive: true });
  const named = seedTask(tasks, {
    id: "named",
    title: "Build the design guidance the contributor asked for",
    status: "idle",
    worktreeDir,
    outcome: "Waiting for its basis to merge.",
  });
  const evidence = (name: string) => test.info().outputPath(name);
  db.pragma("query_only = ON");
  const app = await launchApp({ withMockProvider: true, scenarios: [namedTaskWake], userDataDir });
  const { page } = app;
  let authorId = "";
  try {
    const input = promptInput(page);
    await input.fill(`${NAMED_WAKE_PROMPT} ${named.key}`);
    await input.press("Enter");
    await expect
      .poll(
        async () => {
          const board = await page.evaluate(() => window.infinitary.tasks.board());
          authorId = board.tasks.find((task) => task.title === NAMED_WAKE_TITLE)?.id ?? "";
          return authorId;
        },
        { timeout: 30_000 },
      )
      .not.toBe("");
    await expect
      .poll(() => tasks.get(authorId)?.outcome, { timeout: 30_000 })
      .toBe(NAMED_WAKE_REPORT);
    const cardOf = async () =>
      (await page.evaluate(() => window.infinitary.cards.list())).find(
        (card) => card.id.endsWith(NAMED_WAKE_CARD_ID) && card.taskId === authorId,
      );
    await expect.poll(cardOf, { timeout: 30_000 }).toBeDefined();
    const before = await cardOf();
    const steers = () =>
      tasks
        .timeline(authorId)
        .filter((event) => event.kind === "steered" && event.actor === "supervisor");
    expect(steers()).toEqual([]);
    await waitForFirstmateIdle(page);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: evidence("named-task-wake-card-open.png") });

    // The captain drops the named task from its record.
    await expandDock(page, "now");
    await openRecord(page, named.key, named.id);
    await recordBarButton(page, "end").click();
    await expect(recordBar(page)).toHaveAttribute("data-record-footer", "confirm");
    await recordBarButton(page, "next").click();
    await expect.poll(() => tasks.get(named.id)?.status, { timeout: 30_000 }).toBe("dropped");
    if ((await recordCard(page).count()) > 0) await hideRecord(page).click();

    await expect
      .poll(() => tasks.get(authorId)?.outcome ?? "", { timeout: 30_000 })
      .toContain(NAMED_WAKE_HEARD);
    const outcome = tasks.get(authorId)?.outcome ?? "";
    expect(outcome).toContain(`names ${named.key} "${named.title}". At `);
    expect(outcome).toContain(
      `, ${named.key} was dropped. You last revised the card before that, at `,
    );
    expect(steers()).toHaveLength(1);
    expect(steers()[0]?.text).toContain(named.key);
    // Nothing is drawn on the card: its body is the crewmate's own.
    expect((await cardOf())?.body).toBe(before?.body);
    await waitForFirstmateIdle(page);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: evidence("named-task-wake-heard.png") });
    writeFileSync(
      evidence("named-task-wake-record.json"),
      JSON.stringify({ timeline: tasks.timeline(authorId), card: await cardOf() }, null, 2),
    );
  } finally {
    writeFileSync(
      evidence("named-task-wake-requests.json"),
      JSON.stringify(app.mockProvider?.requestBodies() ?? [], null, 2),
    );
    await app.close();
    db.close();
  }
});
