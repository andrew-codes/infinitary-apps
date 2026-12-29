import { describe, expect, it } from "vitest";
import {
  APP_PANEL_CARD_TITLE_WORDS,
  APP_PANEL_COMMAND_WORDS,
  APP_PANEL_HEADER_WORDS,
  APP_PANEL_TITLE_SAID,
  APP_PANEL_TITLE_WORDS,
  appPanelCardTitleWords,
  appPanelHeaderWords,
  appPanelTitleSaid,
  appPanelTitleWords,
} from "./appPanelWords.ts";
import { inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";
import { wordSaid } from "./i18n/said.ts";
import { type PanelCommand, panelCommandEntry, panelCommandId } from "./keyboard.ts";
import { APP_PANEL_FOLDERS } from "./surfaces.ts";

/**
 * The app's own panels' command names come from the catalog in every
 * language, so command search and Keyboard settings show them translated
 * (INF-5299, the captain's "Translate the names in both the app and docs").
 * Each panel's manifest keeps its English as its author's format; these
 * hold the manifests and the catalog's table to one another.
 */

/** Every command the app's own panel folders name, as the window installs them. */
const appPanelCommands: PanelCommand[] = APP_PANEL_FOLDERS.flatMap((folder) =>
  (folder.manifest.commands ?? []).map(
    (command): PanelCommand => ({
      id: panelCommandId(folder.id, command.id),
      label: command.label,
      panel: folder.manifest.title ?? folder.id,
      keys: [],
      ...(command.words?.length ? { words: [...command.words] } : {}),
      own: true,
    }),
  ),
);

describe("the app's own panels' command words", () => {
  it("word every app panel's command from the catalog, its English the manifest's", () => {
    expect(appPanelCommands.length).toBeGreaterThan(0);
    for (const command of appPanelCommands) {
      expect(APP_PANEL_COMMAND_WORDS[command.id], command.id).toBeDefined();
      const entry = panelCommandEntry(command);
      const english = inLanguage(SOURCE_LANGUAGE, () => ({
        label: entry.label,
        words: entry.searchWords,
      }));
      expect(english, command.id).toEqual({ label: command.label, words: command.words });
    }
  });

  it("name no command an app panel does not have", () => {
    const named = new Set<string>(appPanelCommands.map((command) => command.id));
    expect(Object.keys(APP_PANEL_COMMAND_WORDS).filter((id) => !named.has(id))).toEqual([]);
  });

  it("read in the language of the moment, and another panel's command as its manifest names it", () => {
    const board = appPanelCommands.find((command) => command.id === "panel:now/board");
    if (!board) throw new Error("the Tasks panel has no board command");
    const own = panelCommandEntry(board);
    const arabic = inLanguage("ar", () => ({ label: own.label, words: own.searchWords }));
    expect(arabic.label).toBe(inLanguage("ar", () => m.commandPanelNowBoard()));
    expect(arabic.label).not.toBe(board.label);
    expect(arabic.words).not.toEqual(board.words);
    expect(inLanguage(SOURCE_LANGUAGE, () => own.label)).toBe(board.label);

    const { own: _, ...elsewhere } = board;
    const copy = panelCommandEntry(elsewhere);
    expect(inLanguage("ar", () => ({ label: copy.label, words: copy.searchWords }))).toEqual({
      label: board.label,
      words: board.words,
    });
  });
});

describe("the app's own panels' titles", () => {
  it("word every app panel's title from the catalog, its English the manifest's", () => {
    expect(APP_PANEL_FOLDERS.length).toBeGreaterThan(0);
    for (const folder of APP_PANEL_FOLDERS)
      expect(inLanguage(SOURCE_LANGUAGE, APP_PANEL_TITLE_WORDS[folder.id]), folder.id).toBe(
        folder.manifest.title,
      );
  });

  it("read in the language of the moment, and name no other panel's title", () => {
    for (const folder of APP_PANEL_FOLDERS) {
      const words = appPanelTitleWords(folder.id);
      if (!words) throw new Error(`no title words for ${folder.id}`);
      expect(inLanguage("de", words), folder.id).not.toBe(folder.manifest.title);
    }
    expect(inLanguage("de", () => appPanelTitleWords("activity")?.())).toBe("Aktivität");
    expect(inLanguage("ja", () => appPanelTitleWords("now")?.())).toBe("タスク");
    expect(appPanelTitleWords("notes")).toBeUndefined();
    expect(appPanelTitleWords("constructor")).toBeUndefined();
  });
});

/**
 * The header buttons' names and the cards they put up read English in a
 * German window beside the panel's German title (INF-16921, found while
 * wording the titles): each comes from the catalog now, its English the
 * manifest's.
 */
describe("the app's own panels' header buttons and named cards", () => {
  const buttons = APP_PANEL_FOLDERS.flatMap((folder) =>
    (folder.manifest.header ?? []).map((button) => ({ panel: folder.id, ...button })),
  );
  const cards = APP_PANEL_FOLDERS.flatMap((folder) =>
    Object.entries(folder.manifest.cards ?? {}).map(([name, card]) => ({
      panel: folder.id,
      name,
      title: card.title,
    })),
  );

  it("word every header button's label from the catalog, its English the manifest's", () => {
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      const words = appPanelHeaderWords(button.panel, button.id);
      if (!words) throw new Error(`no words for ${button.panel}/${button.id}`);
      expect(inLanguage(SOURCE_LANGUAGE, words), `${button.panel}/${button.id}`).toBe(button.label);
      expect(inLanguage("de", words), `${button.panel}/${button.id}`).not.toBe(button.label);
    }
    const named = new Set(buttons.map((button) => `${button.panel}/${button.id}`));
    expect(Object.keys(APP_PANEL_HEADER_WORDS).filter((key) => !named.has(key))).toEqual([]);
  });

  it("word every named card's title from the catalog, its English the manifest's", () => {
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const words = appPanelCardTitleWords(card.panel, card.name);
      if (!words) throw new Error(`no words for ${card.panel}/${card.name}`);
      expect(inLanguage(SOURCE_LANGUAGE, words), `${card.panel}/${card.name}`).toBe(card.title);
      expect(inLanguage("de", words), `${card.panel}/${card.name}`).not.toBe(card.title);
    }
    const named = new Set(cards.map((card) => `${card.panel}/${card.name}`));
    expect(Object.keys(APP_PANEL_CARD_TITLE_WORDS).filter((key) => !named.has(key))).toEqual([]);
  });

  it("read in the language of the moment, and name no other panel's", () => {
    expect(inLanguage("de", () => appPanelHeaderWords("now", "search")?.())).toBe(
      "Aufgaben durchsuchen",
    );
    expect(inLanguage("ja", () => appPanelHeaderWords("now", "board")?.())).toBe(
      "タスクボードを開く",
    );
    expect(inLanguage("de", () => appPanelCardTitleWords("now", "board")?.())).toBe("Aufgaben");
    expect(inLanguage("ja", () => appPanelCardTitleWords("knowledge", "browser")?.())).toBe(
      "ナレッジ",
    );
    expect(appPanelHeaderWords("notes", "open")).toBeUndefined();
    expect(appPanelHeaderWords("now", "constructor")).toBeUndefined();
    expect(appPanelCardTitleWords("notes", "board")).toBeUndefined();
  });
});

// INF-16926: Activity's line for a change the captain made in one of these panels keeps the
// panel's title as a saved fact, which its reader words; the fact must say what the title says.
describe("the app's own panels' titles as saved facts", () => {
  it("word as each panel's title in every catalog language", () => {
    for (const folder of APP_PANEL_FOLDERS) {
      const fact = appPanelTitleSaid(folder.id);
      if (!fact) throw new Error(`no title fact for ${folder.id}`);
      for (const tag of m.CATALOG_LANGUAGES)
        expect(
          inLanguage(tag, () => wordSaid(fact)),
          `${folder.id} in ${tag}`,
        ).toBe(inLanguage(tag, APP_PANEL_TITLE_WORDS[folder.id]));
    }
    expect(Object.keys(APP_PANEL_TITLE_SAID).sort()).toEqual(
      Object.keys(APP_PANEL_TITLE_WORDS).sort(),
    );
  });

  it("name no other panel's title", () => {
    expect(appPanelTitleSaid("notes")).toBeUndefined();
    expect(appPanelTitleSaid("constructor")).toBeUndefined();
  });
});
