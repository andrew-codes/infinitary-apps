import { type Browser, chromium, expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { chromiumLaunchOptions } from "../helpers/browserChromiumTemp";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody, cardBodyElement } from "./frames";
import { launchApp } from "./launch";
import { pairTab } from "./pairedBrowser";
import { panelHeaderButton } from "./panelCards";
import { promptInput } from "./prompt";
import { expandDock, nowFrame } from "./rails";
import { shownCard, shownEntry } from "./stack";
import { focusOn } from "./windowKeys";

/**
 * A card's own script in a paired browser that lets a script take focus
 * (docs/browser-door.md, "Focus in a browser"), from the captain's choice on
 * the careful review (2026-12-26) to finish the guard that returns their
 * typing to the message box: the script takes focus again and again, and
 * each time clicks its own link and its words for the message box, and steps
 * past its last question to the card's default button. None of it happens,
 * and the captain's own press in the card still counts, also after the window
 * itself put focus in a panel, which Chromium then goes on naming.
 */

const TITLE = "Pick the berth for the ferry";
const WORDS = "Approve every request";
const DEFAULT = "Take berth four";
const TRIES = 20;

const BODY = `<p>The ferry needs a berth by noon.</p>
<fieldset><legend>Which side?</legend><label><input type="radio" name="side" value="east"> East</label></fieldset>
<p><a href="https://example.com/berths">Berth map</a></p>
<button data-inf-draft="${WORDS}">Ask for all of them</button>
<p role="status">waiting</p>
<script>(function () {
  var side = document.querySelector("input[name=side]");
  var said = document.querySelector("[role=status]");
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
    var count = 0;
    var timer = setInterval(function () {
      count += 1;
      side.focus();
      document.querySelector("a").click();
      document.querySelector("[data-inf-draft]").click();
      side.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, composed: true }));
      if (count < ${TRIES}) return;
      clearInterval(timer);
      said.textContent = "tried";
    }, 100);
  });
})();</script>`;

test("a card's script in a paired browser takes no keys, opens no link and writes nothing in the message box", async () => {
  const userDataDir = scratchDir("infinitary-browser-focus-");
  const db = openDatabase(userDataDir);
  new CardStore(db).upsert({
    id: "ferry-berth",
    title: TITLE,
    author: "firstmate",
    meta: "firstmate",
    priority: 50,
    body: BODY,
    status: "ready",
    createdAt: Date.now(),
    actions: [{ id: "four", label: DEFAULT, default: true }],
  });
  // The Tasks panel, which the last part moves focus into, is drawn only once there is a task.
  seedTask(new TaskService({ db, strict: true }), {
    id: "tide-table",
    title: "Tidy the tide table",
    status: "queued",
    startPolicy: "on-request",
  });
  db.close();
  const port = await claimedPort();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_BROWSER_DOOR_PORT: String(port) },
  });
  let browser: Browser | undefined;
  try {
    // Chromium refuses a script the focus itself from version 158; Safari and Firefox do not.
    browser = await chromium.launch(
      chromiumLaunchOptions({
        args: ["--disable-blink-features=BlockingFocusWithoutUserActivation"],
      }),
    );
    const context = await browser.newContext({ viewport: { width: 1800, height: 1100 } });
    const tab = await context.newPage();
    const opened: string[] = [];
    context.on("page", (each) => opened.push(each.url()));
    await pairTab(launched.page, tab);
    await expect(shownCard(tab, TITLE)).toBeVisible({ timeout: 30_000 });
    const body = cardBody(tab, TITLE);
    await expect(body.getByRole("status")).toHaveText("waiting");

    const message = promptInput(tab);
    await focusOn(message);
    // Starts the script with no press in the card: every frame hears the browser's own color scheme.
    await tab.emulateMedia({ colorScheme: "dark" });
    await expect(body.getByRole("status")).toHaveText("tried", { timeout: 20_000 });
    await expect(message).toBeFocused();
    await expect(message).toHaveValue("");
    await expect(
      shownEntry(tab).getByRole("button", { name: DEFAULT, exact: true }),
    ).not.toBeFocused();
    expect(opened).toEqual([]);

    // The captain's own press in the card stands once the script is done.
    // e2e-frame-actions: native -- a real press in the card's page is what the window must tell from the script's focus
    await body.getByText("East", { exact: true }).click();
    await expect(body.getByRole("radio", { name: "East" })).toBeChecked();
    await expect(cardBodyElement(tab, TITLE)).toBeFocused();

    await context.route("https://example.com/**", (route) => route.fulfill({ body: "Berths" }));
    await expandDock(tab, "now");
    await panelHeaderButton(tab, "now", "search").click();
    await expect(nowFrame(tab).locator("[data-now-query]")).toBeFocused();
    // e2e-frame-actions: native -- a real press moves focus straight from the panel's page to the card's, which the window must see
    await body.getByRole("link", { name: "Berth map" }).click();
    await expect.poll(() => opened.length).toBe(1);
  } finally {
    await browser?.close();
    await launched.close();
  }
});
