import { cpSync } from "node:fs";
import { join } from "node:path";
import { SQL_VIEWS } from "@shared/sql";
import Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AppDatabase, DATABASE_VERSION, openDatabase } from "./db";
import { createViews, dropViews } from "./views";

// INF-18909, part database-views: "after any open that completes, from any
// starting version and any earlier interruption, the published views exist
// and match views.ts." Every starting version and every step an upgrade can
// be cut short after is tried on real files.

/** The version that first published the views; saved databases record it, so it never moves. */
const FIRST_WITH_VIEWS = 42;

function viewsOf(db: AppDatabase): { name: string; sql: string }[] {
  return db
    .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'view' ORDER BY name")
    .all() as { name: string; sql: string }[];
}

function publishedNames(db: AppDatabase): string[] {
  return viewsOf(db)
    .map((view) => view.name)
    .filter((name) => /^v_.*_v\d+$/.test(name));
}

function versionOf(db: AppDatabase): number {
  return db.prepare("SELECT MAX(version) FROM schema_migrations").pluck().get() as number;
}

/** `createViews` is the views' one writer, so building them again must change nothing. */
function expectViewsMatch(db: AppDatabase, when: string): void {
  const found = viewsOf(db);
  expect(publishedNames(db), when).toEqual([...SQL_VIEWS].sort());
  createViews(db);
  expect(found, when).toEqual(viewsOf(db));
}

function copyOf(dir: string, name: string): string {
  const copy = scratchDir(`infinitary-views-${name}-`);
  cpSync(dir, copy, { recursive: true });
  return copy;
}

/** Runs `write` on the file with none of the app's opening work. */
function onFile(dir: string, write: (db: AppDatabase) => void): void {
  const db = new Database(join(dir, "firstmate.db"));
  write(db);
  db.close();
}

/**
 * Cuts the next upgrade short once `version` is committed: the following
 * step's own transaction fails and rolls back, which leaves the file as a
 * quit during that step does.
 */
function upgradeCutAfter(dir: string, version: number): void {
  onFile(dir, (db) =>
    db.exec(`CREATE TRIGGER cut_short BEFORE INSERT ON schema_migrations
      WHEN NEW.version > ${version} BEGIN SELECT RAISE(ABORT, 'cut short'); END`),
  );
  expect(() => openDatabase(dir), `cut after ${version}`).toThrow("cut short");
  onFile(dir, (db) => {
    db.exec("DROP TRIGGER cut_short");
    expect(versionOf(db)).toBe(version);
  });
}

function expectFullOpen(dir: string, when: string): void {
  const db = openDatabase(dir);
  expect(versionOf(db), when).toBe(DATABASE_VERSION);
  expectViewsMatch(db, when);
  db.close();
}

it("has the views of views.ts after a completed open from every version, whole or cut short", () => {
  const stepped = scratchDir("infinitary-views-stepped-");
  const cutEachStep = scratchDir("infinitary-views-cut-");
  openDatabase(stepped, 1).close();
  openDatabase(cutEachStep, 1).close();
  for (let version = 1; version <= DATABASE_VERSION; version++) {
    // An open that stops at this version completes too.
    const partial = openDatabase(stepped, version);
    if (version >= FIRST_WITH_VIEWS) expectViewsMatch(partial, `opened through ${version}`);
    partial.close();
    if (version === DATABASE_VERSION) break;

    // The next step fails and rolls back whole, the views' drop with it.
    upgradeCutAfter(stepped, version);
    onFile(stepped, (db) =>
      expect(publishedNames(db), `first step after ${version} rolled back`).toEqual(
        version >= FIRST_WITH_VIEWS ? [...SQL_VIEWS].sort() : [],
      ),
    );
    expectFullOpen(copyOf(stepped, "whole"), `upgraded from ${version}`);
    // One upgrade cut short after every single step, so each version is reached by cuts alone.
    if (version > 1) upgradeCutAfter(cutEachStep, version);
    expectFullOpen(copyOf(cutEachStep, "resumed"), `cut short after each step to ${version}`);
  }
  // Five times its fastest 27 s run on a Mac, not yet measured on Linux (docs/test-cohorts/views-upgrade-budget.md).
}, 140_000);

it("builds the views again when a quit lands after the last step and before they are built", () => {
  const dir = scratchDir("infinitary-views-last-");
  openDatabase(dir).close();
  // This test has no hook between the last commit and the build, so it makes that file by hand.
  onFile(dir, dropViews);
  expectFullOpen(dir, "after the last step");
});

// INF-18909, part database-views: "build its published views once instead of
// at every later upgrade step".
it.each([0, FIRST_WITH_VIEWS - 1, FIRST_WITH_VIEWS, 100])(
  "builds each view once when it upgrades from version %i",
  (from) => {
    const dir = scratchDir("infinitary-views-once-");
    if (from > 0) openDatabase(dir, from).close();
    const exec = vi.spyOn(Database.prototype, "exec");
    openDatabase(dir).close();
    const built = exec.mock.calls.flatMap(([sql]) => /^CREATE VIEW "(v_\w+)"/.exec(sql)?.[1] ?? []);
    exec.mockRestore();
    expect(built.sort()).toEqual([...SQL_VIEWS].sort());
  },
);
