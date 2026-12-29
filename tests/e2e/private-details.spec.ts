import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry, seedAccountRoot, seedAccountStore } from "./accountFixtures";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { activityFrame, expandDock } from "./rails";
import { settingRow } from "./settings";
import { showCard, shownEntry, stageAtRest } from "./stack";
import { focusOn, pressKey, pressWindowKey, runFromSearch, typeInto } from "./windowKeys";

/**
 * Personal details hidden on screen (docs/private-details.md). The captain's ask: "i want every PII to be hidden behind
 * a tooltip or something, not displayed directly on the surface. this is so that if people share or record or live
 * stream their screen, they don't have to worry about privacy", counting "only information that when exposed can be
 * used to affect the user. like email, ip address, keys etc. user’s first name, local machine names, user name etc
 * are fine".
 */

const TITLE = "Send the invoice to the studio";
const EMAIL = "sam.rivera@example.com";
/** Its name reads as a key, which once kept its domain drawn. */
const KEY_NAMED_EMAIL = "xai-team@example.com";
const OTHER_EMAIL = "sam@studio.example";
const KEY = "sk-ant-api03-Zq8rT2vW9xYb4NcLm7Pd";
const PRINTER = "10.0.0.12";
const RELAY = "172.16.4.9";
const BODY =
  `<p>Sam Rivera asked for the invoice at <b>${EMAIL}</b>.</p>` +
  `<p>The partner team reads ${KEY_NAMED_EMAIL}.</p>` +
  "<p>The studio server answers at 192.168.1.20 and fd7a:115c:a1e0::1 on Sam’s MacBook Pro.</p>" +
  `<p>The draft sits in ~/Projects/studio-site, signed with ${KEY}.</p>` +
  `<p><button type="button" id="printer">Print at ${PRINTER}</button></p>` +
  `<figure aria-label="Relay"><svg viewBox="0 0 220 24" width="220" height="24"><text x="4" y="17">relay ${RELAY}</text></svg></figure>`;
const OUTCOME = `The invoice went to ${EMAIL} from 192.168.1.20.`;
/** Every counted detail the seeded window draws somewhere. */
const COUNTED = [
  EMAIL,
  KEY_NAMED_EMAIL,
  OTHER_EMAIL,
  "192.168.1.20",
  "fd7a:115c:a1e0::1",
  KEY,
  PRINTER,
  RELAY,
];
/** Words the captain said are fine to show. */
const FINE = ["Sam’s MacBook Pro", "~/Projects/studio-site", "Sam Rivera"];

const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
const picture = (name: string) => (evidence ? join(evidence, name) : test.info().outputPath(name));

type Bars = { found: number; open: string[]; barred: string[] };

/**
 * Each counted detail the page draws, and whether a bar of the `inf-private` highlight covers it; the words the bars
 * cover. The details are looked for by their own words, never by the app's finder.
 */
const readBars = (body: HTMLElement, counted: readonly string[]): Bars => {
  const bars = [...(CSS.highlights.get("inf-private") ?? [])].filter(
    (range) => range instanceof Range && range.startContainer.isConnected,
  ) as Range[];
  const covered = (node: Text, start: number, end: number) =>
    bars.some(
      (range) =>
        range.startContainer === node &&
        range.endContainer === node &&
        range.startOffset <= start &&
        range.endOffset >= end,
    );
  const walk = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let found = 0;
  const open: string[] = [];
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    if (node.parentElement?.closest("script,style,textarea,input,select")) continue;
    for (const words of counted)
      for (let at = node.data.indexOf(words); at >= 0; at = node.data.indexOf(words, at + 1)) {
        found += 1;
        if (!covered(node, at, at + words.length)) open.push(words);
      }
  }
  return { found, open, barred: bars.map((range) => range.toString()) };
};

const windowBars = (page: Page) => page.locator("body").evaluate(readBars, COUNTED);
const pageBars = (page: Page) => cardBody(page, TITLE).locator("body").evaluate(readBars, COUNTED);

