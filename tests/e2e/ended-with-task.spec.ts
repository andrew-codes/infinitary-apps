import { expect, test } from "@playwright/test";
import { taskEndedLineOf } from "../../src/shared/endedCard";
import type { TaskDetail } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { heroShot, windowShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  ENDED_TASK_CARD_TITLE,
  ENDED_TASK_CHOICE,
  ENDED_TASK_MOVED,
  ENDED_TASK_PROMPT,
  ENDED_TASK_SENTENCE,
  endedWithTask,
} from "./scenarios/endedWithTask";
import {
  closeEndedCard,
  endedLine,
  expectCardSeen,
  expectEndedCard,
  shownCard,
  shownEntry,
} from "./stack";

/**
 * A task that ends before the captain answers its question leaves the card
 * in front of them, marked ended, until they close it. The intent is an
 * outside report: a task closed while its card still held the button for an
 * action the person had asked for, and the card and the action vanished with
 * nothing said. The captain's pick on its plan: "The card stays, marked
 * ended, until you close it". The real first mate turn, crewmate session,
 * close and window run; the stand-in supplies only the two models' words.
 */
test("a question whose task closes unanswered stays on the stage, says what ended it and that nothing was done, and leaves with one Close", async () => {
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [endedWithTask],
    userDataDir: scratchDir("infinitary-ended-with-task-"),
  });
  const { app, page } = launched;
  const evidence = (name: string) => test.info().outputPath("evidence", name);
  try {
    await promptInput(page).fill(`${ENDED_TASK_PROMPT} the harbour charts`);
    await promptInput(page).press("Enter");
    await expect(shownCard(page, ENDED_TASK_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
    await expectCardSeen(page, ENDED_TASK_CARD_TITLE);
    const list = () => page.evaluate(() => window.infinitary.cards.list());
    const card = (await list()).find((entry) => entry.title === ENDED_TASK_CARD_TITLE);
    if (!card?.taskId) throw new Error("the question never reached the stack");
    const taskId = card.taskId;
    const detail = (): Promise<TaskDetail> =>
      page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
    await expect.poll(detail, { timeout: 30_000 }).toMatchObject({ activity: "idle" });
    await windowShot(page, evidence("question-open.png"));

    await promptInput(page).fill(ENDED_TASK_MOVED);
    await promptInput(page).press("Enter");
    await expect
      .poll(detail, { timeout: 30_000 })
      .toMatchObject({ status: "dropped", closedReason: "discarded" });
    const { key } = await detail();
    // What the stage shows once the task closed, whichever way the next check goes.
    await windowShot(page, evidence("task-closed.png"));

    await expectEndedCard(page, ENDED_TASK_CARD_TITLE);
    await expect(endedLine(page)).toContainText(
      taskEndedLineOf(key, { kind: "dropped" }, ENDED_TASK_SENTENCE).line,
    );
    await expect(shownEntry(page).getByRole("button", { name: ENDED_TASK_CHOICE })).toHaveCount(0);
    // One ending, one card: no closing note went up beside it.
    expect((await list()).filter((entry) => entry.taskId === taskId).map((up) => up.id)).toEqual([
      card.id,
    ]);
    await heroShot(app, page, {
      region: shownEntry(page),
      name: "ended-with-task",
      dir: test.info().outputPath("evidence"),
    });

    await closeEndedCard(page, ENDED_TASK_CARD_TITLE);
    expect((await list()).filter((entry) => entry.taskId === taskId)).toEqual([]);
  } finally {
    await launched.close();
  }
});
