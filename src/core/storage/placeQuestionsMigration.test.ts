import type { CardNote } from "@shared/cardNotes";
import { cardNoteParts } from "@shared/cardParts";
import type { Card } from "@shared/cards";
import { said } from "@shared/i18n/said";
import { fencedSpans, GOOGLE_DATA_FENCE, spansLeftOut } from "@shared/outsideData";
import type { IntegrationAsk } from "@shared/writeAsk";
import { X_DATA_FENCE } from "@shared/x";
import { describe, expect, it, onTestFinished } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { withPlaceQuestion } from "../orchestrator/placeQuestion";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { CardStore } from "./cardStore";
import { type AppDatabase, openDatabase } from "./db";
import { InboxStore } from "./inboxStore";
import { migration as placeQuestions } from "./migration-steps/place-questions";
import { MIGRATIONS } from "./migrations";

const ASKED_AT = Date.parse("2026-12-15T10:00:00.000Z");
const MESSAGE = "**Send** `Paid <invoice 2214>` to $& lena?";
const QUESTION = "Allow Infinitary to use send_message?";
const REST = "<h3>Why</h3><blockquote>To answer Lena.</blockquote>";
/** The question as a card saved before the migration holds it. */
const SAVED = `<p style="white-space:pre-wrap"><strong>Send</strong> <code>Paid &lt;invoice 2214&gt;</code> to $&amp; lena?</p>`;
const SAVED_QUESTION = `<p><strong>${QUESTION}</strong></p>`;

const ask = (id: string, question?: string): IntegrationAsk => ({
  id,
  kind: "integration",
  integration: "google",
  connection: "google#1",
  place: "Google",
  action: "send_message",
  label: "Send an email",
  effect: "sends",
  signature: "send_message:sends",
  reason: "To answer Lena.",
  input: "{}",
  at: ASKED_AT,
  confirm: { message: MESSAGE, ...(question ? { question } : {}), options: [], state: "{}" },
});

const card = (id: string, body: string, taskId = "t-1"): Card => ({
  id,
  taskId,
  author: "host",
  priority: 10,
  title: "Gmail asks",
  meta: "Google",
  body,
  actions: [{ id: "later", label: "Not now", default: true }],
  status: "ready",
  createdAt: ASKED_AT,
});

const offerOf = (cardId: string, body: string): Parameters<CardStore["observe"]>[0] => ({
  id: `offer-${cardId}`,
  kind: "offer",
  cardId,
  lifecycleId: `life-${cardId}`,
  taskId: "t-1",
  at: ASKED_AT,
  actor: "host",
  source: "host",
  offerId: `offer-${cardId}`,
  payload: {
    basis: "put",
    fingerprint: "",
    author: "host",
    title: "Gmail asks",
    meta: "Google",
    body,
    actions: [],
  },
});

const offer = (cards: CardStore, cardId: string, body: string) =>
  cards.observe(offerOf(cardId, body));

const everywhere = (db: AppDatabase) =>
  JSON.stringify(
    ["cards", "card_revisions", "card_observations"].map((table) =>
      db.prepare(`SELECT * FROM ${table}`).all(),
    ),
  );

/**
 * INF-18841: "one list in the code names every place the crew uses now that
 * keeps Google or X content". A question asked before the update moves to
 * the one row that is on the list, and out of the card, its earlier versions
 * and the offers recorded of it.
 */
