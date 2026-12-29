import { createServer } from "node:http";
import { expect, type Locator, test } from "@playwright/test";
import {
  composerContinueWriting,
  settingsKeyboardTypingMark,
} from "../../src/shared/i18n/messages.generated";
import { bindingWarning } from "../../src/shared/keymap";
import { FRAME_BRIDGE_VERSION } from "../../src/shared/plugins/bridge";
import { TAKE_CONTROL_LABEL } from "../../src/shared/taskBrowser";
import { claimedPort } from "../helpers/claimedPort";
import { crewComposer, crewmateView } from "./crewmateTab";
import { keyWords } from "./desktop";
import { cardBody, cardBodyElement, frameGesturesDecided } from "./frames";
import { launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { dockFrameElement, expandDock, nowFrame, nowRow, pressRow } from "./rails";
import {
  NOT_TYPING_MARKER,
  NOT_TYPING_TITLES,
  notTypingKeys,
  RISKY_KEYS_MARKER,
  RISKY_KEYS_TITLES,
  riskyKeys,
  TYPING_MARK_NOTE,
  typingMarkNote,
} from "./scenarios/notTypingKeys";
import {
  cardReply,
  focusFrameAfterStage,
  minimizeForLegacyView,
  pager,
  showCard,
  shownCard,
  shownEntry,
  stageAtRest,
  stagePrepared,
} from "./stack";
import { browserView, clickOnPage, closeSite, pageSays, stopTaskBrowsers } from "./taskBrowser";
import {
  commandSearch,
  endRecording,
  focusOn,
  frameHoldsWindowFocus,
  keyboardSettings,
  pressKey,
  pressKeyTakingFrame,
  pressWindowKey,
  runFromSearch,
  setKeyOnlyNotTyping,
  startRecording,
  typeInto,
} from "./windowKeys";

/**
 * Accepted layers plan, piece 1: a recorded bare key acts outside typing,
 * never inside editing controls or the controlled task browser. Real app,
 * provider scenarios, card frames, task rows and a disposable loopback site;
 * completion is the resulting screen, focused control and retained draft.
 * No sign-in, personal data, native Mac prerequisite or shared resource.
 */
test("a bare key works outside typing and cannot borrow a field, another frame or an unseen press", async () => {
  test.setTimeout(180_000);
  const site = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end('<!doctype html><title>Project note</title><label>Note <input id="note"></label>');
  });
  const port = await claimedPort();
  await new Promise<void>((resolve) => site.listen(port, "127.0.0.1", resolve));
  const launched = await launchApp({ withMockProvider: true, scenarios: [notTypingKeys] }).catch(
    async (error: unknown) => {
      await closeSite(site);
      throw error;
    },
  );
  const { app, page } = launched;
  const keyboard = keyboardSettings(page);
  const prompt = promptInput(page);
  const url = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;
  const title = `${NOT_TYPING_MARKER}${url}`;
  const home = () => runFromSearch(app, page, "focus.main-message");
  const settings = () => page.getByRole("tab", { name: "General", exact: true });
  // Electron injects a window key into the shell, not an out-of-process frame.
  // Witness it through the native owner, then deliver it to the focused frame through its key driver.
  // Settings takes the cards away, so a key that opens it from a card comes
  // up only once its frame is gone (`pressKeyTakingFrame`); the side panels'
  // frames stay, folded away behind Settings (outside request #2080).
  const frameKey = async (target: Locator, key: string, frame: "stays" | "goes") => {
    await focusOn(target);
    await frameHoldsWindowFocus(target);
    await pressWindowKey(app, key);
    if (frame === "goes") await pressKeyTakingFrame(target, key);
    else await pressKey(target, key);
  };
  const keepsLetter = async (field: Locator) => {
    await field.fill("");
    await focusOn(field);
    await pressWindowKey(app, "s");
    await typeInto(field, "s");
    await expect(field).toHaveValue("s");
    await expect(settings()).toHaveCount(0);
  };
  // A busy page runs the work a key press deferred only after later presses
  // came in, as the Mac's hidden window once did in a merge batch's run of
  // this journey. Every timer the window page sets while it dispatches a key
  // waits for the returned release. The release then asks the window about
  // one more offer, which no press witnessed: the window answers offers in
  // turn, so its answer comes after it decided every offer the held work sent.
  const holdPressWork = async (): Promise<() => Promise<void>> => {
    await page.evaluate(() => {
      const { setTimeout: later, clearTimeout: forget } = window;
      const held = new Map<number, () => void>();
      let next = -1;
      window.setTimeout = ((handler: TimerHandler, timeout?: number, ...rest: unknown[]) => {
        if (window.event?.type !== "keydown" || typeof handler !== "function")
          return later(handler, timeout, ...rest);
        const id = next--;
        held.set(id, () => handler(...rest));
        return id;
      }) as typeof window.setTimeout;
      window.clearTimeout = ((id?: number) => {
        if (id === undefined || !held.delete(id)) forget(id);
      }) as typeof window.clearTimeout;
      (window as unknown as { pressWorkHeld: () => void }).pressWorkHeld = () => {
        window.setTimeout = later;
        window.clearTimeout = forget;
        for (const run of held.values()) run();
        held.clear();
      };
    });
    return () =>
      page.evaluate(async () => {
        (window as unknown as { pressWorkHeld: () => void }).pressWorkHeld();
        await window.infinitary.keyboard.offer({
          key: "F24",
          code: "F24",
          meta: false,
          ctrl: false,
          alt: false,
          shift: false,
          composing: false,
          repeat: false,
        });
      });
  };
  try {
    await test.step("Legacy keeps Escape in the message", async () => {
      await focusOn(prompt);
      await pressWindowKey(app, "Escape");
      await expect(prompt).toBeFocused();
      await runFromSearch(app, page, "settings.keyboard");
    });

    await test.step("records a bare key; a modified key's place changes in its row's menu", async () => {
      await startRecording(page, "settings.open");
      await pressWindowKey(app, "s");
      await expect(keyboard.verdict("settings.open")).toHaveAttribute(
        "data-keyboard-verdict",
        "free",
      );
      await endRecording(app, page, "Enter");
      await setKeyOnlyNotTyping(page, "regions.next", true);
      await setKeyOnlyNotTyping(page, "regions.next", false);
      await home();
      await keepsLetter(prompt);
      await pressWindowKey(app, "Escape");
      await expect(prompt).not.toBeFocused();
      await pressWindowKey(app, "s");
      await expect(settings()).toBeVisible();
      await home();
      await expect(prompt).toHaveValue("s");
    });

    await test.step("the recorded key never steals search words or any card field", async () => {
      await prompt.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await pressKey(prompt, "Enter");
      await expect(pager(page, 2)).toBeVisible({ timeout: 60_000 });
      for (const cardTitle of Object.values(NOT_TYPING_TITLES)) {
        await showCard(page, cardTitle);
        await stagePrepared(page);
        const body = cardBody(page, cardTitle);
        await keepsLetter(body.getByRole("textbox", { name: "Note", exact: true }));
        await keepsLetter(body.getByRole("textbox", { name: "Find a word", exact: true }));
        const draft = body.getByRole("textbox", { name: "Draft", exact: true });
        await focusOn(draft);
        await pressWindowKey(app, "s");
        await typeInto(draft, "s");
        await expect(draft).toContainText("s");
        await expect(settings()).toHaveCount(0);
        await keepsLetter(cardReply(page).field);
        await pressWindowKey(app, "Escape");
        await expect(shownEntry(page)).toBeFocused();
        await frameKey(body.getByRole("region", { name: "Note text" }), "s", "goes");
        await expect(settings()).toBeVisible();
        await home();
        // Settings took the cards away, so going home makes every card's page again.
        await showCard(page, cardTitle);
        await focusFrameAfterStage(page, cardBodyElement(page, cardTitle));
        await frameKey(body.getByRole("radio", { name: "Ready for review" }), "s", "goes");
        await expect(settings()).toBeVisible();
        await home();
      }
      await stagePrepared(page);
      await runFromSearch(app, page, "panel:now/find");
      await keepsLetter(nowFrame(page).locator("[data-now-query]"));
      await home();
    });

    await test.step("a key pressed in a card's frame stays the frame's when the window page offers late", async () => {
      await showCard(page, NOT_TYPING_TITLES.served);
      await stagePrepared(page);
      const body = cardBody(page, NOT_TYPING_TITLES.served);
      // The window page hears the window key pressed in the frame's field,
      // then focus comes back to it and the reply's own key is witnessed
      // before that first key's offer runs.
      const release = await holdPressWork();
      await keepsLetter(body.getByRole("textbox", { name: "Note", exact: true }));
      await keepsLetter(cardReply(page).field);
      await release();
      await expect(settings()).toHaveCount(0);
      await pressWindowKey(app, "Escape");
      await expect(shownEntry(page)).toBeFocused();
    });

    await test.step("a card's used key stays local; unfocused and unwitnessed offers do nothing", async () => {
      await showCard(page, NOT_TYPING_TITLES.served);
      await stagePrepared(page);
      const body = cardBody(page, NOT_TYPING_TITLES.served);
      const local = body.getByRole("button", { name: "Keep reading", exact: true });
      await frameKey(local, "s", "stays");
      await expect(local).toHaveAttribute("data-used", "true");
      await expect(settings()).toHaveCount(0);
      await page.evaluate(() => {
        window.addEventListener("message", (event) => {
          if (event.data?.type === "key")
            (window as unknown as { keyDocument: string }).keyDocument = event.data.document;
        });
      });
      const reader = body.getByRole("region", { name: "Note text" });
      await pressKey(reader, "x");
      await expect
        .poll(() =>
          page.evaluate(() => (window as unknown as { keyDocument?: string }).keyDocument),
        )
        .toBeTruthy();
      const documentId = await page.evaluate(
        () => (window as unknown as { keyDocument: string }).keyDocument,
      );
      const forge = () =>
        reader.evaluate((_node, message) => parent.postMessage(message, "*"), {
          fm: FRAME_BRIDGE_VERSION,
          type: "key",
          document: documentId,
          press: {
            key: "s",
            code: "KeyS",
            meta: false,
            ctrl: false,
            alt: false,
            shift: false,
            composing: false,
            repeat: false,
          },
        });
      await focusOn(prompt);
      await pressWindowKey(app, "s");
      await forge();
      await frameGesturesDecided(page);
      await expect(settings()).toHaveCount(0);
      await focusOn(reader);
      await forge();
      await frameGesturesDecided(page);
      await expect(settings()).toHaveCount(0);
      await frameKey(reader, "s", "goes");
      await expect(settings()).toBeVisible();
      await home();
    });

    await test.step("the task list runs the key, while the Crewmate prompt and controlled browser keep it", async () => {
      const task = await page.evaluate(
        async (wanted) =>
          (await window.infinitary.tasks.board()).tasks.find((row) => row.title === wanted),
        title,
      );
      if (!task) throw new Error("The scenario's task is missing");
      await expandDock(page, "now");
      await pressRow(page, task.key);
      // The row brings the task's card forward, which takes the focus once it
      // appears; the keys below start after that, so it cannot move focus
      // out of Tasks between them (docs/e2e-contracts.md, `pressRow`).
      await expect(shownEntry(page)).toBeFocused();
      await focusFrameAfterStage(page, dockFrameElement(page, "now"));
      await frameKey(nowRow(page, task.key), "s", "stays");
      await expect(settings()).toBeVisible();
      await home();
      await showCard(page, NOT_TYPING_TITLES.served);
      await runFromSearch(app, page, "cards.show-crewmate");
      await keepsLetter(crewComposer(crewmateView(page, task.id)));
      await runFromSearch(app, page, "cards.show-browser");
      const browser = browserView(page, task.id);
      // The control button at the address's start, whose name also says who holds the page.
      await browser
        .locator("[data-browser-control-button]")
        .getByRole("button", { name: TAKE_CONTROL_LABEL })
        .click();
      await expect(browser).toHaveAttribute("data-browser-state", "captain");
      await clickOnPage(app, page, task.id, url, "note");
      await pressWindowKey(app, "s");
      await expect.poll(() => pageSays(app, url, "note", "value")).toBe("s");
      await expect(settings()).toHaveCount(0);
    });

    await test.step("Reset all keys restores Legacy reply isolation", async () => {
      await runFromSearch(app, page, "settings.keyboard");
      await keyboard.resetAll.click();
      await keyboard.resetAll.click();
      await home();
      await showCard(page, NOT_TYPING_TITLES.served);
      await focusOn(cardReply(page).field);
      await pressWindowKey(app, "Escape");
      await expect(cardReply(page).field).toBeFocused();
    });
  } finally {
    try {
      await stopTaskBrowsers(page);
    } finally {
      try {
        await launched.close();
      } finally {
        await closeSite(site);
      }
    }
  }
});

