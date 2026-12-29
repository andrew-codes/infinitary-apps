import * as m from "./i18n/messages.generated.ts";
import { type SaidPart, saidPart } from "./i18n/said.ts";
import type { PanelCommandId } from "./keyboard.ts";
import type { BuiltinFramePanel } from "./plugins/frameLib.ts";

/**
 * The app's own panels' titles in the app's words, by the panel's id
 * (docs/i18n.md, "The app's own panels"), which no panel added from
 * elsewhere may take. A panel's `manifest.json` keeps its English title, as
 * any panel's does; the window reads each title from here each time it
 * draws one, so a language change follows. `appPanelWords.test.ts` holds
 * every app panel folder's title to this table, its English included.
 */
export const APP_PANEL_TITLE_WORDS: Readonly<Record<BuiltinFramePanel, () => string>> = {
  activity: m.panelTitleActivity,
  automation: m.panelTitleAutomation,
  knowledge: m.panelTitleKnowledge,
  now: m.panelTitleTasks,
  "batches-panel": m.panelTitleBatches,
};

/** The words of one of the app's own panels' title, by the panel's id; none for any other panel. */
export function appPanelTitleWords(id: string): (() => string) | undefined {
  return Object.hasOwn(APP_PANEL_TITLE_WORDS, id)
    ? APP_PANEL_TITLE_WORDS[id as BuiltinFramePanel]
    : undefined;
}

/**
 * The same titles as saved facts (docs/i18n.md, "Saved facts"), for a line
 * saved now and read later, such as Activity's line for a change the captain
 * made in one of these panels, which its reader words in its own language.
 * Written out by name rather than read from the table above, so a bundle
 * that words a title keeps only that title's message; `appPanelWords.test.ts`
 * holds each fact to the table's words.
 */
export const APP_PANEL_TITLE_SAID: Readonly<Record<BuiltinFramePanel, SaidPart>> = {
  activity: saidPart("panelTitleActivity"),
  automation: saidPart("panelTitleAutomation"),
  knowledge: saidPart("panelTitleKnowledge"),
  now: saidPart("panelTitleTasks"),
  "batches-panel": saidPart("panelTitleBatches"),
};

/** One of the app's own panels' title as a saved fact, by the panel's id; none for any other panel. */
export function appPanelTitleSaid(id: string): SaidPart | undefined {
  return Object.hasOwn(APP_PANEL_TITLE_SAID, id)
    ? APP_PANEL_TITLE_SAID[id as BuiltinFramePanel]
    : undefined;
}

/**
 * The app's own panels' commands in the app's words (docs/i18n.md, "The
 * app's own panels"). A panel's `manifest.json` is its author's format, so
 * an app panel's keeps its English there, as any panel's does, and a copy of
 * the folder added from elsewhere reads it. The app words its own panels'
 * commands from the catalog instead, by the command's id, which no panel
 * added from elsewhere may take: its label, and the other words command
 * search finds it by, one string separated by commas as a catalog command's
 * (`searchWords` in ./keyboard.ts). `appPanelWords.test.ts` holds every
 * app panel folder's commands to this table, their English included.
 */
export type AppPanelCommandWords = { label: () => string; words?: () => string };

export const APP_PANEL_COMMAND_WORDS: Readonly<
  Partial<Record<PanelCommandId, AppPanelCommandWords>>