it("marks each question kept before it with the day it was asked, and takes its copies out of the cards", () => {
  const dir = scratchDir("infinitary-place-questions-migration-");
  const old = openDatabase(dir, MIGRATIONS.indexOf(placeQuestions));
  const before = new TaskService({ db: old, strict: true });
  seedTask(before, { id: "t-1", title: "Answer Lena", status: "idle" });
  seedDelivery(before, "t-1", { writeAsks: [ask("ia-1", QUESTION), ask("ia-2")] });
  const kept = new CardStore(old);
  kept.upsert(card("integration-ask-ia-1", `${SAVED}${SAVED_QUESTION}<p>Asked twice.</p>`));
  kept.revise(card("integration-ask-ia-1", `${SAVED}${SAVED_QUESTION}${REST}`));
  kept.upsert(card("integration-ask-ia-2", `${SAVED}${REST}`));
  kept.upsert(card("integration-ask-ia-gone", `${SAVED}${SAVED_QUESTION}${REST}`));
  offer(kept, "integration-ask-ia-1", `${SAVED}${SAVED_QUESTION}${REST}`);
  const other = `<p style="white-space:pre-wrap">The plan, as written.</p>${REST}`;
  kept.upsert(card("plan-1", other));
  offer(kept, "plan-1", other);
  expect(everywhere(old)).toContain("invoice 2214");
  old.close();

  const db = openDatabase(dir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const asks = tasks.get("t-1")?.delivery?.writeAsks ?? [];
    const words = asks.flatMap((one) =>
      one.kind === "integration" && one.confirm
        ? [one.confirm.message, one.confirm.question ?? ""].flatMap(fencedSpans)
        : [],
    );
    expect(words).toEqual(
      [MESSAGE, QUESTION, MESSAGE].map((said) =>
        expect.objectContaining({ label: GOOGLE_DATA_FENCE, at: ASKED_AT, words: said }),
      ),
    );

    const cards = new CardStore(db);
    expect(everywhere(db)).not.toContain("invoice 2214");
    expect(everywhere(db)).not.toContain("use send_message");
    const shown = (id: string) => {
      const saved = cards.get(id);
      if (!saved) throw new Error(`${id} went`);
      expect(saved.body).toContain(id === "plan-1" ? "The plan" : REST);
      return withPlaceQuestion(saved, tasks).body;
    };
    // The captain's screens still draw each question its ask keeps.
    const drawn = (id: string, words: string) =>
      `<div data-inf-place-question="${id}">${words}</div>${REST}`;
    expect(shown("integration-ask-ia-1")).toBe(drawn("ia-1", `${SAVED}${SAVED_QUESTION}`));
    expect(shown("integration-ask-ia-2")).toBe(drawn("ia-2", SAVED));
    expect(shown("integration-ask-ia-gone")).not.toContain("invoice 2214");
    expect(shown("plan-1")).toBe(other);
    expect(cards.history("integration-ask-ia-1").map((one) => one.body)).toEqual([
      expect.stringContaining("<p>Asked twice.</p>"),
    ]);
    expect(cards.observations("plan-1")).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ body: other }) }),
    ]);
  } finally {
    db.close();
  }
});

/** The profile as a version before the migration left it, once `fill` saved what that version did. */
function updated(fill: (db: AppDatabase, tasks: TaskService) => void): AppDatabase {
  const dir = scratchDir("infinitary-place-questions-migration-");
  const old = openDatabase(dir, MIGRATIONS.indexOf(placeQuestions));
  const before = new TaskService({ db: old, strict: true });
  seedTask(before, { id: "t-1", title: "Answer Lena", status: "idle" });
  fill(old, before);
  old.close();
  const db = openDatabase(dir);
  onTestFinished(() => {
    db.close();
  });
  return db;
}

const SENT_AT = ASKED_AT + 60_000;

