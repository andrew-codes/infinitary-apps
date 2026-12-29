import { statSync } from "node:fs";
import Database from "better-sqlite3";
import { afterAll, expect, it } from "vitest";
import {
  HeldLogThread,
  isWhole,
  LOG_ROWS,
  loggedDatabase,
  logOf,
  promisesRun,
} from "../../../tests/helpers/heldLogThread";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { Repeat } from "../restClock";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { type AppDatabase, openDatabase } from "./db";
import { KnowledgeStore } from "./knowledgeStore";
import { FOLDS_IN_A_ROW, foldLogOffThread, LOG_FOLD_FRAMES, LOG_LIMIT_FRAMES } from "./logFold";
import { type FoldedLog, type LogFolding, sqliteThread } from "./sqliteThread";

// INF-17195: "no single task-record write holds the main thread 50 ms or more
// because its commit also folds SQLite's write-ahead log back into the main
// file". Its rules, over every order of writes, looks, folds and answers up to
// BOUND steps:
//
// 1. While the thread's folds succeed, no commit folds the log.
// 2. The thread folds a log only once it is as long as SQLite's own threshold.
// 3. Once writes pause, a log that long is folded whole and the next write
//    starts it over, so the log never grows for good.
// 4. After a fold that failed, commits fold the log at SQLite's own threshold
//    until one that does not.
// 5. A log whose threshold another owner set to 0 is left to it.
//
// The database, its log and the thread that folds are real; the test stands in
// only for the moment a fold runs and the moment its answer lands.

const BOUND = 4;
/** `crossed` is a fold a note's commit lands in the middle of; `taken` and `given`, another owner of the log's folding. */
type Step = "note" | "bulk" | "look" | "fold" | "crossed" | "answer" | "fail" | "taken" | "given";

/** Pages a commit writes beside its rows' own: the schema's first page and the table's inner pages. */
const INNER_PAGES = 25;

const open: AppDatabase[] = [];
afterAll(() => {
  for (const db of open) db.close();
});

const logged = () => {
  const made = loggedDatabase();
  open.push(made.db);
  return made;
};

/** A clock whose looks the test runs. */
function heldClock() {
  let look = () => {};
  const repeat: Repeat = (_every, run) => {
    look = run;
    return () => {
      look = () => {};
    };
  };
  return { repeat, look: () => look() };
}

/** Plays one order on `db`, then a pause in the writes and the stop; answers the steps that could have come next. */
async function play(
  { db, commit }: ReturnType<typeof logged>,
  order: readonly Step[],
): Promise<Step[]> {
  const label = order.join(", ");
  const thread = new HeldLogThread();
  const clock = heldClock();
  /** Whether the last fold failed, so commits fold the log at SQLite's own threshold. */
  let failed = false;
  /** The threshold another owner found, while it holds the folding. */
  let taken: number | undefined;
  const threshold = () => db.pragma("wal_autocheckpoint", { simple: true }) as number;

  const write = (kind: "note" | "bulk") => {
    const before = logOf(db);
    commit(kind);
    const after = logOf(db);
    const startsOver = isWhole(before);
    if (startsOver)
      expect(after.frames, `rule 3, ${label}`).toBeLessThanOrEqual(LOG_ROWS[kind] + INNER_PAGES);
    if (failed && taken === undefined && after.frames >= LOG_FOLD_FRAMES)
      expect(isWhole(after), `rule 4, ${label}`).toBe(true);
    else expect(after.folded, `rule 1, ${label}`).toBe(startsOver ? 0 : before.folded);
  };
  const steps: Record<Step, () => unknown> = {
    note: () => write("note"),
    bulk: () => write("bulk"),
    look: () => {
      const { asks } = thread;
      clock.look();
      if (taken !== undefined) expect(thread.asks, `rule 5, ${label}`).toBe(asks);
    },
    fold: async () => {
      const before = logOf(db);
      await thread.fold();
      const long = before.frames >= LOG_FOLD_FRAMES;
      const { frames } = before;
      expect(logOf(db), `rule 2, ${label}`).toEqual(long ? { frames, folded: frames } : before);
    },
    crossed: () => thread.foldCrossedBy(db, () => commit("note")),
    answer: async () => {
      await thread.end("answer");
      if (taken === undefined) failed = false;
    },
    fail: async () => {
      await thread.end("fail");
      if (taken === undefined) failed = true;
    },
    taken: () => {
      taken = threshold();
      db.pragma("wal_autocheckpoint = 0");
    },
    given: () => {
      db.pragma(`wal_autocheckpoint = ${taken}`);
      taken = undefined;
    },
  };
  const canAct = (): Step[] => [
    "note",
    "bulk",
    "look",
    ...(thread.next === "asked" ? (["fold", "crossed"] as const) : []),
    ...(thread.next === "folded" ? (["answer"] as const) : []),
    ...(thread.next !== "none" ? (["fail"] as const) : []),
    taken === undefined ? "taken" : "given",
  ];

  // Each order begins at a log folded whole.
  await sqliteThread().foldLog(db.name, 0);
  const stop = foldLogOffThread(db, { repeat: clock.repeat, thread });
  for (const step of order) {
    await steps[step]();
    if (taken !== undefined) expect(threshold(), `rule 5, ${label}`).toBe(0);
  }
  const next = canAct();

  // The writes pause after one last note, and looks go on until none asks for a fold.
  if (taken !== undefined) await steps.given();
  write("note");
  for (let round = 0; round < 4; round++) {
    clock.look();
    if (thread.next === "asked") await steps.fold();
    if (thread.next === "folded") await steps.answer();
  }
  expect(thread.next, `rule 3, ${label}`).toBe("none");
  const rest = logOf(db);
  if (rest.frames >= LOG_FOLD_FRAMES) expect(isWhole(rest), `rule 3, ${label}`).toBe(true);

  await stop();
  return next;
}

