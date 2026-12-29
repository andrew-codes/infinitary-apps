import { copyFileSync } from "node:fs";
import { join } from "node:path";
import type { CardRowEnded } from "@core/storage/cardRowEnding";
import { CardStore } from "@core/storage/cardStore";
import { openDatabase } from "@core/storage/db";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { readRecordedTables } from "../scripts/recorded-tables.ts";
import { CardObserver } from "../scripts/replay/observations.ts";
import { recordedTimeline, type TimelineEvent } from "../scripts/replay/timeline.ts";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * The replay harness reads how a recorded card ended from the row's typed
 * ending (`cards.resolved_how`, `cards.resolved_by`) where the recording
 * has it, and by `chosen_action`'s spelling only in a recording saved
 * before it. Several cards below declare an id spelled like an ending they
 * did not have, which the spelling alone misreads.
 */

type Seeded = {
  id: string;
  actions: { id: string; label: string }[];
  chosen: string;
  ended: CardRowEnded;
};

const SEEDED: Seeded[] = [
  {
    id: "card-declared-closed",
    actions: [
      { id: "closed", label: "Mark it closed" },
      { id: "reopen", label: "Reopen it" },
    ],
    chosen: "closed",
    ended: { how: "chose", by: "captain" },
  },
  {
    id: "card-declared-close",
    actions: [
      { id: "close", label: "Close the issue" },
      { id: "leave-open", label: "Leave it open" },
    ],
    chosen: "close",
    ended: { how: "chose", by: "captain" },
  },
  {
    id: "card-withdrawn-yes",
    actions: [
      { id: "yes", label: "Yes" },
      { id: "no", label: "No" },
    ],
    chosen: "yes",
    ended: { how: "author-withdrawal", by: "crewmate" },
  },
  {
    id: "card-retired-approve",
    actions: [
      { id: "approve", label: "Approve" },
      { id: "hold", label: "Hold" },
    ],
    chosen: "approve",
    ended: { how: "task-retired", by: "host" },
  },
  {
    id: "card-flagged-duplicate",
    actions: [
      { id: "duplicate", label: "Mark it a duplicate" },
      { id: "fix", label: "Fix it" },
    ],
    chosen: "duplicate",
    ended: { how: "duplicate", by: "firstmate" },
  },
  {
    id: "card-script-go",
    actions: [
      { id: "go", label: "Go" },
      { id: "wait", label: "Wait" },
    ],
    chosen: "script:go",
    ended: { how: "chose", by: "crewmate" },
  },
  {
    id: "card-note-read",
    actions: [],
    chosen: "close",
    ended: { how: "note-read", by: "captain" },
  },
];

const TITLE = (id: string) => `Title of ${id}`;

/** A recording whose cards ended through the card store, the typed ending saved beside each. */
function recordingDb(): string {
  const dir = scratchDir("infinitary-replay-endings-");
  const db = openDatabase(dir);
  const store = new CardStore(db);
  SEEDED.forEach((card, index) => {
    store.upsert({
      id: card.id,
      taskId: "t1",
      author: "crewmate",
      priority: 30,
      title: TITLE(card.id),
      meta: "crewmate",
      body: `<p>${TITLE(card.id)}</p>`,
      actions: card.actions,
      status: "ready",
      createdAt: 10 + index,
    });
    store.resolve(card.id, card.chosen, undefined, card.ended);
  });
  db.close();
  return join(dir, "firstmate.db");
}

/** The same recording as one saved before the typed ending: no such columns. */
function olderRecordingDb(path: string): string {
  const older = join(scratchDir("infinitary-replay-endings-older-"), "firstmate.db");
  copyFileSync(path, older);
  const db = new Database(older);
  db.exec("ALTER TABLE cards DROP COLUMN resolved_how; ALTER TABLE cards DROP COLUMN resolved_by;");
  db.close();
  return older;
}

function timelineOf(path: string) {
  const timeline = recordedTimeline({
    captainTurns: [],
    opTurns: [],
    folds: [],
    crew: new Map(),
    tables: readRecordedTables(path),
  });
  const played = Object.fromEntries(
    timeline.events
      .filter(
        (event): event is Extract<TimelineEvent, { type: "card-resolution" }> =>
          event.type === "card-resolution",
      )
      .map((event) => [
        event.cardId,
        { action: event.action, source: event.source, read: event.read },
      ]),
  );
  return { played, withdrawn: timeline.withdrawnCards, retired: timeline.retiredCards };
}

function observed(path: string): Record<string, string> {
  const observer = new CardObserver(null, new Set(SEEDED.map((card) => card.id)));
  return Object.fromEntries(
    readRecordedTables(path).cards.map((row) => {
      const card = observer.observe(row);
      return [card.id, card.resolution];
    }),
  );
}

describe("replay harness - a recorded card row's typed ending", () => {
  it("plays only the captain's and a script's inputs, by the row's typed ending", () => {
    const { played, withdrawn, retired } = timelineOf(recordingDb());
    expect(played).toEqual({
      "card-declared-closed": { action: "closed", source: "chrome", read: false },
      "card-declared-close": { action: "close", source: "chrome", read: false },
      "card-script-go": { action: "go", source: "frame", read: false },
      "card-note-read": { action: "close", source: "chrome", read: true },
    });
    expect(withdrawn).toEqual([TITLE("card-withdrawn-yes")]);
    expect(retired).toEqual([TITLE("card-retired-approve"), TITLE("card-flagged-duplicate")]);
  });

  it("reads a recording saved before the typed ending by its spelling", () => {
    const { played, withdrawn, retired } = timelineOf(olderRecordingDb(recordingDb()));
    // The spelling cannot tell the declared `closed` from a withdrawal, a
    // declared `close` from a note read, or the withdrawal, retirement and
    // duplicate flag here from the captain's choice: no recorded call or
    // task close proves them otherwise.
    expect(played).toEqual({
      "card-declared-close": { action: "close", source: "chrome", read: true },
      "card-withdrawn-yes": { action: "yes", source: "chrome", read: false },
      "card-retired-approve": { action: "approve", source: "chrome", read: false },
      "card-flagged-duplicate": { action: "duplicate", source: "chrome", read: false },
      "card-script-go": { action: "go", source: "frame", read: false },
      "card-note-read": { action: "close", source: "chrome", read: true },
    });
    expect(withdrawn).toEqual([TITLE("card-declared-closed")]);
    expect(retired).toEqual([]);
  });

  it("observes each card's resolution by the row's typed ending, and an older row by its spelling", () => {
    const path = recordingDb();
    expect(observed(path)).toEqual({
      "card-declared-closed": "acted",
      "card-declared-close": "acted",
      "card-withdrawn-yes": "withdrawn",
      "card-retired-approve": "acted",
      "card-flagged-duplicate": "acted",
      "card-script-go": "acted",
      "card-note-read": "dismissed",
    });
    expect(observed(olderRecordingDb(path))).toEqual({
      "card-declared-closed": "withdrawn",
      "card-declared-close": "dismissed",
      "card-withdrawn-yes": "acted",
      "card-retired-approve": "acted",
      "card-flagged-duplicate": "acted",
      "card-script-go": "acted",
      "card-note-read": "dismissed",
    });
  });
});
