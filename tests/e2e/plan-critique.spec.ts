import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { workPostureLabel } from "../../src/shared/workPosture";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { seedRepo } from "./githubStub";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot, windowShot } from "./pictures";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { pressRow } from "./rails";
import {
  PLAN_CRITIQUE_APPROVE,
  PLAN_CRITIQUE_BLOCK_WORDS,
  PLAN_CRITIQUE_BLOCKED_REASON,
  PLAN_CRITIQUE_CARD_TITLE,
  PLAN_CRITIQUE_CRITIC_REPORT,
  PLAN_CRITIQUE_FOLD,
  PLAN_CRITIQUE_HOLD_WORDS,
  PLAN_CRITIQUE_MARKER,
  PLAN_CRITIQUE_REPLY,
  PLAN_CRITIQUE_REPLY_ANSWER,
  PLAN_CRITIQUE_REPLY_REVISION,
  planCritique,
} from "./scenarios/planCritique";
import { cardReply, shownCard, shownEntry } from "./stack";
import { commandSearch, pressWindowKey } from "./windowKeys";

/**
 * Critique on a plan card (#426's plan, part critique-button;
 * docs/delivery-rigor.md, "Critiquing a plan"): a ready plan card offers
 * Critique left of its default, so ⌘2 presses it; the press closes and
 * approves nothing and starts a critic, whose typed verdict reaches the
 * planner once; the planner revises the same card, and its Critique line
 * says the critique read an earlier version and offers Critique again.
 * INF-16580's part critique-sends-card-away, the captain's words: "dismiss
 * the plan card and let it come back when critique is done" - the press
 * takes the card off the stack at once, its thread says the critique
 * started with the words sent, and the card comes back revised, its
 * Critique line last in the body behind a state dot. While the critique
 * runs, the task leaves Waiting on you and its row names the critique's
 * model; the card brought forward early shows its running line, stays up
 * through a reply and the planner's answer, and its default still answers
 * the plan. A critique that did not run sends the card back at once.
 *
 * Real: the app, the card, its footer and keys, the press, the critique's
 * start, routing and record, the verdict's intake and the planner's wake.
 * Stand-ins: the models (the mock provider): a scripted critic and planner
 * prove the host's side only; how a real critic reads a plan is scored by
 * the eval under `tests/plan-critique-eval/`.
 *
 * Pictures land in SHOT_DIR when it is set, and the release note's hero
 * pair in HERO_DIR.
 */

const SHOTS = process.env.SHOT_DIR;
const PRESS_WORDS = "Look hard at the docs part";

/** A fresh app with one ready plan card shown, from the scripted planner, and its task's id. */
async function planCardUp(): Promise<{
  launched: Awaited<ReturnType<typeof launchApp>>;
  taskId: string;
}> {
  const userDataDir = scratchDir("infinitary-plan-critique-");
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
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [planCritique],
    userDataDir,
  });
  const { page, app } = launched;
  await resizeWindow(app, page, { width: 1200, height: 900 });
  const input = promptInput(page);
  await input.click();
  await input.fill(`${PLAN_CRITIQUE_MARKER} meterlab first paint`);
  await input.press("Enter");
  await expect(shownCard(page, PLAN_CRITIQUE_CARD_TITLE)).toBeVisible({
    timeout: 60_000,
  });
  const taskId = await page.evaluate(async (title) => {
    const board = await window.infinitary.tasks.board();
    return board.tasks.find((task) => task.title.includes(title))?.id;
  }, "meterlab first paint");
  if (!taskId) throw new Error("no planning task");
  return { launched, taskId };
}

/** The planning task's row as the board reads it. */
async function plannerRow(page: Page, taskId: string) {
  return page.evaluate(
    async (id) => (await window.infinitary.tasks.board()).tasks.find((task) => task.id === id),
    taskId,
  );
}

