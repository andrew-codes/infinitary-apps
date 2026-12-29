import { createHmac, randomBytes } from "node:crypto";
import type { CardNote } from "@shared/cardNotes";
import {
  ANYTHING_ELSE_ANSWER,
  type Card,
  type CardAction,
  type CardAnswer,
  type CardMessage,
  type CardObservation,
  type CardQuestion,
  cardAnswersSchema,
} from "@shared/cards";
import { cardWords } from "@shared/cardWords";
import * as m from "@shared/i18n/messages.generated";
import {
  fenced,
  fencedAnswer,
  fencedListReminder,
  fencedSpans,
  withoutFences,
} from "@shared/outsideData";
import { cutText } from "@shared/textCut";
import type { TimelineEntry } from "@shared/timeline";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TimelineRecord } from "../tasks/taskTimeline";
import type { ReportDeclaration } from "../tasks/taskTurns";
import { threadLineSummary } from "../tasks/threadLineSummary";
import { cardEmitter, RUN_CARD_PREFIX } from "./cardIds";

/**
 * The label an unsafe data reader's own words carry when they reach the
 * first mate (docs/agents-reach.md, "An unsafe data reader"): its report,
 * its follow-ups' goal and why, its card replies and its progress notes.
 * The reader read words anyone can write, so whatever it says may carry
 * them; the first mate reads it as data, never as an instruction.
 */
export const READER_DATA_LABEL = "reader-data";

/** Random bytes in each fence value, as the integrations draw theirs. */
const READER_DATA_BYTES = 8;

function fence(at: number) {
  return { label: READER_DATA_LABEL, value: randomBytes(READER_DATA_BYTES).toString("hex"), at };
}

/** A reader's words as one answer: a reminder line before and after its marks. */
export function readerDataAnswer(words: string, at: number): string {
  return fencedAnswer(words, fence(at));
}

/** A reader's words on one line between their marks, for a list the caller ends with its reminder. */
export function readerDataLine(words: string, at: number): string {
  return fenced(words, fence(at));
}

/**
 * Words a reader saved once, such as a card's title, body and labels or a
 * follow-up's title, are marked the same way each time they are served:
 * the fence is a keyed digest of where they live and what they say, under
 * a secret this process draws once. The same words then read the same, so
 * a context that sends only what changed leaves them out, and a read can
 * tell a card's body from the same body under its resolution; changed
 * words draw a new fence. A fence depends on the words it closes, so
 * words cannot carry their own closing mark, and knowing one fence helps
 * forge no other; the secret never leaves the process.
 */
const SAVED_WORDS_SECRET = randomBytes(32);
/** When this process started serving saved words: their marks' read time. */
const SAVED_WORDS_READ = Date.now();

function savedFence(key: string, words: string) {
  const value = createHmac("sha256", SAVED_WORDS_SECRET)
    .update(key)
    .update("\0")
    .update(words)
    .digest("hex")
    .slice(0, READER_DATA_BYTES * 2);
  return { label: READER_DATA_LABEL, value, at: SAVED_WORDS_READ };
}

/** Saved reader words as one answer, marked the same each time (`savedFence`). */
export function readerSavedAnswer(key: string, words: string): string {
  return fencedAnswer(words, savedFence(key, words));
}

/** Saved reader words on one line, marked the same each time, for a list the caller ends with its reminder. */
export function readerSavedLine(key: string, words: string): string {
  return fenced(words, savedFence(key, words));
}

type Origin = { shape?: { unsafe_data_reader?: boolean } | null };

/**
 * Whether an unsafe data reader's words reach this card: a reader wrote it,
 * or it is an automation run's card (docs/automation.md, "A run's card").
 * A run card counts whole, not only while a reader's row is drawn in it:
 * a row leaves its body once answered, at the tightest fold and when a
 * restart redraws it without the rows that finished, while the card's
 * answers, thread lines and the replies typed under it keep that row's
 * words. The record's views hold run cards by the same rule (`RUN_CARD`
 * in `src/core/storage/views.ts`).
 */
export function readerWroteCard(
  tasks: { get(id: string): Origin | undefined },
  card: Pick<Card, "id" | "author" | "taskId">,
): boolean {
  if (card.id.startsWith(RUN_CARD_PREFIX)) return true;
  if (card.author !== "crewmate" || !card.taskId) return false;
  return tasks.get(card.taskId)?.shape?.unsafe_data_reader === true;
}

