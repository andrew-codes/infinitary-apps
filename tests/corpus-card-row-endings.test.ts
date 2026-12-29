import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CardRowEnded } from "@core/storage/cardRowEnding";
import { CardStore } from "@core/storage/cardStore";
import { openDatabase } from "@core/storage/db";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { deriveFromTables } from "../scripts/derive-duplicate-candidates.ts";
import { cardEvidenceKind } from "../scripts/derive-miss-candidates.ts";
import { resolutionOf } from "../scripts/dispatch-corpus/cards.ts";
import { readFleetTables } from "../scripts/dispatch-corpus/fleetTables.ts";
import { buildSupervisionRecord, exportCorpus } from "../scripts/export-corpus.ts";
import type { Episode } from "../scripts/human-supervision.ts";
import { readRecordedTables } from "../scripts/recorded-tables.ts";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * The development scripts that read an exported profile go by a card row's
 * typed ending (`cards.resolved_how`, `cards.resolved_by`) where the profile
 * has it, and by `chosen_action`'s spelling only in a profile exported
 * before it. Each card below declares an id spelled like the ending it
 * actually had, which the spelling alone misreads.
 */

type Seeded = {
  id: string;
  actions: { id: string; label: string }[];
  chosen: string;
  ended: CardRowEnded;
};

const SEEDED: Seeded[] = [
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
    id: "card-flagged-duplicate",
    actions: [
      { id: "duplicate", label: "Mark it a duplicate" },
      { id: "fix", label: "Fix it" },
    ],
    chosen: "duplicate",
    ended: { how: "duplicate", by: "captain" },
  },
  {
    id: "card-host-go",
    actions: [
      { id: "go", label: "Go" },
      { id: "wait", label: "Wait" },
    ],
    chosen: "host:go",
    ended: { how: "chose", by: "host" },
  },
];

/** A profile whose cards ended through the card store, the typed ending saved beside each. */
function profile(): string {
  const dir = scratchDir("infinitary-corpus-endings-");
  const db = openDatabase(dir);
  const store = new CardStore(db);
  SEEDED.forEach((card, index) => {
    store.upsert({
      id: card.id,
      taskId: "t1",
      author: "crewmate",
      priority: 30,
      title: `Question ${index}`,
      meta: "crewmate",
      body: `<p>Question ${index}</p>`,
      actions: card.actions,
      status: "ready",
      createdAt: 10 + index,
    });
    store.resolve(card.id, card.chosen, undefined, card.ended);
  });
  db.close();
  return dir;
}

/** The same profile as one exported before the typed ending: no such columns. */
function olderProfile(dir: string): string {
  const older = scratchDir("infinitary-corpus-endings-older-");
  copyFileSync(join(dir, "firstmate.db"), join(older, "firstmate.db"));
  const db = new Database(join(older, "firstmate.db"));
  db.exec("ALTER TABLE cards DROP COLUMN resolved_how; ALTER TABLE cards DROP COLUMN resolved_by;");
  db.close();
  return older;
}

function resolutions(dbPath: string): Record<string, string> {
  const tables = readFleetTables(dbPath);
  return Object.fromEntries(
    SEEDED.map(({ id }) => {
      const row = tables.cards.get(id);
      if (!row) throw new Error(`no card row ${id}`);
      return [id, resolutionOf(row, tables.cardResolved.get(id))];
    }),
  );
}