test("Critique on a ready plan card sends it away, starts a critique, closes nothing, and the card comes back revised", async () => {
  const { launched, taskId } = await planCardUp();
  try {
    const { page, app } = launched;

    // The ready plan card offers Critique, right before its default.
    const card = shownCard(page, PLAN_CRITIQUE_CARD_TITLE);
    const critique = shownEntry(page).getByRole("button", {
      name: m.cardPlanCritique(),
      exact: true,
    });
    const approve = shownEntry(page).getByRole("button", {
      name: PLAN_CRITIQUE_APPROVE,
    });
    await expect(critique).toBeVisible();
    const [critiqueBox, approveBox] = [await critique.boundingBox(), await approve.boundingBox()];
    expect(critiqueBox && approveBox && critiqueBox.x < approveBox.x).toBe(true);
    if (SHOTS) await regionShot(card, `${SHOTS}/after-plan-card-ready.png`);

    // ⌘2 presses Critique, with the words in the card's reply field; the card leaves the stack at once.
    await cardReply(page).field.fill(PRESS_WORDS);
    await pressWindowKey(app, "2", ["meta"]);
    await expect(card).toHaveCount(0);
    if (SHOTS) {
      // The card fades out in its own leaving layer; the picture waits until it is gone.
      await expect(page.locator("[data-card-layer-leaving]")).toHaveCount(0);
      await windowShot(page, `${SHOTS}/after-plan-card-pressed.png`);
    }

    // The critic's verdict reaches the planner once, the planner revises the same card, and it comes back.
    await expect(card).toBeVisible({ timeout: 60_000 });
    await expect(
      cardBody(page, PLAN_CRITIQUE_CARD_TITLE).getByText(PLAN_CRITIQUE_FOLD),
    ).toBeVisible({ timeout: 60_000 });
    // The Critique line is the body's last part, just above the reply field and buttons, behind its dot.
    const line = cardBody(page, PLAN_CRITIQUE_CARD_TITLE).locator("[data-inf-plan-critique]");
    await expect(line).toContainText(
      (m.cardPlanCritiqueEarlier({ model: "" }).split(",")[1] ?? "").trim(),
    );
    expect(
      await line.evaluate((el) => {
        const all = [...el.ownerDocument.body.querySelectorAll<HTMLElement>("*")];
        return all
          .slice(all.indexOf(el as HTMLElement) + 1)
          .filter((node) => !el.contains(node) && node.getClientRects().length > 0)
          .map((node) => node.tagName);
      }),
    ).toEqual([]);
    // A critique that read an earlier version draws its dot idle.
    await expect(line).toHaveAttribute("data-state", "idle");
    await expect(
      shownEntry(page).getByRole("button", { name: m.cardPlanCritiqueAgain(), exact: true }),
    ).toBeVisible();
    // The press wrote its line in the card's thread, with the words sent with it.
    await expect(
      shownEntry(page).getByText(m.cardPlanCritiqueStartedWords({ words: PRESS_WORDS })),
    ).toBeVisible();
    if (SHOTS) await regionShot(shownEntry(page), `${SHOTS}/after-plan-card-revised.png`);
    if (process.env.HERO_DIR)
      await heroShot(app, page, {
        region: shownEntry(page),
        name: "plan-critique-sends-card-away",
        dir: process.env.HERO_DIR,
      });

    const detail = await page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
    // The press resolved nothing: the planning task is open and its card was never answered.
    expect(detail.status).not.toBe("done");
    expect(detail.events.some((event) => event.kind === "card_resolved")).toBe(false);
    const notes = detail.events.map((event) => event.text ?? "");
    expect(
      notes.some((text) =>
        text.includes("the plan's critique finished: 1 serious, 1 worth raising"),
      ),
    ).toBe(true);
    const critiqueId = await page.evaluate(async () => {
      const board = await window.infinitary.tasks.board();
      return board.tasks.find((task) => task.title.startsWith("Critique:"))?.id;
    });
    const critic = await page.evaluate(
      (id) => window.infinitary.tasks.detail(id),
      critiqueId as string,
    );
    // The critique is a review child of the planner that closed on its one verdict.
    expect(critic).toMatchObject({
      status: "done",
      outcome: PLAN_CRITIQUE_CRITIC_REPORT,
    });
  } finally {
    await launched.close();
  }
});

/** Presses Critique with words that keep the critic's step open, so the critique runs on, and the card leaves. */
async function critiqueHeld(launched: Awaited<ReturnType<typeof launchApp>>): Promise<void> {
  const { page, app } = launched;
  await cardReply(page).field.fill(PLAN_CRITIQUE_HOLD_WORDS);
  await pressWindowKey(app, "2", ["meta"]);
  await expect(shownCard(page, PLAN_CRITIQUE_CARD_TITLE)).toHaveCount(0);
}

/** The away card's Critique line says the critique runs. */
async function expectRunningLine(page: Page): Promise<void> {
  const line = cardBody(page, PLAN_CRITIQUE_CARD_TITLE).locator("[data-inf-plan-critique]");
  await expect(line).toContainText(m.cardPlanCritiqueRunning({ model: "" }).split(" on ")[0] ?? "");
  await expect(line).toHaveAttribute("data-state", "running");
}