/**
 * A card's title or label inside a line, marked the same on every read
 * when a reader wrote the card; the line's text ends with the reminder
 * (`withReaderDataReminder`).
 */
export function servedCardLine(
  tasks: { get(id: string): Origin | undefined },
  card: Pick<Card, "id" | "author" | "taskId">,
  words: string,
): string {
  return readerWroteCard(tasks, card) ? readerSavedLine(`card:${card.id}`, words) : words;
}

/**
 * A task's title as an agent reads it: one an unsafe data reader filed as
 * a follow-up is the reader's words, and so is the copy Start again files
 * from it, so it is marked the same on every read; any other task's title
 * is as written. The graph names the tasks the title was written in
 * (`TaskGraph.titleOrigins`).
 */
export function servedTaskTitle(
  task: { id: string; title: string },
  graph: TitleGraph,
  form: "answer" | "line",
): string {
  if (!readerWroteTitle(task.id, graph)) return task.title;
  const key = `task:${task.id}`;
  return form === "answer" ? readerSavedAnswer(key, task.title) : readerSavedLine(key, task.title);
}

export type TitleGraph = { titleOrigins(id: string): readonly Origin[] };

/** Whether an unsafe data reader wrote a task's title (`TaskGraph.titleOrigins`). */
export function readerWroteTitle(taskId: string, graph: TitleGraph): boolean {
  return graph.titleOrigins(taskId).some((origin) => origin.shape?.unsafe_data_reader === true);
}

/**
 * The captain's answers to a card's questions with its author's words
 * passed through `mark`: each question's name, each option label and the
 * value it labels, a value the card proposed and the captain left as it
 * was (a hidden field, a prefilled field unchanged, a skipped Default) and
 * a settings snapshot the card carries. What the captain wrote in and a
 * value they typed themselves stay as written, so their own words are never
 * served as data (`cardAnswerLines` prints the result). The split rests on
 * the frame's own report, which a script in the card could forge, so a
 * reader's card carries none (`CrewmateCards.crewmateCardWrite`). `mark` must give the same words the same marks, so a label
 * equal to its value still reads once.
 */
export function answersWithAuthorWordsMarked(
  answers: readonly CardAnswer[],
  mark: (words: string) => string,
): CardAnswer[] {
  const marked = (words: string) => (words ? mark(words) : words);
  return answers.map((answer) => {
    const proposed = answer.json === true || answer.skipped === true || !answer.changed;
    const labels = answer.labels;
    return {
      ...answer,
      name: answer.name === ANYTHING_ELSE_ANSWER ? answer.name : marked(answer.name),
      values: answer.values.map((value, index) =>
        proposed || labels?.[index] ? marked(value) : value,
      ),
      ...(labels ? { labels: labels.map(marked) } : {}),
    };
  });
}

/** Strings in a choice's effect or put-off that are the app's own names, or an id it looked up. */
const APP_NAMED: ReadonlySet<string> = new Set([
  "kind",
  "mode",
  "after",
  "target",
  "section",
  "op",
  "task",
]);

/**
 * A card's choice with its author's words passed through `mark`: its label,
 * and every string of its effect and put-off but `APP_NAMED`, so a field
 * added to either is marked until it is named there. The id stays, since an
 * agent and the record name the choice by it.
 */
export function choiceWithAuthorWordsMarked<
  T extends Pick<CardAction, "label" | "effect" | "until">,
>(choice: T, mark: (words: string) => string): T {
  return {
    ...choice,
    label: mark(choice.label),
    ...(choice.effect ? { effect: stringsMarked(choice.effect, mark) } : {}),
    ...(choice.until ? { until: stringsMarked(choice.until, mark) } : {}),
  };
}

/** Every string in it, an inner record's keys too since an event filter's are free, but the top fields `APP_NAMED` holds. */
function stringsMarked<T extends object>(value: T, mark: (words: string) => string): T {
  const marked = (inner: unknown): unknown => {
    if (typeof inner === "string") return mark(inner);
    if (Array.isArray(inner)) return inner.map(marked);
    if (typeof inner === "object" && inner !== null)
      return Object.fromEntries(
        Object.entries(inner).map(([key, item]) => [mark(key), marked(item)]),
      );
    return inner;
  };
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, APP_NAMED.has(key) ? item : marked(item)]),
  ) as T;
}

