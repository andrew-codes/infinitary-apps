import { cardActionSchema, cardAnswersSchema } from "@shared/cards";
import { cardWords } from "@shared/cardWords";
import { withoutFences } from "@shared/outsideData";
import { READER_DATA_LABEL } from "../orchestrator/readerData";
import {
  ACTION_OBSERVATIONS,
  closingAction,
  type ObservationRow,
  OFFER_OBSERVATION,
  observationOf,
} from "./cardEvidenceStore";
import { closingActionId, rowEnding } from "./cardRowEnding";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";

/**
 * The seven sources of a task's words the search reads (docs/task-record.md,
 * "Searching the record by its words"), each from the record's own rows. A
 * card's closing body is a card part of its own when it differs from the
 * newest body.
 */
export const TASK_SEARCH_SOURCES = [
  "title",
  "goal",
  "report",
  "card",
  "closing",
  "answer",
  "message",
  "reply",
] as const;
export type TaskSearchSource = (typeof TASK_SEARCH_SOURCES)[number];

/**
 * How much a part's score counts by where it sits: the plan's weights, as its
 * replay of the crews' searches used them (INF-8383).
 */
export const TASK_SEARCH_WEIGHTS: Record<TaskSearchSource, number> = {
  title: 4,
  goal: 4,
  answer: 3,
  message: 3,
  report: 2,
  card: 1,
  closing: 1,
  reply: 1,
};

/** One part: its task, its source and its reference within that source. */
export type TaskSearchPartKey = { taskId: string; source: TaskSearchSource; ref: string };

/**
 * One part's words, as the index takes them and a snippet is cut from them,
 * and whether the saved words carried an unsafe data reader's marks, which
 * the words leave out (docs/agents-reach.md, "An unsafe data reader").
 */
export type TaskSearchPartWords = TaskSearchPartKey & {
  words: string;
  marked: boolean;
  /** The card a card, closing, answer or reply part belongs to. */
  cardId?: string;
};

/**
 * Characters of one report, message, reply, answer or card body the index
 * reads. A few cards hold megabytes of pasted logs, and indexing one whole
 * took a third of a second, whose write holds the record's write lock the
 * main process's writes wait on; a search finds the words in a part's first
 * characters. A title and a goal
 * stay whole, since today's title and goal search reads them whole.
 */
export const TASK_SEARCH_PART_MAX_CHARS = 50_000;

function plain(text: string): { words: string; marked: boolean } {
  const marked = text.includes(`[[${READER_DATA_LABEL} fence=`);
  return { words: marked ? withoutFences(text, READER_DATA_LABEL) : text, marked };
}

/** `plain`, then cut to the part's bound at the last space before it. */
function bounded(text: string): { words: string; marked: boolean } {
  const part = plain(text);
  if (part.words.length <= TASK_SEARCH_PART_MAX_CHARS) return part;
  let cut = part.words.slice(0, TASK_SEARCH_PART_MAX_CHARS);
  const space = cut.search(/\s\S*$/);
  if (space > 0) cut = cut.slice(0, space);
  // A cut between a surrogate pair leaves half a character.
  else if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return { ...part, words: cut };
}

/**
 * A card body's words within the part's bound. htmlparser2 drops a tag the
 * cut leaves unclosed but reads half an entity as text (`&hell` of
 * `&hellip;`), so a cut inside an entity moves back to its start.
 */
