import { join } from "node:path";
import { expect, type FrameLocator, type Locator, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { callTo, crewBlock, crewLines, crewmateView } from "./crewmateTab";
import {
  ELSEWHERE_PIECE,
  ELSEWHERE_TASK,
  LOST,
  PASSWORD,
  PASSWORD_PIECE,
  REPORT_TEXT,
  SECRETS_TASK,
  SECRETS_TITLE,
  seededSecrets,
  TOKEN,
  UNSURE,
  UNSURE_TASK,
  UNSURE_TITLE,
} from "./hiddenSecretsFixture";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { expandDock, pressRow, recordCard, recordFrame, showRecordTab, taskKey } from "./rails";
import { stageAtRest } from "./stack";
import { showTabByKeys } from "./taskBrowser";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * Showing a secret the app hid in a crewmate's words, as docs/private-details.md, "Hidden secrets", states it: a
 * person can read a value hidden by mistake, the way they show any other personal detail. Every secret here is made up.
 *
 * With INFINITARY_TASK_EVIDENCE_DIR set, pictures of each state land there, and the release note's hero pair is taken.
 */

const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
const shoot = async (region: Locator, name: string) => {
  if (evidence) await regionShot(region, join(evidence, name));
};

const MARK = "[redacted credential]";
const VALUES = [PASSWORD, TOKEN, LOST, ...UNSURE, "copper-finch-7702"];
const label = (page: Page) => page.locator("[data-icon-label]");
const bars = (inside: Locator | FrameLocator, state: "hidden" | "shown" | "gone" = "hidden") =>
  inside.locator(`[data-inf-secret="${state}"]`);
const wordsOf = (all: Locator) => all.allTextContents();

/** Opens a task's Crewmate tab, as its row and its tab's keys do. */
async function openCrewmate(page: Page, title: string, taskId: string): Promise<Locator> {
  await openTask(page, title);
  await showTabByKeys(page, "crewmate");
  const view = crewmateView(page, taskId);
  await expect(crewLines(view, "said").first()).toBeVisible();
  await stageAtRest(page);
  return view;
}

async function openTask(page: Page, title: string): Promise<void> {
  await expandDock(page, "now");
  await pressRow(page, await taskKey(page, title));
}

/** What selecting `line` whole copies. */
const copied = (line: Locator) =>
  line.evaluate((element) => {
    const selection = element.ownerDocument.getSelection();
    selection?.selectAllChildren(element);
    let carried = "";
    element.ownerDocument.addEventListener(
      "copy",
      () => {
        carried = selection?.toString() ?? "";
      },
      { once: true },
    );
    element.ownerDocument.execCommand("copy");
    selection?.removeAllRanges();
    return carried;
  });

/** Every answer the window reads for a task, as the bridge gives it to the page. */
const answers = (page: Page, taskId: string) =>
  page.evaluate(async (id) => {
    const { tasks, plugins } = window.infinitary;
    const read = await plugins.read("tasks.crewmate", { id });
    const results = await Promise.all(
      (read && "lines" in read ? read.lines : []).flatMap((line) =>
        line.kind === "tool" && line.result?.ref ? [tasks.crewmateResult(id, line.result.ref)] : [],
      ),
    );
    return JSON.stringify([read, results, await tasks.detail(id)]);
  }, taskId);

const box = async (bar: Locator) => {
  // The tab opens at its end, which can leave an earlier line above what it draws.
  await bar.scrollIntoViewIfNeeded();
  const at = await bar.boundingBox();
  if (!at) throw new Error("the bar is not drawn");
  return { ...at, middle: { x: at.x + at.width / 2, y: at.y + at.height / 2 } };
};

test("a secret hidden in a crewmate's words shows on a click or Enter, and every Esc hides it", async () => {
  const { app, page, close } = await launchApp({ userDataDir: seededSecrets() });
  try {
    await resizeWindow(app, page, { width: 1280, height: 800 });
    const view = await openCrewmate(page, SECRETS_TITLE, SECRETS_TASK);
    for (const line of [callTo(view, "Bash").result, callTo(view, "Edit").result])
      await pressKey(line.locator("[data-crew-fold]"), "Enter");
    await pressKey(crewBlock(view, "report").locator("[data-crew-fold]"), "Enter");
    await expect(view.locator("[data-crew-output]")).toContainText("issued");
    const said = crewLines(view, "said").first();

    await test.step("each secret is one bar of one width, and no answer the window read holds a value", async () => {
      // Its words, the command, the output's two, the edit, the report's headline and its text.
      await expect(bars(view)).toHaveCount(7);
      expect(await wordsOf(bars(view))).toEqual(Array(7).fill(MARK));
      const widths = await bars(view).evaluateAll((all) =>
        all.map((bar) => bar.getBoundingClientRect().width),
      );
      expect(widths).toEqual(Array(7).fill(92));
      const read = await answers(page, SECRETS_TASK);
      expect(VALUES.filter((value) => read.includes(value))).toEqual([]);
      await shoot(view, "after-crewmate-dark.png");
    });

    await test.step("copying gives the mark while the value is hidden", async () => {
      const words = await copied(said);
      expect(words).toContain(MARK);
      expect(words).not.toContain(PASSWORD);
    });

    await test.step("pointing says what it is; a press that ends elsewhere shows nothing; a click shows every place", async () => {
      const bar = await box(bars(said));
      await page.mouse.move(bar.middle.x, bar.middle.y);
      await expect(label(page)).toHaveText(m.privateDetailsPointSecret());
      await shoot(view, "after-pointing.png");
      await page.mouse.down();
      await page.mouse.move(bar.x + bar.width + 40, bar.middle.y, { steps: 4 });
      await page.mouse.up();
      await expect(bars(view, "shown")).toHaveCount(0);
      await page.mouse.click(bar.middle.x, bar.middle.y);
      await expect(bars(view, "shown")).toHaveCount(6);
      expect(await wordsOf(bars(view, "shown"))).toEqual(Array(6).fill(PASSWORD_PIECE));
      // The other secret, in the same output, waits for a press of its own.
      await expect(bars(view)).toHaveCount(1);
      await expect(view).not.toContainText(TOKEN);
      expect(await copied(said)).toContain(PASSWORD_PIECE);
      await shoot(view, "after-shown.png");
      if (evidence) await heroShot(app, page, { region: view, name: "show-hidden-secrets" });
    });

    await test.step("Esc hides them all and does nothing else; Tab reaches a bar and Enter shows it", async () => {
      await page.keyboard.press("Escape");
      await expect(bars(view)).toHaveCount(7);
      await expect(view).not.toContainText(PASSWORD);
      await focusOn(callTo(view, "Bash").result.locator("[data-crew-fold]"));
      await page.keyboard.press("Tab");
      await expect(bars(callTo(view, "Bash").result).first()).toBeFocused();
      await page.keyboard.press("Tab");
      const token = bars(callTo(view, "Bash").result).nth(1);
      await expect(token).toBeFocused();
      // Enter's cap reads differently on a Mac, so only the words before it are read here.
      await expect(label(page)).toContainText(
        m.privateDetailsFocusSecret({ key: "|" }).split("|")[0] ?? "",
      );
      await page.keyboard.press("Enter");
      await expect(bars(view, "shown")).toHaveText([`PRINTER_TOKEN=${TOKEN}`]);
      await expect(view).not.toContainText(PASSWORD);
      await page.keyboard.press("Escape");
      await expect(bars(view)).toHaveCount(7);
    });

    await test.step("Show personal details shows no secret, and Esc still hides one shown", async () => {
      await runFromSearch(app, page, "private.toggle");
      await expect(bars(view)).toHaveCount(7);
      const bar = await box(bars(said));
      await page.mouse.click(bar.middle.x, bar.middle.y);
      await expect(bars(view, "shown")).toHaveCount(6);
      await page.keyboard.press("Escape");
      await expect(bars(view)).toHaveCount(7);
      await expect(view).toBeVisible();
      // With none shown and no label up, Esc closes the task's card as it did.
      await page.mouse.move(4, 4);
      await expect(label(page)).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(view).toBeHidden();
    });
  } finally {
    await close();
  }
});

/** A press at the middle of a bar, played in the record's page: a native click into a hidden window's frame can be lost. */
const clickInPage = (bar: Locator) =>
  bar.evaluate((element) => {
    const at = element.getBoundingClientRect();
    const x = at.left + at.width / 2;
    const y = at.top + at.height / 2;
    element.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: x,
        clientY: y,
      }),
    );
  });

