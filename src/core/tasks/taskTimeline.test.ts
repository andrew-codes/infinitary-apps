import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { cardWordsMark, englishOf, said } from "@shared/i18n/said";
import { wordedActivity } from "@shared/i18n/wordedActivity";
import type { TaskDetail } from "@shared/tasks";
import { TIMELINE_CONTENT_KINDS, type TimelineEntry, timelineEntrySchema } from "@shared/timeline";
import { TIMELINE_BRIEF_REVISED, timelineConversationSaid } from "@shared/timelineWords";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { CardService } from "../orchestrator/cardService";
import { taskCardRowsWithHolds } from "../storage/cardHolds";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { timelineEventIdentity } from "../storage/taskEventStore";
import { CrewActions } from "./crewActions";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";
import { EVENT_CONTENT, OBSERVATION_CONTENT, TaskTimeline } from "./taskTimeline";

// INF-1296 piece 1 (plan B, "Approve and build"): one versioned entry
// schema and one read-only reader over a task's events, card evidence and
// threads, and its crewmate's actions - explicit aliases only, a stable
// order and paging, and exact expansion - so moving the records later
// leaves what an existing user's task shows unchanged.

// Counts each card body the reader turns into words (INF-3909); the words are the real ones.
const bodiesRead = vi.hoisted(() => ({ count: 0 }));
vi.mock("@shared/cardWords", async (actual) => {
  const real = await actual<typeof import("@shared/cardWords")>();
  return {
    ...real,
    cardWords: (body: string) => {
      bodiesRead.count += 1;
      return real.cardWords(body);
    },
  };
});

const T0 = Date.parse("2026-10-20T16:00:00.000Z");
const WORKTREE = "/work/rerun-practice";
const SESSION = "2026-10-20T16-00-00-000Z_pi-rerun.jsonl";

const decision = {
  id: "which-fix",
  title: "Which fix should I keep?",
  body: "<p>Two fixes pass the practice release.</p>",
  actions: [
    { id: "flush", label: "Await the queue flush", default: true },
    { id: "retry", label: "Keep the retry" },
  ],
};