/** The middle of `words`' first drawing inside `holder`, in the window's coordinates. */
async function middleOf(holder: Locator, words: string): Promise<{ x: number; y: number }> {
  const box = await holder.evaluate((element, wanted) => {
    const walk = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
      const at = node.data.indexOf(wanted);
      if (at < 0) continue;
      const range = element.ownerDocument.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const [first] = range.getClientRects();
      if (first) return { x: first.left + first.width / 2, y: first.top + first.height / 2 };
    }
    return null;
  }, words);
  if (!box) throw new Error(`${words} is not drawn`);
  return box;
}

/**
 * A press at the middle of `words` inside a card's page, played in the frame: a native click into a frame can be lost
 * in the hidden test window.
 */
async function clickWordsIn(holder: Locator, words: string): Promise<void> {
  // A line a step just added lies below the frame until the window grows the frame to the page's new height, and a
  // press there finds no words under it.
  await expect
    .poll(() =>
      holder.evaluate((element, wanted) => {
        const walk = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (
          let node = walk.nextNode() as Text | null;
          node;
          node = walk.nextNode() as Text | null
        ) {
          const at = node.data.indexOf(wanted);
          if (at < 0) continue;
          const range = element.ownerDocument.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + wanted.length);
          const [box] = range.getClientRects();
          const view = element.ownerDocument.defaultView;
          return !!box && !!view && box.top >= 0 && box.bottom <= view.innerHeight;
        }
        return false;
      }, words),
    )
    .toBe(true);
  await holder.evaluate((element, wanted) => {
    const walk = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
      const at = node.data.indexOf(wanted);
      if (at < 0) continue;
      const range = element.ownerDocument.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const [box] = range.getClientRects();
      if (!box) break;
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      (element.ownerDocument.elementFromPoint(x, y) ?? element).dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: x,
          clientY: y,
        }),
      );
      return;
    }
    throw new Error(`${wanted} is not drawn`);
  }, words);
}

/**
 * A key pressed in a card's page. `clickWordsIn` leaves the focus where it was, and a locator press on the page's body
 * cannot focus it, so the key would go to the window; the body takes the focus first, which moves the window's focus to
 * the page's frame.
 */
async function pressInPage(body: Locator, key: string): Promise<void> {
  await body.evaluate((element) => {
    element.tabIndex = -1;
    element.focus();
  });
  await expect.poll(() => body.evaluate((element) => element.ownerDocument.hasFocus())).toBe(true);
  await body.page().keyboard.press(key);
}

/** Starts counting the Escape presses that reach the page's document after the hiding pass let them through. */
const hearEscape = (body: Locator) =>
  body.evaluate((element) => {
    const page = element.ownerDocument.defaultView as Window & { escapes?: number };
    page.escapes = 0;
    element.ownerDocument.addEventListener("keydown", (event) => {
      if (event.key === "Escape") page.escapes = (page.escapes ?? 0) + 1;
    });
  });
const escapesHeard = (body: Locator) =>
  body.evaluate(
    (element) => (element.ownerDocument.defaultView as Window & { escapes?: number }).escapes ?? 0,
  );

function seed(): string {
  const userDataDir = scratchDir("infinitary-private-details-");
  seedAccountRoot(userDataDir);
  const logins = [
    { id: "acct_claude_studio", email: OTHER_EMAIL },
    { id: "acct_claude_home", email: EMAIL },
  ];
  for (const { id } of logins) seedAccountStore(userDataDir, CLAUDE_PROVIDER_ID, id);
  seedAccountRegistry(
    userDataDir,
    logins.map(({ id, email }, index) => ({
      id,
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth",
      label: email,
      enabled: true,
      createdAt: index + 1,
    })),
  );
  const db = openDatabase(userDataDir);
  try {
    const store = new CardStore(db);
    store.upsert({
      id: "card-private",
      author: "firstmate",
      meta: "first mate",
      priority: 30,
      title: TITLE,
      body: BODY,
      status: "ready",
      createdAt: Date.now(),
      actions: [{ id: "go", label: "Send it", variant: "primary", default: true }],
    });
    store.appendMessage({
      cardId: "card-private",
      who: "captain",
      text: `Use ${EMAIL}, and the printer at ${PRINTER}.`,
    });
    seedTask(new TaskService({ db, strict: true }), {
      id: "send-invoice",
      title: "Send the studio invoice",
      status: "idle",
      startPolicy: "on-request",
      outcome: OUTCOME,
    });
  } finally {
    db.close();
  }
  return userDataDir;
}

