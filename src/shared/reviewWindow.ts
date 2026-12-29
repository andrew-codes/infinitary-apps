/**
 * A past time window a crewmate reviews (docs/axi-commands.md, "Reading a
 * review window"): `tasks --since/--until` and `conversation` read the
 * home's record between two moments, both inclusive.
 */

import type { Through } from "./through";

/** A window as milliseconds since the epoch, `since` no later than `until`. */
export type ReviewWindow = { since: number; until: number };

/**
 * The order of a window searched with text, as its page heading states it in
 * place of newest first: the text search's order (`selectTasks`), which the
 * command's answer reads back from that heading.
 */
export const WINDOW_SEARCH_ORDER =
  // i18n-exempt: served to the crew in English
  "a typed key first, then title and goal finds newest first, then word finds by rank";

const DAY_MS = 24 * 60 * 60 * 1000;

const DAYS = /^\d+(?:\.\d+)?$/;
// A date alone is the computer's own midnight, as a person names a day.
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * One bound as typed: a number of days before `now`, a date alone (that
 * day's start in the local time zone) or a time `Date.parse` reads.
 */
export function reviewWindowBound(text: string, now: number): { at: number } | { refused: string } {
  const typed = text.trim();
  if (DAYS.test(typed)) {
    return { at: now - Math.round(Number(typed) * DAY_MS) };
  }
  const date = DATE_ONLY.exec(typed);
  if (date) {
    const at = new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3])).getTime();
    if (Number.isFinite(at)) return { at };
  }
  const at = Date.parse(typed);
  if (typed && Number.isFinite(at)) return { at };
  return {
    // i18n-exempt: served to the crew in English
    refused: `"${text}" is neither a number of days nor a time, such as 7, 2026-12-15 or 2026-12-15T09:00:00Z.`,
  };
}

/** The window `since` and `until` name, `until` now when absent. */
export function reviewWindowOf(
  input: { since: string; until?: string },
  now: number,
): ReviewWindow | { refused: string } {
  const since = reviewWindowBound(input.since, now);
  // i18n-exempt: served to the crew in English
  if ("refused" in since) return { refused: `since: ${since.refused}` };
  const until = input.until === undefined ? { at: now } : reviewWindowBound(input.until, now);
  // i18n-exempt: served to the crew in English
  if ("refused" in until) return { refused: `until: ${until.refused}` };
  if (since.at > until.at)
    // i18n-exempt: served to the crew in English
    return { refused: "since is later than until: give the earlier moment as since." };
  return { since: since.at, until: until.at };
}

/** The window as an answer names it. */
export function reviewWindowWords(window: ReviewWindow): { since: string; until: string } {
  return {
    since: new Date(window.since).toISOString(),
    until: new Date(window.until).toISOString(),
  };
}

/** What a crewmate's `conversation` read asks of the home: a window and where its last page ended. */
export type ConversationWindowInput = {
  since: number;
  until: number;
  /** The oldest round of the page before; absent reads from `until`. */
  before?: { at: number; id: string };
  limit: number;
};

/**
 * One of the person's own rounds as a crewmate reads it: a message to the
 * first mate, a press of a card's button or a line typed under a card.
 */
export type ConversationWindowRound = {
  id: string;
  at: string;
  kind: "message" | "choice" | "reply";
  /** Their words, or the button's for a press. */
  words: string;
  /** The card a press or a line acted on, and its task. */
  card?: { title: string; task?: string };
  /** The message replaced an earlier one they took back to send it. */
  replaces?: string;
  taken_back?: true;
  spoken?: true;
  /** A message the captain's own command sent, run by them, a script or an agent of theirs (`Through`). */
  through?: Through;
};

export type ConversationWindowPage = {
  /** Newest first, every one at or after `since`. */
  rounds: ConversationWindowRound[];
  /** Rounds inside the window remain past the last one. */
  more: boolean;
};
