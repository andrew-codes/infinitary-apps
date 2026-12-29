import { createHash } from "node:crypto";
import { type CardPlace, cardPlaceLabel, cardPlaceWords } from "@shared/cardPlace";
import {
  type Card,
  type CardMessage,
  type CardThread,
  cardPresentation,
  type TurnImage,
} from "@shared/cards";
import { characterBoundary, cutText } from "@shared/textCut";
import { AttachmentUnavailableError, loadImages } from "../attachments";
import { seatTool } from "../axi/appToolWords";
import { fieldLines } from "../pi/shortOverview";
import type { AskRecord } from "../storage/askStore";
import type { CardSearchInput, CardSearchRow } from "../storage/cardSearch";
import type { AgentPastCard } from "../storage/cardStore";
import { TaskService } from "../tasks/taskService";
import type { AskEnding, AskState, AskThread } from "./askEnding";
import { servedCardParts, servedChoice } from "./cardReadParts";
import type { ThreadOwed } from "./cardThreads";
import type { CrewSupervisor } from "./crewSupervisor";
import { answersWithAuthorWordsMarked } from "./readerData";
import { servedReplyStart } from "./readerReplies";

/**
 * The first mate's read of what is still open (INF-1712): every message of
 * the captain's that has not ended and every open card, as the app holds
 * them now, a short index of the same rows, or one message or one card
 * whole. The context after a fold carries the index's rows as lines
 * (`askLine`, `cardLine`), so a fold needs none of these reads; any turn
 * may read any of them. It reads the owners' saved records - asks through
 * `AskEnding`, cards through the card service - and changes nothing.
 */
export type OpenWorkHost = {
  tasks: TaskService;
  ending: AskEnding;
  openCards: () => Card[];
  /** A card's row, open or closed. */
  storedCard: (cardId: string) => Card | undefined;
  /** A closed card as the captain last saw it, its choices with their effects. */
  pastCard: (cardId: string) => AgentPastCard | undefined;
  owed: (cardId: string) => ThreadOwed;
  /** Where a card stands for the captain (`CardService.place`). */
  place: (cardId: string) => CardPlace | undefined;
  thread: (cardId: string) => CardThread;
  /** Cards open or closed by words in their title or task's title, newest first (`CardService.search`). */
  searchCards: (
    words: readonly string[],
    limit: number,
    before?: CardSearchInput["before"],
  ) => Promise<CardSearchRow[]>;
  /** A card's words as an agent reads them, an unsafe data reader's marked (`CardThreads`). */
  served: {
    servedLine: (card: Pick<Card, "id" | "author" | "taskId">, message: CardMessage) => string;
    servedCardWords: (card: Pick<Card, "id" | "author" | "taskId">, words: string) => string;
    servedReply: (card: Pick<Card, "id" | "author" | "taskId">, reply: CardMessage) => string;
    servedAsk: (ask: AskRecord) => string | undefined;
  };
};

/** The open work the crew's supervisor holds, for a read or for the lines a fold's context carries. */
export function openWorkHost(
  tasks: TaskService,
  supervisor: Pick<CrewSupervisor, "askEnding" | "cards">,
): OpenWorkHost {
  const { cards } = supervisor;
  return {
    tasks,
    ending: supervisor.askEnding,
    openCards: () => cards.snapshot(),
    storedCard: (id) => cards.get(id) ?? cards.stored(id),
    pastCard: (id) => cards.pastForAgent(id),
    owed: (id) => cards.owed(id),
    place: (id) => cards.place(id),
    thread: (id) => cards.thread(id),
    searchCards: (words, limit, before) => cards.search(words, limit, before),
    served: cards.threads,
  };
}

/** A message's words in the overview; the whole is one `ask` read away. */
const OVERVIEW_WORDS = 400;
/**
 * A message's words in the index (INF-8684, fix 1): enough to tell rows
 * apart. The index carries no task rows, actions or card threads - one
 * read of 53 messages with 307 task rows cost a fold 22.6k tokens.
 */