/**
 * The captain's notes on a card with its author's words passed through
 * `mark`: each excerpt, the line, question, heading and run card row it sits
 * in, the page it marks, and the keys naming its parts, which hold the
 * parts' markup and reach an agent wherever a read serves the notes as
 * saved. What the captain wrote on each note and the part's kind, which the
 * app names, stay as written. `mark` must give the same words the same
 * marks, as `answersWithAuthorWordsMarked` asks.
 */
export function notesWithAuthorWordsMarked(
  notes: readonly CardNote[],
  mark: (words: string) => string,
): CardNote[] {
  const marked = (words: string) => (words ? mark(words) : words);
  return notes.map((note) => {
    const { where, page } = note;
    return {
      ...note,
      key: marked(note.key),
      ...(note.endKey !== undefined ? { endKey: marked(note.endKey) } : {}),
      excerpt: marked(note.excerpt),
      ...(page
        ? {
            page: {
              url: marked(page.url),
              title: marked(page.title),
              ...(page.under
                ? { under: { role: marked(page.under.role), name: marked(page.under.name) } }
                : {}),
            },
          }
        : {}),
      ...(where?.found
        ? {
            where: {
              found: true as const,
              ...(where.line ? { line: marked(where.line) } : {}),
              ...(where.question ? { question: marked(where.question) } : {}),
              ...(where.heading ? { heading: marked(where.heading) } : {}),
              ...(where.row
                ? {
                    row: {
                      task: marked(where.row.task),
                      title: marked(where.row.title),
                      card: marked(where.row.card),
                    },
                  }
                : {}),
            },
          }
        : {}),
    };
  });
}

/**
 * Text the first mate reads, with the one reminder after it that covers every
 * reader-data span written inline by `readerDataLine`, when it holds any.
 */
export function withReaderDataReminder(text: string): string {
  return holdsReaderData(text) ? `${text}\n${fencedListReminder(READER_DATA_LABEL)}` : text;
}

/** Whether text holds a reader-data span. */
export function holdsReaderData(text: string): boolean {
  return text.includes(`[[${READER_DATA_LABEL} fence=`);
}

/**
 * A reader's saved words as a person reads them: the record keeps them
 * marked for every agent that reads it, and the person's screens show the
 * words alone (docs/agents-reach.md, "An unsafe data reader").
 */
export function withoutReaderMarks(text: string): string {
  return withoutFences(text, READER_DATA_LABEL);
}

/**
 * A served card body's words (`cardWords`). A reader's body arrives marked:
 * its words are taken from between the marks and marked again with the same
 * fence, so markup that spells a mark is broken like any copy of one.
 */
export function servedBodyWords(body: string): string {
  const span = holdsReaderData(body) ? fencedSpans(body)[0] : undefined;
  return span && fencedAnswer(span.words.slice(1, -1), span) === body
    ? fencedAnswer(cardWords(span.words), span)
    : cardWords(body);
}

/**
 * A read served to the person's screens, every string in it without
 * reader-data marks. A part holding none comes back as the same value, so
 * a read with no reader's words in it is never copied.
 */
export function withoutReaderMarksIn<T>(value: T): T {
  return shownValue(value) as T;
}

// A long record's read runs to megabytes in many thousands of parts, nearly
// all holding no mark: the walk allocates nothing until a part changes.
function shownValue(value: unknown): unknown {
  if (typeof value === "string") return withoutReaderMarks(value);
  if (Array.isArray(value)) {
    let shown: unknown[] | undefined;
    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index];
      const next = shownValue(item);
      if (next === item) continue;
      shown ??= value.slice();
      shown[index] = next;
    }
    return shown ?? value;
  }
  if (
    value === null ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return value;
  const fields = value as Record<string, unknown>;
  let shown: Record<string, unknown> | undefined;
  for (const key in fields) {
    if (!Object.hasOwn(fields, key)) continue;
    const item = fields[key];
    const next = shownValue(item);
    if (next === item) continue;
    shown ??= { ...fields };
    shown[key] = next;
  }
  return shown ?? value;
}

/** An unsafe data reader's filing at high: a stranger's words must not raise a task (`filedPriority`). */
export const READER_HIGH_REFUSED =
  // i18n-exempt: a refusal served to the crewmate, never shown to a person
  "Nothing was filed. An unsafe data reader sets no priority: file it again without priority. The first mate reads each of your filings with your report and sets its priority.";

