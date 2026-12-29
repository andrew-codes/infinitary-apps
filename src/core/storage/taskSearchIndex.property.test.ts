import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Card, CardAnswer } from "@shared/cards";
import { foldForSearch } from "@shared/searchText";
import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { mulberry32, pick } from "../../../tests/helpers/generatedCalls";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { damageTaskSearchFile } from "../../../tests/helpers/taskSearchDamage";
import { CardService } from "../orchestrator/cardService";
import { TASK_SEARCH_FILE } from "../paths";
import { seedTask } from "../tasks/seedTask";
import { exportTaskRecords, parseTaskExport } from "../tasks/taskExport";
import { TaskService } from "../tasks/taskService";
import { CardStore } from "./cardStore";
import { type AppDatabase, openDatabase } from "./db";
import {
  scheduleTaskSearchIndex,
  TASK_SEARCH_REFILL_SHARE,
  TASK_SEARCH_STEP_MAX_CHARS,
  TASK_SEARCH_WAITING_ROWS,
  TaskSearchIndex,
} from "./taskSearchIndex";
import { TASK_SEARCH_PART_MAX_CHARS } from "./taskSearchParts";
import { selectClosedTasks, selectTasks, TASK_SEARCH_MIN_ROWS } from "./taskSelection";

/**
 * INF-8383's approved plan, part 1: the rules its builder checks by machine
 * (docs/task-record.md, "Searching the record by its words"), each on
 * seeded records written through the app's own writers.
 *
 * 1. After any sequence of record writes, the search index equals one
 *    rebuilt from the record.
 * 2. A search answers every task today's title and goal substring search
 *    answers, in today's order, before any other.
 * 4. The same index and words give the same order on every search, and
 *    tasks whose best parts score the same go newer first, then by key,
 *    never by where their rows sit. A rebuild may rank otherwise: FTS5 never
 *    lowers the totals bm25 reads, so the index fills again from nothing once
 *    the rows it wrote pass the rows it holds by TASK_SEARCH_REFILL_SHARE
 *    (the captain's choice on INF-16749's review).
 *
 * Part 2's rule, for the window's search of earlier work (docs/task-record.md):
 * it answers every finished task its key, title and goal search answered
 * before the index, in that order, before any other, after a task whose whole
 * key was typed, up to its limit, and never a task the board lists.
 *
 * Rule 3, what a search may serve, is in taskSearch.integration.test.ts.
 */

const SEED = 20261222;

/** Words of the kind task records hold, English and Chinese, with numbers and pull requests. */
const WORDS = [
  "held",
  "batch",
  "repair",
  "export",
  "parquet",
  "reader",
  "archive",
  "Café",
  "ranking",
  "#878",
  "878",
  "ms",
  "sign-in",
  "notarization",
  "检索",
  "任务记录",
  "outside",
  "intake",
  "flush",
  "retry",
  "Windows",
  "release",
];

function sentence(rng: () => number, length = 3 + Math.floor(rng() * 8)): string {
  return Array.from({ length }, () => pick(rng, WORDS)).join(" ");
}