const INDEX_WORDS = 80;
/**
 * One answer's text stays well inside the band every client keeps in the
 * conversation (a Claude client saves a longer tool answer to a file the
 * first mate cannot open); a longer read comes in parts.
 */
const PART_CHARACTERS = 50_000;

/** Cards one search page lists; a few dozen tokens each. */
const SEARCH_PAGE = 20;
/** Words one search reads; more narrow nothing a person names a card by. */
const SEARCH_WORDS = 8;

export type OpenWorkInput = {
  ask?: string;
  card?: string;
  /** With `card`: its body as saved, in place of the read of its words. */
  markup?: boolean;
  index?: boolean;
  search?: string;
  next?: string;
};
export type OpenWorkAnswer = { text: string; images?: TurnImage[] };

/** A message whose turn has not closed: the answer delivery check judges it once it does. */
export const IN_TURN = "open: in a turn now, or waiting to be read";

/**
 * The messages still in a turn or parked unread that no open thread lists:
 * the answer-delivery check reads a message only once its turn closes, so
 * its threads leave these out, and a fold's recovery must not.
 */
export function asksInTurn(
  tasks: TaskService,
  threads: readonly Pick<AskThread, "ask">[],
): AskRecord[] {
  const listed = new Set(threads.map((thread) => thread.ask.id));
  return tasks.capture.listOpenAsks().filter((ask) => !listed.has(ask.id));
}

export async function readOpenWork(
  host: OpenWorkHost,
  input: OpenWorkInput,
): Promise<OpenWorkAnswer> {
  let target: Target = input;
  let at = 0;
  let revision: string | undefined;
  if (input.next) {
    const page = parseSearchCursor(input.next);
    if (page)
      return inParts({ text: await searchCards(host, page.search, page.before) }, {}, 0, undefined);
    const cursor = parseCursor(input.next);
    if (!cursor) return { text: "That next is not one this read gave." };
    target = cursor;
    at = cursor.at;
    revision = cursor.rev;
  }
  if ([target.ask, target.card, target.index, input.search].filter(Boolean).length > 1)
    // i18n-exempt: served to the first mate model, not shown to a person
    return { text: "Read one: ask, card, index or search." };
  if (input.markup && !target.card)
    // i18n-exempt: served to the first mate model, not shown to a person
    return { text: "markup reads one card's body: pass card with it." };
  if (input.search && !input.next)
    return inParts({ text: await searchCards(host, input.search) }, {}, 0, undefined);
  const read: Read = target.ask
    ? readAsk(host, target.ask)
    : target.card
      ? {
          text: target.markup ? readCardMarkup(host, target.card) : readCard(host, target.card),
        }
      : { text: target.index ? index(host) : overview(host) };
  return inParts(read, target, at, revision);
}

type Read = { text: string; images?: TurnImage[] };
type Target = { ask?: string; card?: string; markup?: boolean; index?: boolean };
type Cursor = Target & { at: number; rev: string };

/**
 * A read longer than one part comes in parts of the same version: each
 * part names the next, bound to a digest of the whole, so a record that
 * changes between parts is never stitched to an older one - the read
 * starts again instead. Pictures ride the first part.
 */
