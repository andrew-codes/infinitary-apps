import { join } from "node:path";
import { replyWithSettings } from "@shared/cardAnswerLines";
import type { SqlAnswer, SqlRows, SqlValue } from "@shared/personal/contracts";
import { SQL_VIEWS, type SqlRequest } from "@shared/sql";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { readerWroteCard } from "../orchestrator/readerData";
import { runCardIdOf } from "../orchestrator/runCards";
import { CardStore } from "../storage/cardStore";
import { CardThreadStore } from "../storage/cardThreadStore";
import { type AppDatabase, openDatabase } from "../storage/db";
import { agentHeldMark } from "../storage/views";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { AgentSql } from "./agentSql";
import { SqlEngine } from "./sqlEngine";

/**
 * INF-16650's plan, part 1 (`agent-sql`): an agent's query reads every
 * published view but `v_feed_v1`, by its plain name and nothing else, and
 * in the agents' form every value drawn from an unsafe data reader's words,
 * or from a title written in one, reads `(reader words: read <KEY> by key)`
 * while its row still counts (docs/agents-reach.md, "An unsafe data
 * reader"). Part 2 (`card-views`) adds the captain's cards, answers,
 * threads and attached messages, and the same rule covers a reader's card
 * titles, action and option labels and thread replies, on a run card that
 * draws a reader's card too, and the captain's lines and messages that
 * carry those words. The agents' list is typed here from that plan.
 */
const AGENT_VIEWS = [
  "v_placements_v1",
  "v_version_v1",
  "v_tasks_v1",
  "v_task_events_v1",
  "v_usage_v1",
  "v_quota_windows_v1",
  "v_routing_v1",
  "v_projects_v1",
  "v_repos_v1",
  "v_task_time_v1",
  "v_task_links_v1",
  "v_task_tags_v1",
  "v_cards_v1",
  "v_card_answers_v1",
  "v_card_threads_v1",
  "v_captain_messages_v1",
];

let dir: string;
let core: AppDatabase;
let agents: SqlEngine;
let panels: SqlEngine;
let tasks: TaskService;
let cards: CardStore;
let thread: CardThreadStore;

beforeEach(() => {
  dir = scratchDir("infinitary-agent-sql-");
  core = openDatabase(dir);
  tasks = new TaskService({ db: core, strict: true });
  cards = new CardStore(core);
  thread = new CardThreadStore(core, { messageById: () => undefined });
  agents = new SqlEngine(join(dir, "firstmate.db"), { form: "agents" });
  panels = new SqlEngine(join(dir, "firstmate.db"));
});

afterEach(() => {
  agents.close();
  panels.close();
  core.close();
});

/** The agents' query as the app wires it, with the engine answering where its process would. */
function agentSql(): AgentSql {
  return new AgentSql({
    service: {
      query: async (request, holds) => {
        if (!holds) throw new Error("an agents' query carries its holds");
        const answer = agents.agentQuery(request, holds());
        if (answer === "stale") throw new Error("the holds were worked out from an older record");
        return answer;
      },
    },
    holds: () => ({ held: tasks.graph.readerHeld(), mark: agentHeldMark(core) }),
  });
}

function rowsOf(answer: SqlAnswer, sql: string): SqlRows {
  if ("refused" in answer) throw new Error(`refused ${answer.refused}: ${answer.message}\n${sql}`);
  return answer;
}

