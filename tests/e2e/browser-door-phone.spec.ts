import { type Browser, chromium, expect, type Page, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody, panelBody } from "./frames";
import { launchApp } from "./launch";
import { pairTab } from "./pairedBrowser";
import { readSavedData } from "./savedData";
import { shownCard, shownEntry } from "./stack";

/**
 * The phone layout in a real paired tab (docs/browser-door.md, "On a phone's
 * screen"), from the approved plan for opening the first mate in a browser,
 * part 4: at a phone's 393 x 852 the tab shows the iPhone app's screens. A
 * finger on a card's body, which the door's frame keeps from the page, turns
 * the card under the door's own policy; Tasks shows the captain's tasks, with
 * search as its only button; Settings says the first mate's computer is live; and a choice pressed on
 * the phone reaches the first mate's computer. The layout itself is
 * tests/browser/phone-layout.test.tsx's.
 */

const FIRST = "Choose the harbour for Friday";
const SECOND = "Read the tide table";
const TASK = "Paint the harbour wall";

/** Drags one finger sideways over the shown card's body, as a phone sends it. */
async function swipeBody(tab: Page, title: string, dx: number): Promise<void> {
  const box = await cardBody(tab, title).locator("p").first().boundingBox();
  if (!box) throw new Error(`${title} drew no body`);
  const from = { x: 196, y: box.y + box.height / 2 };
  const input = await tab.context().newCDPSession(tab);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
    input.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: from.y }],
    });
  await send("touchStart", from.x);
  for (let step = 1; step <= 8; step++) await send("touchMove", from.x + (dx * step) / 8);
  await send("touchEnd");
  await input.detach();
}

test("a paired phone shows the iPhone app's screens, and a finger on a card's body turns it", async () => {
  const userDataDir = scratchDir("infinitary-browser-phone-");
  const db = openDatabase(userDataDir);
  const cards = new CardStore(db);
  for (const [index, title] of [FIRST, SECOND].entries())
    cards.upsert({
      id: `harbour-${index + 1}`,
      title,
      author: "firstmate",
      meta: "firstmate",
      priority: 50 - index,
      body: "<p>The east harbour has room on Friday; the west one is full until Sunday.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [{ id: "east", label: "Take the east harbour", default: true }],
    });
  seedTask(new TaskService({ db, strict: true }), {
    id: "harbour-wall",
    title: TASK,
    status: "queued",
    startPolicy: "on-request",
  });
  db.close();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_BROWSER_DOOR_PORT: String(await claimedPort()) },
  });
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    const tab = await browser.newPage({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
    });
    await pairTab(launched.page, tab);
    await expect(shownCard(tab, FIRST)).toBeVisible();
    await expect(tab.locator("[data-rail]")).toHaveCount(0);

    await swipeBody(tab, FIRST, -170);
    await expect(shownCard(tab, SECOND)).toBeVisible();
    await swipeBody(tab, SECOND, 170);
    await expect(shownCard(tab, FIRST)).toBeVisible();

    await tab.getByRole("tab", { name: m.phoneTabTasks(), exact: true }).tap();
    const board = tab.locator('[data-side-panel="now"]');
    const tasks = panelBody(tab, "now");
    // e2e-frame-actions: native -- the tab is a real browser with a touch screen, and a finger reaching the panel is what this checks.
    await tasks.getByRole("button", { name: /^backlog/i }).tap();
    // The panel's own box can clip its frame to nothing, which only the viewport's reading sees.
    await expect(tasks.getByText(TASK, { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(board.locator("header").getByRole("button")).toHaveCount(1);
    await tab.getByRole("button", { name: m.phoneCommonSettings(), exact: true }).tap();
    const settings = tab.getByRole("dialog", { name: m.phoneCommonSettings(), exact: true });
    await expect(settings.locator("[data-phone-open=computer]")).toContainText(m.phoneReachLive());
    await settings.getByRole("button", { name: m.phoneCommonDone(), exact: true }).tap();

    await tab.getByRole("tab", { name: m.phoneTabHome(), exact: true }).tap();
    await shownEntry(tab).getByRole("button", { name: "Take the east harbour", exact: true }).tap();
    await expect(shownCard(tab, SECOND)).toBeVisible();
    await expect
      .poll(() =>
        readSavedData(userDataDir, (saved) =>
          saved.prepare("SELECT chosen_action FROM cards WHERE id = ?").get("harbour-1"),
        ),
      )
      .toEqual({ chosen_action: "east" });
  } finally {
    await browser?.close();
    await launched.close();
  }
});