// INF-19921: "date and mark those reasons in the same step". A reason is the place's own words after
// the app's, as each version before the marks put them together.
describe("a reason a place gave before its words were marked", () => {
  const MOVED = 'the launch post says $& "Lena" moved.';
  const call = (id: string, why: string, given: Partial<IntegrationAsk> = {}): IntegrationAsk => {
    const { confirm: _confirm, ...asked } = ask(id);
    return { ...asked, sentAt: SENT_AT, outcome: { kind: "refused", why }, ...given };
  };
  // A second X account's row takes its id from the name the person gave it.
  const inX = {
    integration: "mcp-studio-x",
    connection: "mcp-studio-x#1",
    place: "Studio X",
    action: "create_posts",
  };
  const ran = "The first of 2 messages was sent.";
  const reasons: { of: string; kept: IntegrationAsk; label: string; own: string }[] = [
    {
      of: "a call Gmail refused",
      kept: call("ia-1", `Gmail refused: ${MOVED}`),
      label: GOOGLE_DATA_FENCE,
      own: "Gmail refused.",
    },
    {
      of: "a later step of a call, after what ran",
      kept: call("ia-1", `Google Drive refused: ${MOVED} ${ran}`, {
        confirm: { message: "", options: [], state: "{}", ran },
      }),
      label: GOOGLE_DATA_FENCE,
      own: `Google Drive refused. ${ran}`,
    },
    {
      of: "a call X could not do",
      kept: call("ia-1", `Studio X could not do that: ${MOVED}`, inX),
      label: X_DATA_FENCE,
      own: "Studio X could not do that.",
    },
    {
      of: "a call X never answered",
      kept: call("ia-1", "", {
        ...inX,
        outcome: {
          kind: "unknown",
          why: `Studio X's create_posts has an unknown outcome: ${MOVED}\nDo not repeat this call; read Studio X to check what happened first.`,
        },
      }),
      label: X_DATA_FENCE,
      own: "Studio X's create_posts has an unknown outcome.\nDo not repeat this call; read Studio X to check what happened first.",
    },
  ];
  const whyOf = ({ outcome }: IntegrationAsk): string => {
    if (!outcome || !("why" in outcome)) throw new Error("no reason was kept");
    return outcome.why;
  };
  const labelOf = ({ label }: IntegrationAsk): string => {
    if (!label) throw new Error("the call has no label");
    return label;
  };
  const line = (kept: IntegrationAsk) =>
    kept.outcome?.kind === "unknown"
      ? said("recordNoteMergeWriteUnknown", {
          call: labelOf(kept),
          place: kept.place,
          why: whyOf(kept),
        })
      : said("recordNoteMergeWriteRefused", { call: labelOf(kept), why: whyOf(kept) });
  const told = (tasks: TaskService, kept: IntegrationAsk) =>
    tasks.note("t-1", line(kept), { news: false, feed: true, actor: "host" });

  it.each(reasons)(
    "is marked and dated where $of keeps it, and leaves each copy",
    ({ kept, label, own }) => {
      const db = updated((old, tasks) => {
        seedDelivery(tasks, "t-1", { writeAsks: [kept] });
        told(tasks, kept);
        const inbox = new InboxStore(old);
        inbox.enqueue("t-1", `Your ask ended: ${whyOf(kept)}`);
        inbox.enqueue("firstmate", `The ask ended: ${whyOf(kept)}`);
      });
      const tasks = new TaskService({ db, strict: true });
      const [now] = tasks.get("t-1")?.delivery?.writeAsks ?? [];
      const why = whyOf(now as IntegrationAsk);
      const marks = fencedSpans(why);
      expect(marks).toEqual([expect.objectContaining({ label, at: SENT_AT, words: MOVED })]);
      expect(spansLeftOut(why)).toBe(own);

      const events = tasks.timeline("t-1").filter((event) => event.text.includes("Send an email"));
      expect(events).toHaveLength(1);
      expect(JSON.stringify(events)).not.toContain("launch post");
      expect(events[0]?.text).toContain(own);
      const inbox = new InboxStore(db);
      for (const row of [...inbox.allFor("t-1"), ...inbox.allFor("firstmate")])
        expect(row).toMatchObject({ text: expect.stringContaining(why) });
    },
  );

  it.each([
    { says: "by the place a kept ask names", own: "Studio X could not do that" },
    { says: "by Google's own form", own: "Google Calendar refused" },
  ])("leaves the line of an ask let go since, told $says", ({ own }) => {
    const db = updated((_old, tasks) => {
      seedDelivery(tasks, "t-1", { writeAsks: [call("ia-1", "Not now.", inX)] });
      told(tasks, call("ia-0", `${own}: ${MOVED}`));
    });
    const text = JSON.stringify(new TaskService({ db, strict: true }).timeline("t-1"));
    expect(text).not.toContain("launch post");
    expect(text).toContain(`${own}.`);
  });

  it("stays as it was for another service, and where the app alone gave it", () => {
    const kept = [
      call("ia-1", `Team notes could not do that: ${MOVED}`, {
        integration: "mcp-notes",
        connection: "mcp-notes#1",
        place: "Team notes",
      }),
      call("ia-2", "Not now."),
      call("ia-3", "Google asked the captain to confirm it first, on a new card (ask ia-4)."),
    ];
    const saved = (tasks: TaskService) => [
      tasks.get("t-1")?.delivery?.writeAsks,
      tasks.timeline("t-1").filter((event) => event.kind === "note"),
    ];
    let before: unknown;
    const db = updated((_old, tasks) => {
      seedDelivery(tasks, "t-1", { writeAsks: kept });
      for (const one of kept) told(tasks, one);
      before = saved(tasks);
    });
    expect(saved(new TaskService({ db, strict: true }))).toEqual(before);
  });
});

