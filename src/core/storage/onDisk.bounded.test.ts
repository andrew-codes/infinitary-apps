import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openDatabase } from "./db";
import { KnowledgeStore } from "./knowledgeStore";
import { OnDisk } from "./onDisk";

// INF-19703's ask: "Once the app answers a write as saved ... that write is on disk and
// survives a power cut", with "one shared sync off the main thread that the waiting answers
// wait for". Rules, from those words:
//
// 1. An answer is given only once what was saved before it survives a power cut.
// 2. One sync runs at a time, and every answer is given or refused in the end: refused only
//    when the disk refused.
//
// Bounded check: every order of up to MOST_STEPS saves, answers asked again with nothing new,
// and syncs that end or fail, on the real OnDisk and a real database opened as the app opens
// its own. After each step, what a power cut leaves is opened and read: the database's file,
// and of its log only the bytes there when the newest sync that worked began.

type Sync = { bytes: Buffer; end: () => void; fail: () => void };
const disk = vi.hoisted(() => ({ held: false, syncs: [] as unknown[], most: 0 }));
const syncs = () => disk.syncs as Sync[];

// Where the database thread loads SQLite from, as a packaged app names its unpacked copy.
const thread = vi.hoisted(() => ({ sqlite: undefined as string | undefined }));
vi.mock("../plainFs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../plainFs")>()),
  unpackedAsarPath: () => thread.sqlite,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const open = async (...given: Parameters<typeof real.open>) => {
    if (!disk.held) return real.open(...given);
    const path = String(given[0]);
    return {
      sync: () =>
        new Promise<void>((resolve, reject) => {
          const sync: Sync = {
            bytes: readFileSync(path),
            end: resolve,
            fail: () => reject(new Error("EIO: i/o error, fsync")),
          };
          disk.syncs.push(sync);
          disk.most = Math.max(disk.most, disk.syncs.length);
        }),
      close: async () => {},
    };
  };
  return { ...real, open, default: { ...real, open } };
});

afterEach(() => {
  disk.held = false;
  disk.syncs = [];
});

const MOST_STEPS = 6;
const settled = () => new Promise((resolve) => setImmediate(resolve));

function openRecord() {
  const dir = scratchDir("infinitary-on-disk-");
  const db = openDatabase(dir);
  db.exec("CREATE TABLE kept_answers (answer INTEGER)");
  // Nothing folds the log here, so only its syncs put a save on the disk.
  db.pragma("wal_autocheckpoint = 0");
  db.pragma("wal_checkpoint(TRUNCATE)");
  const insert = db.prepare("INSERT INTO kept_answers VALUES (?)");
  return { db, file: join(dir, "firstmate.db"), save: (answer: number) => insert.run(answer) };
}