describe("corpus scripts - a card row's typed ending", () => {
  it("reads each ending from the row's columns, and an older profile by its spelling", () => {
    const dir = profile();
    expect(resolutions(join(dir, "firstmate.db"))).toEqual({
      "card-declared-close": "acted",
      "card-withdrawn-yes": "retired",
      "card-flagged-duplicate": "retired",
      "card-host-go": "retired",
    });
    // Without the columns the spelling is all there is: a withdrawal or a
    // duplicate flag spelled like a declared id reads as that choice.
    expect(resolutions(join(olderProfile(dir), "firstmate.db"))).toEqual({
      "card-declared-close": "acted",
      "card-withdrawn-yes": "acted",
      "card-flagged-duplicate": "acted",
      "card-host-go": "retired",
    });
  });

  it("reads the typed endings the app's other closes save", () => {
    const row = { resolved_at: 5, actions_json: "[]" };
    expect(
      resolutionOf({
        ...row,
        chosen_action: "settled-by-reply",
        resolved_how: "settled",
        resolved_by: "crewmate",
      }),
    ).toBe("acted");
    expect(
      resolutionOf({
        ...row,
        chosen_action: "close",
        resolved_how: "note-read",
        resolved_by: "captain",
      }),
    ).toBe("dismissed");
    expect(
      resolutionOf({
        ...row,
        chosen_action: "answer-done",
        resolved_how: "answer-done",
        resolved_by: "captain",
      }),
    ).toBe("dismissed");
    expect(
      resolutionOf({
        ...row,
        chosen_action: "signed-off",
        resolved_how: "signed-off",
        resolved_by: "crewmate",
      }),
    ).toBe("retired");
    // A typed ending outranks the timeline's actor label.
    expect(
      resolutionOf(
        { ...row, chosen_action: "close", resolved_how: "note-read", resolved_by: "captain" },
        { actor: "host", action: "close" },
      ),
    ).toBe("dismissed");
  });

  it("labels a supervision record and a miss by how the card ended", () => {
    const dir = profile();
    const tables = readFleetTables(join(dir, "firstmate.db"));
    const record = buildSupervisionRecord(
      {
        id: 1,
        task_id: "t1",
        wake: "a wake",
        verdict: "captain",
        summary: "asked",
        at: 9,
        card_id: "card-withdrawn-yes",
      },
      tables,
    );
    expect(record.card).toMatchObject({
      resolution: "retired",
      captain_contact: "withdrawn",
      resolved_how: "author-withdrawal",
      resolved_by: "crewmate",
    });
    expect(record.label.confidence).toBe("observed");

    const evidence = (id: string) => {
      const row = tables.cards.get(id);
      if (!row) throw new Error(`no card row ${id}`);
      return cardEvidenceKind(row);
    };
    expect(evidence("card-declared-close")).toBe("captain_steer");
    expect(evidence("card-withdrawn-yes")).toBeNull();
    expect(evidence("card-flagged-duplicate")).toBeNull();
  });

  it("reconstructs only the captain's own pick in the human supervision view", () => {
    const dir = profile();
    const out = join(dir, "pack");
    const result = exportCorpus({
      gate: { isPackaged: false },
      dbPath: join(dir, "firstmate.db"),
      sessionsDir: join(dir, "firstmate", "sessions"),
      outDir: out,
      humanSupervision: true,
      userDataDir: dir,
      now: 5_000,
    });
    expect(result.status).toBe("exported");
    const episodes = readFileSync(join(out, "human-supervision.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Episode);
    const of = (id: string) => episodes.find((episode) => episode.card_id === id);
    expect(of("card-declared-close")?.interactions).toMatchObject([
      { basis: "legacy-final-row", actor: "captain", actionId: "close" },
    ]);
    expect(of("card-declared-close")?.end).toMatchObject({ how: "chose", by: "captain" });
    for (const id of ["card-withdrawn-yes", "card-flagged-duplicate", "card-host-go"])
      expect(of(id)?.interactions).toEqual([]);
    expect(of("card-withdrawn-yes")?.end).toEqual({
      kind: "legacy-resolution",
      at: expect.any(Number),
      resolution: "yes",
      how: "author-withdrawal",
      by: "crewmate",
    });
  });

  it("carries the typed ending beside chosen_action on a duplicate candidate", () => {
    const dir = profile();
    const db = new Database(join(dir, "firstmate.db"));
    db.prepare(
      "UPDATE cards SET title = 'Same question', body = '<p>Same question</p>' WHERE id IN ('card-declared-close', 'card-withdrawn-yes')",
    ).run();
    db.prepare(
      "UPDATE cards SET title = 'Deploy the north greenhouse sensors', body = '<p>Deploy the north greenhouse sensors</p>' WHERE id = 'card-flagged-duplicate'",
    ).run();
    db.prepare(
      "UPDATE cards SET title = 'Rotate the ledger signing keys', body = '<p>Rotate the ledger signing keys</p>' WHERE id = 'card-host-go'",
    ).run();
    db.close();
    const candidates = deriveFromTables(readRecordedTables(join(dir, "firstmate.db")));
    expect(candidates).toHaveLength(1);
    const [pair] = candidates;
    expect(pair?.first).toMatchObject({
      card_id: "card-declared-close",
      chosen_action: "close",
      resolved_how: "chose",
      resolved_by: "captain",
    });
    expect(pair?.second).toMatchObject({
      card_id: "card-withdrawn-yes",
      chosen_action: "yes",
      resolved_how: "author-withdrawal",
      resolved_by: "crewmate",
    });
  });
});