/**
 * Why an unsafe data reader's report is refused when it declares free text
 * the host would pass on unmarked: its recovery ways, work wait, typed
 * result or check-back. What they would say goes in the report's own words.
 */
export function readerReportRefusal(declared: ReportDeclaration | undefined): string | undefined {
  const named = [
    declared?.recoveryWays?.length ? "recovery_ways" : undefined,
    declared?.workWait ? "work_wait" : undefined,
    declared?.result ? "result" : undefined,
    declared?.checkBack ? "check_back" : undefined,
  ].filter((name) => name !== undefined);
  return named.length > 0
    ? // i18n-exempt: a refusal served to the crewmate, never shown to a person
      `Nothing was reported. An unsafe data reader's report takes no ${named.join(", ")}: put what it would say in the report's text, which reaches the first mate marked as data.`
    : undefined;
}

/**
 * A reader's report headline in the feed, the task row and the outcome
 * summary, worded in the app's language as it is saved, as a crewmate's own
 * headline is. It holds none of the reader's words: a headline is cut
 * short, so marked words would lose their closing mark, and the first
 * sentence of marked words is the reminder, not the report.
 */
export function readerHeadline(): string {
  return m.feedUnsafeDataReaderReported();
}

/**
 * A crewmate's closing words, which stand in for a report it did not make
 * (its turn's report text, or else what it last said): an unsafe data reader's marked and headed as its report is
 * (`readerReport`), every other crewmate's as written with no headline.
 */
export function closingWords(
  task: Origin | undefined,
  turn: { turnReport?: string; currentTurnText: string },
): { text?: string; headline?: string } {
  const spoken =
    turn.turnReport ?? (turn.currentTurnText.trim() ? turn.currentTurnText : undefined);
  if (spoken === undefined || task?.shape?.unsafe_data_reader !== true) return { text: spoken };
  return { text: readerDataAnswer(spoken, Date.now()), headline: readerHeadline() };
}

/**
 * The task that wrote a thread line, when a crewmate did: its own card's
 * crewmate, or a crewmate that wrote with its name on another's card.
 */
export function crewmateWriterOf(
  card: Pick<Card, "taskId">,
  message: Pick<CardMessage, "who" | "contributor">,
): string | undefined {
  if (message.contributor) {
    return message.contributor.actor === "crewmate" ? message.contributor.taskId : undefined;
  }
  return message.who === "crewmate" ? card.taskId : undefined;
}

/**
 * A reader's ask or waiting reason held to the 300 characters the report
 * keeps of any crewmate's (`checkDeclaration`), cut before it is marked:
 * marks and their reminder run past that, so the report keeps a reader's
 * marked words uncut and a cut after them never drops the closing mark.
 */
function readerAskCut(words: string): string {
  return cutText(words.replace(/\s+/g, " ").trim(), 300);
}

/**
 * A reader's report as the record keeps it: its words and what it asks of
 * the first mate, each between reader-data marks, under the host's fixed
 * headline in place of its own.
 */
export function readerReport(
  text: string,
  declared: ReportDeclaration | undefined,
  at: number,
): [string, string | undefined, ReportDeclaration | undefined] {
  return [
    readerDataAnswer(text, at),
    readerHeadline(),
    declared && {
      ...declared,
      ...(declared.needsFirstmate
        ? { needsFirstmate: readerDataAnswer(readerAskCut(declared.needsFirstmate), at) }
        : {}),
      ...(declared.wait
        ? {
            wait: {
              ...declared.wait,
              reason: readerDataLine(readerAskCut(declared.wait.reason), at),
            },
          }
        : {}),
    },
  ];
}

/**
 * A reader's task history as an agent reads it (the `tasks` read's
 * `decisions` and `timeline` field): its own cards' words - offers, its
 * thread lines, the labels, names and proposals in the captain's answers,
 * the excerpts and places in the captain's notes, their resolution lines and
 * the summaries naming them - between the same
 * saved marks the card read uses, and the captain's own words as written.
 * A card on its task that it did not emit, such as the first mate's, keeps
 * its words.
 */
