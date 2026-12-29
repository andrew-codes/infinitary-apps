import { dirname, join } from "node:path";
import { cardReplyText, replyWithSettings } from "@shared/cardAnswerLines";
import type { CardNote } from "@shared/cardNotes";
import type { Card, CardAnswer } from "@shared/cards";
import { WINDOW_SEARCH_ORDER } from "@shared/reviewWindow";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mulberry32, pick } from "../../../tests/helpers/generatedCalls";
import {
  EXCERPT,
  notesOn,
  PICK_LABEL,
  picked,
  READER_BODY,
  WORDS as TYPED_WORDS,
} from "../../../tests/helpers/readerReplyCards";
import { bundleRecordProcess } from "../../../tests/helpers/recordProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { damageTaskSearchFile } from "../../../tests/helpers/taskSearchDamage";
import { SHELL_WHOLE_MAX_CHARACTERS, shapeAppToolAnswer } from "../axi/appToolAnswers";
import { renderAppToolReply } from "../axi/appToolCommands";
import { TASK_AXI_COMMAND } from "../axi/appToolRegistry";
import { CardService } from "../orchestrator/cardService";
import { holdsReaderData, withoutReaderMarks } from "../orchestrator/readerData";
import {
  servedNewestBody,
  servedNewestWords,
  servedResolutionForTask,
} from "../orchestrator/readerResolution";
import { runCard, runCardIdOf } from "../orchestrator/runCards";
import { rowAlias } from "../orchestrator/runRowForm";
import { TASK_SEARCH_FILE } from "../paths";
import { createTasksQueryTool } from "../pi/taskTools";
import { RecordReader } from "../recordReads/recordReader";
import { forkChildProcess } from "../sql/forkChildProcess";
import { CardStore } from "../storage/cardStore";
import { openDatabase } from "../storage/db";
import { scheduleTaskSearchIndex, TASK_SEARCH_WAITING_ROWS } from "../storage/taskSearchIndex";
import { seedTask } from "./seedTask";
import { queryTasks, queryTasksAsync, type TaskQueryReach } from "./taskQuery";
import { TaskService } from "./taskService";
import { TaskTimeline } from "./taskTimeline";

/**
 * INF-8383's approved plan, part 1: the tasks tool finds earlier work by
 * words anywhere in its record, through the real writers and the real
 * background record process (docs/task-record.md, "Searching the record by
 * its words").
 */

vi.setConfig({ testTimeout: 40_000 });

let entry: string;
beforeAll(async () => {
  entry = await bundleRecordProcess();
}, 60_000);

const readers: RecordReader[] = [];
afterAll(async () => {
  await Promise.all(readers.map((reader) => reader.dispose()));
});

function world(start = Date.now(), dir = scratchDir("infinitary-task-search-")) {
  const path = join(dir, "firstmate.db");
  const db = openDatabase(dir);
  // CardStore stamps a choice with the real clock and a closing offer is the
  // one chosen at or after it (closingAction), so this clock starts at the
  // real time and runs ahead of it, unless a test reads a window that ends now.
  let at = start;
  const now = () => (at += 1_000);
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
  const reader = new RecordReader(forkChildProcess(entry), path);
  readers.push(reader);
  const timeline = new TaskTimeline({ tasks, cards: cardStore });
  const reach: TaskQueryReach = {
    select: (input) => reader.tasks(input),
    matches: (input) => reader.taskMatches(input),
    timeline,
    cardWords: (taskId) => servedNewestWords(cards, taskId),
  };
  // The tool as the first mate and every crewmate bind it (crewToolHooks.queryTasks).
  const tool = createTasksQueryTool((input) =>
    queryTasksAsync(
      tasks,
      input,
      undefined,
      (taskId) => servedNewestBody(cards, taskId),
      (taskId) => servedResolutionForTask(cards, taskId),
      reach,
    ),
  );
  return { db, path, tasks, cardStore, cards, tool, reach, timeline, reader, now };
}

type World = ReturnType<typeof world>;

type ListedRow = {
  key: string;
  match?: { in: string; ref?: string; snippet?: string };
};