test("emails, network addresses and keys are hidden on screen until shown", async () => {
  const { app, page, close, userDataDir, homeDir } = await launchApp({
    userDataDir: seed(),
    withMockProvider: true,
  });
  try {
    await resizeWindow(app, page, { width: 1280, height: 800 });
    await showCard(page, TITLE);
    await stageAtRest(page);
    const entry = shownEntry(page);
    const thread = entry.getByText("and the printer at", { exact: false });

    // Every counted detail on the window and in the card's page sits under a bar; names, computers and paths do not.
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);
    const shown = await windowBars(page);
    const inPage = await pageBars(page);
    expect(shown.found).toBeGreaterThanOrEqual(2);
    expect(inPage.found).toBe(7);
    for (const words of FINE)
      expect([...shown.barred, ...inPage.barred].some((barred) => barred.includes(words))).toBe(
        false,
      );

    // Copying and the markup keep the real words.
    expect(
      await thread.evaluate((element) => {
        const selection = element.ownerDocument.getSelection();
        selection?.selectAllChildren(element);
        const copied = selection?.toString() ?? "";
        selection?.removeAllRanges();
        return copied;
      }),
    ).toContain(EMAIL);

    // A field holding a detail draws dots until it has the focus.
    await focusOn(promptInput(page));
    await typeInto(promptInput(page), `Write to ${EMAIL}`);
    await expect(promptInput(page)).not.toHaveAttribute("data-inf-private-field");
    await entry.locator("[data-card-title]").click();
    await expect(promptInput(page)).toHaveAttribute("data-inf-private-field", "");
    await focusOn(promptInput(page));
    await expect(promptInput(page)).not.toHaveAttribute("data-inf-private-field");
    await entry.locator("[data-card-title]").click();
    await expect(promptInput(page)).toHaveAttribute("data-inf-private-field", "");
    await regionShot(promptInput(page), picture("after-field.png"));
    await regionShot(entry.locator("[data-card-surface]"), picture("after-card.png"));
    if (evidence)
      await heroShot(app, page, {
        region: entry.locator("[data-card-surface]"),
        name: "private-details-on-screen",
      });

    // Pointing at a bar says what it hides; a click shows it, and Esc hides it again.
    const email = await middleOf(thread, EMAIL);
    await page.mouse.move(email.x, email.y);
    await expect(page.locator("[data-icon-label]")).toHaveText(m.privateDetailsPointEmail());
    await regionShot(entry.locator("[data-card-surface]"), picture("after-pointing.png"));
    await page.mouse.click(email.x, email.y);
    await expect.poll(async () => (await windowBars(page)).open).toContain(EMAIL);
    expect((await windowBars(page)).open).not.toContain(PRINTER);
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);

    // With nothing focused, Enter shows nothing.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Enter");
    expect((await windowBars(page)).open).toEqual([]);
    expect((await pageBars(page)).open).toEqual([]);

    // The card's page shows its own bar on a click.
    const body = cardBody(page, TITLE).locator("body");
    await clickWordsIn(body, EMAIL);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([EMAIL]);
    await pressInPage(body, "Escape");
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);

    // Enter on a control holding a detail shows it before the control acts; a click on its bar shows it and runs
    // nothing.
    const printer = cardBody(page, TITLE).locator("#printer");
    await printer.evaluate((button) => {
      const page = button.ownerDocument.defaultView as Window & { printed?: number };
      page.printed = 0;
      button.addEventListener("click", () => {
        page.printed = (page.printed ?? 0) + 1;
      });
    });
    const printed = () =>
      printer.evaluate(
        (button) => (button.ownerDocument.defaultView as Window & { printed?: number }).printed,
      );
    await printer.press("Enter");
    await expect.poll(async () => (await pageBars(page)).open).toEqual([PRINTER]);
    expect(await printed()).toBe(0);
    await printer.press("Enter");
    await expect.poll(printed).toBe(1);
    await printer.press("Escape");
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);
    await clickWordsIn(printer, PRINTER);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([PRINTER]);
    expect(await printed()).toBe(1);

    // One Esc hides what is shown in the window and in every page, wherever it is pressed.
    await page.mouse.click(email.x, email.y);
    await expect.poll(async () => (await windowBars(page)).open).toContain(EMAIL);
    await entry.locator("[data-card-title]").click();
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await page.mouse.click(email.x, email.y);
    await expect.poll(async () => (await windowBars(page)).open).toContain(EMAIL);
    await expect(cardBody(page, TITLE).locator("html")).toHaveAttribute(
      "data-inf-private-shown",
      "",
    );
    await pressInPage(body, "Escape");
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    // The page's Esc reaches the window first, and the window's moved count comes back to the page a moment later and
    // hides what the page shows then; a press before it arrives would be hidden again by it.
    await expect(cardBody(page, TITLE).locator("html")).not.toHaveAttribute(
      "data-inf-private-shown",
    );

    // Once a shown detail has left the page, Esc goes on to the page's own keys.
    await body.evaluate((element) => {
      const line = element.ownerDocument.createElement("p");
      line.id = "gone";
      line.textContent = "Reach 10.9.8.7 now.";
      element.append(line);
    });
    await clickWordsIn(body, "10.9.8.7");
    await expect
      .poll(async () => (await body.evaluate(readBars, ["10.9.8.7"])).open)
      .toEqual(["10.9.8.7"]);
    await body.evaluate((element) => element.ownerDocument.getElementById("gone")?.remove());
    await expect(cardBody(page, TITLE).locator("html")).not.toHaveAttribute(
      "data-inf-private-shown",
    );
    await hearEscape(body);
    await pressInPage(body, "Escape");
    await expect.poll(() => escapesHeard(body)).toBe(1);

    // A shown detail a page draws again while the window holds focus, whose word the window does not take then, is
    // still hidden by the window's Esc (docs/private-details.md, "Showing a detail": every Esc hides every shown detail).
    await clickWordsIn(printer, PRINTER);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([PRINTER]);
    await entry.locator("[data-card-title]").click();
    await body.evaluate(async (element) => {
      const line = element.ownerDocument.getElementById("printer")?.parentElement;
      const parent = line?.parentElement;
      if (!line || !parent) throw new Error("no printer line");
      const next = line.nextSibling;
      const frame = () => new Promise((done) => requestAnimationFrame(() => done(undefined)));
      line.remove();
      await frame();
      await frame();
      parent.insertBefore(line, next);
      await frame();
      await frame();
    });
    await expect.poll(async () => (await pageBars(page)).open).toEqual([PRINTER]);
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);

    // Showing and hiding details leaves a card's theme listeners alone, since the theme did not change
    // (docs/card-authoring.md: inf.onTheme fires when it changes).
    await body.evaluate((element) => {
      const page = element.ownerDocument.defaultView as unknown as Window & {
        inf: { onTheme: (listener: () => void) => void };
        themeHeard?: number;
      };
      page.themeHeard = 0;
      page.inf.onTheme(() => {
        page.themeHeard = (page.themeHeard ?? 0) + 1;
      });
    });
    await page.mouse.click(email.x, email.y);
    await expect(cardBody(page, TITLE).locator("html")).toHaveAttribute(
      "data-inf-private-shown",
      "",
    );
    await page.keyboard.press("Escape");
    await expect(cardBody(page, TITLE).locator("html")).not.toHaveAttribute(
      "data-inf-private-shown",
    );
    expect(
      await body.evaluate(
        (element) =>
          (element.ownerDocument.defaultView as Window & { themeHeard?: number }).themeHeard,
      ),
    ).toBe(0);

    // A bar paints over a figure's words too.
    const figure = cardBody(page, TITLE).locator("figure svg");
    await regionShot(figure, picture("after-svg-hidden.png"));
    const hiddenSvg = await figure.screenshot();
    // A figure's text draws its fill whatever the bar's color says, so its line draws no words while it is hidden.
    const figureFill = () => figure.locator("text").evaluate((line) => getComputedStyle(line).fill);
    expect(await figureFill()).toBe("rgba(0, 0, 0, 0)");

    // A page's words that arrive later are hidden before the frame that draws them.
    const arrival = await cardBody(page, TITLE)
      .locator("body")
      .evaluate(async (body, counted) => {
        const started = performance.now();
        const added: HTMLElement[] = [];
        for (let index = 0; index < 200; index++) {
          const line = document.createElement("p");
          line.textContent = `Line ${index}: write to ${counted[0]} at ${counted[2]}.`;
          body.append(line);
          added.push(line);
        }
        await new Promise((drawn) => requestAnimationFrame(drawn));
        const tookMs = performance.now() - started;
        const bars = [...(CSS.highlights.get("inf-private") ?? [])].length;
        for (const line of added) line.remove();
        return { tookMs, bars };
      }, COUNTED);
    expect(arrival.bars).toBeGreaterThanOrEqual(400);
    writeFileSync(picture("arrival-time.json"), JSON.stringify(arrival, null, 2));

    // The key shows every detail and hides them again.
    await pressWindowKey(app, "s", ["meta", "alt"]);
    await expect.poll(async () => (await windowBars(page)).barred).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).barred).toEqual([]);
    await regionShot(entry.locator("[data-card-surface]"), picture("after-shown.png"));
    expect((await figure.screenshot()).equals(hiddenSvg)).toBe(false);
    expect(await figureFill()).not.toBe("rgba(0, 0, 0, 0)");
    await pressWindowKey(app, "s", ["meta", "alt"]);
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);
    expect((await figure.screenshot()).equals(hiddenSvg)).toBe(true);

    // Command search turns it off and on too.
    await runFromSearch(app, page, "private.toggle");
    await expect.poll(async () => (await windowBars(page)).barred).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).barred).toEqual([]);
    await runFromSearch(app, page, "private.toggle");
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);

    // A side panel's page hides its own.
    await expandDock(page, "activity");
    const activity = activityFrame(page).locator("body");
    await expect(activity).toContainText(EMAIL);
    await expect
      .poll(async () => {
        const bars = await activity.evaluate(readBars, COUNTED);
        return { found: bars.found > 0, open: bars.open };
      })
      .toEqual({ found: true, open: [] });

    // Settings → General holds the switch, off from the start.
    await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
    const row = settingRow(page, "private-details");
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await regionShot(row, picture("after-general.png"));
    await pressKey(row.getByRole("switch"), " ");
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    // The switch shows the details in the window and the card's page, and hides them again.
    await pressKey(row.getByRole("switch"), "Escape");
    await showCard(page, TITLE);
    await expect.poll(async () => (await windowBars(page)).barred).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).barred).toEqual([]);
    await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
    await pressKey(row.getByRole("switch"), " ");
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await pressKey(row.getByRole("switch"), "Escape");
    await showCard(page, TITLE);
    await expect.poll(async () => (await pageBars(page)).barred).not.toEqual([]);
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);
    await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");

    // Two accounts named by their emails read as Email 1 and Email 2, and say the real words to a screen reader.
    await pressKey(page.getByRole("tab", { name: "Intelligence", exact: true }), "Enter");
    const list = page.locator("[data-subscriptions-list]");
    await expect(list.locator("[data-account-row]")).toHaveCount(2);
    const names = list.locator("[data-account-name] [data-inf-private-stand-in] > [aria-hidden]");
    await expect(names).toHaveText([
      m.privateDetailsStandInEmail({ number: "1" }),
      m.privateDetailsStandInEmail({ number: "2" }),
    ]);
    await expect(list.locator("[data-account-name] [data-inf-private-real]")).toHaveText([
      OTHER_EMAIL,
      EMAIL,
    ]);
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await regionShot(list, picture("after-accounts.png"));

    // Shown, the rows read the real emails, and the choice is kept across a relaunch.
    await pressWindowKey(app, "s", ["meta", "alt"]);
    await expect(list.locator("[data-inf-private-stand-in]")).toHaveCount(0);
    await expect(list.locator("[data-account-name]")).toHaveText([
      `Claude · ${OTHER_EMAIL}`,
      `Claude · ${EMAIL}`,
    ]);
  } finally {
    await close();
  }
  const again = await launchApp({ userDataDir, homeDir, withMockProvider: true });
  try {
    await showCard(again.page, TITLE);
    await expect.poll(async () => (await pageBars(again.page)).barred).toEqual([]);
    await expect.poll(async () => (await windowBars(again.page)).barred).toEqual([]);
    await pressKey(again.page.getByRole("button", { name: "Settings", exact: true }), "Enter");
    await expect(settingRow(again.page, "private-details").getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "true",
    );
  } finally {
    await again.close();
  }
});