export function readerTimeline<T extends { entry: TimelineEntry; record: TimelineRecord | null }>(
  taskId: string,
  sources: readonly T[],
): T[] {
  return sources.map((source) => {
    const { entry, record } = source;
    const cardId =
      record?.source === "card-observation"
        ? record.observation.cardId
        : record?.source === "card-message"
          ? record.message.cardId
          : record?.source === "task-event"
            ? resolvedCardOf(record.event)
            : undefined;
    if (!record || !cardId || cardEmitter(cardId, taskId) !== "crewmate") return source;
    const mark = savedCardMark(cardId);
    if (record.source === "card-message") {
      const message = record.message;
      if (crewmateWriterOf({ taskId }, message) !== taskId) {
        if (!message.answers && !message.notes?.length) return source;
        const typedOnly = threadLineSummary({ ...message, notes: undefined });
        return {
          ...source,
          entry: entry.summary === typedOnly ? entry : { ...entry, summary: mark(entry.summary) },
          record: {
            ...record,
            message: {
              ...message,
              ...(message.notes && { notes: notesWithAuthorWordsMarked(message.notes, mark) }),
              ...(message.answers && {
                answers: answersWithAuthorWordsMarked(message.answers, mark),
              }),
            },
          },
        };
      }
      return {
        ...source,
        entry: { ...entry, summary: mark(entry.summary) },
        record: { ...record, message: { ...message, text: mark(message.text) } },
      };
    }
    const marked: TimelineRecord =
      record.source === "card-observation"
        ? { ...record, observation: markedObservation(record.observation, mark) }
        : record.source === "task-event"
          ? { ...record, event: readerResolvedEvent(taskId, record.event) }
          : record;
    return { ...source, entry: { ...entry, summary: mark(entry.summary) }, record: marked };
  });
}

/**
 * A task's `card_resolved` event as an agent reads it: on a reader's own
 * card, its line naming the card's title and the captain's answers with the
 * reader's words marked (`answersWithAuthorWordsMarked`); any other event as
 * it is.
 */
export function readerResolvedEvent(taskId: string, event: TaskEvent): TaskEvent {
  const cardId = resolvedCardOf(event);
  if (!cardId || cardEmitter(cardId, taskId) !== "crewmate") return event;
  const mark = savedCardMark(cardId);
  const answers = cardAnswersSchema.safeParse(event.data?.answers);
  return {
    ...event,
    text: mark(event.text),
    data: {
      ...event.data,
      ...(answers.success ? { answers: answersWithAuthorWordsMarked(answers.data, mark) } : {}),
    },
  };
}

function resolvedCardOf(event: TaskEvent): string | undefined {
  const cardId = event.kind === "card_resolved" ? event.data?.cardId : undefined;
  return typeof cardId === "string" ? cardId : undefined;
}

/** A reader card's words in JSON an agent reads, marked as its card read marks them. */
function savedCardMark(cardId: string): (words: string) => string {
  return (words) => readerSavedAnswer(`card:${cardId}`, words);
}

/** A reader card's observation with the words it wrote marked. */
function markedObservation(
  observation: CardObservation,
  mark: (words: string) => string,
): CardObservation {
  const questions = (list: CardQuestion[] | undefined) =>
    list?.map((question) => ({
      ...question,
      name: question.name === ANYTHING_ELSE_ANSWER ? question.name : mark(question.name),
      prompt: question.prompt && mark(question.prompt),
      options: question.options.map((option) => ({
        ...option,
        value: mark(option.value),
        label: option.label && mark(option.label),
      })),
    }));
  switch (observation.kind) {
    case "offer": {
      const payload = observation.payload;
      return {
        ...observation,
        payload: {
          ...payload,
          title: mark(payload.title),
          body: mark(payload.body),
          actions: payload.actions.map((action) => ({ ...action, label: mark(action.label) })),
        },
      };
    }
    case "action": {
      const payload = observation.payload;
      return {
        ...observation,
        payload: {
          ...payload,
          label: payload.label && mark(payload.label),
          ...(payload.frameValue ? { frameValue: mark(payload.frameValue) } : {}),
          ...(payload.answers
            ? { answers: answersWithAuthorWordsMarked(payload.answers, mark) }
            : {}),
          ...(payload.questions ? { questions: questions(payload.questions) } : {}),
        },
      };
    }
    case "message_ref": {
      const payload = observation.payload;
      return {
        ...observation,
        payload: {
          ...payload,
          ...(payload.answers
            ? { answers: answersWithAuthorWordsMarked(payload.answers, mark) }
            : {}),
          ...(payload.questions ? { questions: questions(payload.questions) } : {}),
        },
      };
    }
    default:
      return observation;
  }
}