/** Opens an Activity line with a press beside its bar: Enter on a line that hides a secret shows that first. */
const openLine = (line: Locator) =>
  line.locator("> summary").evaluate((summary: HTMLElement) => summary.click());

test("a saved report's secret is read from the crewmate's session, and one no longer kept says so", async () => {
  const { app, page, close } = await launchApp({ userDataDir: seededSecrets() });
  try {
    await resizeWindow(app, page, { width: 1280, height: 800 });
    await openTask(page, SECRETS_TITLE);
    await showRecordTab(page, "activity");
    const frame = recordFrame(page);
    const reports = frame.locator('details[data-record-event="report"]');
    await expect(reports).toHaveCount(2);
    for (const index of [0, 1]) await openLine(reports.nth(index));
    const whole = frame.locator("[data-record-whole]");
    const kept = whole.filter({ hasText: "printed a test page" });
    const lost = whole.filter({ hasText: "The first try stopped" });
    await expect(bars(kept)).toHaveText([MARK]);
    await expect(bars(lost)).toHaveText([MARK]);
    await shoot(recordCard(page), "after-activity-dark.png");

    await test.step("a click shows it in the report and its headline; Esc hides it and keeps the record", async () => {
      await clickInPage(bars(kept));
      await expect(kept).toHaveText(REPORT_TEXT);
      await expect(bars(frame, "shown")).toHaveCount(2);
      await expect(bars(lost)).toHaveText([MARK]);
      await shoot(recordCard(page), "after-activity-shown.png");
      await page.keyboard.press("Escape");
      await expect(bars(frame, "shown")).toHaveCount(0);
      await expect(recordCard(page)).toBeVisible();
    });

    await test.step("Enter on the focused bar shows it, and Esc pressed in the page hides it", async () => {
      await pressKey(bars(kept), "Enter");
      await expect(kept).toContainText(PASSWORD_PIECE);
      await pressKey(kept.locator("[data-inf-secret]"), "Escape");
      await expect(kept).not.toContainText(PASSWORD);
      await expect(recordCard(page)).toBeVisible();
    });

    await test.step("a report no session holds turns its bar to an outline that says so", async () => {
      await pressKey(bars(lost), "Enter");
      await expect(bars(lost, "gone")).toHaveText([MARK]);
      await expect(frame.locator("body")).toContainText(m.privateDetailsSecretGone());
      await expect(frame.locator("body")).not.toContainText(LOST);
      await shoot(recordCard(page), "after-gone.png");
      // Its session can come back, so Esc in the page turns it back to a bar to press again.
      await pressKey(bars(lost, "gone"), "Escape");
      await expect(bars(lost)).toHaveText([MARK]);
      await expect(recordCard(page)).toBeVisible();
    });

    await test.step("a report whose words two values fit shows neither", async () => {
      await openTask(page, UNSURE_TITLE);
      await expect(recordCard(page)).toHaveAttribute("data-task-record", UNSURE_TASK);
      await showRecordTab(page, "activity");
      await openLine(reports);
      await clickInPage(bars(whole));
      await expect(bars(whole, "gone")).toHaveCount(1);
      for (const value of UNSURE) await expect(frame.locator("body")).not.toContainText(value);
    });
  } finally {
    await close();
  }
});