function world(options: { sameMoment?: boolean; db?: AppDatabase } = {}) {
  const db = options.db ?? freshDatabase();
  // CardStore stamps a choice with the real clock and a closing offer is the
  // one chosen at or after it (closingAction), so this clock starts at the
  // real time and runs ahead of it.
  let at = Date.now();
  const now = () => {
    if (!options.sameMoment) at += 1_000;
    return at;
  };
  const tasks = new TaskService({ db, strict: true, now });
  const cardStore = new CardStore(db);
  const cards = new CardService({
    now,
    tasks,
    cardStore,
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  const index = tasks.searchIndex as TaskSearchIndex;
  let serial = 0;
  return {
    db,
    tasks,
    cardStore,
    cards,
    index,
    serial: () => serial++,
    erased: false,
    /** Each card as first raised, so a choice can come from an earlier offer than the newest. */
    firstOffers: new Map<string, Card>(),
    /** Cards a captain's message waits on, which their author may not raise again. */
    replyWaiting: new Set<string>(),
    /** Open cards whose body a revision changed. */
    revised: new Set<string>(),
    /** What the generated writes reached, so a test can show it reached them. */
    reached: { revisions: 0, earlierChoices: 0 },
  };
}

type World = ReturnType<typeof world>;

/**
 * A record in a file, with a second index on a connection of its own, as the
 * record process has it. `between` runs in the middle of that index's steps,
 * after it began to read the record and before it commits, where the main
 * process's own commits land.
 */
function besideWorld(between: (w: World) => void) {
  const w = world({ db: openDatabase(scratchDir("infinitary-task-search-beside-")) });
  const writer = new Database(w.db.name, { fileMustExist: true });
  const index = new TaskSearchIndex(writer);
  const { prepare } = writer;
  // The step's own insert of a part's words, once it has read them.
  const insertsWords = /^INSERT INTO task_search \(rowid/;
  writer.prepare = ((sql: string) => {
    const statement = prepare.call(writer, sql);
    if (!insertsWords.test(sql)) return statement;
    const run = statement.run as (...args: unknown[]) => Database.RunResult;
    statement.run = ((...args: unknown[]) => {
      between(w);
      return run.call(statement, ...args);
    }) as typeof statement.run;
    return statement;
  }) as AppDatabase["prepare"];
  return {
    ...w,
    main: w.index,
    index,
    close: () => writer.close(),
  };
}

/** Every index row, as its part and the words FTS5 holds for it at each place. */
function indexContents(db: AppDatabase): string[] {
  db.exec(
    "CREATE VIRTUAL TABLE IF NOT EXISTS temp.task_search_terms USING fts5vocab(words, task_search, instance)",
  );
  const rows = db
    .prepare(
      `SELECT p.task_id, p.source, p.ref, group_concat(v.term || '@' || v.offset, ' ') AS terms
       FROM task_search_parts p
       LEFT JOIN (SELECT doc, term, offset FROM temp.task_search_terms ORDER BY doc, offset) v ON v.doc = p.id
       GROUP BY p.id`,
    )
    .all() as { task_id: string; source: string; ref: string; terms: string | null }[];
  const orphans = db
    .prepare(
      "SELECT COUNT(*) AS n FROM (SELECT DISTINCT doc FROM temp.task_search_terms) WHERE doc NOT IN (SELECT id FROM task_search_parts)",
    )
    .get() as { n: number };
  return [
    ...rows.map((row) => `${row.task_id}|${row.source}|${row.ref}|${row.terms ?? ""}`).sort(),
    `orphans:${orphans.n}`,
  ];
}

/**
 * The row count and token total bm25 ranks by, read from FTS5's averages
 * record (rowid 1 of its data table): a varint row count, then a varint
 * token total for the one column.
 */
function rankTotals(db: AppDatabase): number[] {
  const row = db.prepare("SELECT block FROM task_search_data WHERE id = 1").get() as
    | { block: Buffer }
    | undefined;
  const values: number[] = [];
  let value = 0;
  for (const byte of row?.block ?? []) {
    value = value * 128 + (byte & 0x7f);
    if (byte < 0x80) {
      values.push(value);
      value = 0;
    }
  }
  return values;
}

const ANSWER = (rng: () => number): CardAnswer[] => [
  {
    name: "pick",
    values: ["a"],
    labels: [sentence(rng, 2)],
    changed: true,
    ...(rng() < 0.6 ? { written: sentence(rng) } : {}),
  },
];

/** One random write through the app's own writers. */
function write(w: World, rng: () => number, ids: string[], { purge = true } = {}): void {
  const live = ids.filter((id) => w.tasks.get(id));
  const some = () => pick(rng, live);
  const choice = rng();
  if (live.length === 0 || choice < 0.12) {
    const id = `task-${w.serial()}`;
    seedTask(w.tasks, {
      id,
      title: sentence(rng, 2 + Math.floor(rng() * 3)),
      ...(rng() < 0.7 ? { goal: sentence(rng, 12) } : {}),
      status: pick(rng, ["queued", "running", "idle", "completed", "cancelled"] as const),
    });
    ids.push(id);
    return;
  }
  const id = some();
  if (choice < 0.2) {
    w.tasks.updateFields(
      id,
      rng() < 0.5
        ? { title: sentence(rng, 2 + Math.floor(rng() * 3)) }
        : { goal: sentence(rng, 10) },
      "captain",
    );
  } else if (choice < 0.34) {
    w.tasks.turns.recordReport(id, { text: sentence(rng, 20), summary: sentence(rng, 4) });
  } else if (choice < 0.46) {
    // A card with actions needs an open task (CardEmits.upsertEmitted).
    const record = w.tasks.get(id);
    if (!record || TaskService.isClosed(record)) return;
    // A revision raises an open card again under its id; an answered card or
    // one with a captain's reply waiting is never raised again.
    const revised = w.cardStore
      .listOpen()
      .find((open) => open.taskId === id && !w.replyWaiting.has(open.id) && rng() < 0.5);
    const cardId = revised ? revised.id.slice(`card-${id}-`.length) : `question-${w.serial()}`;
    const bodyBefore = revised ? w.cardStore.get(revised.id)?.body : undefined;
    w.cards.emitCrewmateCard(
      id,
      {
        id: cardId,
        title: sentence(rng, 4),
        body: `<p>${sentence(rng, 15)}</p><svg><text>${sentence(rng, 2)}</text></svg>`,
        actions: [
          { id: "yes", label: "Approve", default: true },
          { id: "no", label: "Not now" },
        ],
      },
      "Card",
      "GPT-6 Sol",
    );
    // The service's own card carries the offer it was raised with; the saved row does not.
    const raised = w.cards.snapshot().find((open) => open.id === `card-${id}-${cardId}`);
    if (revised && w.cardStore.get(revised.id)?.body !== bodyBefore) {
      w.reached.revisions++;
      w.revised.add(revised.id);
      // Half the revised cards are chosen at once from the offer first raised,
      // as a captain who clicked before the revision reached them.
      const earlier = w.firstOffers.get(revised.id);
      if (earlier && rng() < 0.5) {
        w.cards.resolve(earlier, "yes", "yes", ANSWER(rng));
        w.reached.earlierChoices++;
      }
    }
    if (raised && !w.firstOffers.has(raised.id)) w.firstOffers.set(raised.id, raised);
  } else if (choice < 0.56) {
    const open = w.cardStore.listOpen().filter((card) => card.taskId === id);
    const card = open.find((entry) => w.revised.has(entry.id)) ?? open[0];
    // A choice from the card as first raised closes on that earlier offer's body.
    const earlier = card ? w.firstOffers.get(card.id) : undefined;
    const from = earlier && rng() < 0.7 ? earlier : (card as Card | undefined);
    if (card && from) w.cards.resolve(from, "yes", "yes", ANSWER(rng));
    if (card && from === earlier && w.revised.has(card.id)) w.reached.earlierChoices++;
  } else if (choice < 0.68) {
    const card = w.cardStore.listOpen().find((open) => open.taskId === id);
    const by = rng() < 0.5 ? "captain" : "crewmate";
    if (card) w.cards.addMessage(card.id, by, sentence(rng, 8));
    if (card && by === "captain") w.replyWaiting.add(card.id);
  } else if (choice < 0.78) {
    const askId = `ask-${w.serial()}`;
    w.tasks.capture.openAsk({ id: askId, text: sentence(rng, 9) });
    w.tasks.capture.attachAsk(askId, id, "tool:spawn_crewmate");
  } else if (choice < 0.84) {
    w.tasks.archive.discardFailedSpawn(id);
    w.erased = true;
  } else if (choice < 0.87) {
    w.cardStore.deleteForTask(id);
  } else if (purge && choice < 0.9) {
    // The purge empties the record; an import brings an export of it back.
    const lines = exportTaskRecords(w.tasks);
    w.tasks.archive.purge();
    // An erased task's asks stay in the record, and an import refuses an ask naming no task.
    if (!w.erased && rng() < 0.7) w.tasks.archive.importRecords(parseTaskExport(lines.join("\n")));
  }
}

describe("the record's word index (INF-8383 part 1)", () => {
  it("equals one rebuilt from the record after any sequence of real writes", () => {
    const rng = mulberry32(SEED);
    let revisions = 0;
    let closings = 0;
    let earlierChoices = 0;
    for (let round = 0; round < 40; round++) {
      const w = world();
      const ids: string[] = [];
      const steps = 10 + Math.floor(rng() * 40);
      for (let step = 0; step < steps; step++) {
        write(w, rng, ids);
        // Catching up at random moments, as searches and the background steps do.
        if (rng() < 0.3) w.index.catchUp(1 + Math.floor(rng() * 5));
      }
      w.index.catchUpAll();
      const kept = indexContents(w.db);
      w.index.rebuild();
      expect(kept, `round ${round}`).toEqual(indexContents(w.db));
      revisions += w.reached.revisions;
      earlierChoices += w.reached.earlierChoices;
      closings += kept.filter((row) => row.includes("|closing|")).length;
    }
    // The writes revised open cards and closed some on an earlier offer than the newest.
    expect(revisions).toBeGreaterThan(0);
    expect(earlierChoices).toBeGreaterThan(0);
    expect(closings).toBeGreaterThan(0);
  });

  it("equals one rebuilt from the record when the main process writes in the middle of the record process's step", () => {
    const rng = mulberry32(SEED + 1);
    let landed = 0;
    for (let round = 0; round < 20; round++) {
      const ids: string[] = [];
      let landing = false;
      const w = besideWorld((main) => {
        if (landing || rng() < 0.7) return;
        landing = true;
        for (let n = 1 + Math.floor(rng() * 3); n > 0; n--) write(main, rng, ids, { purge: false });
        landing = false;
        landed++;
      });
      try {
        const steps = 10 + Math.floor(rng() * 30);
        for (let step = 0; step < steps; step++) {
          landing = true;
          write(w, rng, ids);
          landing = false;
          if (rng() < 0.1) w.index.empty();
          if (rng() < 0.4) w.index.step();
          if (rng() < 0.2) w.main.prune();
        }
        while (w.index.step()) {}
        landing = true;
        w.index.catchUpAll();
        const kept = indexContents(w.db);
        w.index.rebuild();
        expect(kept, `round ${round}`).toEqual(indexContents(w.db));
      } finally {
        w.close();
      }
    }
    expect(landed).toBeGreaterThan(0);
  });

  // A commit to the record's file by another connection makes the main process
  // drop the copies it keeps of the record (keptTaskRecords.ts) and build them
  // again on the main thread.
  it("commits nothing to the record's file while it fills, catches up and fills again", () => {
    const w = besideWorld(() => {});
    try {
      for (let at = 0; at < 60; at++) {
        seedTask(w.tasks, { id: `t${at}`, title: `Chart the quay ${at}`, status: "running" });
        w.tasks.turns.recordReport(`t${at}`, { text: `Sounding ${at} held`, summary: "Held" });
      }
      const commits = () => w.db.pragma("data_version", { simple: true });
      const before = commits();
      w.index.empty();
      let steps = 0;
      while (w.index.step()) steps++;
      expect(steps).toBeGreaterThan(1);
      expect(searchOrder(w, "sounding")).toHaveLength(60);
      w.tasks.turns.recordReport("t0", { text: "Kept the wombat setting", summary: "Done" });
      w.index.catchUpForSearch();
      expect(searchOrder(w, "wombat")).toEqual(["t0"]);
      expect(commits()).toBe(before);
    } finally {
      w.close();
    }
  });

  /** A closed record in a file with a full index, beside earlier copies of both files. */
  function closedRecord() {
    const dir = scratchDir("infinitary-task-search-file-");
    const record = join(dir, "firstmate.db");
    const index = join(dir, TASK_SEARCH_FILE);
    const w = world({ db: openDatabase(dir) });
    seedTask(w.tasks, { id: "a", title: "Survey the quay", status: "running" });
    w.index.catchUpAll();
    w.db.pragma("wal_checkpoint(TRUNCATE)");
    const older = { record: readFileSync(record), index: readFileSync(index) };
    for (let at = 0; at <= TASK_SEARCH_WAITING_ROWS; at++)
      w.tasks.turns.recordReport("a", { text: `Sounding${at} held`, summary: "Held" });
    w.index.catchUpAll();
    return { dir, record, index, older, w };
  }

  type Closed = ReturnType<typeof closedRecord>;
  it.each<[string, (closed: Closed) => void]>([
    ["is missing", ({ index }) => rmSync(index)],
    ["is no database", ({ index }) => writeFileSync(index, "not a database".repeat(400))],
    [
      "is damaged past its first page",
      ({ index }) => damageTaskSearchFile(index, "all but the first"),
    ],
    [
      "is of another record",
      ({ index }) => {
        const other = world({ db: openDatabase(scratchDir("infinitary-task-search-other-")) });
        seedTask(other.tasks, { id: "other", title: "Archive the quokka", status: "running" });
        other.index.catchUpAll();
        other.db.close();
        copyFileSync(join(dirname(other.db.name), TASK_SEARCH_FILE), index);
      },
    ],
    [
      "is older than the changes the record let go",
      ({ index, older }) => writeFileSync(index, older.index),
    ],
    [
      "is newer than a record put back from a copy",
      ({ record, older }) => writeFileSync(record, older.record),
    ],
  ])("fills again from the record at the next start when its file %s", (_, change) => {
    const closed = closedRecord();
    closed.w.index.prune();
    closed.w.db.close();
    change(closed);
    const w = world({ db: openDatabase(closed.dir) });
    try {
      expect(w.index.filled()).toBe(false);
      w.index.catchUpAll();
      const kept = indexContents(w.db);
      w.index.rebuild();
      expect(kept).toEqual(indexContents(w.db));
      expect(searchOrder(w, "quay")).toEqual(["a"]);
    } finally {
      w.db.close();
    }
  });

  it("goes on with title finds when a step meets damage, and the next start makes the file again", async () => {
    const { dir, index, w: first } = closedRecord();
    first.db.close();
    damageTaskSearchFile(index, "the words");
    const w = world({ db: openDatabase(dir) });
    // The start finds nothing wrong: it reads none of the damaged page.
    expect(w.index.filled()).toBe(true);
    for (let at = 0; at <= TASK_SEARCH_WAITING_ROWS; at++)
      w.tasks.turns.recordReport("a", { text: `Buoy${at} held`, summary: "Held" });
    const lines: string[] = [];
    const cancel = scheduleTaskSearchIndex(w.index, {
      idleMs: 1,
      reader: { available: false, indexStep: () => Promise.reject(new Error("no process")) },
      log: (line) => lines.push(line),
    });
    await vi.waitFor(() => expect(lines).toHaveLength(1));
    const looks = vi.spyOn(w.index, "hasWork");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(looks).not.toHaveBeenCalled();
    cancel();
    expect(w.tasks.select({ text: "quay", limit: 30, skip: 0 }).ids).toEqual(["a"]);
    w.db.close();

    const next = world({ db: openDatabase(dir) });
    try {
      expect(next.index.filled()).toBe(false);
      next.index.catchUpAll();
      expect(searchOrder(next, `Buoy${TASK_SEARCH_WAITING_ROWS}`)).toEqual(["a"]);
      expect(next.index.damaged()).toBe(false);
    } finally {
      next.db.close();
    }
  });

  it("purges the record when the index's file is damaged, and the next start holds no purged word", () => {
    const { dir, index, w: first } = closedRecord();
    first.db.close();
    damageTaskSearchFile(index, "the words");
    const w = world({ db: openDatabase(dir) });
    expect(w.tasks.archive.purge()).toBe(1);
    expect(w.tasks.list()).toEqual([]);
    expect(searchOrder(w, "sounding0")).toEqual([]);
    w.db.close();
    const next = world({ db: openDatabase(dir) });
    try {
      expect(indexContents(next.db)).toEqual(["orphans:0"]);
      expect(rankTotals(next.db)[0] ?? 0).toBe(0);
    } finally {
      next.db.close();
    }
  });

  it("keeps FTS5's row count within the refill share of the rows it holds, filling again past it", () => {
    const rng = mulberry32(SEED + 5);
    let refills = 0;
    for (let round = 0; round < 15; round++) {
      const w = world();
      const ids: string[] = [];
      // A purge empties the index too; only the empties beyond the purges are refills.
      const empty = vi.spyOn(w.index, "empty");
      const purge = vi.spyOn(w.tasks.archive, "purge");
      for (let step = 0; step < 60; step++) {
        write(w, rng, ids);
        if (rng() < 0.3) w.index.step();
      }
      w.index.catchUpAll();
      refills += empty.mock.calls.length - purge.mock.calls.length;
      const [rows = 0] = rankTotals(w.db);
      const { held } = w.db.prepare("SELECT COUNT(*) AS held FROM task_search_parts").get() as {
        held: number;
      };
      expect(rows, `round ${round}`).toBeGreaterThanOrEqual(held);
      expect(rows, `round ${round}`).toBeLessThanOrEqual(held * (1 + TASK_SEARCH_REFILL_SHARE));
    }
    // Some rounds rewrote enough parts to pass the share and fill again.
    expect(refills).toBeGreaterThan(0);
  });

  it("empties with the purge, before any catch-up", () => {
    const rng = mulberry32(SEED + 6);
    const w = world();
    const ids: string[] = [];
    for (let step = 0; step < 40; step++) write(w, rng, ids);
    w.index.catchUpAll();
    w.tasks.archive.purge();
    const left = w.db
      .prepare(
        "SELECT (SELECT COUNT(*) FROM task_search_parts) AS parts, (SELECT COUNT(*) FROM task_search_queue) AS queued",
      )
      .get();
    expect(left).toEqual({ parts: 0, queued: 0 });
    expect(rankTotals(w.db)[0] ?? 0).toBe(0);
  });

  it("answers today's title and goal finds when the word index cannot be read", () => {
    const w = world();
    seedTask(w.tasks, { id: "a", title: "Repair the held batch", status: "idle" });
    w.index.catchUpAll();
    w.db.exec("DROP TABLE words.task_search");
    w.tasks.updateFields("a", { goal: "Find why the batch held" }, "captain");
    expect(w.tasks.select({ text: "held", limit: 30, skip: 0 }).ids).toEqual(["a"]);
  });

  it("holds every task once a first start's fill has run in steps beside writes", () => {
    const rng = mulberry32(SEED + 1);
    for (let round = 0; round < 15; round++) {
      const w = world();
      const ids: string[] = [];
      for (let step = 0; step < 30; step++) write(w, rng, ids);
      // A record from before the index: everything to fill, nothing queued.
      w.index.empty();
      while (w.index.fillStep(1 + Math.floor(rng() * 3))) {
        if (rng() < 0.5) write(w, rng, ids);
        if (rng() < 0.5) w.index.catchUp();
      }
      w.index.catchUpAll();
      expect(w.index.filled()).toBe(true);
      const kept = indexContents(w.db);
      w.index.rebuild();
      expect(kept, `round ${round}`).toEqual(indexContents(w.db));
    }
  });

  // A lab run on a real record found single steps of 1.4 s: tasks holding
  // megabytes of pasted logs, written whole on the main thread.
  it("stops a fill step after the part that passes the step bound and a catch-up after the change that does", () => {
    const w = world();
    const log = "The release check ran on the Mac and the batch held at the journey step. ";
    const report = log.repeat(Math.ceil(10_000 / log.length));
    const perTask = 3;
    expect(report.length).toBeLessThan(TASK_SEARCH_PART_MAX_CHARS);
    expect(perTask * report.length).toBeGreaterThanOrEqual(TASK_SEARCH_STEP_MAX_CHARS);
    const ids = ["t0", "t1", "t2", "t3"];
    for (const id of ids) {
      seedTask(w.tasks, { id, title: `Run the checks ${id}`, status: "running" });
      for (let n = 0; n < perTask; n++)
        w.tasks.turns.recordReport(id, { text: report, summary: "Checks ran" });
    }
    const indexed = () =>
      (
        w.db.prepare("SELECT DISTINCT task_id FROM task_search_parts ORDER BY task_id").all() as {
          task_id: string;
        }[]
      ).map((row) => row.task_id);
    w.index.empty();
    expect(w.index.fillStep()).toBe(true);
    expect(indexed()).toEqual(["t0"]);
    while (w.index.step()) {}
    expect(indexed()).toEqual(ids);

    for (const id of ids) w.tasks.turns.recordReport(id, { text: report, summary: "Checks ran" });
    expect(w.index.catchUp()).toBe(true);
    const queued = w.db
      .prepare("SELECT COUNT(*) AS n FROM task_search_queue, task_search_fill WHERE seq > taken")
      .get() as {
      n: number;
    };
    expect(queued.n).toBe(ids.length - Math.ceil(TASK_SEARCH_STEP_MAX_CHARS / report.length));
    w.index.catchUpAll();
    const kept = indexContents(w.db);
    w.index.rebuild();
    expect(kept).toEqual(indexContents(w.db));
  });

  it("fills a task whose words pass the step bound over several steps", () => {
    const w = world();
    const log = "The release check ran on the Mac and the batch held at the journey step. ";
    const report = log.repeat(Math.ceil(10_000 / log.length));
    const reports = 5;
    seedTask(w.tasks, { id: "long", title: "Run the checks again", status: "running" });
    for (let n = 0; n < reports; n++)
      w.tasks.turns.recordReport("long", { text: report, summary: "Checks ran" });
    const rows = () =>
      (
        w.db
          .prepare("SELECT COUNT(*) AS n FROM task_search_parts WHERE source = 'report'")
          .get() as { n: number }
      ).n;
    const later = () =>
      (w.db.prepare("SELECT COUNT(*) AS n FROM task_search_later").get() as { n: number }).n;
    w.index.empty();
    w.index.fillStep();
    const first = Math.ceil(TASK_SEARCH_STEP_MAX_CHARS / report.length);
    expect(rows()).toBe(first);
    expect(later()).toBe(reports - first);
    while (w.index.step()) {}
    expect(rows()).toBe(reports);
    const kept = indexContents(w.db);
    w.index.rebuild();
    expect(kept).toEqual(indexContents(w.db));
  });

  it("reads a report and a card body up to the part bound, never half an entity", () => {
    const w = world();
    seedTask(w.tasks, { id: "logs", title: "Paste the release log", status: "running" });
    const filler = "the batch held again ";
    const pad = (length: number) =>
      filler.repeat(Math.ceil(length / filler.length)).slice(0, length);
    w.tasks.turns.recordReport("logs", {
      text: `zebrafish ${pad(TASK_SEARCH_PART_MAX_CHARS)} quokka`,
      summary: "Log pasted",
    });
    // The bound falls inside "&hellip;", after its first five characters.
    const head = "<p>narwhal</p><pre>";
    w.cards.emitCrewmateCard(
      "logs",
      {
        id: "log",
        title: "Keep the log",
        body: `${head}${pad(TASK_SEARCH_PART_MAX_CHARS - head.length - "&hell".length)}&hellip; wombat</pre>`,
        actions: [
          { id: "yes", label: "Approve", default: true },
          { id: "no", label: "Not now" },
        ],
      },
      "Card",
      "GPT-6 Sol",
    );
    w.index.catchUpAll();
    const found = (text: string) => selectTasks(w.db, { text, limit: 10, skip: 0 }).ids;
    expect(found("zebrafish")).toEqual(["logs"]);
    expect(found("quokka")).toEqual([]);
    expect(found("narwhal")).toEqual(["logs"]);
    expect(found("hell")).toEqual([]);
    expect(found("wombat")).toEqual([]);
  });
});

const STATUS_ORDER: Record<string, number> = { active: 0, open: 1, done: 2, dropped: 3 };

type Row = {
  id: string;
  title: string;
  goal: string | null;
  status: string;
  priority: number;
  updated_at: number;
  created_at: number;
  seq: number;
};

/** Today's text search, as docs/task-record.md describes it: title or goal holds the folded text, in the board's order. */
function todayOrder(w: World, text: string): string[] {
  const needle = foldForSearch(text.trim());
  const rows = w.db
    .prepare(
      "SELECT id, title, goal, status, priority, updated_at, created_at, seq FROM task_records",
    )
    .all() as Row[];
  return rows
    .filter(
      (row) =>
        foldForSearch(row.title).includes(needle) || foldForSearch(row.goal ?? "").includes(needle),
    )
    .sort(
      (a, b) =>
        (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) ||
        a.priority - b.priority ||
        b.updated_at - a.updated_at ||
        a.created_at - b.created_at ||
        a.seq - b.seq,
    )
    .map((row) => row.id);
}

function searchOrder(w: World, text: string): string[] {
  const selection = selectTasks(w.db, { text, limit: 1, skip: 0, snapshot: true });
  return selection.order ?? selection.ids;
}

describe("the ranked order of a text search (INF-8383 part 1)", () => {
  it("lists every task today's title and goal search finds first, in today's order", () => {
    const rng = mulberry32(SEED + 2);
    let compared = 0;
    for (let round = 0; round < 30; round++) {
      const w = world();
      const ids: string[] = [];
      for (let step = 0; step < 40; step++) write(w, rng, ids);
      w.index.catchUpAll();
      for (let query = 0; query < 10; query++) {
        const text =
          rng() < 0.7 ? sentence(rng, 1 + Math.floor(rng() * 2)) : pick(rng, WORDS).slice(0, 3);
        const today = todayOrder(w, text);
        const order = searchOrder(w, text);
        expect(order.slice(0, today.length), `round ${round}: ${text}`).toEqual(today);
        expect(new Set(order).size).toBe(order.length);
        compared += today.length;
      }
    }
    expect(compared).toBeGreaterThan(0);
  });

  it("puts a typed key first, before today's matches", () => {
    const w = world();
    seedTask(w.tasks, { id: "a", title: "Repair the held batch", status: "idle" });
    const b = seedTask(w.tasks, { id: "b", title: "Other work", status: "idle" });
    w.index.catchUpAll();
    expect(searchOrder(w, b.key)).toEqual(["b"]);
    expect(searchOrder(w, b.key.toLowerCase())[0]).toBe("b");
  });

  it("gives the same order for the same index and words on every search", () => {
    const rng = mulberry32(SEED + 3);
    for (let round = 0; round < 20; round++) {
      const w = world();
      const ids: string[] = [];
      for (let step = 0; step < 40; step++) write(w, rng, ids);
      w.index.catchUpAll();
      const texts = Array.from({ length: 8 }, () => sentence(rng, 1 + Math.floor(rng() * 3)));
      const first = texts.map((text) => searchOrder(w, text));
      expect(
        [...texts].reverse().map((text) => searchOrder(w, text)),
        `round ${round}`,
      ).toEqual([...first].reverse());
    }
  });

  it("ranks tasks whose best parts score the same newer first, then by key, never by where their rows sit", () => {
    const rng = mulberry32(SEED + 4);
    for (let round = 0; round < 20; round++) {
      // Half the rounds make every task at one moment, so only the key tells them apart.
      const w = world({ sameMoment: round % 2 === 0 });
      const made = Array.from({ length: 3 + Math.floor(rng() * 4) }, (_, at) => {
        const id = `${pick(rng, ["held", "export", "ranking", "intake"])}-${w.serial()}`;
        const record = seedTask(w.tasks, { id, title: `Item ${at}`, status: "idle" });
        return { id, key: record.key, createdAt: record.createdAt };
      });
      // The same report on each, recorded in a shuffled order, so the index's
      // rows sit in neither the tasks' nor their keys' order.
      const shuffled = [...made].sort(() => rng() - 0.5);
      for (const task of shuffled)
        w.tasks.turns.recordReport(task.id, {
          text: "Moved the export to columnar parquet files",
          summary: "Export moved",
        });
      w.index.catchUpAll();
      const expected = [...made]
        .sort((a, b) => b.createdAt - a.createdAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((task) => task.id);
      expect(searchOrder(w, "columnar parquet"), `round ${round}`).toEqual(expected);
    }
  });
});

type ClosedRow = Row & { key: string | null; kind: string; closed_at: number | null };

/** The finished work the board does not list, as docs/task-record.md describes it. */
function beyondBoard(w: World, recentFrom: number): ClosedRow[] {
  const rows = w.db.prepare("SELECT * FROM task_records").all() as ClosedRow[];
  return rows.filter(
    (row) =>
      row.status === "dropped" ||
      (row.status === "done" && (row.kind !== "work" || (row.closed_at ?? 0) < recentFrom)),
  );
}

/** The window's search before the index: key, title or goal holds the folded text, newest closed first. */
function earlierBefore(rows: readonly ClosedRow[], text: string): string[] {
  const needle = foldForSearch(text.trim());
  return rows
    .filter((row) =>
      [row.key, row.title, row.goal].some((part) => foldForSearch(part ?? "").includes(needle)),
    )
    .sort(
      (a, b) =>
        (b.closed_at ?? 0) - (a.closed_at ?? 0) || a.created_at - b.created_at || a.seq - b.seq,
    )
    .map((row) => row.id);
}

describe("the window's search of earlier work (INF-8383 part 2)", () => {
  it("lists what it found before the index first, in the same order, then other finished work, and never a task the board lists", () => {
    const rng = mulberry32(SEED + 7);
    const reached = { before: 0, added: 0, cut: 0, keys: 0, keyMoved: 0 };
    for (let round = 0; round < 60; round++) {
      const w = world();
      const ids: string[] = [];
      // Filed work often names another task by its key, so a typed key finds more than its own task.
      for (let at = 0; at < 12; at++) {
        const id = `filed-${at}`;
        const named = rng() < 0.5 ? w.tasks.get(pick(rng, ids) ?? "")?.key : undefined;
        const title = [sentence(rng, 2), ...(named ? [named] : [])].join(" ");
        seedTask(w.tasks, { id, title, goal: sentence(rng, 6), status: "running" });
        ids.push(id);
      }
      for (let step = 0; step < 60; step++) {
        write(w, rng, ids);
      }
      // Finished in a random order, some left live.
      for (const id of [...ids].sort(() => rng() - 0.5)) {
        const record = w.tasks.get(id);
        if (record && !TaskService.isClosed(record) && rng() < 0.8)
          w.tasks.close(id, { status: "done", reason: "finished", actor: "host" });
      }
      w.index.catchUpAll();
      const closes = (
        w.db
          .prepare("SELECT closed_at FROM tasks WHERE closed_at IS NOT NULL ORDER BY closed_at")
          .all() as { closed_at: number }[]
      ).map((row) => row.closed_at);
      // A week that starts among the later closes, so the board lists some of the finished work.
      const recentFrom = pick(rng, closes.slice(Math.floor(closes.length / 2))) ?? 0;
      const rows = beyondBoard(w, recentFrom);
      for (let query = 0; query < 10; query++) {
        const kind = rng();
        const text =
          kind < 0.25 && rows.length > 0
            ? (pick(rng, rows).key ?? "")
            : kind < 0.4
              ? pick(rng, WORDS).slice(0, 3)
              : kind < 0.7
                ? pick(rng, WORDS)
                : sentence(rng, 2 + Math.floor(rng() * 2));
        const limit = rng() < 0.4 ? 1 + Math.floor(rng() * 2) : 50;
        const typed = rows.find((row) => row.key === text)?.id;
        const held = earlierBefore(rows, text);
        const before = typed ? [typed, ...held.filter((id) => id !== typed)] : held;
        const found = selectClosedTasks(w.db, { text, recentFrom, limit });
        const label = `round ${round}: ${text} (${limit})`;
        expect(found.ids.length, label).toBeLessThanOrEqual(limit);
        expect(found.ids.slice(0, before.length), label).toEqual(before.slice(0, limit));
        expect(new Set(found.ids).size, label).toBe(found.ids.length);
        const allowed = new Set(rows.map((row) => row.id));
        expect(
          found.ids.filter((id) => !allowed.has(id)),
          label,
        ).toEqual([]);
        // Every row says where it matched, and no other task does.
        expect(new Set(Object.keys(found.matches)), label).toEqual(new Set(found.ids));
        reached.before += before.length;
        reached.added += Math.max(0, found.ids.length - before.length);
        if (before.length > limit) reached.cut++;
        if (typed) reached.keys++;
        if (typed && held[0] !== typed) reached.keyMoved++;
      }
    }
    for (const [what, count] of Object.entries(reached)) expect(count, what).toBeGreaterThan(0);
  });

  // docs/task-record.md: tasks holding only some of the words come only until
  // the answer has TASK_SEARCH_MIN_ROWS; the ones holding every word all come.
  it("lists every task holding all the words, and tasks holding some only up to the fewest rows", () => {
    const w = world();
    const finished = (id: string, text: string) => {
      seedTask(w.tasks, { id, title: `Survey ${id}`, status: "running" });
      w.tasks.turns.recordReport(id, { text, summary: "Done" });
      w.tasks.close(id, { status: "done", reason: "finished", actor: "host" });
    };
    for (let at = 0; at < 30; at++) finished(`some-${at}`, "The quokka crossed the quay");
    const ids = (text: string) =>
      selectClosedTasks(w.db, { text, recentFrom: Number.MAX_SAFE_INTEGER, limit: 50 }).ids;
    for (let at = 0; at < 3; at++) finished(`both-${at}`, "The quokka met the wombat");
    w.index.catchUpAll();
    const few = ids("quokka wombat");
    expect(few).toHaveLength(TASK_SEARCH_MIN_ROWS);
    expect(few.slice(0, 3).sort()).toEqual(["both-0", "both-1", "both-2"]);
    for (let at = 3; at < 15; at++) finished(`both-${at}`, "The quokka met the wombat");
    w.index.catchUpAll();
    const many = ids("quokka wombat");
    expect(many).toHaveLength(15);
    expect(many.every((id) => id.startsWith("both-"))).toBe(true);
  });
});