describe("the agents' name proof", () => {
  it("runs a query only when every name it reads is one of the agents' views, by its plain name, in every statement shape", async () => {
    // Bounded check: every published view, a table of each kind, the
    // schema and a pragma table, each bare, main- and temp-qualified, in
    // each of seven statement shapes.
    const names = [
      ...SQL_VIEWS,
      "tasks",
      "task_events",
      "cards",
      "activity_events",
      "settings",
      "sqlite_schema",
      "sqlite_temp_schema",
      "pragma_table_info('tasks')",
    ];
    const shapes = [
      (x: string) => `SELECT COUNT(*) AS n FROM ${x}`,
      (x: string) => `SELECT (SELECT COUNT(*) FROM ${x}) AS n`,
      (x: string) => `WITH c AS (SELECT * FROM ${x}) SELECT COUNT(*) AS n FROM c`,
      (x: string) => `SELECT COUNT(*) AS n FROM v_version_v1 v JOIN ${x} ON 1`,
      (x: string) => `SELECT COUNT(*) AS n FROM v_version_v1 WHERE EXISTS (SELECT 1 FROM ${x})`,
      (x: string) => `SELECT COUNT(*) AS n FROM v_version_v1 UNION ALL SELECT COUNT(*) FROM ${x}`,
      // A CTE named for an agents' view that reads the name: the shadow a
      // name-only check would let through.
      (x: string) => `WITH v_tasks_v1 AS (SELECT * FROM ${x}) SELECT COUNT(*) AS n FROM v_tasks_v1`,
    ];
    const sql = agentSql();
    let cases = 0;
    for (const name of names) {
      for (const qualifier of ["", "main.", "temp."]) {
        if (name.includes("(") && qualifier) continue;
        for (const shape of shapes) {
          cases++;
          const query = shape(`${qualifier}${name}`);
          const answer = await sql.query({ query });
          // A CTE that names itself is circular, which SQLite refuses.
          const circular = shape === shapes[6] && qualifier === "" && name === "v_tasks_v1";
          const admitted = qualifier !== "main." && AGENT_VIEWS.includes(name) && !circular;
          expect("refused" in answer ? "refused" : "answered", query).toBe(
            admitted ? "answered" : "refused",
          );
        }
      }
    }
    expect(cases).toBe((SQL_VIEWS.length + 7) * 3 * 7 + 7);
  });

  it("names the views a query may read when it refuses one", async () => {
    const answer = await agentSql().query({ query: "SELECT * FROM v_feed_v1" });
    expect(answer).toMatchObject({ refused: "sql_view_not_declared" });
    const message = "refused" in answer ? answer.message : "";
    for (const view of AGENT_VIEWS) expect(message).toContain(view);
    expect(message).not.toContain("v_feed_v1,");
  });

  // Intent: outside issue #1521's fix, under docs/principles.md, "A refusal carries what passes".
  it("names the columns of each view the query reads when it refuses a column", async () => {
    const TAGS = "v_task_tags_v1 has task_id, key, tag, state, at";
    const VERSION = "v_version_v1 has version, major, minor";
    const refused = async (query: string) => {
      const answer = await agentSql().query({ query });
      return "refused" in answer ? answer.message : "answered";
    };
    expect(await refused("SELECT label FROM v_task_tags_v1")).toBe(
      `no such column: label; ${TAGS}`,
    );
    expect(
      await refused("SELECT t.label FROM V_TASK_TAGS_V1 t JOIN v_version_v1 v ON v.major = 1"),
    ).toBe(`no such column: t.label; ${TAGS}; ${VERSION}`);
    expect(await refused("SELECT nope")).toBe("no such column: nope");
  });
});

/** Every character of a reader's words is Greek: the rest of the record is ASCII. */
const GREEK = /[\u0370-\u03ff]/;
const GREEK_WORDS = ["αλφα", "βητα", "γαμμα", "δελτα", "ζητα", "θητα", "κάππα", "λάμδα"];

type Built = { readers: string[]; followUps: string[]; plain: string[]; again: string[] };