test("A plan card away for its running critique leaves Waiting on you, opens early from command search with its running line, stays up revised through a reply and still approves", async () => {
  const { launched, taskId } = await planCardUp();
  try {
    const { page, app } = launched;
    const card = shownCard(page, PLAN_CRITIQUE_CARD_TITLE);
    const cardId = await page.evaluate(
      async (title) => (await window.infinitary.cards.list()).find((c) => c.title === title)?.id,
      PLAN_CRITIQUE_CARD_TITLE,
    );
    if (!cardId) throw new Error("no plan card");

    // The scripted critic's step stays open on the model, so the critique runs on.
    await critiqueHeld(launched);

    // Its row leaves Waiting on you and says the critique runs, naming the model.
    const running = new RegExp(
      `^${m.taskPostureCritique({ model: "\u0000" }).replace("\u0000", ".+")}$`,
    );
    await expect
      .poll(async () => {
        const row = await plannerRow(page, taskId);
        return (
          row && {
            needsYou: row.flags.needsYou,
            posture: row.workPosture && workPostureLabel(row.workPosture),
          }
        );
      })
      .toEqual({ needsYou: false, posture: expect.stringMatching(running) });
    if (SHOTS) {
      await expect(page.locator("[data-card-layer-leaving]")).toHaveCount(0);
      await windowShot(page, `${SHOTS}/after-plan-card-running-row.png`);
    }

    // Command search lists it as away for its critique, and choosing it brings it forward before the critique is in.
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await expect(search.field).toBeFocused();
    await search.field.fill("meter");
    const row = search.dialog.locator(`[role="option"][data-command-card="${cardId}"]`);
    await expect(row).toContainText(m.shellCardSearchAway());
    await row.click();
    await expect(search.dialog).toHaveCount(0);
    await expect(card).toBeVisible();
    await expectRunningLine(page);
    const line = cardBody(page, PLAN_CRITIQUE_CARD_TITLE).locator("[data-inf-plan-critique]");
    if (SHOTS) {
      // The line sits last in a body taller than the card, so the picture scrolls to it.
      await line.scrollIntoViewIfNeeded();
      await regionShot(shownEntry(page), `${SHOTS}/after-plan-card-opened-early.png`);
    }

    // A reply under it reaches the planner, which answers and revises the card; that turn's
    // close-out brings the revision up and leaves the card on the stack while the critique runs.
    await cardReply(page).field.fill(PLAN_CRITIQUE_REPLY);
    await cardReply(page).send.click();
    await expect(shownEntry(page).getByText(PLAN_CRITIQUE_REPLY_ANSWER)).toBeVisible({
      timeout: 60_000,
    });
    await expect.poll(async () => (await plannerRow(page, taskId))?.activity).toBe("idle");
    await expect(
      cardBody(page, PLAN_CRITIQUE_CARD_TITLE).getByText(PLAN_CRITIQUE_REPLY_REVISION),
    ).toBeVisible();
    await expect(card).toBeVisible();
    const after = await plannerRow(page, taskId);
    expect(after?.workPosture && workPostureLabel(after.workPosture)).toMatch(running);
    const critique = await page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
    expect(critique.status).not.toBe("done");

    // The default still answers the plan while the critique runs.
    await shownEntry(page).getByRole("button", { name: PLAN_CRITIQUE_APPROVE }).click();
    await expect
      .poll(async () =>
        (await page.evaluate((id) => window.infinitary.tasks.detail(id), taskId)).events.some(
          (event) => event.kind === "card_resolved",
        ),
      )
      .toBe(true);
  } finally {
    await launched.close();
  }
});

test("A plan card away for its running critique opens early from its task's row", async () => {
  const { launched, taskId } = await planCardUp();
  try {
    const { page } = launched;
    await critiqueHeld(launched);
    await expect.poll(async () => (await plannerRow(page, taskId))?.awayCardId).toBeTruthy();
    const key = (await plannerRow(page, taskId))?.key as string;
    // The Tasks row brings the away card forward, as it shows a task's waiting decision.
    await pressRow(page, key);
    await expect(shownCard(page, PLAN_CRITIQUE_CARD_TITLE)).toBeVisible();
    await expectRunningLine(page);
    await expect.poll(async () => (await plannerRow(page, taskId))?.awayCardId).toBeUndefined();
  } finally {
    await launched.close();
  }
});

test("A plan card whose critique did not run comes back at once with Critique and the reason", async () => {
  const { launched } = await planCardUp();
  try {
    const { page, app } = launched;
    await cardReply(page).field.fill(PLAN_CRITIQUE_BLOCK_WORDS);
    await pressWindowKey(app, "2", ["meta"]);
    const card = shownCard(page, PLAN_CRITIQUE_CARD_TITLE);
    const line = cardBody(page, PLAN_CRITIQUE_CARD_TITLE).locator("[data-inf-plan-critique]");
    await expect(line).toContainText(PLAN_CRITIQUE_BLOCKED_REASON, {
      timeout: 60_000,
    });
    await expect(card).toBeVisible();
    await expect(line).toHaveAttribute("data-state", "warn");
    await expect(
      shownEntry(page).getByRole("button", {
        name: m.cardPlanCritique(),
        exact: true,
      }),
    ).toBeVisible();
    if (SHOTS) {
      // The line sits last in a body taller than the card, so the picture scrolls to it.
      await line.scrollIntoViewIfNeeded();
      await regionShot(shownEntry(page), `${SHOTS}/after-plan-card-not-run.png`);
    }
  } finally {
    await launched.close();
  }
});