it(`no commit folds the log while the thread does, in every order of ${BOUND} steps`, async () => {
  const record = logged();
  let orders: Step[][] = [[]];
  let played = 0;
  for (let length = 0; length <= BOUND; length++) {
    const longer: Step[][] = [];
    for (const order of orders) {
      played += 1;
      for (const step of await play(record, order)) longer.push([...order, step]);
    }
    orders = longer;
  }
  // A step that stopped acting would leave far fewer orders to play.
  expect(played).toBeGreaterThan(1_700);
}, 120_000);

it("a log the thread never folds ends at the limit, where a commit folds it", async () => {
  const { db, commit } = logged();
  const thread = new HeldLogThread();
  const stop = foldLogOffThread(db, { repeat: heldClock().repeat, thread });
  const lengths: number[] = [];
  do {
    commit("bulk");
    lengths.push(logOf(db).frames);
  } while (logOf(db).folded === 0);
  expect(LOG_LIMIT_FRAMES).toBe(16_000);
  expect(lengths.at(-1)).toBeGreaterThanOrEqual(16_000);
  expect(lengths.at(-2)).toBeLessThan(16_000);
  const stopping = stop();
  await thread.end("fail");
  await stopping;
  // Once the looks stopped, SQLite folds at its own threshold.
  commit("bulk");
  expect(logOf(db).frames).toBeLessThan(LOG_ROWS.bulk + INNER_PAGES);
  expect(isWhole(logOf(db))).toBe(true);
});

it("writes that cross every fold leave the thread to its other work until the next look", async () => {
  const { db, commit } = logged();
  const thread = new HeldLogThread();
  const clock = heldClock();
  const stop = foldLogOffThread(db, { repeat: clock.repeat, thread });
  commit("bulk");
  /** Folds each a note crossed, until none is asked for. */
  const folds = async () => {
    let ran = 0;
    for (; thread.next !== "none"; ran++) {
      await thread.foldCrossedBy(db, () => commit("note"));
      await thread.end("answer");
    }
    return ran;
  };
  expect(FOLDS_IN_A_ROW).toBe(6);
  expect(await folds()).toBe(6);
  clock.look();
  expect(await folds()).toBe(6);
  await stop();
});

it("a log a reader holds is folded at the next look, not asked for again at once", async () => {
  const { db, commit } = logged();
  const reader = new Database(db.name, { readonly: true });
  open.push(reader);
  commit("note");
  reader.exec("BEGIN");
  reader.prepare("SELECT count(*) FROM notes").get();
  const thread = new HeldLogThread();
  const clock = heldClock();
  const stop = foldLogOffThread(db, { repeat: clock.repeat, thread });
  commit("bulk");
  await thread.fold();
  commit("note");
  await thread.end("answer");
  expect(thread.asks).toBe(1);
  expect(isWhole(logOf(db))).toBe(false);
  reader.exec("COMMIT");
  clock.look();
  await thread.fold();
  expect(isWhole(logOf(db))).toBe(true);
  await thread.end("answer");
  await stop();
});

