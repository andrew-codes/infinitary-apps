import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { panelRail } from "../../src/renderer/src/plugins/panelRail";
import { railStore } from "../../src/renderer/src/plugins/railStore";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { UNREADABLE } from "./languageHome";
import { SHOWN_ENTRY } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The app's own panels' header buttons named themselves in English in every
 * other language, beside the panel's translated title: a German window's
 * Tasks header said Search tasks, Group tasks and Open task board, on rest
 * and to a screen reader, and the task board and Knowledge they put up were
 * titled Tasks and Knowledge (INF-16921). Each name and title now reads the
 * catalog's words, and a language change re-words them, an open card's
 * title included.
 *
 * Data: a fresh home whose gates are all open - knowledge kept, one saved
 * automation rule (a fresh home keeps none, and the Automation panel shows
 * only while one is saved), the Batched pull requests runbook on - so every
 * app panel with header buttons is registered, each shown and expanded so
 * its buttons that press into the panel draw too. Completion: the buttons'
 * names and the cards' titles in German, then Japanese with the task board
 * still open, then English.
 */

const PANELS = ["now", "knowledge", "automation", "batches-panel"] as const;
type Panel = (typeof PANELS)[number];
type Language = "de" | "ja" | "en";

const BUTTONS: Record<Language, Record<Panel, string[]>> = {
  de: {
    now: ["Aufgaben durchsuchen", "Aufgaben gruppieren", "Aufgabenboard öffnen"],
    knowledge: ["Wissen öffnen"],
    automation: ["Automatisierung öffnen"],
    "batches-panel": ["Deine Bündel anzeigen"],
  },
  ja: {
    now: ["タスクを検索", "タスクをグループ化", "タスクボードを開く"],
    knowledge: ["ナレッジを開く"],
    automation: ["自動化を開く"],
    "batches-panel": ["一括プルリクエストを表示"],
  },
  en: {
    now: ["Search tasks", "Group tasks", "Open task board"],
    knowledge: ["Open Knowledge"],
    automation: ["Open Automation"],
    "batches-panel": ["Show your batches"],
  },
};

const CARDS: Record<Language, { board: string; knowledge: string }> = {
  de: { board: "Aufgaben", knowledge: "Wissen" },
  ja: { board: "タスク", knowledge: "ナレッジ" },
  en: { board: "Tasks", knowledge: "Knowledge" },
};

/** Each panel's header buttons' accessible names, in the order the header draws them. */
function buttonNames(): Record<string, string[]> {
  return Object.fromEntries(
    PANELS.map((id) => [
      id,
      [
        ...document.querySelectorAll<HTMLElement>(
          `[data-side-panel="${id}"] [data-panel-header-button] button`,
        ),
      ].map((button) => button.getAttribute("aria-label") ?? ""),
    ]),
  );
}

const shownCardTitle = () =>
  document.querySelector(`${SHOWN_ENTRY} [data-panel-card-title]`)?.textContent ?? "";

test("the app's own panels' header buttons and the cards they open read in the window's language", async () => {
  await openSize();
  const home = freshHome();
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const runbooks = home["inf:settings:runbooks:get"] as InvokeResponse<"inf:settings:runbooks:get">;
  const automation = home["inf:automation:list"] as InvokeResponse<"inf:automation:list">;
  const language = (tag: Language) => ({
    ...prefs,
    appearance: { ...prefs.appearance, language: tag },
  });
  const bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": language("de"),
    "inf:knowledge:enabled": { enabled: true, held: true },
    "inf:settings:runbooks:get": runbooks.map((book) =>
      book.id === "batches" ? { ...book, enabled: true } : book,
    ),
    "inf:automation:list": {
      ...automation,
      state: "ready",
      rules: UNREADABLE.rules.filter((rule) => rule.id === "rule_weekly"),
    },
  });
  // The core keeps the layout the window sends, here the panels this test expands.
  bridge.answer("inf:settings:layout:set", (layout) => layout);
  // The cards' panel frames ask whether the main process runs; here it does.
  bridge.answer("inf:frames:alive", { ok: true });
  await openWindow(bridge);
  const showAll = async () => {
    for (const id of PANELS) {
      await expect
        .poll(() => document.querySelector(`[data-side-panel="${id}"]`), { timeout: 10_000 })
        .not.toBeNull();
      panelRail.show(id, true, true);
      if (railStore.isCollapsed(id)) railStore.toggleCollapsed(id);
    }
  };
  const speak = async (tag: Language) => {
    bridge.push("inf:shell:preferences", language(tag));
    await expect.poll(() => document.documentElement.lang).toBe(tag);
    await showAll();
  };

  await expect.poll(() => document.documentElement.lang).toBe("de");
  await showAll();
  await expect.poll(buttonNames).toEqual(BUTTONS.de);

  // The words the app draws on rest are the same German.
  const board = page.getByRole("button", { name: BUTTONS.de.now[2], exact: true });
  await userEvent.hover(board);
  await expect
    .poll(() => document.querySelector("[data-icon-label]")?.textContent ?? "")
    .toContain(BUTTONS.de.now[2]);
  await userEvent.click(board);
  await expect.poll(shownCardTitle).toBe(CARDS.de.board);

  // The open task board's title follows the window into Japanese.
  await speak("ja");
  await expect.poll(buttonNames).toEqual(BUTTONS.ja);
  await expect.poll(shownCardTitle).toBe(CARDS.ja.board);
  await userEvent.click(page.getByRole("button", { name: BUTTONS.ja.knowledge[0], exact: true }));
  await expect.poll(shownCardTitle).toBe(CARDS.ja.knowledge);

  await speak("en");
  await expect.poll(buttonNames).toEqual(BUTTONS.en);
  await expect.poll(shownCardTitle).toBe(CARDS.en.knowledge);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
