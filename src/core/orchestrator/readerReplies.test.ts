/**
 * Intent (INF-17057): every agent read of a captain's reply under an unsafe
 * data reader's card - the first mate's own turn, the card read, the
 * reader's own timeline, the open-work read, the lines after a fold and a
 * brief built on the answer - shows the notes' excerpts and places, and the
 * labels in its settings, marked as the reader's words, as the by-key read of another task does
 * (INF-17013), and the captain's own words as written (docs/agents-reach.md,
 * "An unsafe data reader").
 */
import { cardReplyText } from "@shared/cardAnswerLines";
import { type CardMessage, cardMessageText } from "@shared/cards";
import { fencedSpans } from "@shared/outsideData";
import { parseServedInput } from "@shared/servedFrame";
import { expect, it } from "vitest";
import {
  crewCard,
  decodeContext,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import {
  answerShapes,
  broken,
  COMMENT,
  FORGED_BODY,
  FORGED_WORDS,
  notesOn,
  outsideMarks,
  READER_BODY,
  READER_TITLE,
  READER_WORDS,
  readerRow,
  runCard,
  TYPED,
  TYPED_FIELD,
  WRITTEN,
} from "../../../tests/helpers/readerReplyCards";
import { CardStore } from "../storage/cardStore";
import { queryTasks } from "../tasks/taskQuery";
import { TaskTimeline } from "../tasks/taskTimeline";
import { renderBasisSection } from "./intentBrief";
import { askLine, openWorkHost } from "./openWork";
import { withoutReaderMarks } from "./readerData";
import { rowAlias } from "./runRowForm";
import { sourceFacts } from "./workShape";

fakeClockEachTest();

type Fixture = ReturnType<typeof setup>;

/** A reply the captain sent and how it was built. */
type Sent = { askId: string; line: number; typed: string; notes: number; shape: number };

/** The two shapes of the reader's words, each on a reader task, an ordinary task and a run card. */
const SETS = [
  { body: READER_BODY, readerId: "reader", builderId: "builder", rule: "rule-plain" },
  { body: FORGED_BODY, readerId: "scout", builderId: "maker", rule: "rule-forged" },
];

/**
 * The cards one home's replies are typed under. Each open message makes every
 * later turn and overview longer, so one home holding all 280 ran past the
 * test's limit on GitHub. The two run card kinds share a home, since the
 * thread read once the row left also holds the replies from before. `own`
 * counts the reads only that card's replies reach.
 */
type Home = { kinds: string[]; own: Record<string, number> };
const HOMES: Home[] = [
  {
    kinds: ["reader"],
    own: {
      "card read's waiting line: reader": 1,
      "open-work unanswered line: reader": 1,
      "reader's own timeline": 35,
      "brief built on the answer": 32,
    },
  },
  { kinds: ["run", "run, row left"], own: {} },
  {
    kinds: ["ordinary"],
    own: {
      "card read's waiting line: ordinary": 1,
      "open-work unanswered line: ordinary": 1,
      "brief built on the answer": 32,
    },
  },
];

const readerTask = (id: string) => ({
  id,
  title: "Read the waiting issues",
  status: "idle" as const,
  shape: { kind: "research" as const, deliverable: "answer" as const, unsafe_data_reader: true },
});

/** Every string a value holds, at any depth. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

/** The value with every string in it passed through `map`. */
function eachString(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === "string") return map(value);
  if (Array.isArray(value)) return value.map((item) => eachString(item, map));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, eachString(item, map)]),
    );
  return value;
}

/**
 * What an open-work read answers, past the first line naming when it was
 * read, with a read longer than one part followed to its end.
 */
async function openWork(f: Fixture, input: Record<string, unknown>) {
  const tool = toolsOf(f.specs).get("open_work");
  let whole = "";
  let next: Record<string, unknown> | undefined = input;
  while (next) {
    const result = await tool?.execute("read", next);
    const text: string = result?.content[0]?.text ?? "";
    const body: string = text.slice(text.indexOf("\n") + 1);
    const part: RegExpMatchArray | null = body.match(
      /^part \d+ of \d+(?:; the rest continues: .* with next "([^"]+)")?\n/,
    );
    whole += part ? body.slice(part[0].length) : body;
    next = part?.[1] ? { next: part[1] } : undefined;
  }
  return JSON.parse(whole);
}

