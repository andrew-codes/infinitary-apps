import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BatchRecord } from "@shared/batches";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { statementsDuring } from "../../../tests/helpers/statementRuns";
import { type AppDatabase, openDatabase } from "../storage/db";
import { RepoRegistry } from "./repoRegistry";
import { seedProject } from "./seedProject";

// Migrating an empty record takes seconds on a busy computer, so no test's own time limit pays for it.
beforeAll(() => {
  freshDatabase().close();
}, 60_000);

const open: AppDatabase[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

function kept(db: AppDatabase): AppDatabase {
  open.push(db);
  return db;
}

function withProject(db: AppDatabase): RepoRegistry {
  seedProject(db, {
    id: "meter",
    name: "meter",
    path: "/fleet/meter",
    origin: "https://github.com/o/meter.git",
    delivery: "queue-pr",
  });
  return new RepoRegistry(db, "/fleet");
}

function lineOf(...titles: string[]): BatchRecord {
  return {
    line: titles.map((title, at) => ({
      taskId: `a1b2c3d${at}`,
      branch: `inf/change-${at}`,
      head: String(at).repeat(40),
      title,
      body: "The sign-in no longer times out while a person types the code.",
      at: 1_764_400_000_000 + at,
    })),
    receipts: [],
    leftOut: [],
  };
}

const titles = (repos: RepoRegistry) => repos.get("meter")?.batch?.line.map(({ title }) => title);

/** How much text SQLite handed over while `read` ran. */
function textRead(db: AppDatabase, read: () => void): number {
  return statementsDuring(db, read)
    .runs.flatMap(({ rows }) => rows)
    .flatMap((row) => (row !== null && typeof row === "object" ? Object.values(row) : [row]))
    .reduce<number>((sum, value) => sum + (typeof value === "string" ? value.length : 0), 0);
}

// INF-17244: a batch of dozens of changes saves half a megabyte, and copying it out for each
// project read held the window for a quarter of an alpha's stalled time.
describe("a project's saved batch record", () => {
  it("leaves the database once, however often the project is read alone or in the list", () => {
    const db = kept(freshDatabase());
    const repos = withProject(db);
    const body = "x".repeat(100_000);
    repos.recordBatch("meter", lineOf(body));

    const text = textRead(db, () => {
      for (let read = 0; read < 20; read += 1) {
        expect(titles(repos)).toEqual([body]);
        expect(repos.list()[0]?.batch).toBe(repos.get("meter")?.batch);
      }
      // A transaction that writes no batch reads no text either.
      db.transaction(() => expect(titles(repos)).toEqual([body]))();
    });
    expect(text).toBeLessThan(body.length);
  });

  it("reads as last committed after a write inside a transaction rolled back", () => {
    const db = kept(freshDatabase());
    const repos = withProject(db);
    repos.recordBatch("meter", lineOf("first"));
    const rollback = db.transaction(() => {
      repos.recordBatch("meter", lineOf("first", "second"));
      expect(titles(repos)).toEqual(["first", "second"]);
      throw new Error("rollback");
    });
    expect(rollback).toThrow("rollback");
    expect(titles(repos)).toEqual(["first"]);
    repos.recordBatch("meter", lineOf("third"));
    expect(titles(repos)).toEqual(["third"]);
  });

  it("follows a record another connection saved", () => {
    const dir = scratchDir("infinitary-batch-connections-");
    writeFileSync(join(dir, "firstmate.db"), kept(freshDatabase()).serialize());
    const here = withProject(kept(openDatabase(dir)));
    here.recordBatch("meter", lineOf("first"));
    expect(titles(here)).toEqual(["first"]);
    const there = new RepoRegistry(kept(openDatabase(dir)), "/fleet");
    there.recordBatch("meter", lineOf("second"));
    expect(titles(here)).toEqual(["second"]);
    expect(here.list()[0]?.batch?.line[0]?.title).toBe("second");
  });
});
