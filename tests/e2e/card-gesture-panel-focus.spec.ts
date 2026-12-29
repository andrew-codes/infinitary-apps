import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { type Card, SETTLE_FACTS_OPEN } from "../../src/shared/cards";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { DEMO_CARD_TITLE } from "./crewCards";
import { cardBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { atRest, pressPointer, resizeWindow } from "./layout";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { panelHeaderButton } from "./panelCards";
import { promptInput } from "./prompt";
import { expandDock, nowFrame } from "./rails";
import { DEMO_PROMPT_MARKER, demoCard } from "./scenarios/demoCard";
import { factsStrip, showCard, shownCard } from "./stack";
import { commandSearch, pressWindowKey } from "./windowKeys";

/**
 * Outside reports #1924 and #1575: Play on a card's demo, a picture in it and
 * a merge card's pull request link did nothing after focus had been in the
 * Tasks panel. A press on a panel's header button, or command search closing
 * back into the panel, puts focus on the panel's frame by the shell's own
 * move; the captain's next click moves Chromium's focus straight into the
 * card's frame while the window's page goes on naming the panel's. A card's
 * gesture reads where Chromium keeps focus then, as a panel's does
 * (`frameHoldsFocus`; batch-panel-controls.spec.ts holds the mirror case).
 *
 * Every press is Chromium's own routed pointer (`pressPointer`), in a window
 * wide enough that the Tasks panel sits beside the card.
 */

const WINDOW = { width: 1800, height: 1100 };

/** Whether the window's page names a side panel's frame as its focused element: the state the reports start from. */
async function pageNamesPanelFrame(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const named = document.activeElement;
    return named instanceof HTMLIFrameElement && named.closest("[data-side-panel]") !== null;
  });
}

test("Play and a picture on a card open on the first press after focus sat in the Tasks panel", async () => {
  test.setTimeout(3 * 60_000);
  const launched: LaunchedApp = await launchApp({
    withMockProvider: true,
    scenarios: [demoCard],
    gpuBenchmarking: true,
  });
  const { page, app } = launched;
  try {
    await resizeWindow(app, page, WINDOW);
    const input = promptInput(page);
    await input.click();
    await input.fill(`${SPAWN_PROMPT_MARKER} ${DEMO_PROMPT_MARKER}`);
    await input.press("Enter");
    await expect(shownCard(page, DEMO_CARD_TITLE)).toBeVisible({ timeout: 60_000 });
    await expandDock(page, "now");
    await showCard(page, DEMO_CARD_TITLE);
    const body = cardBody(page, DEMO_CARD_TITLE);
    const play = body.getByRole("button", { name: /^Play the demo/ });
    const picture = body.locator("figure:not([data-inf-demo]) img").first();
    await expect(play).toBeVisible();
    await expect(picture).toBeVisible();
    const viewer = page.locator("[data-picture-viewer]");
    // The person scrolls the card to what they will press before they use the panel. A press
    // right after the card scrolled can reach the window's page instead of the card's frame,
    // before Chromium has drawn the frame where it now stands.
    const bringIntoView = async (target: Locator) => {
      await target.scrollIntoViewIfNeeded();
      await atRest(shownCard(page, DEMO_CARD_TITLE));
    };
    const opensOnFirstPress = async (target: Locator) => {
      await pressPointer(page, target);
      await expect(viewer).toBeVisible();
      await pressWindowKey(app, "Escape");
      await expect(viewer).toHaveCount(0);
    };

    // A press on the Tasks panel's Search button focuses the panel's frame by the shell's move.
    await bringIntoView(play);
    await pressPointer(page, panelHeaderButton(page, "now", "search"));
    const query = nowFrame(page).locator("[data-now-query]");
    await expect(query).toBeVisible();
    await expect.poll(() => pageNamesPanelFrame(page)).toBe(true);
    await opensOnFirstPress(play);

    // The same from the Group button, with a picture.
    await bringIntoView(picture);
    await pressPointer(page, panelHeaderButton(page, "now", "group"));
    await expect.poll(() => pageNamesPanelFrame(page)).toBe(true);
    await opensOnFirstPress(picture);

    // A plain click in the panel, then command search opened and closed back into it. The press
    // on the card's title first puts focus in the window's own page: closing the viewer gave the
    // card's frame focus by the shell's move, so the page would go on naming the card.
    await bringIntoView(play);
    await pressPointer(page, shownCard(page, DEMO_CARD_TITLE).locator("[data-card-title]"));
    await pressPointer(page, query);
    await expect.poll(() => pageNamesPanelFrame(page)).toBe(true);
    await pressWindowKey(app, "k", ["meta"]);
    await expect(commandSearch(page).dialog).toBeVisible();
    await pressWindowKey(app, "Escape");
    await expect(commandSearch(page).dialog).toHaveCount(0);
    await expect.poll(() => pageNamesPanelFrame(page)).toBe(true);
    await opensOnFirstPress(play);
  } finally {
    await launched.close();
  }
});

const PR = "https://github.com/octo/meterlab/pull/58";
const MERGE_TITLE = "The meter fix is ready to merge";
const TASK = "task-meter-fix";

function mergeCard(): Card {
  return {
    id: "card-meter-fix",
    taskId: TASK,
    author: "crewmate",
    meta: "crewmate",
    priority: 30,
    title: MERGE_TITLE,
    // The host writes its fact strip where its marker stands.
    body: `<h2>Why</h2><p>The meter read the wrong unit.</p>${SETTLE_FACTS_OPEN}</div>`,
    status: "ready",
    createdAt: Date.now(),
    actions: [
      {
        id: "merge",
        label: "Merge the pull request",
        default: true,
        effect: { kind: "merge", after: "close" },
      },
      { id: "discard", label: "Discard", effect: { kind: "settle", mode: "discard" } },
    ],
  };
}

test("a merge card's pull request link opens on the first press after focus sat in the Tasks panel", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = scratchDir("infinitary-card-gesture-panel-focus-");
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db });
    // A finished crewmate with its working copy kept, so the app does not start it again and
    // move the strip's cells under the press (card-facts-link.spec.ts).
    const worktreeDir = join(userDataDir, "worktrees", TASK);
    mkdirSync(worktreeDir, { recursive: true });
    seedTask(tasks, {
      id: TASK,
      title: "Fix the meter",
      status: "completed",
      worktreeDir,
      model: { provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID },
    });
    seedDelivery(tasks, TASK, {
      mode: "direct-pr",
      prNumber: 58,
      prUrl: PR,
      ci: "green",
      ciAt: Date.now() - 93_000,
      ciStartedAt: Date.now() - 20 * 60_000,
      ciFinishedAt: Date.now() - 6 * 60_000,
    });
    new CardStore(db).upsert(mergeCard());
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true, gpuBenchmarking: true });
  const { app, page } = launched;
  try {
    await resizeWindow(app, page, WINDOW);
    // The system browser, replaced by a recorder: nothing here opens a page.
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);
    await expandDock(page, "now");
    await showCard(page, MERGE_TITLE);
    const link = factsStrip(cardBody(page, MERGE_TITLE)).change.locator(`a[href="${PR}"]`);
    await expect(link).toBeVisible();
    await atRest(page.locator("[data-card-facts]"));

    await pressPointer(page, panelHeaderButton(page, "now", "search"));
    await expect(nowFrame(page).locator("[data-now-query]")).toBeVisible();
    await expect.poll(() => pageNamesPanelFrame(page)).toBe(true);
    await pressPointer(page, link);
    await expect.poll(opened).toEqual([PR]);
  } finally {
    await launched.close();
  }
});
