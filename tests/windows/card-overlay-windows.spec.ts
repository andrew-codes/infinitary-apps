import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  CALL_MUTE_DEFAULT_KEY,
  CARD_OVERLAY_ATTRIBUTE,
  CARD_OVERLAY_DEFAULT_KEY,
} from "@shared/cardOverlay";
import { CARD_CHAT_LABEL } from "@shared/cards";
import { SYSTEM_WORDS } from "@shared/deviceNames";
import { chordLabel } from "@shared/keyboard";
import * as m from "../../src/shared/i18n/messages.generated";
import { heroShotShowing } from "../e2e/pictures";
import { promptInput } from "../e2e/prompt";
import { SHOWN_ENTRY } from "../e2e/stack";
import { scratchDir } from "../helpers/scratchDirs";
import { type InstalledApp, launchInstalled } from "../installed/installedApp";
import {
  OVERLAY_CARD_CHOICES,
  OVERLAY_CARD_PROMPT,
  OVERLAY_CARD_TITLE,
  OVERLAY_REPLY_ANSWER,
  overlayCards,
} from "./overlayCards";
import {
  clickAt,
  type DeskWindow,
  EX_STYLE,
  expectNoFirewallQuestion,
  frontWindow,
  HOT_KEY_MOD,
  holdHotKey,
  keyDown,
  keyRepeats,
  keyUp,
  notificationState,
  pressKeys,
  type StandInGame,
  shownWindows,
  startStandInGame,
  typeWords,
  VK,
  windowAt,
  workAreaAt,
} from "./overlayDesktop";
import { removalEntries, screenshot, uninstallerOf } from "./windowsMachine";

/**
 * The card overlay on Windows 11 (docs/card-overlay.md, "On Windows";
 * INF-7335's approved plan, change 1): the installed app, its switch turned
 * on in Settings → Keyboard as a person turns it on, a waiting decision from
 * the stand-in first mate, and a stand-in borderless game in front. Every
 * key and click the person makes goes through Windows' own input
 * (`SendInput`), and what Windows says of its windows - which is in front,
 * where the panel sits, its style, which window a click reaches - is read
 * through user32, so the check sees what a person at this PC would.
 */

const evidence = process.env.INFINITARY_INSTALLED_EVIDENCE;
const KEY = chordLabel(CARD_OVERLAY_DEFAULT_KEY, "ctrl");
const MUTE_KEY = chordLabel(CALL_MUTE_DEFAULT_KEY, "ctrl");
const WINDOWS = SYSTEM_WORDS.windows;
const GAME_TITLE = "Stand-in borderless game";
const REPLY = "Add the summary first";

const picture = (name: string) => (evidence ? join(evidence, name) : null);
const keep = (name: string, text: string) => {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, name), text);
};

/** The overlay's panel among the app's windows: a tool window, as Windows names one with no taskbar button. */
function panelWindow(appPid: number): DeskWindow | null {
  return (
    shownWindows([appPid]).find(
      (window) => (window.exStyle & EX_STYLE.toolWindow) !== 0 && window.right > window.left,
    ) ?? null
  );
}

/** The app's own window, which no overlay key or way out may close or bring forward. */
function mainWindow(appPid: number): DeskWindow | null {
  return (
    shownWindows([appPid]).find((window) => (window.exStyle & EX_STYLE.toolWindow) === 0) ?? null
  );
}

/**
 * A point of the panel's clear area, under the card and its message field: the card fills the
 * panel's width but for 16 points of air at each side, 12 of which the panel's shape keeps for the
 * card's shadow.
 */
function clearOf(panel: DeskWindow): { x: number; y: number } {
  return { x: Math.round((panel.left + panel.right) / 2), y: panel.bottom - 24 };
}

/** The overlay's page, made again on each press. */
async function overlayPage(app: InstalledApp): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(
      async () => {
        const browser = app.page.context().browser();
        const pages = (browser?.contexts() ?? [app.page.context()]).flatMap((c) => c.pages());
        for (const page of pages) {
          if (page.isClosed()) continue;
          const shown = await page
            .evaluate(
              (attribute) =>
                document.documentElement.hasAttribute(attribute) &&
                document.visibilityState === "visible",
              CARD_OVERLAY_ATTRIBUTE,
            )
            .catch(() => false);
          if (shown) {
            found = page;
            return true;
          }
        }
        return false;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  return found as Page;
}

/** A point of a page's element on the screen, in Windows' pixels: the window's corner and the page's own scale. */
async function onScreen(
  frame: DeskWindow,
  target: Locator,
  at: { x: number; y: number } = { x: 0.5, y: 0.5 },
): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox();
  if (!box) throw new Error("The element is not on the page");
  const scale = await target.page().evaluate(() => window.devicePixelRatio);
  return {
    x: Math.round(frame.left + (box.x + box.width * at.x) * scale),
    y: Math.round(frame.top + (box.y + box.height * at.y) * scale),
  };
}