it("gives an answer only once what was saved before it survives a power cut, in every order of saves, repeats and syncs that end or fail", async () => {
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { db, file, save } = openRecord();
  const cut = join(scratchDir("infinitary-power-cut-"), "firstmate.db");
  copyFileSync(file, cut);
  /** The answers a power cut now would leave in the record. */
  const survivors = (log: Buffer | undefined): number[] => {
    rmSync(`${cut}-shm`, { force: true });
    writeFileSync(`${cut}-wal`, log ?? "");
    const left = new Database(cut, { readonly: true });
    try {
      return left.prepare("SELECT answer FROM kept_answers").pluck().all() as number[];
    } finally {
      left.close();
    }
  };
  disk.held = true;

  const run = async (choose: (of: number) => number): Promise<void> => {
    db.exec("DELETE FROM kept_answers");
    db.pragma("wal_checkpoint(TRUNCATE)");
    copyFileSync(file, cut);
    disk.syncs = [];
    disk.most = 0;
    const { saved } = new OnDisk(() => [db, null]);
    const order: string[] = [];
    let left: number[] = [];
    let failures = 0;
    let rows = 0;
    const asks: { covers: number; failuresBefore: number; outcome?: "given" | "refused" }[] = [];
    const check = () => {
      const why = order.join(", ");
      for (const ask of asks) {
        if (ask.outcome === "given") expect(left.length, why).toBeGreaterThanOrEqual(ask.covers);
        if (ask.outcome === "refused") expect(failures, why).toBeGreaterThan(ask.failuresBefore);
      }
      expect(disk.most, why).toBeLessThanOrEqual(1);
    };
    const ask = () => {
      const asked: (typeof asks)[number] = { covers: rows, failuresBefore: failures };
      asks.push(asked);
      saved().then(
        () => {
          asked.outcome = "given";
        },
        () => {
          asked.outcome = "refused";
        },
      );
    };
    const end = (works: boolean) => {
      const sync = syncs().shift();
      if (works) {
        left = survivors(sync?.bytes);
        sync?.end();
      } else {
        failures += 1;
        sync?.fail();
      }
    };
    for (let step = 0; step < MOST_STEPS; step += 1) {
      const could = ["save", "ask", ...(syncs().length > 0 ? ["end", "fail"] : [])];
      const picked = could[choose(could.length)] ?? "";
      order.push(picked);
      if (picked === "save") {
        rows += 1;
        save(rows);
        ask();
      } else if (picked === "ask") ask();
      else end(picked === "end");
      await settled();
      check();
    }
    while (syncs().length > 0) {
      order.push("the rest end");
      end(true);
      await settled();
    }
    check();
    expect(
      asks.every(({ outcome }) => outcome),
      order.join(", "),
    ).toBe(true);
  };

  let orders = 0;
  let next: number[] | undefined = [];
  while (next) {
    const wanted: readonly number[] = next;
    const taken: { picked: number; of: number }[] = [];
    await run((of) => {
      const picked = wanted[taken.length] ?? 0;
      taken.push({ picked, of });
      return picked;
    });
    orders += 1;
    const last = taken.findLastIndex(({ picked, of }) => picked + 1 < of);
    next =
      last < 0
        ? undefined
        : taken
            .slice(0, last + 1)
            .map(({ picked }, index) => (index === last ? picked + 1 : picked));
  }
  warned.mockRestore();
  db.close();
  // Every order ran: a step no longer offered would leave some out.
  expect(orders).toBe(856);
}, 60_000);

it("puts a save on the disk through the real file system, and gives every answer still waiting when the record closes", async () => {
  const { db, save } = openRecord();
  const { saved } = new OnDisk(() => [db, null]);
  save(1);
  await expect(saved()).resolves.toBeUndefined();

  // One answer waits for a sync under way and one for the next when the record closes.
  disk.held = true;
  save(2);
  const first = saved();
  await settled();
  save(3);
  const second = saved();
  db.close();
  syncs().shift()?.end();
  await expect(Promise.all([first, second])).resolves.toBeDefined();
  await expect(saved()).resolves.toBeUndefined();
});

// A fold's pages stay in neither file when its sync did not reach the drive and the log then
// started over: a staged power cut left such a record, and it no longer opened.
it("has the writers' and the thread's own folds reach the drive, not only its cache", async () => {
  const dir = scratchDir("infinitary-on-disk-");
  const record = openDatabase(dir);
  const knowledge = KnowledgeStore.open(join(dir, "knowledge"));
  const setting = (db: typeof record) => db.pragma("checkpoint_fullfsync", { simple: true });
  expect([setting(record), setting(knowledge.connection())]).toEqual([1, 1]);
  knowledge.close();

  // SQLite itself, writing down what the connection holds as it folds.
  const folds = join(dir, "folds");
  thread.sqlite = join(dir, "sqlite.cjs");
  writeFileSync(
    thread.sqlite,
    `const Database = require(${JSON.stringify(createRequire(import.meta.url).resolve("better-sqlite3"))});
module.exports = function (...given) {
  const db = new Database(...given);
  const pragma = db.pragma.bind(db);
  db.pragma = (asked, ...rest) => {
    if (asked === "wal_checkpoint(PASSIVE)")
      require("node:fs").appendFileSync(${JSON.stringify(folds)}, String(pragma("checkpoint_fullfsync", { simple: true })));
    return pragma(asked, ...rest);
  };
  return db;
};
`,
  );
  // Opening the record folded its whole log, so there is a save for the thread to fold.
  record.exec("CREATE TABLE kept_answers (answer INTEGER)");
  // The tests' own setup has loaded the thread's module already, before the stand-in above.
  vi.resetModules();
  const { sqliteThread } = await import("./sqliteThread");
  await sqliteThread().foldLog(record.name, 0);
  expect(existsSync(folds) && readFileSync(folds, "utf8")).toBe("1");
  record.close();
});