function boundedCardWords(body: string): string {
  if (body.length <= TASK_SEARCH_PART_MAX_CHARS) return cardWords(body);
  const cut = body.slice(0, TASK_SEARCH_PART_MAX_CHARS).replace(/&[#\w]*$/, "");
  return bounded(cardWords(cut)).words;
}

type TaskRow = { id: string; title: string; goal: string | null };
type CardRow = {
  id: string;
  task_id: string | null;
  body: string;
  actions_json: string;
  answers_json: string | null;
  chosen_action: string | null;
  resolved_how: string | null;
  resolved_by: string | null;
  resolved_at: number | null;
};

// i18n-exempt: SQL, never shown to a person
const TASK = `SELECT t.id, t.title, s.goal FROM tasks t
  LEFT JOIN task_specifications s ON s.id = t.specification_id WHERE t.id = ?`;
// Each part reads only while its task is in the record: a row left behind by
// a task that is gone holds no words of any task's.
// i18n-exempt: SQL, never shown to a person
const REPORT = `SELECT e.id, e.task_id, e.text FROM task_events e JOIN tasks t ON t.id = e.task_id
  WHERE e.id = ? AND e.kind = 'report'`;
// i18n-exempt: SQL, never shown to a person
const CARD = `SELECT c.id, c.task_id, c.body, c.actions_json, c.answers_json, c.chosen_action,
  c.resolved_how, c.resolved_by, c.resolved_at FROM cards c JOIN tasks t ON t.id = c.task_id WHERE c.id = ?`;
// i18n-exempt: SQL, never shown to a person
const ASK = `SELECT a.id, a.task_id, a.text FROM captain_asks a JOIN tasks t ON t.id = a.task_id
  WHERE a.id = ?`;
// i18n-exempt: SQL, never shown to a person
const REPLY = `SELECT m.id, m.card_id, m.text, c.task_id FROM card_messages m
  JOIN cards c ON c.id = m.card_id JOIN tasks t ON t.id = c.task_id WHERE m.id = ?`;

/** A task's title and goal parts, or none when the task is gone. */
export function taskParts(db: AppDatabase, taskId: string): TaskSearchPartWords[] {
  const row = prepared(db, TASK).get(taskId) as TaskRow | undefined;
  if (!row) return [];
  return [
    { taskId, source: "title", ref: taskId, ...plain(row.title) },
    ...(row.goal ? [{ taskId, source: "goal" as const, ref: taskId, ...plain(row.goal) }] : []),
  ];
}

/** A report event's part, or none when the event is gone or is not a report. */
export function reportPart(db: AppDatabase, eventId: number): TaskSearchPartWords | undefined {
  const row = prepared(db, REPORT).get(eventId) as
    | { id: number; task_id: string; text: string }
    | undefined;
  return row
    ? { taskId: row.task_id, source: "report", ref: String(row.id), ...bounded(row.text) }
    : undefined;
}

/**
 * The words of the captain's answers to a card's own questions: each picked
 * option's label (or its value when no words are bound to it), a typed value,
 * and what the captain wrote in. A staged settings snapshot is JSON, not words.
 */
export function answerWords(answersJson: string | null): string {
  if (!answersJson) return "";
  let raw: unknown;
  try {
    raw = JSON.parse(answersJson);
  } catch {
    return "";
  }
  const parsed = cardAnswersSchema.safeParse(raw);
  if (!parsed.success) return "";
  const words: string[] = [];
  for (const answer of parsed.data) {
    if (!answer.json)
      answer.values.forEach((value, index) => {
        const label = answer.labels?.[index];
        words.push(label ? label : value);
      });
    if (answer.written) words.push(answer.written);
  }
  return words.filter((word) => word.trim()).join("\n");
}

function declaredActions(actionsJson: string): { id: string }[] {
  let raw: unknown;
  try {
    raw = JSON.parse(actionsJson);
  } catch {
    return [];
  }
  const parsed = cardActionSchema.pick({ id: true }).array().safeParse(raw);
  return parsed.success ? parsed.data : [];
}

/** The closing offer a resolved card was chosen from, as `CardStore.resolutionOf` finds it. */
function closingOffer(db: AppDatabase, card: CardRow): { body: string } | undefined {
  if (card.resolved_at === null || card.chosen_action === null) return undefined;
  const ending = rowEnding(
    { ...card, chosen_action: card.chosen_action },
    declaredActions(card.actions_json),
  );
  const action = closingActionId(ending, card.chosen_action);
  const actions = prepared(db, ACTION_OBSERVATIONS).all(card.id) as ObservationRow[];
  const offerId = closingAction(actions, action, card.resolved_at)?.offerId;
  if (!offerId) return undefined;
  const row = prepared(db, OFFER_OBSERVATION).get(offerId, card.id) as ObservationRow | undefined;
  const offer = row ? observationOf(row) : undefined;
  return offer?.kind === "offer" ? { body: offer.payload.body } : undefined;
}

/**
 * A card's parts: its newest body as words (`cardWords`, drawings left out),
 * a closing body that differs from it, and the captain's answers. None when
 * the card is gone or belongs to no task.
 */
export function cardParts(db: AppDatabase, cardId: string): TaskSearchPartWords[] {
  const card = prepared(db, CARD).get(cardId) as CardRow | undefined;
  if (!card?.task_id) return [];
  const taskId = card.task_id;
  const parts: TaskSearchPartWords[] = [];
  const body = plain(card.body);
  parts.push({
    taskId,
    source: "card",
    ref: cardId,
    cardId,
    ...body,
    words: boundedCardWords(body.words),
  });
  const closing = closingOffer(db, card);
  if (closing && closing.body !== card.body) {
    const words = plain(closing.body);
    parts.push({
      taskId,
      source: "closing",
      ref: cardId,
      cardId,
      ...words,
      words: boundedCardWords(words.words),
    });
  }
  const answers = answerWords(card.answers_json);
  if (answers) parts.push({ taskId, source: "answer", ref: cardId, cardId, ...bounded(answers) });
  return parts.filter((part) => part.words.trim());
}

/** A captain's message attached to a task, or none. */
export function messagePart(db: AppDatabase, askId: string): TaskSearchPartWords | undefined {
  const row = prepared(db, ASK).get(askId) as
    | { id: string; task_id: string; text: string }
    | undefined;
  return row
    ? { taskId: row.task_id, source: "message", ref: row.id, ...bounded(row.text) }
    : undefined;
}

/** A thread line on a task's card, or none. */
export function replyPart(db: AppDatabase, messageId: number): TaskSearchPartWords | undefined {
  const row = prepared(db, REPLY).get(messageId) as
    | { id: number; card_id: string; text: string; task_id: string }
    | undefined;
  return row
    ? {
        taskId: row.task_id,
        source: "reply",
        ref: String(row.id),
        cardId: row.card_id,
        ...bounded(row.text),
      }
    : undefined;
}

/** One part's words read again from its row, as the snippet cuts them; none once it is gone. */
export function partWords(
  db: AppDatabase,
  source: TaskSearchSource,
  ref: string,
  taskId: string,
): TaskSearchPartWords | undefined {
  switch (source) {
    case "title":
    case "goal":
      return taskParts(db, taskId).find((part) => part.source === source);
    case "report":
      return reportPart(db, Number(ref));
    case "message":
      return messagePart(db, ref);
    case "reply":
      return replyPart(db, Number(ref));
    case "card":
    case "closing":
    case "answer":
      return cardParts(db, ref).find((part) => part.source === source);
  }
}

/** Every part a task holds now, read from its rows: what a rebuild of its index rows writes. */
export function allTaskParts(db: AppDatabase, taskId: string): TaskSearchPartWords[] {
  const parts = taskParts(db, taskId);
  if (parts.length === 0) return [];
  for (const { id } of prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    "SELECT id FROM task_events WHERE task_id = ? AND kind = 'report'",
  ).all(taskId) as { id: number }[]) {
    const part = reportPart(db, id);
    if (part) parts.push(part);
  }
  // i18n-exempt: SQL, never shown to a person
  const cards = prepared(db, "SELECT id FROM cards WHERE task_id = ?").all(taskId) as {
    id: string;
  }[];
  for (const { id } of cards) {
    parts.push(...cardParts(db, id));
    // i18n-exempt: SQL, never shown to a person
    for (const message of prepared(db, "SELECT id FROM card_messages WHERE card_id = ?").all(
      id,
    ) as { id: number }[]) {
      const part = replyPart(db, message.id);
      if (part) parts.push(part);
    }
  }
  // i18n-exempt: SQL, never shown to a person
  for (const { id } of prepared(db, "SELECT id FROM captain_asks WHERE task_id = ?").all(
    taskId,
  ) as { id: string }[]) {
    const part = messagePart(db, id);
    if (part) parts.push(part);
  }
  return parts.filter((part) => part.words.trim());
}