function inParts(
  read: Read,
  target: Target,
  at: number,
  revision: string | undefined,
): OpenWorkAnswer {
  const rev = createHash("sha256").update(read.text).digest("hex").slice(0, 16);
  const readAt = `read_at: ${new Date().toISOString()}`;
  if (revision !== undefined && revision !== rev) {
    return {
      text: `${readAt}\nThis changed since the earlier part was read. Read it again from the start (without next).`,
    };
  }
  if (at === 0 && read.text.length <= PART_CHARACTERS) {
    return { text: `${readAt}\n${read.text}`, ...(read.images ? { images: read.images } : {}) };
  }
  const parts = Math.ceil(read.text.length / PART_CHARACTERS);
  const part = Math.floor(at / PART_CHARACTERS);
  if (part >= parts) return { text: `${readAt}\nNo part ${part + 1}: this read has ${parts}.` };
  const end = Math.min(read.text.length, at + PART_CHARACTERS);
  const next =
    end < read.text.length
      ? `; the rest continues: read ${seatTool("open_work")} with next "${cursorOf({ ...target, at: end, rev })}"`
      : "";
  return {
    text: `${readAt}\npart ${part + 1} of ${parts}${next}\n${read.text.slice(characterBoundary(read.text, at), characterBoundary(read.text, end))}`,
    ...(part === 0 && read.images ? { images: read.images } : {}),
  };
}