test("a window on another computer shows a secret of a crewmate that ran elsewhere, in that window alone", async () => {
  test.setTimeout(180_000);
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({
      userDataDir: seededSecrets(),
      env: { INFINITARY_DEVICE_NAME: "Studio Mac" },
    });
    opened.push(home);
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const laptop = await launchApp({ env: { INFINITARY_DEVICE_NAME: "Travel laptop" } });
    opened.push(laptop);
    // Joining starts the window over, so its answer may never return to this page.
    await laptop.page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(laptop.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    const [here, there] = await Promise.all(
      [home, laptop].map(async ({ app, page }) => {
        await resizeWindow(app, page, { width: 1280, height: 800 });
        return openCrewmate(page, "Sign the studio computer in", ELSEWHERE_TASK);
      }),
    );
    if (!here || !there) throw new Error("both windows open the tab");
    await expect(bars(here)).toHaveText([MARK]);
    await expect(bars(there)).toHaveText([MARK]);
    const read = await answers(laptop.page, ELSEWHERE_TASK);
    expect(VALUES.filter((value) => read.includes(value))).toEqual([]);

    await pressKey(bars(there), "Enter");
    await expect(bars(there, "shown")).toHaveText([ELSEWHERE_PIECE]);
    await shoot(there, "after-other-computer.png");
    await expect(bars(here)).toHaveText([MARK]);
    await expect(here).not.toContainText(ELSEWHERE_PIECE);
    await laptop.page.keyboard.press("Escape");
    await expect(bars(there)).toHaveText([MARK]);
  } finally {
    for (const app of opened.reverse()) await app.close();
  }
});
