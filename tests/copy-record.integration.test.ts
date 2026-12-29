import { closeSync, mkdirSync, openSync, readSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { type CopyFile, copyRecord } from "../scripts/copy-record.ts";
import { unsharedBytes } from "../src/core/workspace/macFiles";
import { scratchDir } from "./helpers/scratchDirs";

// The alpha 284 freeze diagnosis: a lab copy that cloned the live record made
// the app's next log fold hold the main thread's reads for up to 5.8 s. The copy
// must share no block with the record, and still open as the record it copied.

/** A record with a write log: every commit adds one row to each of two tables. */
function record(userData: string) {
  const db = new Database(join(userData, "firstmate.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("wal_autocheckpoint = 0");
  db.exec("CREATE TABLE a (n INTEGER PRIMARY KEY, pad TEXT); CREATE TABLE b (n INTEGER, pad TEXT)");
  let commits = 0;
  const commit = db.transaction(() => {
    commits += 1;
    db.prepare("INSERT INTO a VALUES (?, ?)").run(commits, "a".repeat(3000));
    db.prepare("INSERT INTO b VALUES (?, ?)").run(commits, "b".repeat(3000));
  });
  return {
    commit: () => commit(),
    fold: () => void db.pragma("wal_checkpoint(PASSIVE)"),
    close: () => db.close(),
  };
}

describe.runIf(process.platform === "darwin")("on a Mac's own disk", () => {
  it("shares no block between the live record and its copy", async () => {
    const userData = scratchDir("infinitary-copy-record-");
    const live = record(userData);
    for (let n = 0; n < 200; n++) live.commit();
    live.fold();
    copyRecord(userData, join(userData, "lab"));
    const file = join(userData, "firstmate.db");
    expect(await unsharedBytes(file)).toBeGreaterThanOrEqual(statSync(file).size);
    live.close();
  });
});

/** Copies a file in two halves and runs `during` between them. */
function inHalves(from: string, to: string, during: () => void): void {
  const input = openSync(from, "r");
  const output = openSync(to, "w");
  try {
    const half = Math.floor(statSync(from).size / 2);
    const move = (at: number, length: number) => {
      const bytes = Buffer.alloc(length);
      writeSync(output, bytes, 0, readSync(input, bytes, 0, length, at), at);
    };
    move(0, half);
    during();
    move(half, statSync(from).size - half);
  } finally {
    closeSync(input);
    closeSync(output);
  }
}

/** Every way to put `events` at the five moments of a copy, keeping their order. */
function placements(events: string, from = 0): string[][] {
  if (events === "") return [["", "", "", "", ""]];
  const all: string[][] = [];
  for (let at = from; at < 5; at++)
    for (const rest of placements(events.slice(1), at))
      all.push(rest.map((said, moment) => (moment === at ? events[0] + said : said)));
  return all;
}

// The rule, checked for every order of up to three saves (C) and folds (F), from
// a log folded whole and from one that is not: a copy opens as the record stood
// at one save, no older than the last one before the copy began.
it("copies the record as it stood at one save, whatever the app saves or folds meanwhile", () => {
  const words = [1, 2, 3].flatMap((length) =>
    Array.from({ length: 2 ** length }, (_, bits) =>
      Array.from({ length }, (_, n) => ((bits >> n) & 1 ? "F" : "C")).join(""),
    ),
  );
  const orders = words.flatMap((events) => placements(events));
  expect(orders).toHaveLength(350);
  const root = scratchDir("infinitary-copy-orders-");
  for (const [index, order] of orders.entries())
    for (const folded of [true, false]) {
      const userData = join(root, `${index}-${folded}`);
      mkdirSync(userData);
      const live = record(userData);
      for (let n = 0; n < 3; n++) live.commit();
      if (folded) live.fold();
      const run = (moment: number) => {
        for (const event of order[moment] ?? "") event === "C" ? live.commit() : live.fold();
      };
      let copied = 0;
      const copyFile: CopyFile = (from, to) => {
        const first = copied++ * 2;
        run(first);
        inHalves(from, to, () => run(first + 1));
        if (first === 2) run(4);
      };
      const copy = new Database(copyRecord(userData, join(userData, "lab"), { copyFile }));
      const said = `order ${JSON.stringify(order)}, folded ${folded}`;
      expect(copy.pragma("integrity_check", { simple: true }), said).toBe("ok");
      const rows = (table: string) =>
        copy.prepare(`SELECT count(*) AS n, max(n) AS last FROM ${table}`).get() as {
          n: number;
          last: number;
        };
      const a = rows("a");
      expect(rows("b"), said).toEqual(a);
      expect(a.n, said).toBe(a.last);
      expect(a.n, said).toBeGreaterThanOrEqual(3);
      copy.close();
      live.close();
    }
}, 30_000);