function cursorOf(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function parseCursor(text: string): Cursor | undefined {
  try {
    const value = JSON.parse(Buffer.from(text.trim(), "base64url").toString("utf8")) as Cursor;
    if (typeof value.at !== "number" || typeof value.rev !== "string") return undefined;
    if (value.at < 0 || value.at % PART_CHARACTERS !== 0) return undefined;
    return {
      ...(typeof value.ask === "string" ? { ask: value.ask } : {}),
      ...(typeof value.card === "string" ? { card: value.card } : {}),
      ...(value.markup === true ? { markup: true } : {}),
      ...(value.index === true ? { index: true } : {}),
      at: value.at,
      rev: value.rev,
    };
  } catch {
    return undefined;
  }
}

type SearchCursor = { search: string; before: NonNullable<CardSearchInput["before"]> };

function parseSearchCursor(text: string): SearchCursor | undefined {
  try {
    const value = JSON.parse(Buffer.from(text.trim(), "base64url").toString("utf8")) as {
      search?: unknown;
      before?: { at?: unknown; id?: unknown };
    };
    return typeof value.search === "string" &&
      typeof value.before?.at === "number" &&
      typeof value.before.id === "string"
      ? { search: value.search, before: { at: value.before.at, id: value.before.id } }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The first mate's card search (the plan for bringing up a card from loose words):
 * open and closed cards whose title or task's title holds every word, newest
 * first, one row each with where the card stands, so show-card can bring the
 * one the captain means. Before it a closed card was found only through a
 * task whose title or goal held the typed phrase whole.
 */
async function searchCards(
  host: OpenWorkHost,
  search: string,
  before?: SearchCursor["before"],
): Promise<string> {
  const words = search.split(/\s+/).filter(Boolean).slice(0, SEARCH_WORDS);
  // i18n-exempt: served to the first mate model, not shown to a person
  if (words.length === 0) return "Name the words to search for.";
  // One past the page says whether another page follows.
  const found = await host.searchCards(words, SEARCH_PAGE + 1, before);
  const page = found.slice(0, SEARCH_PAGE);
  const last = page.at(-1);
  const rows = page.map((row) => ({
    card_id: row.id,
    title: host.served.servedCardWords(row, row.title),
    ...(row.taskId ? { task: row.taskKey || row.taskId } : {}),
    ...(row.taskTitle ? { task_title: row.taskTitle } : {}),
    ...(row.closedAt !== undefined
      ? { closed: iso(row.closedAt) }
      : { place: openPlace(host, row.id) }),
  }));
  // i18n-exempt: served to the first mate model, not shown to a person
  const more =
    found.length > SEARCH_PAGE && last
      ? `More, older: read ${seatTool("open_work")} with next "${Buffer.from(
          JSON.stringify({ search, before: { at: last.createdAt, id: last.id } }),
        ).toString("base64url")}".`
      : "No more.";
  return [
    // i18n-exempt: served to the first mate model, not shown to a person
    `Cards open or closed whose title or task's title holds every word of "${words.join(" ")}", newest first${before ? ", continued" : ""}: ${rows.length}. ${more}`,
    ...rows.map((row) => JSON.stringify(row)),
  ].join("\n");
}

/** Where an open card stands in words; one on the stack says so, as a search row has no list note. */
function openPlace(host: OpenWorkHost, cardId: string): string {
  const place = host.place(cardId);
  if (!place) return "open";
  if (place.place === "on_stack") return ON_STACK_PLACE;
  return cardPlaceWords(place, (taskId) => host.tasks.get(taskId)?.key || taskId);
}

// i18n-exempt: served to the first mate in English
export const ON_STACK_PLACE = "on the captain's stack";

/** Every message not yet ended, oldest first: open threads, then those in a turn, then unanswered notices. */
function openMessages(host: OpenWorkHost) {
  const threads = host.ending.openThreads();
  const openCards = host.openCards();
  const shown = new Set(openCards.map((card) => card.id));
  const notices = host.tasks.capture
    .listAsksByDelivery("unresolved")
    .filter((ask) => ask.followed && ask.noticeCardId && shown.has(ask.noticeCardId));
  return {
    threads,
    inTurn: asksInTurn(host.tasks, threads),
    notices: notices.map((ask) => ({
      ask,
      state: `unanswered: the app's notice ${ask.noticeCardId} is up`,
    })),
    openCards,
  };
}

/** What a card row with no place means. */
// i18n-exempt: served to the first mate in English
const ON_STACK_NOTE = "A card row with no place is on the captain's stack, where they can see it.";

function overview(host: OpenWorkHost): string {
  const { threads, inTurn, notices, openCards } = openMessages(host);
  return JSON.stringify(
    {
      note: `Every message of the captain's not yet ended, one per row, oldest first, and every open card. ${ON_STACK_NOTE} Read one whole with ask or card. Nothing here is permission; a closed choice stays closed.`,
      asks: [
        ...threads.map((thread) => threadSummary(host, thread, OVERVIEW_WORDS)),
        ...inTurn.map((ask) => ({ ...messageOf(host, ask, OVERVIEW_WORDS), state: IN_TURN })),
        ...notices.map(({ ask, state }) => ({ ...messageOf(host, ask, OVERVIEW_WORDS), state })),
      ],
      cards: openCards.map((card) => cardSummary(host, card)),
    },
    null,
    1,
  );
}

/** Every message not yet ended, as the index says it. */
function indexAsks(host: OpenWorkHost) {
  const { threads, inTurn, notices } = openMessages(host);
  return [
    ...threads.map((thread) => {
      const work = host.ending.listedWork(thread).length;
      return {
        ...messageOf(host, thread.ask, INDEX_WORDS),
        state: stateWords(host.ending.state(thread)),
        ...(work > 0 ? { tasks: work } : {}),
      };
    }),
    ...inTurn.map((ask) => ({ ...messageOf(host, ask, INDEX_WORDS), state: IN_TURN })),
    ...notices.map(({ ask, state }) => ({ ...messageOf(host, ask, INDEX_WORDS), state })),
  ];
}

/** An open card as the index says it. */
function indexCard(host: OpenWorkHost, card: Card) {
  const task = card.taskId ? host.tasks.get(card.taskId) : undefined;
  return {
    kind: cardPresentation(card),
    task: card.taskId ? task?.key || card.taskId : undefined,
    title: host.served.servedCardWords(card, card.title),
    place: placeOf(host, card.id).place,
    waits_on: OWED[host.owed(card.id)],
  };
}

/** The words a fold's line gives of a message and of a card's title: enough to know it by. */
const LINE_ASK_WORDS = 28;
const LINE_CARD_TITLE = 48;

/**
 * Words cut for a fold's line, at a word's end and with no mark of the cut:
 * hundreds of lines go out at once, where a mark and a broken word on each
 * cost more than the words they stand for. The context says its lines are cut.
 */
export function lineText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = cutText(text, max + 1);
  const space = cut.lastIndexOf(" ");
  return (space > max / 2 ? cut.slice(0, space) : cutText(text, max)).replace(/[\s,;:.(-]+$/, "");
}

/**
 * An open message as its line in a fold's context, from its thread or, where it has none open,
 * its state in words. Every line has every field, so the encoder writes them as one table and
 * names the fields once. It carries no time: a captain with a hundred open messages gets a
 * hundred of these after every fold, newest first.
 */
export function askLine(
  host: OpenWorkHost,
  ask: AskRecord,
  at: AskThread | string,
): Record<string, unknown> {
  const words = lineText(ask.text.replace(/\s+/g, " ").trim(), LINE_ASK_WORDS);
  return {
    ask_id: ask.id,
    // A reader card's words in the message stay marked as not the captain's.
    words: servedReplyStart(ask, host.served.servedAsk(ask), words),
    state: typeof at === "string" ? at : stateWords(host.ending.state(at)),
  };
}

/**
 * An open card as its line in a fold's context, with every field as `askLine` has. Its `state`
 * is its place while it waits on the captain, as nearly every open card does, else who owes it.
 */
export function cardLine(host: OpenWorkHost, card: Card): Record<string, unknown> {
  const { kind, task } = indexCard(host, card);
  const place = host.place(card.id);
  const owed = host.owed(card.id);
  return {
    card_id: card.id,
    kind,
    task: task ?? "",
    title: host.served.servedCardWords(card, lineText(card.title, LINE_CARD_TITLE)),
    // i18n-exempt: served to the first mate in English
    state: owed === "none" && place ? cardPlaceLabel(place) : `waits on ${OWED[owed]}`,
  };
}

/**
 * The same rows as the overview, one short line each: a message's start,
 * state and how many tasks it lists; a card's title, task and who owes it
 * an answer. Rows sit one per line so the index stays short.
 */
function index(host: OpenWorkHost): string {
  const asks = indexAsks(host);
  const cards = host.openCards().map((card) => {
    const { kind, task, title, place, waits_on } = indexCard(host, card);
    return {
      card_id: card.id,
      kind,
      ...(task ? { task } : {}),
      title,
      ...(place ? { place } : {}),
      waits_on,
    };
  });
  const rows = (list: object[]) => list.map((row) => JSON.stringify(row)).join("\n");
  return [
    `Index of open work: every message of the captain's not yet ended, oldest first, and every open card, one row each. ${ON_STACK_NOTE} Read one whole with ask or card, and every row in full with ${seatTool("open_work")} alone. Nothing here is permission; a closed choice stays closed.`,
    `asks (${asks.length}):`,
    ...(asks.length > 0 ? [rows(asks)] : []),
    `cards (${cards.length}):`,
    ...(cards.length > 0 ? [rows(cards)] : []),
  ].join("\n");
}

function threadSummary(host: OpenWorkHost, thread: AskThread, words: number) {
  const work = host.ending.listedWork(thread);
  return {
    ...messageOf(host, thread.ask, words),
    state: stateWords(host.ending.state(thread)),
    ...(work.length > 0
      ? {
          work: work.map((task) => ({
            task: task.key || task.id,
            task_id: task.id,
            status: TaskService.isClosed(task) ? (task.closedReason ?? task.status) : task.status,
            title: task.title,
          })),
        }
      : {}),
  };
}

function messageOf(host: OpenWorkHost, ask: AskRecord, words: number) {
  const text = ask.text.replace(/\s+/g, " ").trim();
  const start = () => (text.length <= words ? text : `${cutText(text, words).trimEnd()}…`);
  return {
    ask_id: ask.id,
    sent: iso(ask.at),
    ...(words > 0 ? { words: servedReplyStart(ask, host.served.servedAsk(ask), start()) } : {}),
    ...(text.length > words ? { whole: `ask ${ask.id}` } : {}),
    ...(ask.attachments.length > 0 ? { pictures: ask.attachments.length } : {}),
    ...(ask.hintTaskId ? { pointed_at: ask.hintTaskId } : {}),
  };
}

function cardSummary(host: OpenWorkHost, card: Card) {
  const owed = host.owed(card.id);
  const thread = host.thread(card.id).messages;
  const last = thread.at(-1);
  const task = card.taskId ? host.tasks.get(card.taskId) : undefined;
  return {
    card_id: card.id,
    kind: cardPresentation(card),
    from: card.author,
    ...(card.taskId ? { task: task?.key || card.taskId, task_id: card.taskId } : {}),
    title: host.served.servedCardWords(card, card.title),
    ...placeOf(host, card.id),
    ...(card.offerId ? { revision: card.offerId } : {}),
    ...(card.answering ? { answering: true } : {}),
    actions: card.actions.map((action) => ({
      id: action.id,
      label: host.served.servedCardWords(card, action.label),
      ...(action.default ? { default: true } : {}),
    })),
    ...(thread.length > 0
      ? {
          thread: `${thread.length} message${thread.length === 1 ? "" : "s"}, last from ${last?.who}`,
        }
      : {}),
    waits_on: OWED[owed],
    ...(owed === "firstmate" || owed === "author"
      ? {
          unanswered: captainWords(
            host,
            card,
            thread.filter((message) => message.who === "captain").at(-1),
          ),
        }
      : {}),
  };
}

/**
 * Where a card stands for the captain (INF-10798, `cardPlaceWords`): without
 * it the first mate pointed the captain to cards the stack did not show, a
 * story note held for its merge and a row inside a put-aside automation
 * card. A list leaves out the place of a card on the stack (`ON_STACK_NOTE`);
 * a single card's read always says it.
 */
function placeOf(host: OpenWorkHost, cardId: string, always = false) {
  const place = host.place(cardId);
  return place && (always || place.place !== "on_stack")
    ? { place: cardPlaceWords(place, (taskId) => host.tasks.get(taskId)?.key || taskId) }
    : {};
}

function readAsk(host: OpenWorkHost, askId: string): Read {
  const thread = host.ending.thread(askId);
  if (!thread) return { text: `No message ${askId}.` };
  const { ask } = thread;
  const work = host.ending.listedWork(thread);
  const images: TurnImage[] = [];
  const text = JSON.stringify(
    {
      ask_id: ask.id,
      sent: iso(ask.at),
      state: stateWords(host.ending.state(thread)),
      words: host.served.servedAsk(ask) ?? ask.text,
      ...(ask.attachments.length > 0
        ? { pictures: ask.attachments.map((ref) => picture(ref, images)) }
        : {}),
      ...(ask.messageFiles?.length
        ? { files: ask.messageFiles.map((file) => ({ name: file.name, path: file.path })) }
        : {}),
      ...(ask.hintTaskId ? { pointed_at: ask.hintTaskId } : {}),
      work: work.map((task) => ({
        task: task.key || task.id,
        task_id: task.id,
        status: TaskService.isClosed(task) ? (task.closedReason ?? task.status) : task.status,
        title: task.title,
      })),
      ...(ask.answerCardId ? { answer_card: ask.answerCardId } : {}),
      ...(images.length > 0
        ? { note: "The pictures marked attached come with this read, in the order listed." }
        : {}),
    },
    null,
    1,
  );
  return images.length > 0 ? { text, images } : { text };
}

/**
 * A message's picture: its saved copy, checked against what was sent, rides
 * the read as the picture itself; a copy that cannot be read says why.
 */
function picture(ref: AskRecord["attachments"][number], images: TurnImage[]) {
  try {
    images.push(...loadImages([ref]));
    return { name: ref.name, copy: `attached, picture ${images.length}` };
  } catch (caught) {
    return {
      name: ref.name,
      copy:
        caught instanceof AttachmentUnavailableError
          ? `unavailable: ${caught.message}`
          : "unavailable",
    };
  }
}

/**
 * One card with each fact said once: its body as words (`servedCardParts`),
 * and what each choice does. An open card's thread is whole in `messages`,
 * so the list row's count of it and its newest unanswered words are not said again.
 */
function readCard(host: OpenWorkHost, cardId: string): string {
  const open = host.openCards().find((card) => card.id === cardId);
  if (open) {
    const { thread: _count, unanswered: _newest, ...summary } = cardSummary(host, open);
    const words = (text: string) => host.served.servedCardWords(open, text);
    return fieldLines({
      ...summary,
      actions: open.actions.map((action) => servedChoice(action, words)),
      ...placeOf(host, open.id, true),
      state: "open",
      ...servedCardParts(open.body, words),
      ...threadLines(host, open, host.thread(cardId).messages),
    });
  }
  const past = host.pastCard(cardId);
  if (!past) return noCard(host, cardId);
  const words = (text: string) => host.served.servedCardWords(past, text);
  return fieldLines({
    card_id: past.id,
    state: "closed",
    ...placeOf(host, past.id),
    from: past.author,
    ...(past.taskId ? { task_id: past.taskId } : {}),
    title: words(past.title),
    ...servedCardParts(past.body, words),
    ...(past.actions.length > 0
      ? { actions: past.actions.map((action) => servedChoice(action, words)) }
      : {}),
    ending: {
      how: past.ending.how,
      at: iso(past.ending.at),
      ...(past.ending.label ? { chose: words(past.ending.label) } : {}),
      ...(past.ending.by ? { by: past.ending.by } : {}),
    },
    ...(past.answers.length > 0
      ? { answers: answersWithAuthorWordsMarked(past.answers, words) }
      : {}),
    ...threadLines(host, past, past.messages),
  });
}

/** A card's body exactly as saved, a reader's between its marks. */
function readCardMarkup(host: OpenWorkHost, cardId: string): string {
  const card = host.openCards().find((open) => open.id === cardId) ?? host.pastCard(cardId);
  return card ? host.served.servedCardWords(card, card.body) : noCard(host, cardId);
}

function noCard(host: OpenWorkHost, cardId: string): string {
  return host.storedCard(cardId) ? `Card ${cardId} has no saved ending.` : `No card ${cardId}.`;
}

function threadLines(
  host: OpenWorkHost,
  card: Pick<Card, "id" | "author" | "taskId">,
  messages: readonly CardMessage[],
) {
  return messages.length > 0
    ? { messages: messages.map((message) => threadLine(host, card, message)) }
    : {};
}

/** A thread message as its author reads it: the captain's words with the settings they sent. */
function threadLine(
  host: OpenWorkHost,
  card: Pick<Card, "id" | "author" | "taskId">,
  message: CardMessage,
) {
  const text =
    message.who === "captain"
      ? (captainWords(host, card, message) ?? "")
      : host.served.servedLine(card, message);
  return { who: message.who, at: iso(message.at), text };
}

/**
 * The captain's words with the notes and settings they sent, a reader card's
 * words among them marked (`servedReply`).
 */
function captainWords(
  host: OpenWorkHost,
  card: Pick<Card, "id" | "author" | "taskId">,
  message: CardMessage | undefined,
): string | undefined {
  return message && host.served.servedReply(card, message);
}

const OWED: Record<ThreadOwed, string> = {
  author: "its author's answer",
  firstmate: "your answer",
  none: "the captain",
  closed: "nothing: closed",
};

function stateWords(state: AskState): string {
  switch (state.kind) {
    case "working":
      return "working";
    case "waiting":
      return `waiting on the captain: card ${state.cardId}`;
    case "accepted":
      return "answer accepted";
    case "answered":
      return "answered";
    case "unanswered":
      return "unanswered";
    case "missing":
      return "no answer yet";
  }
}

function iso(at: number): string {
  return new Date(at).toISOString();
}