function rowsOf(text: string): ListedRow[] {
  if (text === "No tasks match.") return [];
  const body = text.slice(text.indexOf("\n") + 1).replace(/\nMore: read with next .*$/s, "");
  return JSON.parse(body) as ListedRow[];
}

function raise(w: World, taskId: string, id: string, body: string): Card {
  const shown = w.cards.emitCrewmateCard(
    taskId,
    {
      id,
      title: "Which export format",
      body,
      actions: [
        { id: "go", label: "Go ahead", default: true },
        { id: "wait", label: "Wait" },
      ],
    },
    "Card",
    "GPT-6 Sol",
  );
  return w.cardStore.get(shown) as Card;
}

describe("the tasks tool's word search (INF-8383 part 1)", () => {
  it("finds an earlier decision whose words sit only in a card answer", async () => {
    const w = world();
    try {
      const task = seedTask(w.tasks, {
        id: "export",
        title: "Choose how the record export is written",
        goal: "Pick a file format for exporting the record.",
        status: "running",
      });
      seedTask(w.tasks, { id: "other", title: "Tidy the settings page", status: "running" });
      const card = raise(
        w,
        task.id,
        "export-format",
        "<p>Which file format should the export use?</p><fieldset><legend>Format</legend><label><input type=radio name=format value=lines>One JSON object per line</label></fieldset>",
      );
      // No word of these is in the task's title or goal.
      const typed = "columnar parquet";
      expect((await w.tool.run({ text: typed })).text).toBe("No tasks match.");

      const answers: CardAnswer[] = [
        {
          name: "format",
          values: ["other"],
          labels: ["Something else"],
          changed: true,
          written: "Use columnar Parquet files so the archive stays small.",
        },
      ];
      w.cards.resolve(card, "go", "go", answers);

      const rows = rowsOf((await w.tool.run({ text: typed })).text);
      expect(rows.map((row) => row.key)).toEqual([task.key]);
      expect(rows[0]?.match?.in).toBe("card answer");
      expect(rows[0]?.match?.ref).toBe(card.id);
      expect(rows[0]?.match?.snippet).toContain("columnar Parquet files");
    } finally {
      w.db.close();
    }
  });

  it("pages a search with next in the kept order, each later row naming where it matched", async () => {
    // The plan: "next pages the kept order". Three tasks hold the word in a
    // title and nine only in a report, read three rows a page.
    const w = world();
    try {
      for (let index = 0; index < 3; index++)
        seedTask(w.tasks, {
          id: `title-${index}`,
          title: `Parquet export ${index}`,
          status: "running",
        });
      for (let index = 0; index < 9; index++) {
        const id = `report-${index}`;
        seedTask(w.tasks, { id, title: `Archive step ${index}`, status: "running" });
        w.tasks.turns.recordReport(id, {
          text: `Step ${index} wrote ${"the record ".repeat(index)}as parquet files`,
          summary: "Step done",
        });
      }
      const keyOf = new Map(w.tasks.list().map((record) => [record.id, record.key]));
      const order = (
        w.tasks.select({ text: "parquet", limit: 100, skip: 0, snapshot: true }).order ?? []
      ).map((id) => keyOf.get(id));
      expect(order).toHaveLength(12);

      const rows: ListedRow[] = [];
      let text = (await w.tool.run({ text: "parquet", limit: 3 })).text;
      for (;;) {
        rows.push(...rowsOf(text));
        const next = /More: read with next "([^"]*)"/.exec(text)?.[1];
        if (!next) break;
        text = (await w.tool.run({ next })).text;
      }
      expect(rows.map((row) => row.key)).toEqual(order);
      expect(rows.slice(0, 3).map((row) => row.match?.in)).toEqual(["title", "title", "title"]);
      for (const row of rows.slice(3)) {
        expect(row.match?.in, row.key).toBe("report");
        expect(row.match?.ref, row.key).toBeTruthy();
        expect(row.match?.snippet?.toLowerCase(), row.key).toContain("parquet");
      }
    } finally {
      w.db.close();
    }
  });

  it("ends a search page at the rows its reader keeps whole, and its next pages miss no row", async () => {
    // INF-9156: a runtime kept about 9.8 KB of a longer tool answer, from its
    // start and end, and the rows in the cut middle were missed. A caller that
    // asks for more rows reads up to 50,000 characters, the most a list answers,
    // and through the crew's command no more than its shell shows whole.
    const w = world();
    try {
      for (let index = 0; index < 100; index++)
        seedTask(w.tasks, {
          id: `reply-${index}`,
          title: `Reply and close issue #${200 + index} when shipped`,
          goal: `Reply to and close https://github.com/infinitary-labs/infinitary-apps/issues/${200 + index} as docs/outside-intake.md, "When the work ends", says once its fix ships in a tagged release${index < 25 ? " with the parquet export" : ""}.`,
          status: "queued",
          // A reader's snippet carries its fence, so its row is the longer kind.
          ...(index % 2 ? { shape: { kind: "implement", unsafe_data_reader: true } } : {}),
        });
      const bounds = [
        { text: "When the work ends", limit: undefined, finds: 100, bytes: 9_800 },
        // Fewer finds than one default page of 30 rows still pass the size.
        { text: "with the parquet export", limit: undefined, finds: 25, bytes: 9_800 },
        { text: "When the work ends", limit: 100, finds: 100, bytes: 50_000 },
      ];
      for (const { text, limit, finds, bytes } of bounds) {
        const seen: string[] = [];
        let pages = 0;
        let answer = (await w.tool.run({ text, ...(limit ? { limit } : {}) })).text;
        for (;;) {
          pages++;
          expect(Buffer.byteLength(answer)).toBeLessThanOrEqual(bytes);
          const printed = renderAppToolReply(
            TASK_AXI_COMMAND,
            "tasks",
            { kind: "answer", answer: { text: answer } },
            [],
            { toolName: "tasks", params: { text } },
          );
          expect(printed.length).toBeLessThanOrEqual(SHELL_WHOLE_MAX_CHARACTERS);
          const rows = rowsOf(answer);
          expect(rows.length).toBeGreaterThan(0);
          seen.push(...rows.map((row) => row.key));
          const next = /More: read with next "([^"]*)"/.exec(answer)?.[1];
          if (!next) break;
          answer = (await w.tool.run({ next })).text;
        }
        expect(pages, `${text}, limit ${limit}`).toBeGreaterThan(1);
        expect(seen).toHaveLength(finds);
        expect(new Set(seen).size).toBe(finds);
      }
    } finally {
      w.db.close();
    }
  });

  it("finds the offer a card closed on when its author named the choice with the app's own mark", async () => {
    // The index holds the body a card's by-key read serves as its closing
    // one, by the ending the row saved, never by its choice's spelling
    // (docs/saved-data/card-row-endings.md).
    const w = world();
    try {
      const task = seedTask(w.tasks, { id: "backup", title: "Plan backups", status: "running" });
      const offer = (body: string) =>
        w.cards.emitCrewmateCard(
          task.id,
          {
            id: "backup-host",
            title: "Where backups run",
            body,
            actions: [
              { id: "host:nas", label: "On the storage box", default: true },
              { id: "wait", label: "Wait" },
            ],
          },
          "Card",
          "GPT-6 Sol",
        );
      const id = offer("<p>Nightly copies go to the marmalade shelf.</p>");
      const chosenFrom = w.cardStore.get(id) as Card;
      offer("<p>Nightly copies go to the cellar.</p>");
      w.cards.resolve(chosenFrom, "host:nas", "host:nas");

      const rows = rowsOf((await w.tool.run({ text: "marmalade" })).text);
      expect(rows.map((row) => row.key)).toEqual([w.tasks.get(task.id)?.key]);
      expect(rows[0]?.match?.snippet).toContain("marmalade shelf");
    } finally {
      w.db.close();
    }
  });

  it("keeps a review window's bounds on its word finds, and its heading names the search's order", async () => {
    // A text search inside a review window carries the window to the ranked
    // word tier, whose failure only falls back to title and goal finds, so a
    // dropped bound would list work from outside the window.
    const w = world(Date.parse("2026-12-01T16:00:00.000Z"));
    try {
      const reported = (id: string, title: string) => {
        seedTask(w.tasks, { id, title, status: "running" });
        w.tasks.turns.recordReport(id, {
          text: "Wrote the archive as parquet files",
          summary: "Done",
        });
      };
      for (let index = 0; index < 3; index++) reported(`before-${index}`, `Archive step ${index}`);
      const since = w.now();
      seedTask(w.tasks, { id: "titled", title: "Parquet export", status: "running" });
      for (let index = 0; index < 3; index++) reported(`inside-${index}`, `Backup step ${index}`);
      const keyOf = new Map(w.tasks.list().map((record) => [record.id, record.key]));

      const text = (await w.tool.run({ text: "parquet", since: new Date(since).toISOString() }))
        .text;
      expect(text.slice(0, text.indexOf("\n"))).toContain(`, ${WINDOW_SEARCH_ORDER}:`);
      // The command's answer reads the page by that heading, as the shell shows it.
      const shaped = shapeAppToolAnswer(TASK_AXI_COMMAND, "tasks", "tasks", {}, text).data as {
        window?: unknown;
        tasks: ListedRow[];
      };
      expect(shaped.window).toBeDefined();
      const rows = shaped.tasks;
      expect(rows[0]?.key).toBe(keyOf.get("titled"));
      expect(new Set(rows.slice(1).map((row) => row.key))).toEqual(
        new Set(["inside-0", "inside-1", "inside-2"].map((id) => keyOf.get(id))),
      );
      for (const row of rows.slice(1)) expect(row.match?.in, row.key).toBe("report");

      // A later page of the same window reads its matches for the rows it kept.
      const first = (
        await w.tool.run({ text: "parquet", since: new Date(since).toISOString(), limit: 2 })
      ).text;
      const next = /More: read with next "([^"]*)"/.exec(first)?.[1];
      const later = shapeAppToolAnswer(
        TASK_AXI_COMMAND,
        "tasks",
        "tasks",
        {},
        (await w.tool.run({ next })).text,
      ).data as { tasks: ListedRow[] };
      expect(later.tasks).toHaveLength(2);
      for (const row of later.tasks) expect(row.match?.snippet, row.key).toContain("parquet");
    } finally {
      w.db.close();
    }
  });

  it("serves only words a by-key read of the same task serves, and keeps a reader's words fenced", async () => {
    // Rule 3: generated records written through the real writers; every
    // snippet a search answers must be found in what the task's by-key read
    // and its timeline serve, and a data reader's snippet holds reader marks.
    // A captain's message typed under a reader's card holds them on every
    // task it reached when the card's words ride in it, and a plain one never
    // does (docs/agents-reach.md, "An unsafe data reader").
    const SEED = 20261223;
    const rng = mulberry32(SEED);
    const WORDS = [
      "held",
      "batch",
      "parquet",
      "export",
      "notarization",
      "检索",
      "#878",
      "Café",
      "intake",
    ];
    const phrase = (length: number) => Array.from({ length }, () => pick(rng, WORDS)).join(" ");
    let snippets = 0;
    let fenced = 0;
    const replies = { fenced: 0, bare: 0 };
    for (let round = 0; round < 6; round++) {
      const w = world();
      try {
        const ids: string[] = [];
        const raised: { card: Card; reader: boolean }[] = [];
        for (let index = 0; index < 6; index++) {
          const id = `t${round}-${index}`;
          const reader = rng() < 0.4;
          seedTask(w.tasks, {
            id,
            title: `Work item ${index}`,
            goal: phrase(6),
            status: "running",
            ...(reader ? { shape: { kind: "implement", unsafe_data_reader: true } } : {}),
          });
          ids.push(id);
          w.tasks.turns.recordReport(id, { text: phrase(12), summary: "Report" });
          const card = raise(w, id, `ask-${id}-format`, `<p>${phrase(10)}</p>`);
          raised.push({ card, reader });
          w.cards.addMessage(card.id, "captain", phrase(6));
          if (rng() < 0.6)
            w.cards.resolve(card, "go", "go", [
              {
                name: "pick",
                values: ["a"],
                labels: [phrase(2)],
                changed: true,
                written: phrase(5),
              },
            ]);
          const askId = `ask-${id}`;
          w.tasks.capture.openAsk({ id: askId, text: phrase(7) });
          w.tasks.capture.attachAsk(askId, id, "tool:spawn_crewmate");
        }
        const typedUnder = new Map<string, { word: string; readerWords: boolean }>();
        for (const [at, { card, reader }] of raised.entries())
          for (const carries of ["nothing", "a note", "a setting", "a line now gone"]) {
            const askId = `typed-${round}-${at}-${carries.replaceAll(" ", "-")}`;
            // The reply's thread line can hold this word too, as a part of the card's
            // own task. This message still names its row, since a captain's message
            // counts three times a thread reply.
            const word = `quokka${round}x${at}x${carries.replace(/\W/g, "")}`;
            const own = carries === "nothing" || carries === "a line now gone";
            const typed = own ? `${phrase(3)} ${word}` : phrase(3);
            const notes: CardNote[] | undefined =
              carries === "a note"
                ? [
                    {
                      start: 0,
                      key: "p",
                      kind: "text",
                      excerpt: word,
                      span: { start: 0, end: word.length },
                      comment: phrase(2),
                      line: 1,
                    },
                  ]
                : undefined;
            const answers: CardAnswer[] | undefined =
              carries === "a setting"
                ? [{ name: "pick", values: ["a"], labels: [word], changed: true }]
                : undefined;
            const line = w.cards.addMessage(
              card.id,
              "captain",
              // The thread line holds the settings in its text, as the reply command saves it.
              replyWithSettings(typed, answers),
              undefined,
              answers,
              undefined,
              false,
              { notes, captainText: typed },
            ).id;
            w.tasks.capture.openAsk({
              id: askId,
              text: cardReplyText(typed, notes, answers),
              typedUnder: {
                cardId: card.id,
                line: carries === "a line now gone" ? Number.MAX_SAFE_INTEGER : line,
              },
            });
            w.tasks.capture.attachAsk(askId, pick(rng, ids), "tool:steer_crewmate");
            typedUnder.set(askId, { word, readerWords: reader && carries !== "nothing" });
          }
        for (const [askId, { word, readerWords }] of typedUnder) {
          const found = rowsOf((await w.tool.run({ text: word, limit: 100 })).text).filter(
            (row) => row.match?.ref === askId,
          );
          expect(found, askId).toHaveLength(1);
          const snippet = found[0]?.match?.snippet ?? "";
          expect(withoutReaderMarks(snippet), askId).toContain(word);
          expect(holdsReaderData(snippet), askId).toBe(readerWords);
          replies[readerWords ? "fenced" : "bare"]++;
        }
        for (let query = 0; query < 6; query++) {
          const rows = rowsOf((await w.tool.run({ text: phrase(1), limit: 100 })).text);
          for (const row of rows) {
            const snippet = row.match?.snippet;
            if (!snippet) continue;
            const record = w.tasks.resolve(row.key);
            expect(record).toBeDefined();
            if (!record) continue;
            const byKey = queryTasks(
              w.tasks,
              { key: row.key },
              undefined,
              (taskId) => servedNewestBody(w.cards, taskId),
              (taskId) => servedResolutionForTask(w.cards, taskId),
              w.reach,
            ).rows[0];
            const served = withoutReaderMarks(
              JSON.stringify([byKey, w.timeline.sources(record.id)]),
            ).replace(/\s+/g, " ");
            for (const piece of withoutReaderMarks(snippet).split(/…|\n/)) {
              const words = piece.trim().replace(/\s+/g, " ");
              if (words)
                expect(served, `${row.key}: ${words}`).toContain(
                  JSON.stringify(words).slice(1, -1),
                );
            }
            snippets++;
            if (record.shape?.unsafe_data_reader && row.match?.in !== "captain's message") {
              expect(holdsReaderData(snippet), `${row.key} ${row.match?.in}`).toBe(true);
              fenced++;
            }
          }
        }
      } finally {
        w.db.close();
      }
    }
    expect(snippets).toBeGreaterThan(0);
    expect(fenced).toBeGreaterThan(0);
    expect(replies.fenced).toBeGreaterThan(0);
    expect(replies.bare).toBeGreaterThan(0);
  });

  it("keeps a run card's outside words marked in a search after their row leaves it", async () => {
    // INF-17035's rule: a run card counts as a reader's card by its id, since
    // a reader's row leaves its body once answered while a message the captain
    // typed under it keeps that row's words.
    const w = world();
    try {
      const intake = seedTask(w.tasks, {
        id: "intake",
        title: "Read the new issues",
        status: "running",
        shape: { kind: "implement", unsafe_data_reader: true },
      });
      const other = seedTask(w.tasks, { id: "other", title: "Tidy the page", status: "running" });
      const reached = seedTask(w.tasks, {
        id: "reached",
        title: "Fix the meter",
        status: "running",
      });
      const run = {
        kind: "automation" as const,
        ruleId: "r-intake",
        name: "Outside intake",
        run: 41,
      };
      const [readerRow, otherRow] = [
        { card: raise(w, intake.id, "issue-12", READER_BODY), task: intake, run, at: 1 },
        { card: raise(w, other.id, "page-width", "<p>How wide?</p>"), task: other, run, at: 2 },
      ];
      const drawn = runCard(run.ruleId, [readerRow, otherRow], [])?.card as Card;
      w.cardStore.upsert(drawn);
      const runCardId = runCardIdOf(run.ruleId);
      const notes = notesOn(drawn.body);
      const answers = picked(rowAlias(readerRow.card));
      const line = w.cardStore.appendMessage({
        cardId: runCardId,
        who: "captain",
        text: replyWithSettings(TYPED_WORDS, answers),
        captainText: TYPED_WORDS,
        notes,
        at: w.now(),
      });
      w.tasks.capture.openAsk({
        id: "typed-under-run-card",
        text: cardReplyText(TYPED_WORDS, notes, answers),
        typedUnder: { cardId: runCardId, line: line.id },
      });
      w.tasks.capture.attachAsk("typed-under-run-card", reached.id, "tool:steer_crewmate");

      // As a restart draws it once the reader's row was answered.
      w.cardStore.upsert(runCard(run.ruleId, [otherRow], [])?.card as Card);
      expect(w.cardStore.get(runCardId)?.body).not.toContain(EXCERPT);

      for (const words of [EXCERPT, PICK_LABEL]) {
        const rows = rowsOf((await w.tool.run({ text: words })).text);
        const message = rows.find((row) => row.key === reached.key)?.match;
        expect(message?.in, words).toBe("captain's message");
        expect(message?.ref, words).toBe("typed-under-run-card");
        expect(withoutReaderMarks(message?.snippet ?? ""), words).toContain(EXCERPT);
        expect(holdsReaderData(message?.snippet ?? ""), words).toBe(true);
        // The run card belongs to no task, so its own words are found on none.
        expect(rows.map((row) => row.match?.ref)).not.toContain(runCardId);
      }
    } finally {
      w.db.close();
    }
  });

  it("writes the word index in the record process, never on the main process's connection", async () => {
    // The captain's choice on the review of INF-16648: "Move the index writer
    // off the main thread". total_changes() counts the rows one connection
    // wrote since it opened, so the main connection's count stays still while
    // the index fills and a search catches it up.
    const w = world();
    const mainWrites = () => (w.db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    const reportParts = () =>
      (
        w.db
          .prepare("SELECT COUNT(*) AS n FROM task_search_parts WHERE source = 'report'")
          .get() as { n: number }
      ).n;
    const index = w.tasks.searchIndex;
    if (!index) throw new Error("the record has no word index");
    try {
      for (let at = 0; at < 3; at++) {
        seedTask(w.tasks, { id: `fill-${at}`, title: `Archive step ${at}`, status: "running" });
        w.tasks.turns.recordReport(`fill-${at}`, {
          text: `Step ${at} wrote the archive as quokka files`,
          summary: "Step done",
        });
      }
      // A first start's fill: nothing indexed, every task ahead of the cursor.
      index.empty();
      const before = mainWrites();
      let cancel = () => {};
      await new Promise<void>((resolve, reject) => {
        cancel = scheduleTaskSearchIndex(index, {
          idleMs: 60_000,
          reader: w.reader,
          log: (line) =>
            line.includes("took in every task") ? resolve() : reject(new Error(line)),
        });
      });
      cancel();
      expect(reportParts()).toBe(3);
      expect(mainWrites()).toBe(before);

      seedTask(w.tasks, { id: "later", title: "Tidy the settings page", status: "running" });
      w.tasks.turns.recordReport("later", { text: "Kept the wombat setting", summary: "Done" });
      const queued = mainWrites();
      const rows = rowsOf((await w.tool.run({ text: "wombat" })).text);
      expect(rows.map((row) => row.match?.in)).toEqual(["report"]);
      expect(reportParts()).toBe(4);
      expect(mainWrites()).toBe(queued);
    } finally {
      w.db.close();
    }
  });

  // An index commit in the record's file would make the main process drop every
  // task record it keeps and build them all again at the next read of the live
  // tasks. A few new reports wait for a search rather than start the record
  // process.
  it("keeps the main process's task records through a fill, a report and the search that finds its words", async () => {
    const w = world();
    const index = w.tasks.searchIndex;
    if (!index) throw new Error("the record has no word index");
    seedTask(w.tasks, { id: "quay", title: "Survey the quay", status: "running" });
    seedTask(w.tasks, { id: "bar", title: "Survey the bar", status: "running" });
    let filled = () => {};
    const full = new Promise<void>((resolve) => {
      filled = resolve;
    });
    index.empty();
    const kept = w.tasks.get("quay");
    expect(kept).toBeDefined();
    const looks = vi.spyOn(index, "hasWork");
    const cancel = scheduleTaskSearchIndex(index, {
      idleMs: 20,
      reader: w.reader,
      log: (line) => (line.includes("took in every task") ? filled() : undefined),
    });
    try {
      await full;
      const queued = () =>
        (
          w.db
            .prepare(
              "SELECT COUNT(*) AS n FROM task_search_queue, task_search_fill WHERE seq > taken",
            )
            .get() as { n: number }
        ).n;
      expect(queued()).toBe(0);

      w.tasks.turns.recordReport("bar", { text: "The bar carries a wombat buoy", summary: "Done" });
      const seen = looks.mock.calls.length;
      await vi.waitFor(() => expect(looks.mock.calls.length).toBeGreaterThan(seen + 5), 10_000);
      expect(w.tasks.get("quay")).toBe(kept);
      expect(queued()).toBe(1);

      const rows = rowsOf((await w.tool.run({ text: "wombat" })).text);
      expect(rows.map((row) => row.match?.in)).toEqual(["report"]);
      expect(queued()).toBe(0);
      expect(w.tasks.get("quay")).toBe(kept);
    } finally {
      cancel();
      w.db.close();
    }
  });

  // INF-8383's approved plan, part 2: the window's search reads the same index.
  it("takes in a finished task's queued report before the window's search reads, and never lists a live one", async () => {
    const w = world();
    const index = w.tasks.searchIndex;
    if (!index) throw new Error("the record has no word index");
    const search = (text: string) =>
      w.reader.closed({ text, recentFrom: Number.MAX_SAFE_INTEGER, limit: 50 });
    try {
      for (const id of ["quay", "bar"])
        seedTask(w.tasks, { id, title: `Survey the ${id}`, status: "running" });
      index.catchUpAll();
      for (const id of ["quay", "bar"])
        w.tasks.turns.recordReport(id, {
          text: `The ${id} carries a wombat buoy`,
          summary: "Done",
        });
      w.tasks.close("bar", { status: "done", reason: "finished", actor: "host" });
      const found = await search("wombat");
      expect(found.ids).toEqual(["bar"]);
      expect(found.matches.bar).toMatchObject({ in: "report" });
    } finally {
      w.db.close();
    }
  });

  it("takes in the whole queue the background leaves before a search reads, and steps for a longer one", async () => {
    const w = world();
    const index = w.tasks.searchIndex;
    if (!index) throw new Error("the record has no word index");
    try {
      seedTask(w.tasks, { id: "quay", title: "Survey the quay", status: "running" });
      index.catchUpAll();
      // Together these hold about 100,000 characters, past what one step writes.
      const log = "The survey held at the quay step. ".repeat(60);
      for (let at = 0; at < TASK_SEARCH_WAITING_ROWS; at++)
        w.tasks.turns.recordReport("quay", { text: `${log} sounding${at}x`, summary: "Held" });
      expect(index.hasWork()).toBe(false);
      for (const word of ["sounding0x", `sounding${TASK_SEARCH_WAITING_ROWS - 1}x`]) {
        const rows = rowsOf((await w.tool.run({ text: word })).text);
        expect(
          rows.map((row) => row.match?.in),
          word,
        ).toEqual(["report"]);
      }
      for (let at = 0; at <= TASK_SEARCH_WAITING_ROWS; at++)
        w.tasks.turns.recordReport("quay", { text: `Sounding ${at} again`, summary: "Held" });
      expect(index.hasWork()).toBe(true);
    } finally {
      w.db.close();
    }
  });

  // INF-16648's review: a damaged index file never stops the app. Its record
  // process meets the damage, on its read-only connection in a search and on
  // its writer in a step, and the main process learns of it from the file
  // alone, since a step's failure reaches it as text.
  it.each<{ meets: string; meet: (w: World) => Promise<void> }>([
    {
      meets: "a search",
      meet: async (w) => {
        const rows = rowsOf((await w.tool.run({ text: "quay" })).text);
        expect(rows.map((row) => row.match?.in)).toEqual(["title"]);
      },
    },
    {
      meets: "a background step",
      meet: async (w) => {
        const index = w.tasks.searchIndex;
        if (!index) throw new Error("the record has no word index");
        for (let at = 0; at <= TASK_SEARCH_WAITING_ROWS; at++)
          w.tasks.turns.recordReport("quay", { text: `Buoy${at} held`, summary: "Held" });
        const looks = vi.spyOn(index, "hasWork");
        const lines: string[] = [];
        const cancel = scheduleTaskSearchIndex(index, {
          idleMs: 1,
          reader: w.reader,
          log: (line) => lines.push(line),
        });
        try {
          await vi.waitFor(() => expect(lines).toHaveLength(1), 10_000);
          const seen = looks.mock.calls.length;
          await new Promise((resolve) => setTimeout(resolve, 100));
          expect(looks.mock.calls.length).toBe(seen);
        } finally {
          cancel();
        }
      },
    },
  ])(
    "marks a damaged index file from the record process when $meets meets it, and the next start makes it again",
    async ({ meet }) => {
      const first = world();
      const dir = dirname(first.path);
      seedTask(first.tasks, { id: "quay", title: "Survey the quay", status: "running" });
      first.tasks.turns.recordReport("quay", { text: "The bar carries a wombat", summary: "Done" });
      first.tasks.searchIndex?.catchUpAll();
      first.db.close();
      damageTaskSearchFile(join(dir, TASK_SEARCH_FILE), "the words");

      const w = world(Date.now(), dir);
      try {
        expect(w.tasks.searchIndex?.damaged()).toBe(false);
        await meet(w);
        expect(w.tasks.searchIndex?.damaged()).toBe(true);
      } finally {
        await w.reader.dispose();
        w.db.close();
      }

      const next = world(Date.now(), dir);
      try {
        while (await next.reader.indexStep()) {}
        const rows = rowsOf((await next.tool.run({ text: "wombat" })).text);
        expect(rows.map((row) => row.match?.in)).toEqual(["report"]);
      } finally {
        next.db.close();
      }
    },
  );

  // The plan: "Searches run with today's filters". The marker filter names a
  // task by a bare `id`, which the word index's join of two tables with one
  // each cannot read, and a failed ranking answers title and goal finds alone.
  it("ranks words inside a marker's tasks, naming both the match and the marker", async () => {
    const w = world();
    try {
      for (const id of ["marked", "plain"]) {
        seedTask(w.tasks, { id, title: `Survey the ${id} quay`, status: "running" });
        w.tasks.turns.recordReport(id, { text: "The quay carries a wombat buoy", summary: "Done" });
      }
      w.tasks.replaceMarkers("marked", ["item:2080"], "firstmate");
      const key = w.tasks.get("marked")?.key;
      for (const filter of [{ marker: "item:2080" }, { marker_prefix: "item:" }]) {
        const rows = rowsOf((await w.tool.run({ text: "wombat", ...filter })).text);
        expect(rows).toMatchObject([
          { key, match: { in: "report" }, matching_markers: [{ marker: "item:2080" }] },
        ]);
      }
    } finally {
      w.db.close();
    }
  });
});