// INF-19921: "run the note rule over the notes of integration-ask cards, whose id says what they are".
it("moves each note pointed at a question before it to the app's line, and leaves the rest", () => {
  const id = "integration-ask-ia-1";
  const body = `${SAVED}${SAVED_QUESTION}${REST}`;
  const noteOn = (card: string, words: string, comment: string): CardNote => {
    const part = cardNoteParts(card).find((one) => card.slice(one.start).startsWith(words));
    if (!part) throw new Error(`no part says ${words}`);
    return { start: part.start, key: part.key, kind: "text", excerpt: words, comment, line: 1 };
  };
  const plan = "<p>Pay invoice 2214 first.</p>";
  const about = noteOn(body, SAVED, "Which one is this?");
  const why = noteOn(body, "<h3>Why</h3>", "Say more.");
  const other = noteOn(plan, plan, "Yes.");
  const db = updated((old, tasks) => {
    seedDelivery(tasks, "t-1", { writeAsks: [ask("ia-1", QUESTION)] });
    const cards = new CardStore(old);
    cards.upsert(card(id, body));
    cards.upsert(card("plan-1", plan));
    for (const [cardId, notes] of [
      [id, [about, why]],
      ["plan-1", [other]],
    ] as const) {
      cards.appendMessage({ cardId, who: "captain", text: "See my notes.", notes: [...notes] });
      old
        .prepare(
          "INSERT INTO card_drafts (card_id, part, value_json, revision) VALUES (?, 'notes', ?, 1)",
        )
        .run(cardId, JSON.stringify(notes));
      cards.observe({
        ...offerOf(cardId, "The card."),
        id: `action-${cardId}`,
        kind: "action",
        payload: {
          actionId: "later",
          recognized: true,
          label: "Not now",
          closes: true,
          keepsOpen: false,
          effect: null,
          display: { fidelity: "matched" },
          interactionSource: "shell",
          carried: { notes: [...notes] },
        },
      });
    }
  });
  const text = (cardId: string) =>
    [
      "SELECT notes_json AS text FROM card_messages WHERE card_id = ?",
      "SELECT value_json AS text FROM card_drafts WHERE card_id = ?",
      "SELECT payload_json AS text FROM card_observations WHERE card_id = ? AND kind = 'action'",
    ].map((sql) => {
      const saved = JSON.parse((db.prepare(sql).get(cardId) as { text: string }).text);
      return (saved.carried?.notes ?? saved) as CardNote[];
    });
  for (const [first, second] of text(id)) {
    expect(first).toMatchObject({ kind: "question", comment: about.comment });
    expect(JSON.stringify(first)).not.toContain("2214");
    expect(second).toEqual(why);
  }
  expect(text("plan-1")).toEqual([[other], [other], [other]]);
});
