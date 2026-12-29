import { expect, test } from "@playwright/test";
import type { TaskDetail } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import { providerMessages } from "./providerRequest";
import { expectRecordBody, hideRecord, recordBarButton, recordCard } from "./rails";
import {
  ANSWER_BESIDE_MARKER,
  ANSWER_CARD_TITLE,
  answerTwoCards,
  PLAN_CARD_TITLE,
  PLAN_CHOICE,
  PRIVATE_CARD_TITLE,
  PRIVATE_CHOICE,
  TWO_CARDS_MARKER,
  TWO_CARDS_TITLE,
} from "./scenarios/answerTwoCards";
import { showCard, shownCard } from "./stack";
import { runFromSearch } from "./windowKeys";

/**
 * Outside request #1940, as the captain approved it: a task stays open while
 * another card on it still asks, their choice acts at once, and answering the
 * last card closes the task. Before it, choosing on the plan closed the task
 * and took the privacy question, and its button, off the screen.
 */
test("choosing on one of an answer task's two cards leaves the other working, and the last choice closes the task", async () => {
  const own = await launchApp({
    withMockProvider: true,
    scenarios: [answerTwoCards],
    userDataDir: scratchDir("infinitary-answer-two-cards-"),
  });
  try {
    const { page, mockProvider } = own;
    await promptInput(page).fill(`${TWO_CARDS_MARKER} ${TWO_CARDS_TITLE}`);
    await promptInput(page).press("Enter");
    const cards = () => page.evaluate(() => window.infinitary.cards.list());
    await expect
      .poll(async () => (await cards()).map((card) => card.title).sort(), { timeout: 30_000 })
      .toEqual([PRIVATE_CARD_TITLE, PLAN_CARD_TITLE].sort());
    const asked = (await cards()).find((card) => card.title === PRIVATE_CARD_TITLE);
    if (!asked?.taskId) throw new Error("the question names no task");
    const taskId = asked.taskId;
    const detail = (): Promise<TaskDetail> =>
      page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);

    await showCard(page, PLAN_CARD_TITLE);
    await page.screenshot({ path: test.info().outputPath("two-cards-1-both-up.png") });
    await shownCard(page, PLAN_CARD_TITLE).getByRole("button", { name: PLAN_CHOICE.label }).click();
    await expect
      .poll(async () => (await cards()).some((card) => card.title === PLAN_CARD_TITLE))
      .toBe(false);
    // The choice reached the first mate, so whatever it closes has closed.
    const served = (seat: "You are a crewmate" | "answer_task_") => {
      const texts = new Set<string>();
      for (const body of mockProvider?.requestBodies() ?? []) {
        if (body.includes("You are a crewmate") !== (seat === "You are a crewmate")) continue;
        for (const message of providerMessages(body))
          if (message.role === "user" && message.text.includes(PLAN_CHOICE.label))
            texts.add(message.text);
      }
      return [...texts];
    };
    await expect.poll(() => served("answer_task_"), { timeout: 30_000 }).toHaveLength(1);
    await page.screenshot({ path: test.info().outputPath("two-cards-2-after-first-choice.png") });

    await expect(shownCard(page, PRIVATE_CARD_TITLE)).toBeVisible();
    expect(await detail()).toMatchObject({ status: "active", closedReason: null });
    expect(served("answer_task_")[0]).toContain(PRIVATE_CARD_TITLE);
    await expect.poll(() => served("You are a crewmate"), { timeout: 30_000 }).toHaveLength(1);
    expect(served("You are a crewmate")[0]).toContain(PRIVATE_CARD_TITLE);

    await shownCard(page, PRIVATE_CARD_TITLE)
      .getByRole("button", { name: PRIVATE_CHOICE.label })
      .click();
    await expect
      .poll(detail, { timeout: 30_000 })
      .toMatchObject({ status: "done", closedReason: "answered" });
    expect(await cards()).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("two-cards-3-after-last-choice.png") });
    await test.info().attach("two-cards.json", {
      body: JSON.stringify(
        {
          task: await detail(),
          firstmate: served("answer_task_"),
          crewmate: served("You are a crewmate"),
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
  } finally {
    await own.close();
  }
});

test("Done on an answer promises a close only once no other card of its task asks", async () => {
  const own = await launchApp({
    withMockProvider: true,
    scenarios: [answerTwoCards],
    userDataDir: scratchDir("infinitary-answer-beside-question-"),
  });
  try {
    const { page } = own;
    await promptInput(page).fill(`${ANSWER_BESIDE_MARKER} ${TWO_CARDS_TITLE}`);
    await promptInput(page).press("Enter");
    const cards = () => page.evaluate(() => window.infinitary.cards.list());
    await expect
      .poll(async () => (await cards()).map((card) => card.title).sort(), { timeout: 30_000 })
      .toEqual([PRIVATE_CARD_TITLE, ANSWER_CARD_TITLE].sort());
    const taskId = (await cards())[0]?.taskId;
    if (!taskId) throw new Error("the cards name no task");
    const detail = (): Promise<TaskDetail> =>
      page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
    const { key } = await detail();
    const promisesClose = new RegExp(key);

    // The task's row brings its waiting card forward, so Show Info opens the
    // record while the answer is up.
    const openInfo = async () => {
      await runFromSearch(own.app, page, "cards.show-info");
      await expect(recordCard(page)).toHaveAttribute("data-task-record", taskId);
      await expectRecordBody(page);
    };
    const recordDone = recordBarButton(page, "next");
    const done = () =>
      shownCard(page, ANSWER_CARD_TITLE).getByRole("button", { name: "Done", exact: true });
    await showCard(page, ANSWER_CARD_TITLE);
    await done().hover();
    await page.screenshot({ path: test.info().outputPath("answer-beside-1-done-hint.png") });
    await expect(done()).not.toHaveAccessibleDescription(promisesClose);
    await openInfo();
    await recordDone.hover();
    await page.screenshot({ path: test.info().outputPath("answer-beside-2-record-hint.png") });
    await expect(recordDone).toContainText("Done");
    await expect(recordDone).not.toHaveAccessibleDescription(promisesClose);

    await hideRecord(page).click();
    await expect(recordCard(page)).toHaveCount(0);
    await showCard(page, PRIVATE_CARD_TITLE);
    await shownCard(page, PRIVATE_CARD_TITLE)
      .getByRole("button", { name: PRIVATE_CHOICE.label })
      .click();
    await showCard(page, ANSWER_CARD_TITLE);
    await expect(done()).toHaveAccessibleDescription(promisesClose);
    await openInfo();
    await expect(recordDone).toContainText("Done");
    await expect(recordDone).toHaveAccessibleDescription(promisesClose);
    await hideRecord(page).click();
    await expect(recordCard(page)).toHaveCount(0);
    await showCard(page, ANSWER_CARD_TITLE);
    expect(await detail()).toMatchObject({ status: "active", closedReason: null });
    await done().click();
    await expect
      .poll(detail, { timeout: 30_000 })
      .toMatchObject({ status: "done", closedReason: "answered" });
  } finally {
    await own.close();
  }
});
