import { afterAll, expect, it } from "vitest";
import {
  HeldLogThread,
  isWhole,
  LOG_PAGE,
  loggedDatabase,
  logOf,
} from "../../../tests/helpers/heldLogThread";
import type { AppDatabase } from "../storage/db";
import { LOG_FOLD_FRAMES } from "../storage/logFold";
import { sqliteThread } from "../storage/sqliteThread";
import { type PagesChange, type PagesDatabase, StandbyLogs } from "./logs";

// INF-17195 moves the folding of a log off the main thread, where it ran in
// the turn that read the log to its end, so writes now land between that read
// and the fold. The rule that has to survive it (docs/devices.md, "One
// numbered stream"): a copy gets every page a commit wrote, and a fold never
// loses a page unread, which would cost every copy a full copy.
//
// Checked over every order of commits, reads, folds and answers up to BOUND
// steps, each begun at every state the record's own looks leave a log in. The
// database, its log and the thread that folds are real; the test stands in
// only for the moment a fold runs and the moment its answer lands.

const BOUND = 4;
type Step = "note" | "bulk" | "read" | "fold" | "answer" | "fail";
/** How the record's own looks left the log: written and not folded, folded whole, or a fold of theirs not yet run. */
const LEFT = ["unfolded", "whole", "folding"] as const;

/** Every page of the database as its commits left it, folded or not. */
const pagesOf = (db: AppDatabase): Buffer => db.serialize();

const open: AppDatabase[] = [];
afterAll(() => {
  for (const db of open) db.close();
});

/** Plays one order on a log left as `left`, then a pause in the writes; answers the steps that could have come next. */
async function play(
  { db, commit }: ReturnType<typeof loggedDatabase>,
  left: (typeof LEFT)[number],
  order: readonly Step[],
): Promise<Step[]> {
  const label = `${left}: ${order.join(", ")}`;
  const path = "knowledge/knowledge.db";
  const from: PagesDatabase = { path, connection: () => db };
  const thread = new HeldLogThread();
  db.pragma("wal_autocheckpoint = 0");
  // Past the threshold in frames and far short of it in pages, since a log holds each page as often as it was written.
  for (let write = 0; write < 3; write++) commit("board");
  if (left === "whole") await sqliteThread().foldLog(db.name, 0);
  if (left === "folding") void thread.foldLog(db.name, 0).catch(() => {});
  db.pragma(`wal_autocheckpoint = ${LOG_FOLD_FRAMES}`);

  let soon = false;
  const logs = new StandbyLogs({
    abs: () => db.name,
    readSoon: () => {
      soon = true;
    },
    log: () => {},
    thread,
  });
  expect(logs.read(from, null)).toBe(true);
  /** The copy: each page as it was when the stream began, then as the changes said. */
  let copy = pagesOf(db);
  const read = () => {
    const kept = (change: PagesChange) => {
      expect(change.pageSize).toBe(LOG_PAGE);
      const next = Buffer.alloc(change.dbPages * LOG_PAGE);
      copy.copy(next);
      for (const [page, data] of change.pages) data.copy(next, (page - 1) * LOG_PAGE);
      copy = next;
      return true;
    };
    expect(logs.read(from, kept), `a page was lost unread, ${label}`).toBe(true);
    soon = false;
  };
  const steps: Record<Step, () => unknown> = {
    note: () => commit("note"),
    bulk: () => commit("bulk"),
    read,
    fold: () => thread.fold(),
    answer: () => thread.end("answer"),
    fail: () => thread.end("fail"),
  };
  for (const step of order) await steps[step]();
  const next: Step[] = [
    "note",
    "bulk",
    "read",
    ...(thread.next === "asked" ? (["fold"] as const) : []),
    ...(thread.next === "folded" ? (["answer"] as const) : []),
    ...(thread.next !== "none" ? (["fail"] as const) : []),
  ];

  // The writes pause after one last commit, and each fold asked for runs and is answered.
  commit("note");
  read();
  for (let round = 0; round < 8 && (thread.next !== "none" || soon); round++) {
    if (soon) read();
    if (thread.next === "asked") await thread.fold();
    if (thread.next === "folded") await thread.end("answer");
  }
  expect(thread.next, label).toBe("none");
  expect(copy.equals(pagesOf(db)), `the copy is the database, ${label}`).toBe(true);

  // A log past the threshold does not stay: it is folded whole, and the next commit starts it over.
  const rest = logOf(db);
  if (rest.frames >= LOG_FOLD_FRAMES) expect(isWhole(rest), label).toBe(true);
  commit("note");
  read();
  logs.giveBack();
  expect(db.pragma("wal_autocheckpoint", { simple: true }), label).toBe(LOG_FOLD_FRAMES);
  return next;
}

it(`a copy gets every page and no fold loses one unread, in every order of ${BOUND} steps`, async () => {
  const record = loggedDatabase();
  open.push(record.db);
  let played = 0;
  for (const left of LEFT) {
    let orders: Step[][] = [[]];
    for (let length = 0; length <= BOUND; length++) {
      const longer: Step[][] = [];
      for (const order of orders) {
        played += 1;
        for (const step of await play(record, left, order)) longer.push([...order, step]);
      }
      orders = longer;
    }
  }
  // A step that stopped acting would leave far fewer orders to play.
  expect(played).toBeGreaterThan(1_400);
}, 120_000);