/**
 * Captain's revised safety rule: warn, save and run risky keys, including earlier saved function keys.
 * Real recorder and version-1 saved bindings, a fresh restart, and disposable question/note cards;
 * completion is the retained key caps, successful unrelated save and actual card actions.
 * Portable Electron journey; isolated app data and model scenario, with no sign-in or shared resource.
 */
test("warned answer keys survive a restart, allow other saves and run their card actions", async () => {
  test.setTimeout(120_000);
  const functionKey = "F13";
  let launched = await launchApp({ withMockProvider: true, scenarios: [riskyKeys] });
  const { userDataDir, homeDir } = launched;
  try {
    const { app, page } = launched;
    const keyboard = keyboardSettings(page);
    await runFromSearch(app, page, "settings.keyboard");
    for (const [id, key] of [
      ["cards.choice-1", "a"],
      ["cards.done", functionKey],
    ] as const) {
      await startRecording(page, id);
      await pressWindowKey(app, key);
      const binding = key === functionKey ? { key } : { key, when: "not-typing" as const };
      const row = keyboard.row(id);
      await expect(row.locator("[data-keyboard-warning]")).toHaveText(
        bindingWarning(binding, id) ?? "",
      );
      await expect(row.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
      await expect(
        row.getByRole("button", { name: "Add beside the others", exact: true }),
      ).toBeEnabled();
      await endRecording(app, page, "Enter");
      await expect(row).toHaveAttribute("data-keyboard-changed", "true");
    }
    await launched.close();
    launched = await launchApp({
      withMockProvider: true,
      scenarios: [riskyKeys],
      userDataDir,
      homeDir,
    });
    const restarted = launched;
    await runFromSearch(restarted.app, restarted.page, "settings.keyboard");
    const installed = keyboardSettings(restarted.page);
    // This function key has exactly the version-1 shape older builds saved: no `when` field.
    await expect(installed.keys("cards.done").locator("kbd")).toHaveText([
      keyWords({ key: functionKey }),
    ]);
    await startRecording(restarted.page, "settings.open");
    await pressWindowKey(restarted.app, "s");
    await expect(installed.row("settings.open").locator("[data-keyboard-warning]")).toHaveCount(0);
    await endRecording(restarted.app, restarted.page, "Enter");
    await expect(installed.row("settings.open")).toHaveAttribute("data-keyboard-changed", "true");
    await runFromSearch(restarted.app, restarted.page, "focus.main-message");
    await promptInput(restarted.page).fill(`${SPAWN_PROMPT_MARKER} ${RISKY_KEYS_MARKER}`);
    await pressKey(promptInput(restarted.page), "Enter");
    await expect(pager(restarted.page, 2)).toBeVisible({ timeout: 60_000 });
    await showCard(restarted.page, RISKY_KEYS_TITLES.question);
    await stageAtRest(restarted.page);
    await focusFrameAfterStage(
      restarted.page,
      cardBodyElement(restarted.page, RISKY_KEYS_TITLES.question),
    );
    // The captain kept risky offers from card content: witness the native press, then offer it there.
    const note = cardBody(restarted.page, RISKY_KEYS_TITLES.question).getByRole("region", {
      name: "Project note",
      exact: true,
    });
    await focusOn(note);
    await frameHoldsWindowFocus(note);
    await pressWindowKey(restarted.app, "a");
    await pressKey(note, "a");
    await expect(shownCard(restarted.page, RISKY_KEYS_TITLES.question)).toHaveCount(0);
    await showCard(restarted.page, RISKY_KEYS_TITLES.note);
    await stageAtRest(restarted.page);
    await focusOn(shownEntry(restarted.page));
    await pressWindowKey(restarted.app, functionKey);
    await expect(shownCard(restarted.page, RISKY_KEYS_TITLES.note)).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

/** INF-7877 part 2: the hint follows focus, and its switch stays off once set. */
test("the first letter shortcut shows the Continue writing hint until writing resumes or the switch is off", async () => {
  test.setTimeout(120_000);
  const cardTitle = TYPING_MARK_NOTE;
  let launched = await launchApp({
    withMockProvider: true,
    scenarios: [typingMarkNote],
    keys: "vim",
  });
  const { userDataDir, homeDir } = launched;
  const selector = "[data-typing-mark]:visible";
  const setting = (page: typeof launched.page) =>
    page.getByRole("switch", { name: settingsKeyboardTypingMark(), exact: true });
  try {
    const { app, page } = launched;
    const prompt = promptInput(page);
    const mark = page.locator(selector);
    const draft = "Keep the project note";
    await runFromSearch(app, page, "settings.keyboard");
    await expect(setting(page)).not.toBeChecked();
    await runFromSearch(app, page, "focus.main-message");
    await pressWindowKey(app, "Escape");
    await expect(page.locator("[data-stage]")).toBeFocused();
    await pressWindowKey(app, "x");
    await pressWindowKey(app, "q");
    await runFromSearch(app, page, "settings.keyboard");
    await expect(setting(page)).not.toBeChecked();

    await runFromSearch(app, page, "focus.main-message");
    await prompt.fill(`${SPAWN_PROMPT_MARKER} ${cardTitle}`);
    await pressKey(prompt, "Enter");
    await expect(shownCard(page, cardTitle)).toBeVisible({ timeout: 60_000 });
    await prompt.fill(draft);
    await pressWindowKey(app, "Escape");
    await expect(shownEntry(page)).toBeFocused();
    await expect(mark).toHaveCount(0);
    await pressWindowKey(app, "i");
    await expect(prompt).toBeFocused();
    await pressWindowKey(app, "Escape");
    const hint = composerContinueWriting().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const hintWithKey = new RegExp(`^${hint}\\s*[Ii]$`);
    await expect(mark).toHaveText(hintWithKey);
    await expect(mark.locator("kbd")).toHaveText(/^i$/i);
    await expect(prompt).toHaveAccessibleDescription(hintWithKey);
    await pressWindowKey(app, "k", ["meta"]);
    await expect(commandSearch(page).field).toBeFocused();
    await expect(mark).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(mark).toBeVisible();
    await pressWindowKey(app, "i");
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(draft);
    await expect(mark).toHaveCount(0);

    await minimizeForLegacyView(page, cardTitle);
    await expect(shownEntry(page)).toHaveCount(0);
    const taskKey = await page.evaluate(
      async (title) =>
        (await window.infinitary.tasks.board()).tasks.find((task) => task.title === title)?.key,
      cardTitle,
    );
    if (!taskKey) throw new Error("The project note's task did not appear in Tasks");
    await runFromSearch(app, page, "panel:now/find");
    const query = nowFrame(page).locator("[data-now-query]");
    await expect(query).toBeFocused();
    await expect(mark).toHaveCount(0);
    const taskRow = nowRow(page, taskKey);
    await focusOn(taskRow);
    await frameHoldsWindowFocus(taskRow);
    await expect(mark).toBeVisible();
    await pressRow(page, taskKey);
    await expect(shownCard(page, cardTitle)).toBeVisible();
    await stageAtRest(page);

    await runFromSearch(app, page, "cards.maximize");
    await stageAtRest(page);
    const reply = cardReply(page);
    // INF-8787: an empty reply shows its own key, never the mark, as an empty message shows its placeholder.
    await expect(reply.field).toHaveValue("");
    await expect(reply.field).not.toBeFocused();
    await expect(reply.row.locator("[data-reply-key]")).toBeVisible();
    await expect(reply.row.locator(selector)).toHaveCount(0);
    await reply.field.fill(draft);
    await pressWindowKey(app, "Escape");
    await expect(reply.row.locator(selector)).toBeVisible();
    const body = cardBody(page, cardTitle);
    await focusOn(shownEntry(page));
    await focusOn(cardBodyElement(page, cardTitle));
    const radio = body.getByRole("radio", { name: "Ready for review" });
    await focusOn(radio);
    await frameHoldsWindowFocus(radio);
    await expect(reply.row.locator(selector)).toBeVisible();
    const field = body.getByRole("textbox", { name: "Note", exact: true });
    await focusOn(field);
    await expect(mark).toHaveCount(0);
    await typeInto(field, "i");
    await expect(field).toHaveValue("i");
    await expect(reply.field).toHaveValue(draft);
    await focusOn(shownEntry(page));
    const returnKey = reply.row.locator(selector).locator("kbd");
    await expect(returnKey).toHaveText(/^i$/i);
    await pressWindowKey(app, "i");
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(draft);
    await expect(reply.field).toHaveValue(draft);
    await expect(mark).toHaveCount(0);

    await runFromSearch(app, page, "settings.keyboard");
    await expect(setting(page)).toBeChecked();
    await expect(mark).toHaveCount(0);
    await setting(page).click();
    await expect(setting(page)).not.toBeChecked();
    await launched.close();
    launched = await launchApp({ userDataDir, homeDir, withMockProvider: true, keys: "vim" });
    await runFromSearch(launched.app, launched.page, "focus.main-message");
    await pressWindowKey(launched.app, "Escape");
    await pressWindowKey(launched.app, "i");
    await expect(promptInput(launched.page)).toBeFocused();
    await pressWindowKey(launched.app, "Escape");
    await expect(launched.page.locator(selector)).toHaveCount(0);
    await runFromSearch(launched.app, launched.page, "settings.keyboard");
    await expect(setting(launched.page)).not.toBeChecked();
  } finally {
    await launched.close();
  }
});