// INF-12795: SQLite kept the record's log file at the longest it ever was, through restarts too.
// INF-18792: a cut at SQLite's own threshold made the next commits past it grow
// the file again, and saves on the main thread stalled while it grew.
it.each([
  ["the record's", () => openDatabase(scratchDir("infinitary-log-file-record-"))],
  [
    "knowledge's",
    () => KnowledgeStore.open(scratchDir("infinitary-log-file-knowledge-")).connection(),
  ],
])(
  "keeps %s ordinary log file and cuts a runaway one back to 64 MB after a whole fold",
  async (_whose, opened) => {
    const db = opened();
    open.push(db);
    const size = () => statSync(`${db.name}-wal`).size;
    db.exec("CREATE TABLE lab_notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO lab_notes (text) VALUES (?)");
    const writeLog = async (rows: number) => {
      db.transaction(() => {
        for (let row = 0; row < rows; row++) insert.run("x".repeat(3_900));
      })();
      const grown = size();
      await sqliteThread().foldLog(db.name, 0);
      expect(isWhole(logOf(db))).toBe(true);
      insert.run("the first note after the fold");
      return grown;
    };

    const ordinary = await writeLog(3 * LOG_FOLD_FRAMES);
    expect(ordinary).toBeGreaterThan(12_000_000);
    expect(size()).toBe(ordinary);

    expect(await writeLog(LOG_LIMIT_FRAMES + 4_000)).toBeGreaterThan(80_000_000);
    expect(size()).toBe(65_536_000);
    expect(db.prepare("SELECT count(*) FROM lab_notes").pluck().get()).toBe(
      3 * LOG_FOLD_FRAMES + LOG_LIMIT_FRAMES + 4_000 + 2,
    );
  },
);

it("keeps every note of a record written while its real thread folds", async () => {
  const db = openDatabase(scratchDir("infinitary-log-fold-record-"));
  open.push(db);
  const tasks = new TaskService({ db, now: () => 1_798_000_000_000 });
  // A task's timeline keeps its newest few hundred events, so the notes go round a crew's tasks.
  const crew = Array.from({ length: 12 }, (_, i) =>
    seedTask(tasks, { id: `release-${i}`, title: `Ship part ${i}`, status: "running" }),
  );
  const clock = heldClock();
  let folding: Promise<FoldedLog> | undefined;
  const thread: LogFolding = {
    foldLog: (path, from) => (folding = sqliteThread().foldLog(path, from)),
  };
  const stop = foldLogOffThread(db, { repeat: clock.repeat, thread });
  /** Waits until the thread has ended every fold asked of it, those that follow a crossed one too. */
  const rested = async () => {
    for (let last: typeof folding | null = null; last !== folding; ) {
      last = folding;
      await last;
      await promisesRun();
    }
  };
  // Bursts of 40 notes, each written on right behind a look, so the thread folds as they land.
  // Every 200 notes, two logs' worth, the writes pause for a look of their own: a log that did not
  // start over during them is then folded whole, however fast the thread is, and the next note
  // starts it over.
  const lengths: number[] = [];
  for (let n = 1; n <= 1_200; n++) {
    if (n % 40 === 1) clock.look();
    const { id } = crew[n % crew.length] as (typeof crew)[number];
    tasks.note(id, `Ran the release checks, pass ${n}: every suite passed.`, { news: false });
    lengths.push(logOf(db).frames);
    await promisesRun();
    if (n % 200 === 0) {
      await rested();
      clock.look();
      await rested();
    }
  }
  await stop();
  const startedOver = lengths.flatMap((frames, n) => (frames < (lengths[n - 1] ?? 0) ? [n] : []));
  for (const pause of [200, 400, 600, 800, 1_000]) {
    const restarted = startedOver.some((n) => n > pause - 200 && n <= pause);
    expect(restarted, `started over by the note after ${pause}`).toBe(true);
  }
  const reader = new Database(db.name, { readonly: true });
  open.push(reader);
  expect(reader.pragma("integrity_check", { simple: true })).toBe("ok");
  const kept = reader
    .prepare("SELECT count(*) FROM task_events WHERE text LIKE 'Ran the release checks, pass %'")
    .pluck()
    .get();
  expect(kept).toBe(1_200);
}, 30_000);