> = {
  "panel:now/find": { label: m.commandPanelNowFind },
  "panel:now/board": { label: m.commandPanelNowBoard, words: m.commandPanelNowBoardWords },
  "panel:now/board-find": {
    label: m.commandPanelNowBoardFind,
    words: m.commandPanelNowBoardFindWords,
  },
  "panel:now/board-backlog": {
    label: m.commandPanelNowBoardBacklog,
    words: m.commandPanelNowBoardBacklogWords,
  },
  "panel:now/board-done": {
    label: m.commandPanelNowBoardDone,
    words: m.commandPanelNowBoardDoneWords,
  },
  "panel:now/board-asks": {
    label: m.commandPanelNowBoardAsks,
    words: m.commandPanelNowBoardAsksWords,
  },
  "panel:now/board-dropped": {
    label: m.commandPanelNowBoardDropped,
    words: m.commandPanelNowBoardDroppedWords,
  },
  "panel:now/collapse-parts": {
    label: m.commandPanelNowCollapseParts,
    words: m.commandPanelNowCollapsePartsWords,
  },
  "panel:now/expand-parts": {
    label: m.commandPanelNowExpandParts,
    words: m.commandPanelNowExpandPartsWords,
  },
  "panel:now/tag-filter": {
    label: m.commandPanelNowTagFilter,
    words: m.commandPanelNowTagFilterWords,
  },
  "panel:now/group": { label: m.commandPanelNowGroup, words: m.commandPanelNowGroupWords },
  "panel:now/board-tags": {
    label: m.commandPanelNowBoardTags,
    words: m.commandPanelNowBoardTagsWords,
  },
  "panel:now/board-move": {
    label: m.commandPanelNowBoardMove,
    words: m.commandPanelNowBoardMoveWords,
  },
  "panel:knowledge/open": {
    label: m.commandPanelKnowledgeOpen,
    words: m.commandPanelKnowledgeOpenWords,
  },
  "panel:batches-panel/open": {
    label: m.commandPanelBatchesPanelOpen,
    words: m.commandPanelBatchesPanelOpenWords,
  },
  "panel:batches-panel/start-now": {
    label: m.commandPanelBatchesPanelStartNow,
    words: m.commandPanelBatchesPanelStartNowWords,
  },
  "panel:batches-panel/pause": {
    label: m.commandPanelBatchesPanelPause,
    words: m.commandPanelBatchesPanelPauseWords,
  },
  "panel:batches-panel/resume": {
    label: m.commandPanelBatchesPanelResume,
    words: m.commandPanelBatchesPanelResumeWords,
  },
  "panel:batches-panel/stop": {
    label: m.commandPanelBatchesPanelStop,
    words: m.commandPanelBatchesPanelStopWords,
  },
};

/**
 * The app's own panels' header buttons' labels in the app's words, keyed
 * `<panel>/<button>` by the ids the panel's manifest gives them, which keeps
 * their English (docs/i18n.md, "The app's own panels"). A button that does
 * what a command does reads that command's words, so its label on rest and
 * the command search row name it alike in every language; Search tasks
 * reads as the phone's own search does. `appPanelWords.test.ts` holds every
 * app panel folder's header buttons to this table, their English included.
 */
export const APP_PANEL_HEADER_WORDS: Readonly<Record<string, () => string>> = {
  "now/search": m.panelHeaderSearchTasks,
  "now/group": m.commandPanelNowGroup,
  "now/board": m.commandPanelNowBoard,
  "knowledge/open": m.commandPanelKnowledgeOpen,
  "automation/open": m.commandSettingsAutomation,
  "batches-panel/open": m.commandPanelBatchesPanelOpen,
};

/**
 * The titles of the cards the app's own panels name in their manifests,
 * keyed `<panel>/<card>`: each is its panel opened wide, so it reads as the
 * panel's title does (`APP_PANEL_TITLE_WORDS`). `appPanelWords.test.ts`
 * holds every named card to this table, its English included.
 */
export const APP_PANEL_CARD_TITLE_WORDS: Readonly<Record<string, () => string>> = {
  "now/board": APP_PANEL_TITLE_WORDS.now,
  "knowledge/browser": APP_PANEL_TITLE_WORDS.knowledge,
  "batches-panel/details": APP_PANEL_TITLE_WORDS["batches-panel"],
};

/** The words of one of the app's own panels' header button labels; none for any other panel's. */
export function appPanelHeaderWords(panel: string, button: string): (() => string) | undefined {
  const key = `${panel}/${button}`;
  return Object.hasOwn(APP_PANEL_HEADER_WORDS, key) ? APP_PANEL_HEADER_WORDS[key] : undefined;
}

/** The words of the title of a card one of the app's own panels names; none for any other card. */
export function appPanelCardTitleWords(panel: string, card: string): (() => string) | undefined {
  const key = `${panel}/${card}`;
  return Object.hasOwn(APP_PANEL_CARD_TITLE_WORDS, key)
    ? APP_PANEL_CARD_TITLE_WORDS[key]
    : undefined;
}
