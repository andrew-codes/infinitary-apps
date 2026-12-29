import { randomBytes } from "node:crypto";
import type { CardNote } from "@shared/cardNotes";
import { withoutQuestionWords } from "@shared/cardNoteTargets";
import { fenced, fencedListReminder, GOOGLE_DATA_FENCE, spansLeftOut } from "@shared/outsideData";
import { X_DATA_FENCE } from "@shared/x";
import type { AppDatabase } from "../db";
import type { Migration } from "../migration";

/** A question's card before its words left it: the message, then its question line when it had one. */
const QUESTION =
  /^<p style="white-space:pre-wrap">[\s\S]*?<\/p>(?:<p><strong>[^<]*<\/strong><\/p>)?/;
const CARD_ID = "integration-ask-";
/** Every id `CARD_ID` starts: `.` is the character after `-`, so each query reads a range of its index. */
const CARD_IDS = [CARD_ID, "integration-ask."] as const;

/**
 * Why a call ran nothing, or ended unknown, as an earlier version saved it:
 * the app's words up to the place's own, those, and the app's advice after
 * them. A reason in none of these forms is the app's alone.
 */
const REASON =
  /^((?:(?:Gmail|Google [A-Z]\w*) refused(?: the file)?|The tool failed|([^\n]+?)(?: could not do that|'s \w+ has an unknown outcome)): )([\s\S]+?)(\nDo not repeat this call; read [\s\S]*)?$/;
/** What the app says before Google's words alone, whatever the row is called. */
const GOOGLE_REFUSED = /^(?:Gmail|Google [A-Z]\w*) refused/;
/** The task's timeline line for such a call, up to the reason and after it (`writeSentSaid`). */
const LINE =
  /^The captain's click on [^\n]+? sent nothing: ([\s\S]+)$|; what came of it is unknown \(([\s\S]+)\)\. It is never sent again\.$/;

/** The tools an X row offered then. A row's id follows the name the person gave it, so only its tool says it is X's. */
const X_TOOLS =
  /^(?:search_posts_all|get_posts_by_ids?|get_users_(?:me|mentions|by_username|by_id|posts)|create_posts)$/;

type Kept = {
  kind?: unknown;
  integration?: unknown;
  action?: unknown;
  place?: unknown;
  at?: unknown;
  sentAt?: unknown;
  confirm?: { message?: unknown; question?: unknown; ran?: unknown };
  outcome?: { why?: unknown };
};

/**
 * What a place said about a call the captain answers is kept once, in its
 * ask, marked as words read then, so it goes with them
 * (docs/saved-data/place-questions.md). Asks kept earlier hold it with no
 * marks: its question, whose card and every note on that card held copies
 * too (`placeQuestion.ts`), and the reason its call ran nothing, which the
 * task's lines and the messages still waiting repeat. The marks are put on
 * where the words are kept, dated by the ask, and the app's own line takes
 * their place in each copy. `TaskDeliveryStore` alone writes the asks,
 * `CardStore`, `CardThreadStore`, `CardDrafts` and `CardEvidenceStore` the
 * cards, `TaskEventStore` the lines and `InboxStore` the messages. Nothing
 * reverses it: a question whose ask was already let go is no longer kept
 * anywhere.
 */
export const migration: Migration = (db) => {
  // i18n-exempt: SQL, never shown to a person
  const asks = db.prepare(
    "SELECT task_id AS id, write_asks_json AS text FROM task_permissions WHERE instr(write_asks_json, '\"integration\":') > 0",
  );
  // i18n-exempt: SQL, never shown to a person
  const keep = db.prepare("UPDATE task_permissions SET write_asks_json = ? WHERE task_id = ?");
  for (const row of asks.all() as { id: string; text: string }[]) {
    const kept = JSON.parse(row.text) as Kept[];
    const reasons = reasonsIn(db, row.id, kept);
    if ([...kept.map(marked), ...kept.map((ask) => told(ask, reasons))].some(Boolean))
      keep.run(JSON.stringify(kept), row.id);
    withoutReasons(db, row.id, reasons);
  }
  const bodies = new Map<string, string>();
  for (const [table, id, key] of [
    ["card_revisions", "card_id", "id"],
    ["cards", "id", "rowid"],
  ] as const) {
    const cards = db.prepare(
      // i18n-exempt: SQL, never shown to a person
      `SELECT ${key} AS key, ${id} AS id, body FROM ${table} WHERE ${id} >= ? AND ${id} < ?`,
    );
    // i18n-exempt: SQL, never shown to a person
    const write = db.prepare(`UPDATE ${table} SET body = ? WHERE ${key} = ?`);
    for (const row of cards.all(...CARD_IDS) as { key: number; id: string; body: string }[]) {
      const body = withoutQuestion(row.id, row.body);
      if (body !== row.body) write.run(body, row.key);
      bodies.set(row.id, body);
    }
  }
  const quoted = (id: string, notes: unknown): unknown =>
    Array.isArray(notes)
      ? notes.map((note: CardNote) => withoutQuestionWords(bodies.get(id) ?? lineOf(id), note))
      : notes;
  rewriteRows(db, "card_messages", "id", "notes_json", "", quoted);
  // i18n-exempt: SQL, never shown to a person
  rewriteRows(db, "card_drafts", "card_id", "value_json", "AND part = 'notes'", quoted);
  rewriteRows(db, "card_observations", "seq", "payload_json", "", (id, value) => {
    const payload = value as { body?: unknown; carried?: { notes?: unknown } };
    if (typeof payload.body === "string") payload.body = withoutQuestion(id, payload.body);
    if (payload.carried?.notes) payload.carried.notes = quoted(id, payload.carried.notes);
    return payload;
  });
};

/** Writes again, by `next`, the JSON each row of a question's card holds in `column`. */
function rewriteRows(
  db: AppDatabase,
  table: string,
  key: string,
  column: string,
  only: string,
  next: (cardId: string, value: unknown) => unknown,
): void {
  const rows = db.prepare(
    // i18n-exempt: SQL, never shown to a person
    `SELECT ${key} AS key, card_id AS id, ${column} AS text FROM ${table}
     WHERE card_id >= ? AND card_id < ? AND ${column} IS NOT NULL ${only}`,
  );
  // i18n-exempt: SQL, never shown to a person
  const write = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ? ${only}`);
  for (const row of rows.all(...CARD_IDS) as { key: string | number; id: string; text: string }[]) {
    const text = JSON.stringify(next(row.id, JSON.parse(row.text)));
    if (text !== row.text) write.run(text, row.key);
  }
}

/** The label an ask's place keeps its words under; none for a place whose words have no days. */
function labelOf({ kind, integration, action }: Kept): string | undefined {
  if (kind !== "integration" || typeof integration !== "string") return undefined;
  if (/^google(-|$)/.test(integration)) return GOOGLE_DATA_FENCE;
  return integration.startsWith("mcp-") && X_TOOLS.test(String(action)) ? X_DATA_FENCE : undefined;
}

function mark(words: string, label: string, at: number): string {
  return fenced(words, { label, value: randomBytes(8).toString("hex"), at });
}

function marked({ at, confirm }: Kept): boolean {
  if (!confirm || typeof at !== "number") return false;
  let changed = false;
  for (const key of ["message", "question"] as const) {
    const words = confirm[key];
    if (typeof words !== "string" || words.includes(" fence=")) continue;
    confirm[key] = mark(words, GOOGLE_DATA_FENCE, at);
    changed = true;
  }
  return changed;
}

/**
 * A place's own words in a reason, marked as a call that failed now marks
 * them; undefined when it holds none. `ran` is what the app added after them
 * (`withRan`).
 */
function markedReason(why: unknown, label: string, at: number, ran?: unknown): string | undefined {
  if (typeof why !== "string" || why.includes(" fence=")) return undefined;
  const added = typeof ran === "string" && why.endsWith(` ${ran}`) ? ` ${ran}` : "";
  const [, own, , said, advice = ""] = REASON.exec(why.slice(0, why.length - added.length)) ?? [];
  if (!own || !said) return undefined;
  return `${own}${mark(said, label, at)}${advice}\n${fencedListReminder(label)}${added}`;
}

/**
 * Each reason of the task's Google and X calls that holds a place's words,
 * with it marked: those its asks keep, and those of asks let go since, which
 * its lines still tell by Google's own form or by the place of a kept one.
 */
function reasonsIn(db: AppDatabase, taskId: string, asks: readonly Kept[]): Map<string, string> {
  const reasons = new Map<string, string>();
  const labels = new Map<unknown, string>();
  for (const ask of asks) {
    const label = labelOf(ask);
    if (!label) continue;
    labels.set(ask.place, label);
    const why = ask.outcome?.why;
    const words = markedReason(why, label, Number(ask.sentAt ?? ask.at), ask.confirm?.ran);
    if (words) reasons.set(why as string, words);
  }
  // i18n-exempt: SQL, never shown to a person
  const lines = db.prepare(
    "SELECT at, text FROM task_events WHERE task_id = ? AND kind = 'note' AND actor = 'host'",
  );
  for (const { at, text } of lines.all(taskId) as { at: number; text: string }[]) {
    const [, nothing, unknown] = LINE.exec(text) ?? [];
    const why = nothing ?? unknown ?? "";
    const label = GOOGLE_REFUSED.test(why)
      ? GOOGLE_DATA_FENCE
      : labels.get(REASON.exec(why)?.[2] ?? "");
    const words = label && !reasons.has(why) ? markedReason(why, label, at) : undefined;
    if (words) reasons.set(why, words);
  }
  return reasons;
}

/** Marks the reason an ask keeps. */
function told({ outcome }: Kept, reasons: ReadonlyMap<string, string>): boolean {
  const words = reasons.get(outcome?.why as string);
  if (!outcome || !words) return false;
  outcome.why = words;
  return true;
}

/** The task's lines keep the app's own words of each reason, and a message still waiting holds it marked. */
function withoutReasons(
  db: AppDatabase,
  taskId: string,
  reasons: ReadonlyMap<string, string>,
): void {
  // A reason another one begins with is found inside it, so the longer goes first.
  for (const [why, words] of [...reasons].sort(([a], [b]) => b.length - a.length)) {
    const own = spansLeftOut(words);
    const saved = (text: string) => JSON.stringify(text).slice(1, -1);
    db.prepare(
      // i18n-exempt: SQL, never shown to a person
      `UPDATE task_events SET text = replace(text, ?, ?), data_json = replace(data_json, ?, ?)
       WHERE task_id = ? AND (instr(text, ?) > 0 OR instr(data_json, ?) > 0)`,
    ).run(why, own, saved(why), saved(own), taskId, why, saved(why));
    db.prepare(
      // i18n-exempt: SQL, never shown to a person
      "UPDATE inbox SET payload = replace(payload, ?, ?) WHERE recipient IN (?, 'firstmate') AND instr(payload, ?) > 0",
    ).run(saved(why), saved(words), taskId, saved(why));
  }
}

/** The app's own line for the question of a card whose id ends with its ask's. */
function lineOf(cardId: string): string {
  // i18n-exempt: the app words this line again each time a screen draws the card
  return `<p data-inf-place-question="${cardId.slice(CARD_ID.length)}">The question’s own words show only on this card.</p>`;
}

function withoutQuestion(cardId: string, body: string): string {
  return body.replace(QUESTION, () => lineOf(cardId));
}