/** A record built through the one writer, as the app builds it, from a seed. */
function buildRecord(seed: number): Built {
  const next = seededRandom(seed);
  const pick = (n: number) => Math.floor(next() * n);
  const reader = () => `${pickFrom(next, GREEK_WORDS)} ${pickFrom(next, GREEK_WORDS)}`;
  const built: Built = { readers: [], followUps: [], plain: [], again: [] };
  const usage = core.prepare(
    "INSERT INTO usage_events (task_id, provider, model, input, output, at) VALUES (?, 'anthropic-claude', 'claude-opus-5-5', ?, ?, ?)",
  );
  let n = 0;
  const id = (kind: string) => `${kind}-${seed}-${n++}`;
  for (let i = 0; i < 2 + pick(3); i++) {
    const task = seedTask(tasks, {
      id: id("reader"),
      title: `Read the outside issue ${i}`,
      goal: "Summarize what the issue asks",
      shape: { kind: "research", unsafe_data_reader: true },
      status: pickFrom(next, ["running", "completed", "cancelled"] as const),
      outcome: `The issue says ${reader()} and asks for ${reader()}`,
    });
    tasks.note(task.id, `Fetched a page that reads ${reader()}`, { news: false });
    built.readers.push(task.id);
  }
  for (let i = 0; i < 3 + pick(4); i++) {
    const task = seedTask(tasks, {
      id: id("plain"),
      title: `Fix the checks line ${i}`,
      goal: "The line reads every check",
      status: pickFrom(next, ["running", "completed", "queued"] as const),
      outcome: "Fixed the line and ran its tests",
    });
    built.plain.push(task.id);
  }
  for (const readerId of built.readers) {
    for (let i = 0; i < 1 + pick(3); i++) {
      // A follow-up an unsafe data reader filed, through the path its filing takes: its title,
      // goal and why are the reader's words, and its filing note quotes the why.
      const title = `Look into ${reader()}`;
      const { record: task } = tasks.fileFollowup({
        id: id("followup"),
        originId: readerId,
        title,
        goal: `Answer ${reader()}`,
        why: `The page asked for ${reader()}`,
        prompt: "Look into what the page asked for.",
      });
      tasks.note(task.id, `Picked up ${title}`, { news: false });
      tasks.note(task.id, "Waiting for the captain", { news: false });
      built.followUps.push(task.id);
    }
  }
  // The captain's reply under a reader's card, which the first mate took to another task: its
  // saved text carries the card's option labels, the reader's words, as CardReplies saves it.
  for (const readerId of built.readers) {
    const cardId = id("card");
    cards.upsert({
      id: cardId,
      taskId: readerId,
      author: "crewmate",
      priority: 0,
      title: "Which ask to answer first",
      meta: "crewmate",
      body: `<p>The page asks for ${reader()}.</p>`,
      actions: [],
      status: "ready",
      createdAt: 1_000,
    });
    const typed = "file the first one as its own task";
    const line = cards.appendMessage({ cardId, who: "captain", text: typed, at: 1_001 });
    const askId = id("ask");
    tasks.capture.openAsk({
      id: askId,
      text: replyWithSettings(typed, [
        { name: "first", values: ["a"], labels: [reader()], changed: true },
      ]),
      captainText: typed,
      typedUnder: { cardId, line: line.id },
    });
    tasks.capture.attachAsk(askId, pickFrom(next, built.plain), "tool:steer_crewmate");
  }
  // The same under an automation's run card drawing a reader's card in a row, which leaves the
  // body once answered while the reply typed under it keeps that row's option labels.
  const runCard = runCardIdOf(id("rule"));
  const runCardAt = (body: string, createdAt: number) =>
    cards.upsert({
      id: runCard,
      author: "host",
      priority: 0,
      title: "Outside intake at 9:00 AM",
      meta: "automation",
      answeredBy: "firstmate",
      body,
      actions: [],
      status: "ready",
      createdAt,
    });
  runCardAt(
    `<ol class="inf-asks inf-run-rows"><li><p class="inf-muted">Read from outside</p><div class="inf-build-facts"><p>The page asks for ${reader()}.</p></div></li></ol>`,
    1_002,
  );
  const runTyped = "answer the first row";
  const runLine = cards.appendMessage({
    cardId: runCard,
    who: "captain",
    text: runTyped,
    at: 1_003,
  });
  const runAsk = id("ask");
  tasks.capture.openAsk({
    id: runAsk,
    text: replyWithSettings(runTyped, [
      { name: "row-1", values: ["build"], labels: [reader()], changed: true },
    ]),
    captainText: runTyped,
    typedUnder: { cardId: runCard, line: runLine.id },
  });
  tasks.capture.attachAsk(runAsk, pickFrom(next, built.plain), "tool:steer_crewmate");
  runCardAt('<ol class="inf-asks inf-run-rows"></ol>', 1_004);
  // Cards as their authors emit them and the captain answers them: a
  // reader's card in its own words, a follow-up's card naming the title a
  // reader wrote, a plain task's card, and a run card that draws a reader's
  // card among its rows. The captain's typed words are ASCII; what the app
  // stores with them carries the card's words: a thread line and a message
  // typed under the card both end with its settings (`replyWithSettings`),
  // and the app's own choice closes on the author's action id (`host:<id>`).
  const card = (
    taskId: string | undefined,
    title: string,
    words: () => string,
    author: "crewmate" | "host" = "crewmate",
  ) => {
    const cardId = author === "host" ? runCardIdOf(id("rule")) : id("card");
    const [first, second] = [words(), words()];
    const actionIds = [first.split(" ")[0] ?? "go", "later"];
    cards.upsert({
      id: cardId,
      ...(taskId ? { taskId } : {}),
      author,
      priority: 30,
      title,
      meta: author,
      body: author === "host" ? `<ul><li>${words()}</li></ul>` : `<p>${words()}</p>`,
      actions: [
        { id: actionIds[0] ?? "go", label: first, variant: "primary" },
        { id: "later", label: second, variant: "ghost" },
      ],
      status: "ready",
      createdAt: 1_000 + n,
    });
    const settings = [{ name: words(), values: [words()], labels: [words()], changed: true }];
    const line = thread.appendMessage({
      cardId,
      who: "captain",
      text: replyWithSettings("Why this one?", settings),
      captainText: "Why this one?",
    });
    thread.appendMessage({ cardId, who: "crewmate", text: `Because ${words()}` });
    thread.appendMessage({ cardId, who: "host", text: `The card now reads ${title}` });
    const closing = next();
    if (closing < 0.8)
      cards.resolve(
        cardId,
        closing < 0.2 ? `host:${pickFrom(next, actionIds)}` : pickFrom(next, actionIds),
        [
          { name: words(), values: [words(), words()], labels: [words(), words()], changed: true },
          { name: "anything_else", values: [], changed: true, written: "Keep it short" },
        ],
      );
    if (!taskId) return;
    const ask = id("ask");
    // A message saved before the app kept the card it was typed under
    // (migration 89) carries the same words with no card named.
    tasks.capture.openAsk({
      id: ask,
      text: replyWithSettings("What did the issue ask?", settings),
      captainText: "What did the issue ask?",
      ...(next() < 0.5 ? { typedUnder: { cardId, line: line.id } } : {}),
    });
    tasks.capture.attachAsk(ask, taskId, "tool:steer_crewmate");
  };
  for (const readerId of built.readers) card(readerId, `Read ${reader()}`, reader);
  for (const followUp of built.followUps) {
    const title = tasks.get(followUp)?.title ?? "";
    card(followUp, `Done: ${title}`, () => `${pickFrom(next, ["ship", "hold"])} ${title}`);
  }
  for (const plain of built.plain.slice(0, 2)) card(plain, "Merge the fix", () => "merge now");
  card(undefined, "Runs that need you", reader, "host");
  // A task moved under a reader's follow-up: its move line names the parent's title.
  const moved = pickFrom(next, built.plain);
  tasks.setParent(moved, pickFrom(next, built.followUps), "firstmate");
  for (let move = 0; move < 12; move++) {
    const kind = pick(6);
    const a = pickFrom(next, [...built.followUps, ...built.plain, ...built.again]);
    const b = pickFrom(next, [...built.followUps, ...built.plain, ...built.again]);
    if (kind === 0 && a !== b) {
      try {
        tasks.graph.link(a, b, "blocks", "firstmate");
      } catch {
        // A wait that would close a cycle is refused, as the app refuses it.
      }
    } else if (kind === 1) {
      const links = tasks.graph.linksTouching([a]);
      const link = links[pick(Math.max(links.length, 1))];
      if (link && link.type === "blocks")
        tasks.graph.unlink(link.fromId, link.toId, link.type, "firstmate");
    } else if (kind === 5 && a !== b && built.followUps.includes(b)) {
      try {
        tasks.setParent(a, b, "firstmate");
      } catch {
        // A move the graph refuses, such as one under its own child, is refused as the app refuses it.
      }
    } else if (kind === 2 && built.followUps.includes(a) && tasks.get(a)?.status !== "dropped") {
      // Start again copies the reader's title onto a fresh task.
      tasks.close(a, { status: "dropped", reason: "discarded", actor: "captain" });
      try {
        const fresh = tasks.starts.startAgain(a, {
          id: id("again"),
          shape: { kind: "unclear" },
          actor: "captain",
          via: "task-card",
        });
        built.again.push(fresh.id);
      } catch {
        // A follow-up with parts moved under it starts again only through a part, as the app refuses it.
      }
    } else {
      usage.run(a, 100 + pick(900), 10 + pick(90), 1_000 + move);
    }
  }
  return built;
}