function setup(clock: "ticks" | "still" = "ticks") {
  const db = openInMemoryDatabase();
  let at = T0;
  const now = () => {
    if (clock === "ticks") at += 1_000;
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
  const root = scratchDir("infinitary-task-timeline-");
  const sessionsOf = (taskId: string) => join(root, taskId, "sessions");
  const actions = new CrewActions({
    recordDirOf: sessionsOf,
    appTools: new Set(["report", "note_progress", "emit_card"]),
  });
  const timeline = new TaskTimeline({
    tasks,
    cards: cardStore,
    actions: (record) => actions.sourced(record),
  });
  const session = (taskId: string, lines: Record<string, unknown>[]) => {
    mkdirSync(sessionsOf(taskId), { recursive: true });
    writeFileSync(
      join(sessionsOf(taskId), SESSION),
      `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    );
  };
  return { db, tasks, cardStore, cards, timeline, session, clock: () => at };
}

/** A Pi session line for one call; `seconds` undefined writes a line that names no time. */
function piCall(seconds: number | undefined, name: string, args: Record<string, unknown>) {
  return {
    type: "message",
    ...(seconds === undefined ? {} : { timestamp: new Date(T0 + seconds * 1000).toISOString() }),
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id: `c${seconds ?? "x"}`, name, arguments: args }],
    },
  };
}

/** A task's history as the app writes it, through its own writers. */
function history(world: ReturnType<typeof setup>) {
  const { tasks, cards } = world;
  seedTask(tasks, {
    id: "rerun",
    title: "Rerun the practice release's Mac check",
    intent: { goal: "The practice release passes.", userWords: "rerun the practice release" },
    worktreeDir: WORKTREE,
    status: "idle",
  });
  tasks.recordBrief("rerun", ["Goal: The practice release passes."]);
  tasks.noteProgress("rerun", "The rerun failed on a different journey; reading its log.");
  const id = cards.emitCrewmateCard("rerun", decision, "Rerun", "GPT-6 Sol");
  cards.addMessage(id, "captain", "does the flush cover windows too?");
  cards.addMessage(id, "crewmate", "Yes: the flush runs on every platform.");
  cards.resolve(cards.get(id) as Card, "flush", "flush");
  tasks.turns.recordReport("rerun", {
    text: "The Mac check passes with the queue flush. I kept it and removed the retry.",
    summary: "The Mac check passes with the queue flush.",
    declared: { result: { kept: "flush", runs: 10 } },
  });
  return id;
}

const RANK = ["task-event", "card-observation", "card-message", "session-action"];

describe("the unified task timeline (INF-1296 piece 1)", () => {
  it("maps every event and card observation kind to a content kind the schema knows", () => {
    for (const kind of [...Object.values(EVENT_CONTENT), ...Object.values(OBSERVATION_CONTENT)])
      expect(TIMELINE_CONTENT_KINDS).toContain(kind);
  });

  it("reads every retained entry once, in time order, folding only what an owner named as the same occurrence", () => {
    const world = setup();
    const cardId = history(world);
    world.session("rerun", [
      { type: "session", version: 3, id: "pi-rerun", cwd: WORKTREE },
      piCall(undefined, "read", { path: `${WORKTREE}/release.yml` }),
      piCall(4, "bash", { command: "gh run view 3757 --log-failed" }),
    ]);
    const entries = world.timeline.entries("rerun");
    for (const entry of entries) expect(timelineEntrySchema.parse(entry)).toEqual(entry);

    // Every task event is an entry, but the choice its card evidence holds.
    const events = world.tasks.timeline("rerun");
    const resolved = events.find((event) => event.kind === "card_resolved");
    const choice = world.cardStore
      .observations(cardId)
      .find((observation) => observation.kind === "action");
    const ids = entries.map((entry) => entry.id);
    for (const event of events) {
      if (event === resolved) continue;
      expect(ids).toContain(timelineEventIdentity(event));
    }
    expect(ids).not.toContain(timelineEventIdentity(resolved!));
    const receipt = entries.find((entry) => entry.id === `card-observation:${choice?.id}`);
    expect(receipt).toMatchObject({
      content: { kind: "card-choice" },
      actor: { kind: "captain" },
      summary: '"Which fix should I keep?": Await the queue flush',
      aliases: [timelineEventIdentity(resolved!), `task-event:${resolved?.id}`],
    });

    // Each thread line is one entry, its card evidence reference folded in,
    // under the offer it was written beside.
    const offer = world.cardStore.observations(cardId).find((o) => o.kind === "offer");
    const lines = entries.filter((entry) => entry.content.kind === "card-message");
    expect(lines.map((entry) => [entry.actor?.kind, entry.summary])).toEqual([
      ["captain", "does the flush cover windows too?"],
      ["crewmate", "Yes: the flush runs on every platform."],
    ]);
    for (const line of lines) {
      expect(line.aliases).toHaveLength(1);
      expect(line.links).toEqual([{ rel: "reply", to: `card-observation:${offer?.id}` }]);
    }

    // The report reads as its headline; bookkeeping and evidence stay, quiet.
    expect(entries.find((entry) => entry.content.kind === "report")).toMatchObject({
      summary: "The Mac check passes with the queue flush.",
      quiet: false,
    });
    expect(entries.find((entry) => entry.content.kind === "brief")?.quiet).toBe(true);

    // The action whose line names no time stays undated, ahead of the dated ones.
    const actions = entries.filter((entry) => entry.content.kind === "session-action");
    expect(actions.map((entry) => [entry.at, entry.summary])).toEqual([
      [null, "Read release.yml"],
      [T0 + 4_000, "Ran gh run view 3757 --log-failed"],
    ]);
    expect(entries[0]?.id).toBe(actions[0]?.id);
    const dated = entries.slice(1).map((entry) => entry.at as number);
    expect(dated).toEqual([...dated].sort((a, b) => a - b));
  });

  it("keeps a choice an older release recorded without naming its evidence visible from both owners", () => {
    const world = setup();
    const cardId = history(world);
    // What a release before INF-1296 piece 1 wrote: no alias on the event.
    world.db
      .prepare(
        "UPDATE task_events SET data_json = json_remove(data_json, '$.observation') WHERE kind = 'card_resolved'",
      )
      .run();
    const entries = world.timeline.entries("rerun");
    const resolved = world.tasks.timeline("rerun").find((event) => event.kind === "card_resolved");
    const choice = world.cardStore.observations(cardId).find((o) => o.kind === "action");
    expect(entries.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([timelineEventIdentity(resolved!), `card-observation:${choice?.id}`]),
    );
    expect(
      entries.every((entry) => entry.aliases.every((alias) => !alias.startsWith("task-"))),
    ).toBe(true);
  });

  it("pages from the cut its first page took, so work arriving between pages neither shifts nor repeats one", () => {
    const world = setup();
    const cardId = history(world);
    const whole = world.timeline.entries("rerun");
    const first = world.timeline.read("rerun", { limit: 4 });
    expect(first.entries).toEqual(whole.slice(0, 4));
    world.tasks.noteProgress("rerun", "Watching the next scheduled run.");
    world.cards.addMessage(cardId, "captain", "thanks");
    const read = [...first.entries];
    let cursor = first.cursor;
    while (cursor) {
      const page = world.timeline.read("rerun", { limit: 4, cursor });
      read.push(...page.entries);
      cursor = page.cursor;
    }
    expect(read).toEqual(whole);
    expect(world.timeline.entries("rerun").length).toBe(whole.length + 2);
    expect(() => world.timeline.read("rerun", { cursor: "not-a-cursor" })).toThrow(
      "That timeline cursor is not one this reader gave.",
    );
  });

  it("opens an entry's exact record, never a later revision, says so when its owner no longer holds it, and changes nothing", () => {
    const world = setup();
    const cardId = history(world);
    const offerEntry = world.timeline
      .entries("rerun")
      .find((entry) => entry.content.kind === "card-offer");
    // The crewmate revises the card afterwards, as a note since the captain
    // chose on it (INF-1389 friction 1); the offer it showed is unchanged.
    const revised = world.cards.emitCrewmateCard(
      "rerun",
      { ...decision, actions: [], body: "<p>Revised after the windows run.</p>" },
      "Rerun",
    );
    expect(revised).toBe(cardId);
    const counts = () =>
      ["task_events", "card_observations", "card_messages", "tasks"].map(
        (table) =>
          (world.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n,
      );
    const before = counts();
    const opened = world.timeline.expand("rerun", offerEntry?.id ?? "");
    expect(opened).toMatchObject({
      status: "available",
      record: {
        source: "card-observation",
        observation: { kind: "offer", payload: { body: decision.body } },
      },
    });

    const report = world.timeline.entries("rerun").find((entry) => entry.content.kind === "report");
    expect(world.timeline.expand("rerun", report?.id ?? "")).toMatchObject({
      status: "available",
      record: {
        report: {
          version: 1,
          summary: "The Mac check passes with the queue flush.",
          result: { kept: "flush", runs: 10 },
        },
      },
    });
    const brief = world.timeline.entries("rerun").find((entry) => entry.content.kind === "brief");
    expect(world.timeline.expand("rerun", brief?.id ?? "")).toMatchObject({
      record: { brief: "Goal: The practice release passes." },
    });
    expect(counts()).toEqual(before);

    // Another task's entry is not this one's, and an erased card's evidence is gone.
    seedTask(world.tasks, { id: "other", title: "Another task", status: "idle" });
    expect(world.timeline.expand("other", report?.id ?? "")).toEqual({
      id: report?.id,
      status: "unavailable",
      reason: "unknown",
    });
    world.cardStore.deleteForTask("rerun");
    expect(world.timeline.expand("rerun", offerEntry?.id ?? "")).toEqual({
      id: offerEntry?.id,
      status: "unavailable",
      reason: "gone",
    });
    expect(world.timeline.expand("rerun", "made-up:1").status).toBe("unavailable");
  });

  it("orders entries that share a time by source, then each source's own order, never by their words", () => {
    const world = setup("still");
    history(world);
    const entries = world.timeline.entries("rerun");
    // The card store stamps thread lines with its own clock; the rest share one time.
    const still = entries.filter((entry) => entry.at === T0);
    expect(still.length).toBeGreaterThan(entries.length / 2);
    const sources = still.map((entry) => entry.content.ref.source);
    expect(new Set(sources)).toEqual(new Set(["task-event", "card-observation"]));
    expect(sources).toEqual([...sources].sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b)));
    const events = entries.filter((entry) => entry.content.ref.source === "task-event");
    const eventIds = events.map((entry) => Number(entry.id.split(":")[1]));
    expect(eventIds).toEqual([...eventIds].sort((a, b) => a - b));
    expect(
      entries.filter((entry) => entry.content.kind === "card-message").map((e) => e.summary),
    ).toEqual(["does the flush cover windows too?", "Yes: the flush runs on every platform."]);
    expect(world.timeline.entries("rerun")).toEqual(entries);
  });

  it("reads each card's words from its body once, however often the record is opened (INF-3909)", () => {
    const world = setup();
    history(world);
    const words = (reading: { text?: string | null }) => reading.text;
    const offers = () =>
      world.timeline
        .history("rerun")
        .filter((reading) => reading.entry.content.kind === "card-offer");
    const before = bodiesRead.count;
    const first = offers();
    expect(first).toHaveLength(1);
    expect(first[0]?.text).toContain(
      "Which fix should I keep?\n\nTwo fixes pass the practice release.",
    );
    expect(bodiesRead.count - before).toBe(1);
    // The window reads the record again on every push while it is open.
    expect(offers().map(words)).toEqual(first.map(words));
    expect(offers().map(words)).toEqual(first.map(words));
    expect(bodiesRead.count - before).toBe(1);
    // A new card is read once; the earlier one is not read again.
    world.cards.emitCrewmateCard(
      "rerun",
      { ...decision, id: "which-check", title: "Which check next?", body: "<p>Linux next.</p>" },
      "Rerun",
    );
    const after = offers();
    expect(after.slice(0, 1).map(words)).toEqual(first.map(words));
    expect(after[1]?.text).toContain("Which check next?\n\nLinux next.");
    expect(bodiesRead.count - before).toBe(2);
    // The new card's stack broadcast waits on a timer; stop it before the record closes.
    world.cards.dispose();
    world.db.close();
  });

  it("reads another task's event that concerns this one, linked by how that task stands to it", () => {
    const world = setup();
    history(world);
    seedTask(world.tasks, { id: "followup", title: "Flaky meter test", status: "queued" });
    world.tasks.graph.link("followup", "rerun", "discovered-from", "crewmate");
    world.tasks.close("followup", { status: "dropped", reason: "cancelled", actor: "captain" });
    const concerned = world.timeline
      .entries("rerun")
      .filter((entry) => entry.links.some((link) => link.rel === "concern"));
    expect(concerned.length).toBeGreaterThan(0);
    for (const entry of concerned) {
      expect(entry.content.ref).toMatchObject({ source: "task-event", taskId: "followup" });
      expect(world.timeline.expand("rerun", entry.id).status).toBe("available");
    }
  });
});

it("keeps exact raw brief, conversation and script contents beneath the captain-approved plain reading", () => {
  const world = setup();
  seedTask(world.tasks, {
    id: "plain",
    title: "Check the practice release",
    status: "idle",
    intent: { goal: "The practice release passes.", userWords: "check the practice release" },
  });
  world.tasks.updateFields("plain", { goal: "The Mac and Linux checks pass." }, "captain");
  const revision = world.timeline
    .sources("plain")
    .find((source) => source.record?.source === "task-event" && source.record.specification);
  expect(revision?.record?.source).toBe("task-event");
  const brief = world.timeline
    .history("plain")
    .find((reading) => reading.entry.id === revision?.entry.id);
  expect(brief?.text).toBe(TIMELINE_BRIEF_REVISED);
  if (revision?.record?.source !== "task-event")
    throw new Error("The revised specification is missing");
  expect(brief?.details).toBe(
    `${revision.record.event.text}\n\n${JSON.stringify(revision.record.specification, null, 2)}`,
  );
  // A legacy pointer without an owner-held receipt is evidence, not a revised brief.
  const unknownText = "The earlier record had no retained brief receipt.";
  world.tasks.note("plain", unknownText, {
    news: false,
    data: { specificationRevision: Number(revision.record.event.data?.specificationRevision) + 1 },
  });
  const unknown = world.timeline.history("plain").find((reading) => reading.text === unknownText);
  expect(unknown).toBeDefined();
  expect(unknown?.entry.summary).toBe(unknownText);
  expect(unknown?.details).toBeUndefined();
  const facts = {
    file: "/work/practice.jsonl",
    computer: "Work computer",
    device_id: "work",
    provider: "openai-codex",
    model: "gpt-5",
    account_id: "work-account",
    began: "resume",
  };
  world.tasks.turns.setSessionFile("plain", "practice-resume", facts);
  world.tasks.turns.setSessionFile("plain", "practice-resume", { ...facts, model: "gpt-6" });
  const observed = world.timeline
    .history("plain")
    .filter((reading) => reading.entry.content.kind === "session-observation");
  expect(observed.map((reading) => reading.text)).toEqual([
    englishOf(timelineConversationSaid("resume")),
    englishOf(timelineConversationSaid("resume", true)),
  ]);
  expect(observed[0]?.details).toContain(facts.model);
  expect(observed[1]?.details).toContain("gpt-6");
  const cardId = world.cards.emitCrewmateCard(
    "plain",
    {
      id: "mode",
      title: "Keep the queue flush",
      body: "<p>The flush passes both checks.</p>",
      actions: [{ id: "flush", label: "Keep the queue flush", default: true }],
    },
    "Practice",
  );
  const frameValue = JSON.stringify({ mode: "flush", checks: ["Mac", "Linux"] });
  world.cards.resolve(
    world.cards.get(cardId) as Card,
    "script:flush",
    "flush",
    undefined,
    "crewmate",
    { source: "frame", frameValue },
  );
  const choice = world.timeline
    .history("plain")
    .find(
      (reading) =>
        reading.entry.content.kind === "card-choice" && reading.entry.actor?.kind === "frame",
    );
  expect(choice?.details).toBe(frameValue);
  expect(choice?.text).not.toContain(frameValue);
  expect(
    world.timeline.sources("plain").find((source) => source.entry.id === choice?.entry.id)?.record,
  ).toMatchObject({ source: "card-observation", observation: { payload: { frameValue } } });
  world.db.close();
});

// Intent: INF-15163's goal - a task's Timeline entry for a card that left the
// stage says how it ended in the window's language, as the past card's line
// does. The record serves the ending's English with the fact beside it, and
// the window words it, keeping the author's note as written.
it("words a withdrawn card's ending in the window's language, its author's note as written", () => {
  const world = setup();
  seedTask(world.tasks, {
    id: "withdrawn",
    title: "Check the practice release on both computers",
    status: "idle",
    intent: { goal: "The practice release passes.", userWords: "check the practice release" },
  });
  const cardId = world.cards.emitCrewmateCard("withdrawn", decision, "Practice", "GPT-6 Sol");
  const note = "The Linux check settled it: the flush passes there too.";
  world.cards.close(cardId, { kind: "crewmate", taskId: "withdrawn" }, note);
  const record = new TaskProtocol({
    tasks: world.tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: world.clock,
    coalesceMs: 0,
    timeline: world.timeline,
  }).detail("withdrawn");
  const exit = (detail: TaskDetail) =>
    detail.timeline?.find((reading) => reading.entry.content.kind === "card-exit")?.text;
  expect(exit(record)).toBe(`Withdrawn by its author\n\n${note}`);
  expect(exit(inLanguage("fr", () => wordedActivity(record)))).toBe(
    `Retirée par son auteur\n\n${note}`,
  );
  expect(exit(inLanguage("de", () => wordedActivity(record)))).toBe(
    `Vom Verfasser zurückgezogen\n\n${note}`,
  );
  world.db.close();
});

// Intent: INF-16972's goal - a revision's thread line is saved as a fact and
// reads in the window's language when shown, so a task's Activity written
// before a language change follows it, as the card's own thread does.
it("words a revised card's thread line in the window's language, its English saved", () => {
  const world = setup();
  seedTask(world.tasks, {
    id: "revised",
    title: "Check the practice release on both computers",
    status: "idle",
    intent: { goal: "The practice release passes.", userWords: "check the practice release" },
  });
  const cardId = world.cards.emitCrewmateCard("revised", decision, "Practice", "GPT-6 Sol");
  // A revision writes its line only into a thread that already has one, and
  // answers the captain's waiting line beside it.
  const asked = world.cards.addMessage(cardId, "captain", "does the Linux run change the pick?");
  world.cards.emitCrewmateCard(
    "revised",
    {
      ...decision,
      title: "Which fix should I keep after the Linux run?",
      actions: [...decision.actions, { id: "both", label: "Keep both" }],
      reply: "It does: both fixes pass on Linux, so I added Keep both.",
      answersMessage: asked.id,
    },
    "Practice",
    "GPT-6 Sol",
  );
  const record = new TaskProtocol({
    tasks: world.tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: world.clock,
    coalesceMs: 0,
    timeline: world.timeline,
  }).detail("revised");
  const line = (detail: TaskDetail) =>
    detail.timeline
      ?.filter(
        (reading) =>
          reading.entry.content.kind === "card-message" && reading.entry.actor?.kind === "host",
      )
      .map((reading) => [reading.entry.summary, reading.text]);
  expect(line(record)).toEqual([
    ["Changed the title and the choices", "Changed the title and the choices"],
  ]);
  expect(line(inLanguage("de", () => wordedActivity(record)))).toEqual([
    ["Titel und Auswahl geändert", "Titel und Auswahl geändert"],
  ]);
  world.cards.dispose();
  world.db.close();
});

/** A task's record as the home serves it to a window (`inf:tasks:detail`), its card rows as the home reads them. */
function servedRecord(world: ReturnType<typeof setup>, taskId: string): TaskDetail {
  return new TaskProtocol({
    tasks: world.tasks,
    repos: { get: () => undefined },
    cards: {
      listOpen: () => [],
      snapshot: () => [],
      forTask: (id, extraIds) => taskCardRowsWithHolds(world.cardStore, id, extraIds),
    },
    broadcastEvent: () => {},
    emit: () => {},
    now: world.clock,
    coalesceMs: 0,
    timeline: world.timeline,
  }).detail(taskId);
}

/**
 * Each reading of the listed kinds as the record's Activity draws it: its
 * summary, who recorded it, and its text's opening paragraph.
 */
function drawn(detail: TaskDetail, kinds: readonly string[]) {
  return (detail.timeline ?? [])
    .filter((reading) => kinds.includes(reading.entry.content.kind))
    .map((reading) => [reading.entry.summary, reading.actorLabel, reading.text?.split("\n\n")[0]]);
}

const CARD_LINES = [
  "session-observation",
  "card-offer",
  "card-availability",
  "card-choice",
  "card-exit",
];

/** French typography's no-break space, inside « » and before a colon. */
const NBSP = "\u00a0";

// Intent: INF-15249's goal - a task record's Activity tab shows a card's
// lines (its offer, waiting, closing summary and who recorded it) in the
// window's language, while agents' timeline reads keep English. The home
// serves each line's English with the fact beside it on the reading; the
// window words it; the entries agents read stay English whatever the home
// speaks.
it("words a record's card, conversation and brief lines in the window's language while agents read English", () => {
  const world = setup();
  seedTask(world.tasks, {
    id: "lines",
    title: "Check the practice release on both computers",
    status: "idle",
    intent: { goal: "The practice release passes.", userWords: "check the practice release" },
  });
  world.tasks.turns.setSessionFile("lines", "practice-start", {
    file: "/work/practice.jsonl",
    computer: "Work computer",
    device_id: "work",
    provider: "openai-codex",
    model: "gpt-5",
    account_id: "work-account",
    began: "start",
  });
  world.tasks.updateFields("lines", { goal: "The Mac and Linux checks pass." }, "captain");
  const chosen = world.cards.emitCrewmateCard("lines", decision, "Practice", "GPT-6 Sol");
  world.cards.resolve(world.cards.get(chosen) as Card, "flush", "flush");
  const withdrawn = world.cards.emitCrewmateCard(
    "lines",
    { ...decision, id: "linux-next", title: "Run the Linux check next?" },
    "Practice",
  );
  const note = "The Linux check settled it: the flush passes there too.";
  world.cards.close(withdrawn, { kind: "crewmate", taskId: "lines" }, note);

  // The home speaks French here; what it serves stays English.
  const record = inLanguage("fr", () => servedRecord(world, "lines"));
  expect(drawn(record, CARD_LINES)).toEqual([
    ["The conversation started.", "Recorded by the app", "The conversation started."],
    ['Card "Which fix should I keep?"', "Recorded by the crewmate", "Which fix should I keep?"],
    [
      '"Which fix should I keep?" waiting',
      "Recorded by the crewmate",
      '"Which fix should I keep?" waiting',
    ],
    [
      '"Which fix should I keep?": Await the queue flush',
      "Recorded by you",
      '"Which fix should I keep?": Await the queue flush',
    ],
    ['Card "Run the Linux check next?"', "Recorded by the crewmate", "Run the Linux check next?"],
    [
      '"Run the Linux check next?" waiting',
      "Recorded by the crewmate",
      '"Run the Linux check next?" waiting',
    ],
    [
      '"Run the Linux check next?": Withdrawn by its author',
      "Recorded by the crewmate",
      "Withdrawn by its author",
    ],
  ]);
  const briefAt = (record.timeline ?? []).findIndex(
    (reading) => reading.text === TIMELINE_BRIEF_REVISED,
  );
  const brief = (detail: TaskDetail) => detail.timeline?.[briefAt];
  expect(briefAt).toBeGreaterThanOrEqual(0);
  expect(brief(record)).toMatchObject({
    entry: { summary: TIMELINE_BRIEF_REVISED },
    actorLabel: "Recorded by you",
    text: TIMELINE_BRIEF_REVISED,
  });

  // Agents read the same entries, in English, whatever the home speaks.
  const read = inLanguage("fr", () => world.timeline.sources("lines"));
  const lines = (entries: readonly TimelineEntry[]) =>
    entries.filter((entry) => CARD_LINES.includes(entry.content.kind));
  expect(lines(read.map((source) => source.entry))).toEqual(
    lines((record.timeline ?? []).map((reading) => reading.entry)),
  );

  const french = inLanguage("fr", () => wordedActivity(record));
  expect(drawn(french, CARD_LINES)).toEqual([
    ["La conversation a commencé.", "Enregistré par l’app", "La conversation a commencé."],
    [
      `Carte «${NBSP}Which fix should I keep?${NBSP}»`,
      "Enregistré par l’équipier",
      "Which fix should I keep?",
    ],
    [
      `«${NBSP}Which fix should I keep?${NBSP}» en attente`,
      "Enregistré par l’équipier",
      `«${NBSP}Which fix should I keep?${NBSP}» en attente`,
    ],
    [
      `«${NBSP}Which fix should I keep?${NBSP}»${NBSP}: Await the queue flush`,
      "Enregistré par vous",
      `«${NBSP}Which fix should I keep?${NBSP}»${NBSP}: Await the queue flush`,
    ],
    [
      `Carte «${NBSP}Run the Linux check next?${NBSP}»`,
      "Enregistré par l’équipier",
      "Run the Linux check next?",
    ],
    [
      `«${NBSP}Run the Linux check next?${NBSP}» en attente`,
      "Enregistré par l’équipier",
      `«${NBSP}Run the Linux check next?${NBSP}» en attente`,
    ],
    [
      `«${NBSP}Run the Linux check next?${NBSP}»${NBSP}: Retirée par son auteur`,
      "Enregistré par l’équipier",
      "Retirée par son auteur",
    ],
  ]);
  expect(brief(french)).toMatchObject({
    entry: { summary: "La consigne a été révisée." },
    actorLabel: "Enregistré par vous",
    text: "La consigne a été révisée.",
  });
  // The author's note stays as written under the worded ending.
  expect(french.timeline?.find((reading) => reading.entry.content.kind === "card-exit")?.text).toBe(
    `Retirée par son auteur\n\n${note}`,
  );
  // An English window shows the served lines as they are.
  expect(
    drawn(
      inLanguage("en", () => wordedActivity(record)),
      CARD_LINES,
    ),
  ).toEqual(drawn(record, CARD_LINES));
  world.cards.dispose();
  world.db.close();
});

// Intent: INF-15249 - a card the app wrote from facts (`cardWordsMark`) reads
// its title and the chosen button in the window's language on its Activity
// lines too, as the card itself does.
it("words an app-written card's title and chosen label on its Activity lines", () => {
  const world = setup();
  seedTask(world.tasks, {
    id: "move",
    title: "Move harbour-charts",
    status: "idle",
    intent: { goal: "harbour-charts has its own project.", userWords: "move harbour-charts" },
  });
  // The project move card's title and buttons (`MOVE_CARD_SAID`, projectChanges.ts).
  const title = said("projectsMoveTitleOwn", { repositories: "harbour-charts" });
  const cardId = world.cards.emitCrewmateCard(
    "move",
    {
      id: "move",
      title: englishOf(title),
      body: `${cardWordsMark([title, said("projectsMoveApply"), said("projectsMoveNotNow")])}<p>harbour-charts moves on its own.</p>`,
      actions: [
        { id: "apply", label: englishOf(said("projectsMoveApply")), default: true },
        { id: "not-now", label: englishOf(said("projectsMoveNotNow")) },
      ],
    },
    "Move",
  );
  world.cards.resolve(world.cards.get(cardId) as Card, "apply", "apply");
  const record = servedRecord(world, "move");
  const kinds = ["card-offer", "card-choice"];
  expect(drawn(record, kinds)).toEqual([
    [
      'Card "Move harbour-charts into a project of its own?"',
      "Recorded by the crewmate",
      "Move harbour-charts into a project of its own?",
    ],
    [
      '"Move harbour-charts into a project of its own?": Apply move',
      "Recorded by you",
      '"Move harbour-charts into a project of its own?": Apply move',
    ],
  ]);
  const [frTitle, frApply] = inLanguage("fr", () => [
    m.projectsMoveTitleOwn({ repositories: "harbour-charts" }),
    m.projectsMoveApply(),
  ]);
  expect(
    drawn(
      inLanguage("fr", () => wordedActivity(record)),
      kinds,
    ),
  ).toEqual([
    [`Carte «${NBSP}${frTitle}${NBSP}»`, "Enregistré par l’équipier", frTitle],
    [
      `«${NBSP}${frTitle}${NBSP}»${NBSP}: ${frApply}`,
      "Enregistré par vous",
      `«${NBSP}${frTitle}${NBSP}»${NBSP}: ${frApply}`,
    ],
  ]);
  world.cards.dispose();
  world.db.close();
});

// Intent: INF-15271's goal - a task record's Activity tab shows its own event
// lines, such as created "..." and crewmate started., and the recommended
// mark under a card's offer, in the window's language, while agents' reads
// keep English.
it("words a record's own event lines and an offer's recommended mark in the window's language while agents read English", () => {
  const world = setup();
  const { tasks, cards } = world;
  seedTask(tasks, {
    id: "events",
    title: "Check the practice release on both computers",
    status: "queued",
    intent: { goal: "The practice release passes.", userWords: "check the practice release" },
  });
  tasks.starts.dispatch("events", {
    workspace: { repoDir: "", worktreeDir: "", branch: "inf/practice-release" },
    accountId: null,
    assignee: "crewmate 12",
    model: { provider: "anthropic", id: "claude-opus-5-5" },
  });
  tasks.turns.setActivity("events", "idle");
  const cardId = cards.emitCrewmateCard("events", decision, "Practice", "GPT-6 Sol");
  const asked = "Which one is faster?";
  const replyText = `The captain replied under your card:\n\n${asked}`;
  tasks.turns.recordSteer("events", {
    text: replyText,
    actor: "captain",
    outcome: "delivered",
    via: "thread",
    decision: null,
    cardId,
    inboxId: null,
    words: { from: replyText.indexOf(asked), to: replyText.indexOf(asked) + asked.length },
  });
  cards.resolve(cards.get(cardId) as Card, "flush", "flush");
  const page = "https://github.com/o/r/pull/612";
  seedDelivery(
    tasks,
    "events",
    { prNumber: 612, prUrl: page, changeLabel: "#612" },
    { kind: "pr_opened", text: `PR #612 ${page}`, feed: true },
  );
  tasks.close("events", { status: "done", reason: "merged", actor: "host" });

  const ownLines = new Set(["created", "dispatched", "steered", "pr_opened", "merged"]);
  const kinds = new Map(tasks.timeline("events").map((event) => [event.id, event.kind]));
  const own = (detail: TaskDetail) =>
    (detail.timeline ?? [])
      .filter(({ entry: { content } }) => {
        const { ref } = content;
        return ref.source === "task-event" && ownLines.has(kinds.get(ref.eventId) ?? "");
      })
      .map((reading) => reading.entry.summary);
  const offer = (detail: TaskDetail) =>
    detail.timeline
      ?.find((reading) => reading.entry.content.kind === "card-offer")
      ?.text?.split("\n\n")
      .at(-1);

  // The home speaks French here; what it serves stays English.
  const record = inLanguage("fr", () => servedRecord(world, "events"));
  const english = [
    'created "Check the practice release on both computers"',
    "crewmate 12 started on claude-opus-5-5.",
    "You replied under a card: Which one is faster?",
    "Opened pull request #612.",
    "Merged pull request #612.",
  ];
  expect(own(record)).toEqual(english);
  // The offer keeps its buttons in the order the card drew them, the default beside Decline.
  expect(offer(record)).toBe("Keep the retry\nAwait the queue flush (recommended)\nDecline");
  // Agents read the same entries, in English, whatever the home speaks.
  const read = inLanguage("fr", () => world.timeline.sources("events"));
  expect(
    read
      .filter((source) => english.includes(source.entry.summary))
      .map((source) => source.entry.summary),
  ).toEqual(english);

  const french = inLanguage("fr", () => wordedActivity(record));
  expect(own(french)).toEqual([
    `Tâche créée${NBSP}: «${NBSP}Check the practice release on both computers${NBSP}»`,
    "crewmate 12 a démarré avec claude-opus-5-5.",
    `Vous avez répondu sous une carte${NBSP}: Which one is faster?`,
    "Demande de tirage #612 ouverte.",
    "Demande de tirage #612 fusionnée.",
  ]);
  // The author's labels stay as written; the mark and the app's Decline are worded.
  expect(offer(french)).toBe("Keep the retry\nAwait the queue flush (recommandé)\nRefuser");
  // The Activity row's link names the pull request in the worded line.
  const opened = french.activityLog.find((row) => row.kind === "pr_opened");
  expect(
    opened && [
      opened.text,
      opened.change && opened.text.slice(opened.change.from, opened.change.to),
    ],
  ).toEqual(["Demande de tirage #612 ouverte.", "#612"]);
  // An English window shows the served lines as they are.
  const shownInEnglish = inLanguage("en", () => wordedActivity(record));
  expect(own(shownInEnglish)).toEqual(english);
  expect(offer(shownInEnglish)).toBe(offer(record));
  world.cards.dispose();
  world.db.close();
});
