import { readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { readWal, type WalPlace } from "./wal";

vi.mock("node:fs", { spy: true });

// INF-12795 (outside report #1204): a log that was 1.5 GB once kept that
// length after its fold, and each read of it read the whole file again for a
// few new frames, 6 to 8 times a second, until the process held 8 to 15 GB.

const LOG_HEADER = 32;
const FRAME_HEADER = 24;

/** What `read` answers, and the bytes it took from files. */
function counted<T>(read: () => T): { answer: T; bytes: number } {
  vi.mocked(readSync).mockClear();
  const answer = read();
  const bytes = vi
    .mocked(readSync)
    .mock.results.reduce((sum, { value }) => sum + (value as number), 0);
  return { answer, bytes };
}

function database(pageSize: number) {
  const db = new Database(join(scratchDir("infinitary-wal-read-"), "record.db"));
  db.pragma(`page_size = ${pageSize}`);
  db.pragma("journal_mode = WAL");
  db.pragma("wal_autocheckpoint = 0");
  db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
  return { db, wal: `${db.name}-wal` };
}

it("reads a few new frames of a log that was large once, not its whole file", () => {
  const { db, wal } = database(4096);
  const insert = db.prepare("INSERT INTO notes (text) VALUES (?)");
  db.transaction(() => {
    for (let row = 0; row < 6_000; row++) insert.run("x".repeat(3_900));
  })();
  db.pragma("wal_checkpoint(PASSIVE)");
  insert.run("the first note of the log begun again");
  // This connection sets no limit, as a log an earlier version left: the file keeps its length.
  expect(statSync(wal).size).toBeGreaterThan(20_000_000);

  const first = counted(() => readWal(wal, null));
  if (first.answer.kind !== "frames") throw new Error(first.answer.kind);
  expect(first.answer.written).toBeGreaterThan(0);
  // At least the frame it answered, so the count is of the reads that ran.
  expect(first.bytes).toBeGreaterThan(4_096);
  expect(first.bytes).toBeLessThan(300_000);

  const { place } = first.answer;
  insert.run("one more note");
  const next = counted(() => readWal(wal, place));
  if (next.answer.kind !== "frames") throw new Error(next.answer.kind);
  const text = Buffer.concat([...next.answer.pages.values()]).toString("latin1");
  expect(text).toContain("one more note");
  expect(next.bytes).toBeLessThan(300_000);
  db.close();
});

// The rule (docs/devices.md, "One numbered stream"): a read gives each page
// the whole commits after its place wrote, as the last of them left it, and
// nothing of a commit that is not whole; it ends at the first frame that is
// not the log's own. Checked for every place a read can start at and every
// frame the log can end at, across four pieces, for each way a log ends.
//
// SQLite's largest page makes a piece three frames, so ten frames reach every
// position in a piece and both sides of each cut between two.

const PAGE = 65_536;
const FRAME = FRAME_HEADER + PAGE;
/** The frames of each commit in turn, and so the frames after which a commit is whole. */
const COMMITS = [1, 2, 1, 4, 2];
const WHOLE_AT = [0, 1, 3, 4, 8, 10];
const ENDS = ["the file ends", "torn", "zeroed", "an older log's", "a byte changed"] as const;

it("gives every page of every whole commit, wherever the log is cut", () => {
  const { db, wal } = database(PAGE);
  const insert = db.prepare("INSERT INTO notes (id, text) VALUES (?, ?)");
  db.transaction(() => {
    for (let row = 1; row <= 4; row++) insert.run(row, "0".repeat(40_000));
  })();
  db.pragma("wal_checkpoint(PASSIVE)");
  const update = db.prepare("UPDATE notes SET text = ? WHERE id <= ?");
  COMMITS.forEach((rows, commit) => {
    update.run(String(commit + 1).repeat(40_000), rows);
  });
  const dbPages = db.pragma("page_count", { simple: true });
  const log = readFileSync(wal).subarray(0, LOG_HEADER + 10 * FRAME);
  // SQLite's own count: the log holds the commits above and no other frame.
  expect(db.pragma("wal_checkpoint(NOOP)")).toEqual([{ busy: 0, log: 10, checkpointed: 0 }]);

  const frame = (n: number) => log.subarray(LOG_HEADER + n * FRAME, LOG_HEADER + (n + 1) * FRAME);
  const cutAt = (end: number, how: (typeof ENDS)[number]): Buffer => {
    const at = LOG_HEADER + end * FRAME;
    if (how === "the file ends" || end === 10) return log.subarray(0, at);
    if (how === "torn") return log.subarray(0, at + FRAME - 1);
    const cut = Buffer.from(log);
    if (how === "zeroed") cut.fill(0, at, at + FRAME);
    if (how === "an older log's") cut.writeUInt32BE(cut.readUInt32BE(at + 8) - 1, at + 8);
    if (how === "a byte changed") cut.writeUInt8(cut.readUInt8(at + FRAME - 1) ^ 1, at + FRAME - 1);
    return cut;
  };
  const copy = join(scratchDir("infinitary-wal-cut-"), "record.db-wal");
  const places = new Map<number, WalPlace | null>([[0, null]]);
  for (const whole of WHOLE_AT.slice(1)) {
    writeFileSync(copy, cutAt(whole, "the file ends"));
    const reading = readWal(copy, null);
    if (reading.kind !== "frames") throw new Error(reading.kind);
    places.set(whole, reading.place);
  }

  let played = 0;
  for (const how of ENDS)
    for (let end = 0; end <= 10; end++) {
      writeFileSync(copy, cutAt(end, how));
      const last = Math.max(...WHOLE_AT.filter((whole) => whole <= end));
      for (const [start, place] of places) {
        if (start > end) continue;
        played += 1;
        const label = `from frame ${start}, ${how} at ${end}`;
        const pages = new Map<number, Buffer>();
        for (let n = start; n < last; n++)
          pages.set(frame(n).readUInt32BE(0), frame(n).subarray(FRAME_HEADER));
        for (const want of ["pages", "end"] as const) {
          const reading = readWal(copy, place, want);
          if (reading.kind !== "frames") throw new Error(`${reading.kind}, ${label}`);
          expect(reading.place.offset, label).toBe(LOG_HEADER + last * FRAME);
          expect(reading.dbPages, label).toBe(last > start ? dbPages : 0);
          expect(reading.written, label).toBe(pages.size);
          const numbers = [...pages.keys()].sort((a, b) => a - b);
          expect([...reading.pages.keys()], label).toEqual(want === "pages" ? numbers : []);
          for (const [number, data] of reading.pages)
            expect(data.equals(pages.get(number) as Buffer), `page ${number}, ${label}`).toBe(true);
        }
      }
    }
  // Every start at or before every end: 1, 2, 2, 3, 4, 4, 4, 4, 5, 5 and 6 of them, five ways.
  expect(played).toBe(200);
  db.close();
});