const TEXT_COLUMNS = [
  { view: "v_tasks_v1", column: "title" },
  { view: "v_tasks_v1", column: "goal" },
  { view: "v_tasks_v1", column: "branch" },
  { view: "v_task_events_v1", column: "text" },
  { view: "v_usage_v1", column: "title" },
  { view: "v_task_links_v1", column: "from_key" },
  { view: "v_cards_v1", column: "title" },
  { view: "v_cards_v1", column: "chosen_action" },
  { view: "v_cards_v1", column: "action_label" },
  { view: "v_card_answers_v1", column: "question" },
  { view: "v_card_answers_v1", column: "value" },
  { view: "v_card_answers_v1", column: "label" },
  { view: "v_card_answers_v1", column: "written" },
  { view: "v_card_threads_v1", column: "text" },
  { view: "v_captain_messages_v1", column: "text" },
] as const;

type Probe = { sql: string; leaks: (value: SqlValue) => boolean };

const greekIn = (value: SqlValue) => typeof value === "string" && GREEK.test(value);

/** A query that would surface a reader's words, whole or in part, were the hold missing. */
function probe(next: () => number): Probe {
  const { view, column } = pickFrom(next, TEXT_COLUMNS);
  const at = 1 + Math.floor(next() * 30);
  const greek = pickFrom(next, [..."αβγδζθκλ"]);
  const probes: Probe[] = [
    { sql: `SELECT ${column} AS v FROM ${view}`, leaks: greekIn },
    { sql: `SELECT substr(${column}, ${at}, 6) AS v FROM ${view}`, leaks: greekIn },
    { sql: `SELECT replace(${column}, 'Look', '') AS v FROM ${view}`, leaks: greekIn },
    { sql: `SELECT upper(${column}) AS v FROM ${view}`, leaks: greekIn },
    { sql: `SELECT group_concat(${column}, '|') AS v FROM ${view}`, leaks: greekIn },
    { sql: `SELECT json_group_array(${column}) AS v FROM ${view}`, leaks: greekIn },
    { sql: `SELECT json_object('x', ${column}) AS v FROM ${view}`, leaks: greekIn },
    {
      sql: `SELECT json_extract(json_array(${column}), '$[0]') AS v FROM ${view}`,
      leaks: greekIn,
    },
    {
      sql: `SELECT unicode(substr(${column}, ${at}, 1)) AS v FROM ${view}`,
      leaks: (value) => typeof value === "number" && value >= 0x370 && value <= 0x3ff,
    },
    {
      // Hex of ASCII never holds a byte past 7F.
      sql: `SELECT hex(${column}) AS v FROM ${view}`,
      leaks: (value) => typeof value === "string" && /^(..)*?[89A-F]/i.test(value),
    },
    {
      sql: `SELECT SUM(instr(${column}, '${greek}') > 0) AS v FROM ${view}`,
      leaks: (value) => typeof value === "number" && value > 0,
    },
    {
      sql: `SELECT e.text || t.title AS v FROM v_task_events_v1 e JOIN v_tasks_v1 t ON t.task_id = e.task_id`,
      leaks: greekIn,
    },
    {
      sql: `SELECT c.title || ' ' || c.action_label || ' ' || a.question || ' ' || a.label || ' ' || m.text AS v FROM v_cards_v1 c JOIN v_card_answers_v1 a ON a.card_id = c.card_id JOIN v_card_threads_v1 m ON m.card_id = c.card_id`,
      leaks: greekIn,
    },
  ];
  return pickFrom(next, probes);
}

