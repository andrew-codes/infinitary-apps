import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium, expect, test } from "@playwright/test";
import type { TaskDetail } from "@shared/tasks";
import { TAKE_CONTROL_LABEL } from "../../src/shared/taskBrowser";
import { chromiumLaunchOptions } from "../helpers/browserChromiumTemp";
import { claimedPort } from "../helpers/claimedPort";
import { launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { dropDoorConnections, pairTab } from "./pairedBrowser";
import { promptInput } from "./prompt";
import {
  expandDock,
  expectRecordBody,
  nowRow,
  pressRow,
  recordCard,
  startedLine,
  taskFact,
} from "./rails";
import { RETURN_KEPT_MARKER, returnAfterKept } from "./scenarios/returnAfterKept";
import { browserView, canvasReading, clickOnPage, closeSite, pageSays } from "./taskBrowser";

/**
 * A file button on a task's page the captain holds from a paired browser
 * (docs/browser-door.md, "What stays with the app"), from the careful
 * review's held-page-file-scenario-missing finding on the approved plan for
 * opening the first mate in a browser: the press opens that browser's own
 * picker, and the page on the first mate's computer gets the picked file.
 * The page's picture is drawn there first, and again after the connection
 * drops and comes back (the review's browser-task-page-blank finding).
 * On the way it reads a row in Tasks and in Activity, which a browser draws
 * from the door's frames (docs/browser-door.md, "Frames").
 */

const SITE = `<!doctype html><title>Sign in</title><h1>Sign in</h1>
<input type="file" id="file" style="display:none">
<button id="pick" style="font-size:20px" onclick="file.click()">Attach the receipt</button>
<button id="send" style="font-size:20px" onclick="chosen.textContent = 'Sent'">Send</button>
<p id="chosen">No file</p>
<script>file.onchange = async () => { chosen.textContent = file.files[0].name + ": " + await file.files[0].text(); };</script>`;

test("a page held from a paired browser gets the file picked in that browser", async () => {
  test.setTimeout(180_000);
  const site = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(SITE);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const title = `${RETURN_KEPT_MARKER}${url}`;
  const port = await claimedPort();
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [returnAfterKept],
    env: { INFINITARY_BROWSER_DOOR_PORT: String(port) },
  });
  const mock = launched.mockProvider;
  let browser: Browser | undefined;
  try {
    if (!mock) throw new Error("no stand-in model");
    browser = await chromium.launch(chromiumLaunchOptions({}));
    const tab = await browser.newPage();
    await pairTab(launched.page, tab);

    // The crewmate opens the page and hands it over; its next command waits for the spec.
    await promptInput(tab).fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await promptInput(tab).press("Enter");
    await expect.poll(() => mock.heldThreadAnswers(), { timeout: 90_000 }).toBeGreaterThan(0);
    const task = (await tab.evaluate(async (wanted) => {
      const row = (await window.infinitary.tasks.board()).tasks.find(
        (each) => each.title === wanted,
      );
      return row ? window.infinitary.tasks.detail(row.id) : null;
    }, title)) as TaskDetail;
    // The captain's choice on the review (2026-12-22): panels show in a browser too. Both draw
    // their own rows, read inside each panel's frame.
    await expandDock(tab, "now");
    await expect(nowRow(tab, task.key)).toBeVisible();
    await expect(startedLine(tab, task.key)).toBeVisible();
    // The tab has its own window's buttons, so the page draws none of the app's.
    await expect(tab.locator("[data-window-controls]")).toHaveCount(0);

    await pressRow(tab, task.key);
    await expect(recordCard(tab)).toHaveAttribute("data-task-record", task.id);
    await expectRecordBody(tab);
    await taskFact(recordCard(tab), "browser").locator("[data-browser-open]").click();
    const view = browserView(tab, task.id);
    await expect(view).toHaveAttribute("data-browser-state", "waiting", { timeout: 30_000 });
    await view
      .locator("[data-browser-chrome]")
      .getByRole("button", { name: TAKE_CONTROL_LABEL })
      .click();
    await expect(view).toHaveAttribute("data-browser-state", "captain", { timeout: 60_000 });

    // The page pressed below is the one Take control moved into the kept profile: a read of the
    // page it replaces, closed by the move, is never answered.
    await expect
      .poll(() =>
        tab.evaluate(async (id) => (await window.infinitary.tasks.detail(id)).browser, task.id),
      )
      .toMatchObject({ kept: true });
    // The page the captain holds is drawn in the tab before anything on it is pressed.
    const drawn = async () => (await canvasReading(tab)).frames;
    await expect.poll(drawn, { timeout: 30_000 }).toBeGreaterThan(0);

    const opened = tab.waitForEvent("filechooser", { timeout: 30_000 });
    await clickOnPage(launched.app, tab, task.id, url, "pick");
    const chooser = await opened;
    expect(chooser.isMultiple()).toBe(false);
    await chooser.setFiles({
      name: "harbour-receipt.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Berth 12, paid"),
    });
    await expect
      .poll(() => pageSays(launched.app, url, "chosen"))
      .toBe("harbour-receipt.txt: Berth 12, paid");

    // The first mate forgets a watch with its connection: the tab asks again on the next one,
    // so a change to the page after the return is still drawn.
    await dropDoorConnections(launched.app, port, tab);
    const back = await drawn();
    await clickOnPage(launched.app, tab, task.id, url, "send");
    await expect.poll(() => pageSays(launched.app, url, "chosen")).toBe("Sent");
    await expect.poll(drawn).toBeGreaterThan(back);
  } finally {
    mock?.releaseThreadAnswer();
    await browser?.close();
    await launched.close();
    await closeSite(site);
  }
});