test("on Windows the card overlay's key opens the waiting card over a borderless game, takes the keys, lets clicks beside it through and gives the game the front back", async () => {
  test.setTimeout(20 * 60_000);
  const [entry] = removalEntries();
  if (!entry) throw new Error("The app is not installed");
  const executable = join(dirname(uninstallerOf(entry)), "Infinitary.exe");
  process.env.INFINITARY_INSTALLED_APP = executable;

  const app = await launchInstalled({ scenarios: [overlayCards] });
  let game: StandInGame | undefined;
  const appPid = app.process.pid ?? 0;
  try {
    const { page } = app;
    expect((await page.evaluate(() => window.infinitary.app.healthcheck())).platform).toBe("win32");
    // The app starts listening for devices as it launches, and Windows would ask about it then.
    expectNoFirewallQuestion(15);
    const row = page.locator('[data-setting="keyboard-card-overlay"]');
    const toggle = row.getByRole("switch", { name: m.settingsKeyboardCardOverlay(), exact: true });
    const alert = row.getByRole("alert");

    await test.step("Settings → Keyboard shows the row off, with Ctrl+Shift+O", async () => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("tab", { name: "Keyboard", exact: true }).click();
      await expect(row).toBeVisible();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await expect(row.locator("[data-keyboard-card-overlay-key]")).toHaveAttribute(
        "data-keyboard-card-overlay-key",
        KEY,
      );
      await expect(row).toContainText(
        m.settingsKeyboardCardOverlayDescriptionWindows({ key: KEY }),
      );
      const file = picture("keyboard-row-off.png");
      if (file) await row.screenshot({ path: file });
    });

    await test.step("a key another program holds is refused as taken, and the switch stays off", async () => {
      const holder = await holdHotKey(
        HOT_KEY_MOD.ctrl | HOT_KEY_MOD.shift,
        VK.o,
        scratchDir("overlay-key-holder-"),
      );
      try {
        await toggle.click();
        await expect(alert).toHaveText(
          m.settingsKeyboardCardOverlayTaken({ system: WINDOWS, key: KEY }),
        );
        await expect(toggle).toHaveAttribute("aria-checked", "false");
        const file = picture("keyboard-row-taken.png");
        if (file) await row.screenshot({ path: file });
      } finally {
        await holder.end();
      }
    });

    await test.step("turned on, the switch keeps Ctrl+Shift+O and says nothing is wrong", async () => {
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await expect(alert).toHaveCount(0);
      const file = picture("keyboard-row-on.png");
      if (file) await row.screenshot({ path: file });
      if (evidence) {
        // The release note's picture pair: the row as a Windows copy draws it, in both themes.
        const saved = await page.evaluate(() => window.infinitary.settings.getAppearance());
        await heroShotShowing(
          page,
          { region: row, name: "card-overlay-windows", dir: evidence },
          async (theme) => {
            const next = theme ?? saved.theme;
            await page.evaluate(
              (appearance) => window.infinitary.settings.setAppearance(appearance),
              { ...saved, theme: next },
            );
            await expect.poll(() => page.evaluate(() => document.body.dataset.theme)).toBe(next);
          },
        );
      }
    });

    await test.step("a mute key another program holds is refused, and calls keep Ctrl+Shift+M", async () => {
      // INF-15581's approved plan: Ctrl+Shift+M mutes and unmutes a call from any app.
      const muteRow = page.locator('[data-setting="keyboard-call-mute"]');
      await expect(muteRow.locator("[data-keyboard-call-mute-key]")).toHaveAttribute(
        "data-keyboard-call-mute-key",
        MUTE_KEY,
      );
      await expect(muteRow).toContainText(m.settingsKeyboardCallMuteDescription({ key: MUTE_KEY }));
      const holder = await holdHotKey(
        HOT_KEY_MOD.ctrl | HOT_KEY_MOD.shift,
        VK.k,
        scratchDir("mute-key-holder-"),
      );
      try {
        const settings = mainWindow(appPid);
        if (!settings) throw new Error("The app shows no window");
        const change = muteRow.getByRole("button", {
          name: m.settingsKeyboardCallMuteChangeLabel(),
          exact: true,
        });
        const at = await onScreen(settings, change);
        clickAt(at.x, at.y);
        await expect(change).toHaveAttribute("aria-pressed", "true");
        // Windows gives this press to the program holding the key, so the row hears nothing and the
        // next press answers: had the row heard and saved it, it would keep Ctrl+Shift+K below.
        pressKeys(VK.ctrl, VK.shift, VK.k);
        pressKeys(VK.ctrl, VK.c);
        await expect(muteRow.getByRole("alert")).toHaveText(
          m.settingsKeyboardCallMuteSystem({
            system: WINDOWS,
            key: chordLabel({ key: "c", ctrl: true }, "ctrl"),
            kept: MUTE_KEY,
          }),
        );
        // The row's own ask to the main process, since no press can carry a held key to it.
        const asked = await page.evaluate(async () => {
          const { on, key } = await window.infinitary.cardOverlay.settings();
          return window.infinitary.cardOverlay.set({
            on,
            key,
            muteKey: { key: "k", ctrl: true, shift: true },
          });
        });
        expect(asked.refused).toBe("taken");
        await expect(muteRow.locator("[data-keyboard-call-mute-key]")).toHaveAttribute(
          "data-keyboard-call-mute-key",
          MUTE_KEY,
        );
        await expect(toggle).toHaveAttribute("aria-checked", "true");
        const file = picture("keyboard-mute-row-system.png");
        if (file) await muteRow.screenshot({ path: file });
        if ((await change.getAttribute("aria-pressed")) === "true") pressKeys(VK.escape);
        await expect(change).toHaveAttribute("aria-pressed", "false");
      } finally {
        await holder.end();
      }
    });

    await test.step("one of Windows' own keys, pressed on the keyboard, is refused as Windows', and the switch keeps Ctrl+Shift+O", async () => {
      const window = mainWindow(appPid);
      if (!window) throw new Error("The app shows no window");
      const change = row.getByRole("button", {
        name: m.settingsKeyboardCardOverlayChangeLabel(),
        exact: true,
      });
      // A real click, so Windows puts the window in front and the keys that follow reach it.
      const at = await onScreen(window, change);
      clickAt(at.x, at.y);
      await expect(change).toHaveAttribute("aria-pressed", "true");
      await expect(row).toContainText(m.settingsKeyboardCardOverlayPressWindows());
      pressKeys(VK.ctrl, VK.c);
      await expect(alert).toHaveText(
        m.settingsKeyboardCardOverlaySystemKept({
          system: WINDOWS,
          key: chordLabel({ key: "c", ctrl: true }, "ctrl"),
          kept: KEY,
        }),
      );
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await expect(row.locator("[data-keyboard-card-overlay-key]")).toHaveAttribute(
        "data-keyboard-card-overlay-key",
        KEY,
      );
      const file = picture("keyboard-row-system.png");
      if (file) await row.screenshot({ path: file });
      if ((await change.getAttribute("aria-pressed")) === "true") pressKeys(VK.escape);
      await expect(change).toHaveAttribute("aria-pressed", "false");
    });

    await test.step("the first mate puts up a decision that waits", async () => {
      await page.keyboard.press("Escape");
      const input = promptInput(page);
      await input.click();
      await input.fill(OVERLAY_CARD_PROMPT);
      await input.press("Enter");
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.cards.list())).some(
              (card) => card.title === OVERLAY_CARD_TITLE,
            ),
          { timeout: 120_000 },
        )
        .toBe(true);
    });

    // A person puts the app's window away before playing, with a real click so Windows takes the
    // front from it: a program started while another holds the front opens behind it, under the click.
    const own = mainWindow(appPid);
    if (!own) throw new Error("The app shows no window");
    const minimize = page.getByRole("button", { name: m.shellTopBarMinimize(), exact: true });
    const away = await onScreen(own, minimize);
    clickAt(away.x, away.y);
    await expect.poll(() => frontWindow().pid, { timeout: 15_000 }).not.toBe(appPid);
    game = await startStandInGame(join(scratchDir("overlay-game-"), "game.log"), GAME_TITLE);
    const standIn = game;
    const middle = await (async () => {
      const window = shownWindows([standIn.pid]).at(0);
      if (!window) throw new Error("The stand-in game shows no window");
      return { x: (window.left + window.right) / 2, y: (window.top + window.bottom) / 2 };
    })();
    const gameInFront = async () => {
      await expect.poll(() => frontWindow().pid, { timeout: 15_000 }).toBe(standIn.pid);
    };
    /** The key, pressed as a keyboard does, until the panel shows with the keys. */
    const summon = async (): Promise<{ panel: DeskWindow; overlay: Page }> => {
      pressKeys(VK.ctrl, VK.shift, VK.o);
      await expect.poll(() => panelWindow(appPid) !== null, { timeout: 15_000 }).toBe(true);
      const panel = panelWindow(appPid) as DeskWindow;
      await expect.poll(() => frontWindow().hwnd, { timeout: 15_000 }).toBe(panel.hwnd);
      const overlay = await overlayPage(app);
      await expect(
        overlay.getByRole("region", { name: OVERLAY_CARD_TITLE, exact: true }),
      ).toBeVisible();
      return { panel, overlay };
    };
    const gone = async () => {
      await expect.poll(() => panelWindow(appPid), { timeout: 15_000 }).toBe(null);
      expect(app.process.exitCode).toBe(null);
      expect(mainWindow(appPid)).not.toBe(null);
      await gameInFront();
    };

    await test.step("the stand-in game is in front, in borderless full screen", async () => {
      clickAt(middle.x, middle.y);
      await gameInFront();
      // Borderless, never exclusive: Windows does not say a program holds the screen.
      const state = notificationState();
      keep("notification-state.txt", String(state));
      expect(state).not.toBe(3);
    });

    let shownPanel: DeskWindow | undefined;
    await test.step("the key opens the waiting card at the screen's trailing edge, topmost, with the keys and no taskbar button", async () => {
      const before = game?.events().length ?? 0;
      const { panel, overlay } = await summon();
      shownPanel = panel;
      keep("panel-window.json", JSON.stringify(panel, null, 2));
      expect(panel.exStyle & EX_STYLE.topmost).toBe(EX_STYLE.topmost);
      expect(panel.exStyle & EX_STYLE.toolWindow).toBe(EX_STYLE.toolWindow);
      expect(panel.exStyle & EX_STYLE.appWindow).toBe(0);
      const work = workAreaAt(middle.x, middle.y);
      keep("work-area.json", JSON.stringify(work, null, 2));
      // The card sits 24 points from the edge, 16 of them the stage's own air inside the panel
      // (docs/card-overlay.md), and this runner's display is at 100%.
      expect(work.right - panel.right).toBe(8);
      expect(panel.top).toBe(work.top);
      expect(panel.bottom).toBe(work.bottom);
      // The key went to the app, not the game.
      expect(standIn.events().slice(before)).not.toContainEqual({ kind: "key-down", key: VK.o });
      // The card's own place belongs to the panel; the clear area beside it to the game.
      const card = overlay.locator(SHOWN_ENTRY);
      const onCard = await onScreen(panel, card);
      expect(windowAt(onCard.x, onCard.y).hwnd).toBe(panel.hwnd);
      const beside = clearOf(panel);
      expect(windowAt(beside.x, beside.y).pid).toBe(standIn.pid);
      const file = picture("overlay-over-game.png");
      if (file) screenshot(file);
    });

    await test.step("a reply typed in the card reaches the first mate, and no key of it reaches the game", async () => {
      const panel = shownPanel as DeskWindow;
      const overlay = await overlayPage(app);
      const before = standIn.events().length;
      const field = overlay.locator(`${SHOWN_ENTRY} [data-card-reply]`).getByRole("textbox");
      const at = await onScreen(panel, field);
      clickAt(at.x, at.y);
      await expect(field).toBeFocused();
      typeWords(REPLY);
      await expect(field).toHaveValue(REPLY);
      const send = overlay
        .locator(SHOWN_ENTRY)
        .getByRole("button", { name: CARD_CHAT_LABEL, exact: true });
      const sendAt = await onScreen(panel, send);
      clickAt(sendAt.x, sendAt.y);
      await expect(overlay.locator("body")).toContainText(OVERLAY_REPLY_ANSWER, {
        timeout: 60_000,
      });
      await expect(overlay.locator("body")).toContainText(REPLY);
      expect(
        standIn
          .events()
          .slice(before)
          .filter((event) => event.kind === "key-down"),
      ).toEqual([]);
      const file = picture("overlay-reply.png");
      if (file) screenshot(file);
    });

    await test.step("Call in the panel with no live voice model says to pick one in the window, and opens no window", async () => {
      // INF-15581's approved plan: nothing the overlay does brings Infinitary's window over the game.
      const panel = shownPanel as DeskWindow;
      const overlay = await overlayPage(app);
      const call = overlay.locator("[data-call-start]");
      await expect(call).toBeVisible();
      const at = await onScreen(panel, call);
      clickAt(at.x, at.y);
      const notice = overlay.locator('[data-call-notice="no-model"]');
      await expect(notice).toContainText(m.cardOverlayCallNoModel());
      const open = notice.getByRole("button", { name: m.shellCallOpenSettings(), exact: true });
      await expect(open).toHaveAttribute("aria-disabled", "true");
      await expect(overlay.locator("[data-call-row]")).toHaveCount(0);
      expect(frontWindow().hwnd).toBe(panel.hwnd);
      const file = picture("overlay-call-no-model.png");
      if (file) screenshot(file);
    });

    await test.step("Escape sends the panel away and the game has the front and the keys again", async () => {
      // Escape leaves the reply field for the card first, then the panel.
      for (let press = 0; press < 3 && panelWindow(appPid) !== null; press++) {
        pressKeys(VK.escape);
        await expect
          .poll(() => panelWindow(appPid) === null || frontWindow().pid !== standIn.pid, {
            timeout: 5_000,
          })
          .toBe(true);
      }
      await gone();
      const before = standIn.events().length;
      pressKeys(VK.w);
      await expect
        .poll(() => standIn.events().slice(before))
        .toContainEqual({ kind: "key-down", key: VK.w });
    });

    await test.step("a click beside the card reaches the game and sends the panel away", async () => {
      const { panel } = await summon();
      const before = standIn.events().length;
      const beside = clearOf(panel);
      clickAt(beside.x, beside.y);
      await expect
        .poll(() => standIn.events().slice(before))
        .toContainEqual({ kind: "click", x: beside.x, y: Math.round(beside.y) });
      await gone();
    });

    await test.step("when the person moves to another app while the panel is up, that app keeps the front", async () => {
      const box = { left: 40, top: 40, width: 360, height: 240, topmost: true };
      const other = await startStandInGame(
        join(scratchDir("overlay-other-app-"), "other.log"),
        "Stand-in other app",
        box,
      );
      try {
        clickAt(middle.x, middle.y);
        await gameInFront();
        await summon();
        clickAt(box.left + box.width / 2, box.top + box.height / 2);
        await expect.poll(() => panelWindow(appPid), { timeout: 15_000 }).toBe(null);
        // The panel is gone, so any hand-back has happened: the app the person chose is in front.
        expect(frontWindow().pid).toBe(other.pid);
        expect(app.process.exitCode).toBe(null);
      } finally {
        other.end();
      }
      clickAt(middle.x, middle.y);
      await gameInFront();
    });

    for (const [name, keys] of [
      ["Ctrl+Q", [VK.ctrl, VK.q]],
      ["Ctrl+W", [VK.ctrl, VK.w]],
      ["Alt+F4", [VK.alt, VK.f4]],
    ] as const)
      await test.step(`${name} sends the panel away without quitting the app`, async () => {
        await summon();
        pressKeys(...keys);
        await gone();
      });

    await test.step("a key already held as the panel takes the keys never reaches the card", async () => {
      keyDown(VK.w);
      try {
        await expect.poll(() => standIn.events().at(-1)).toEqual({ kind: "key-down", key: VK.w });
        await summon();
        keyRepeats(VK.w, 15);
      } finally {
        keyUp(VK.w);
      }
      const overlay = await overlayPage(app);
      await expect(
        overlay.getByRole("region", { name: OVERLAY_CARD_TITLE, exact: true }),
      ).toBeVisible();
      const typed = await overlay.evaluate(() =>
        [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")]
          .map((field) => field.value)
          .filter(Boolean),
      );
      expect(typed.filter((value) => value.toLowerCase().includes("w"))).toEqual([]);
      expect(panelWindow(appPid)).not.toBe(null);
      for (const choice of OVERLAY_CARD_CHOICES)
        await expect(overlay.getByRole("button", { name: choice, exact: true })).toBeVisible();
    });

    await test.step("the key again sends the panel away", async () => {
      pressKeys(VK.ctrl, VK.shift, VK.o);
      await gone();
    });
  } catch (error) {
    if (evidence) screenshot(join(evidence, "overlay-on-failure.png"));
    throw error;
  } finally {
    if (game) keep("game-events.json", JSON.stringify(game.events(), null, 2));
    game?.end();
    await app.close();
  }
});