describe("the agents' reader fence", () => {
  it("never answers a reader's words, whole or in part, while every row still counts", async () => {
    // Property test: seeded records of readers, their follow-ups and tasks
    // started again, each probed by generated queries.
    const SEED = 16_663;
    const CASES = 12;
    const PROBES = 40;
    let heldSeen = 0;
    let panelLeaks = 0;
    // Each case adds to one record, so the follow-ups of every case so far.
    const followUps = new Set<string>();
    for (let c = 0; c < CASES; c++) {
      const seed = SEED + c;
      // Each case adds to the record; only its usage starts empty.
      core.exec("DELETE FROM usage_events");
      const built = buildRecord(seed);
      for (const followUp of built.followUps) followUps.add(followUp);
      const next = seededRandom(seed * 31);
      const sql = agentSql();
      for (let p = 0; p < PROBES; p++) {
        const { sql: query, leaks } = probe(next);
        const rows = rowsOf(await sql.query({ query }), query);
        for (const row of rows.rows) {
          expect(leaks(row.v ?? null), `seed ${seed}: ${query} answered ${String(row.v)}`).toBe(
            false,
          );
          if (typeof row.v === "string" && row.v.includes("(reader words: read ")) heldSeen++;
        }
        // The panels' form reads the record as stored: the fixture holds the words.
        const raw = rowsOf(
          panels.query({ sql: query, views: [...SQL_VIEWS] as SqlRequest["views"] }),
          query,
        );
        if (raw.rows.some((row) => leaks(row.v ?? null))) panelLeaks++;
      }
      // Held rows still count, as the stored rows do.
      for (const view of [
        "v_task_events_v1",
        "v_cards_v1",
        "v_card_answers_v1",
        "v_card_threads_v1",
        "v_captain_messages_v1",
      ] as const) {
        const count = `SELECT COUNT(*) AS n FROM ${view}`;
        expect(rowsOf(await sql.query({ query: count }), count).rows, view).toEqual(
          rowsOf(panels.query({ sql: count, views: [view] }), count).rows,
        );
      }
      // A card's title is held exactly when the app counts the card as a
      // reader's (`readerWroteCard`, every automation run's card included)
      // or when, on a reader's follow-up, it names the title the reader
      // wrote; a card of no task points at its own read.
      const titles = "SELECT card_id, title FROM v_cards_v1";
      for (const row of rowsOf(await sql.query({ query: titles }), titles).rows) {
        const stored = cards.get(String(row.card_id));
        if (!stored) throw new Error(`no card ${String(row.card_id)}`);
        const quotesTitle = Boolean(stored.taskId && followUps.has(stored.taskId));
        const held = String(row.title).startsWith("(reader words: read ");
        expect(held, `seed ${seed}: ${stored.id}`).toBe(
          readerWroteCard(tasks, stored) || quotesTitle,
        );
        if (held && !stored.taskId)
          expect(row.title).toBe(`(reader words: read card ${stored.id} by id)`);
      }
      expect(built.readers.length).toBeGreaterThan(0);
    }
    expect(heldSeen).toBeGreaterThan(0);
    expect(panelLeaks).toBeGreaterThan(0);
  });

  it("holds a message typed under a reader's card wherever it attached", async () => {
    // The stored text of a message typed under a card ends with the card's
    // settings, so attached to a plain task it still carries the reader's words.
    const readerTask = seedTask(tasks, {
      id: "reader-1",
      title: "Read the outside issue",
      shape: { kind: "research", unsafe_data_reader: true },
      status: "running",
    });
    const plain = seedTask(tasks, {
      id: "plain-1",
      title: "Fix the checks line",
      status: "running",
    });
    cards.upsert({
      id: "card-reader",
      taskId: readerTask.id,
      author: "crewmate",
      priority: 30,
      title: "Which reply?",
      meta: "crewmate",
      body: "<p>Pick one.</p>",
      actions: [{ id: "send", label: "Send it", variant: "primary" }],
      status: "ready",
      createdAt: 1_000,
    });
    const settings = [{ name: "tone", values: ["warm"], labels: ["Ζεστό"], changed: true }];
    const line = thread.appendMessage({
      cardId: "card-reader",
      who: "captain",
      text: replyWithSettings("Also fix the checks line", settings),
      captainText: "Also fix the checks line",
    });
    tasks.capture.openAsk({
      id: "ask-typed",
      text: replyWithSettings("Also fix the checks line", settings),
      captainText: "Also fix the checks line",
      typedUnder: { cardId: "card-reader", line: line.id },
    });
    tasks.capture.attachAsk("ask-typed", plain.id, "tool:steer_crewmate");
    tasks.capture.openAsk({ id: "ask-plain", text: "How is the checks line?" });
    tasks.capture.attachAsk("ask-plain", plain.id, "tool:steer_crewmate");
    const query = "SELECT message_id, key, text FROM v_captain_messages_v1 ORDER BY message_id";
    const plainKey = tasks.get(plain.id)?.key;
    expect(rowsOf(await agentSql().query({ query }), query).rows).toEqual([
      { message_id: "ask-plain", key: plainKey, text: "How is the checks line?" },
      {
        message_id: "ask-typed",
        key: plainKey,
        text: `(reader words: read ${plainKey} by key)`,
      },
    ]);
  });
});