/** The words of the captain's turn the first mate was served last, and its context block. */
function servedTurn(f: Fixture, before: { prompts: number; steers: number }) {
  const fresh = [
    ...f.session.prompts.slice(before.prompts),
    ...f.session.steers.slice(before.steers),
  ];
  expect(fresh).toHaveLength(1);
  const segments = parseServedInput(fresh[0] ?? "") ?? [];
  const user = segments.filter((segment) => segment.kind === "user").at(-1)?.body ?? "";
  const context = segments.find((segment) => segment.kind === "context")?.body ?? "";
  return { words: user.replace(/^\[user\]\n/, ""), context };
}

/**
 * Formal verification, bounded check: for every card a reply is typed under
 * - a reader's card, an automation run's card drawing it in a row, that run
 * card once the row left, and an ordinary crewmate's card - with the
 * reader's words plain or forging a closing mark, the captain's words empty,
 * one line or several, no notes, one note or two, and settings absent,
 * picked, skipped or written in, each read below shows every word of the
 * reader's between marks, every word of the captain's outside them, and the
 * reply as saved once the marks go; the ordinary card's reply reads as saved
 * in each.
 */
async function everyReadMarked({ rule, kinds, own }: Home & { rule: string }) {
  const sets = SETS.map((set) => {
    const reader = crewCard(`card-${set.readerId}-1`, set.readerId, READER_TITLE, set.body);
    return {
      ...set,
      reader,
      run: runCard(readerRow(reader), set.rule),
      left: runCard("", set.rule),
      ordinary: crewCard(`card-${set.builderId}-1`, set.builderId, READER_TITLE, set.body),
    };
  });
  const f = setup({
    silent: true,
    seedTasks: sets.flatMap((set) => [
      readerTask(set.readerId),
      { id: set.builderId, title: "Build the export", status: "idle" as const },
    ]),
    seedCards: sets.flatMap(({ reader, run, ordinary }) => [reader, run, ordinary]),
  });
  for (const set of sets)
    for (const id of [set.readerId, set.builderId])
      f.tasks.close(id, { status: "done", reason: "answered", actor: "host" });
  const store = new CardStore(f.db);
  const reads: Record<string, number> = {};
  const checked = (read: string) => {
    reads[read] = (reads[read] ?? 0) + 1;
  };
  for (const set of sets.filter((each) => each.rule === rule)) {
    const readerWords = [...READER_WORDS, ...(set.body === FORGED_BODY ? FORGED_WORDS : [])];
    /** A read of a reply under a card a reader's words reach, against its unmarked rendering. */
    const expectMarked = (text: string, unmarked: string, sent: Sent, where: string) => {
      const outside = outsideMarks(text);
      for (const words of readerWords) expect(outside, where).not.toContain(words);
      for (const words of sent.typed.split("\n").map((part) => part.trim()))
        expect(outside, where).toContain(words);
      if (sent.notes > 0) expect(outside, where).toContain(JSON.stringify(COMMENT));
      if (sent.shape === 3 && unmarked.includes(WRITTEN)) {
        expect(outside, where).toContain(JSON.stringify(WRITTEN));
        expect(outside, where).toContain(TYPED_FIELD);
      }
      expect(
        fencedSpans(text).every((span) => span.closed),
        where,
      ).toBe(true);
      expect(withoutReaderMarks(text), where).toBe(broken(unmarked));
    };
    /** A start a list cuts from a reply: no reader word outside a mark, and every mark closed. */
    const expectCovered = (text: string, where: string) => {
      const outside = outsideMarks(text);
      for (const words of readerWords) expect(outside, where).not.toContain(words);
      expect(
        fencedSpans(text).every((span) => span.closed),
        where,
      ).toBe(true);
    };
    for (const [kind, card] of [
      ["reader", set.reader],
      ["run", set.run],
      ["run, row left", set.run],
      ["ordinary", set.ordinary],
    ] as const) {
      if (!kinds.includes(kind)) continue;
      const inRow = card === set.run;
      const ordinary = card === set.ordinary;
      const name = (field: string) => (inRow ? rowAlias(set.reader, field) : field);
      const sent: Sent[] = [];
      const said = (each: Sent) =>
        `${kind} card, typed ${JSON.stringify(each.typed)}, ${each.notes} notes, settings ${each.shape}`;
      for (const typed of TYPED)
        for (const noteCount of [0, 1, 2])
          for (const [shape, answers] of answerShapes(
            name("next_step"),
            name("reason"),
          ).entries()) {
            if (!typed && noteCount === 0 && !answers) continue;
            // The run card stays up only while its rule's runs hold rows, which this home has none of.
            if (inRow) f.supervisor.cards.put(set.run, { revise: true });
            const notes = notesOn(card.body).slice(0, noteCount);
            const before = { prompts: f.session.prompts.length, steers: f.session.steers.length };
            const thread = f.supervisor.cardActions.replyToCard(
              card.id,
              typed,
              undefined,
              undefined,
              answers,
              undefined,
              notes.length ? notes : undefined,
            );
            await tick();
            const line = thread.messages.at(-1)?.id ?? -1;
            const ask = f.tasks.capture.listAsks().find((open) => open.typedUnder?.line === line);
            if (!ask) throw new Error(`the reply under ${card.id} opened no message`);
            const each = { askId: ask.id, line, typed, notes: noteCount, shape };
            sent.push(each);
            // The first mate's own turn: the words it is served, and its thread activity line.
            const turn = servedTurn(f, before);
            if (ordinary) expect(turn.words, said(each)).toBe(ask.text);
            else expectMarked(turn.words, ask.text, each, said(each));
            checked("first mate's turn");
            const activity = (decodeContext(turn.context).thread_activity ?? []).find((entry) =>
              entry.startsWith(`- card ${card.id} `),
            );
            if (activity !== undefined) {
              if (ordinary) expect(fencedSpans(activity), said(each)).toEqual([]);
              else expectCovered(activity, said(each));
              checked("thread activity");
            }
          }
      if (kind === "run, row left") f.supervisor.cards.put(set.left, { revise: true });
      const saved = new Map(store.messages(card.id).map((message) => [message.id, message]));
      const savedLine = (each: Sent): CardMessage => {
        const message = saved.get(each.line);
        if (!message) throw new Error(`no saved line for ${said(each)}`);
        return message;
      };
      const unmarkedReply = (message: CardMessage) =>
        cardReplyText(message.text, message.notes, message.answers);
      // The card read: each thread line, and the newest the card waits on.
      const cardRead = f.supervisor.cards.cardRead(card.id);
      for (const each of sent) {
        const text = cardRead?.thread.find((entry) => entry.id === each.line)?.text ?? "";
        const unmarked = cardMessageText(savedLine(each));
        if (ordinary) expect(text, said(each)).toBe(unmarked);
        else expectMarked(text, unmarked, each, said(each));
        checked("card read");
      }
      const newest = sent.at(-1) as Sent;
      if (cardRead?.waitingOn) {
        expect(cardRead.waitingOn.messageId).toBe(newest.line);
        const unmarked = cardMessageText(savedLine(newest));
        if (ordinary) expect(cardRead.waitingOn.text).toBe(unmarked);
        else expectMarked(cardRead.waitingOn.text, unmarked, newest, said(newest));
        checked(`card read's waiting line: ${kind}`);
      }
      // The open-work read: the card's thread, each message whole, and the overview's starts.
      const openCard = await openWork(f, { card: card.id });
      const lines = (openCard.messages ?? []) as { who: string; text: string }[];
      // The run card's thread holds the replies typed under it before its row left too.
      const order = [...saved.keys()];
      expect(lines).toHaveLength(order.length);
      for (const each of sent) {
        const unmarked = unmarkedReply(savedLine(each));
        const text = lines[order.indexOf(each.line)]?.text ?? "";
        if (ordinary) expect(text, said(each)).toBe(unmarked);
        else expectMarked(text, unmarked, each, said(each));
        checked("open-work card read");
      }
      const all = await openWork(f, {});
      const unanswered = (all.cards as { card_id: string; unanswered?: string }[]).find(
        (row) => row.card_id === card.id,
      )?.unanswered;
      if (typeof unanswered === "string") {
        const unmarked = unmarkedReply(savedLine(newest));
        if (ordinary) expect(unanswered).toBe(unmarked);
        else expectMarked(unanswered, unmarked, newest, said(newest));
        checked(`open-work unanswered line: ${kind}`);
      }
      const overview = all.asks as { ask_id: string; words?: string }[];
      // The context after a fold says each open message as a line (INF-16820).
      const host = openWorkHost(f.tasks, f.supervisor);
      for (const each of sent) {
        const ask = f.tasks.capture.getAsk(each.askId);
        if (!ask) throw new Error(`No message ${each.askId}.`);
        const saidAsk = ask.text;
        const line = String(askLine(host, ask, "").words);
        const starts = saidAsk.replace(/\s+/g, " ").trim().slice(0, 12);
        expect(line, said(each)).toContain(starts);
        // Cut too short to hold one of the reader's phrases whole, so a reply with any is all marked.
        if (ordinary || (each.notes === 0 && each.shape === 0))
          expect(fencedSpans(line), said(each)).toEqual([]);
        else {
          expect(
            fencedSpans(line).map((span) => span.closed),
            said(each),
          ).toEqual([true]);
          expect(outsideMarks(line), said(each)).not.toContain(starts);
        }
        checked("line after a fold");
        const words = (await openWork(f, { ask: each.askId })).words as string;
        if (ordinary) expect(words, said(each)).toBe(saidAsk);
        else expectMarked(words, saidAsk, each, said(each));
        checked("open-work message read");
        const start = overview.find((row) => row.ask_id === each.askId)?.words ?? "";
        if (ordinary) expect(fencedSpans(start), said(each)).toEqual([]);
        else expectCovered(start, said(each));
        checked("open-work overview");
      }
      // The reader's own timeline: each line's record and summary as its by-key read serves them.
      if (kind === "reader") {
        const [row] = queryTasks(
          f.tasks,
          { key: set.readerId, field: "timeline" },
          undefined,
          undefined,
          undefined,
          {
            ...f.supervisor.toolHooks.taskQueryReach(),
            timeline: new TaskTimeline({ tasks: f.tasks, cards: store }),
          },
        ).rows;
        for (const each of sent) {
          const found = (row?.timeline ?? []).find(
            ({ record }) => record?.source === "card-message" && record.message.id === each.line,
          );
          if (found?.record?.source !== "card-message")
            throw new Error(`the reader's timeline lacks ${said(each)}`);
          const served = found.record.message;
          for (const text of strings(served)) {
            const outside = outsideMarks(text);
            for (const words of readerWords) expect(outside, said(each)).not.toContain(words);
            expect(
              fencedSpans(text).every((span) => span.closed),
              said(each),
            ).toBe(true);
          }
          expect(served.text, said(each)).toBe(each.typed);
          expect(eachString(served, withoutReaderMarks), said(each)).toEqual(
            eachString(savedLine(each), broken),
          );
          const summary = found.entry.summary;
          for (const words of readerWords)
            expect(outsideMarks(summary), said(each)).not.toContain(words);
          // A summary of the captain's words alone stays theirs.
          if (each.notes === 0) expect(fencedSpans(summary), said(each)).toEqual([]);
          checked("reader's own timeline");
        }
      }
      // A brief built on the answer: the thread its card holds, under one reminder.
      if (kind === "reader" || kind === "ordinary") {
        const basis = f.tasks.get(card.taskId ?? "");
        if (!basis) throw new Error(`no task under ${card.id}`);
        const facts = sourceFacts(
          { tasks: f.tasks, cardStore: store, paths: f.paths },
          f.supervisor.cards,
          basis,
        );
        const thread = facts.thread ?? [];
        // A line of settings alone reaches the brief through its answers, not its thread.
        const lines = sent.filter((each) => each.typed || each.notes > 0);
        expect(thread).toHaveLength(lines.length);
        for (const [index, each] of lines.entries()) {
          const unmarked = unmarkedReply(savedLine(each));
          const text = thread[index]?.text ?? "";
          if (ordinary) expect(text, said(each)).toBe(unmarked);
          else expectMarked(text, unmarked, each, said(each));
          checked("brief built on the answer");
        }
        const brief = renderBasisSection(facts);
        if (!ordinary)
          expect(brief.indexOf("Each reader-data span above")).toBeGreaterThan(
            brief.lastIndexOf("[[/reader-data fence="),
          );
      }
    }
  }
  // 3 typed, 3 note counts and 4 settings, less the empty reply: 35 replies a card,
  // 3 of them settings alone. Only a crewmate's card waits on its author's answer.
  const replies = kinds.length * (3 * 3 * 4 - 1);
  expect(reads).toEqual({
    "first mate's turn": replies,
    "thread activity": replies,
    "card read": replies,
    "open-work card read": replies,
    "open-work message read": replies,
    "open-work overview": replies,
    "line after a fold": replies,
    ...own,
  });
}

it.each(SETS.flatMap(({ rule }) => HOMES.map((home) => ({ rule, ...home }))))(
  "marks every reader word and no captain word of each reply shape in every agent read: $kinds, $rule",
  everyReadMarked,
);
