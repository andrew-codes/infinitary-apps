/**
 * Intent (INF-17013): a captain's reply typed under an unsafe data reader's
 * card, or under an automation run's card, which may draw a reader's card in
 * a row, goes to the first mate, which may take it to another task. The
 * saved message carries the card's words beside the captain's: what they
 * pointed at and the labels in its settings. An agent's by-key read of any
 * task the message reached marks those words as the reader's, and leaves the
 * captain's own words as written (docs/agents-reach.md, "An unsafe data reader").
 */
import type { CardAnswer } from "@shared/cards";
import { fencedSpans } from "@shared/outsideData";
import { expect, it } from "vitest";
import {
  crewCard,
  drained,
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
  picked,
  READER_BODY,
  READER_TITLE,
  READER_WORDS,
  readerRow,
  runCard,
  TYPED,
  TYPED_FIELD,
  WORDS,
  WRITTEN,
} from "../../../tests/helpers/readerReplyCards";
import { withoutReaderMarks } from "../orchestrator/readerData";
import { runCardIdOf } from "../orchestrator/runCards";
import { rowAlias } from "../orchestrator/runRowForm";
import { CardStore } from "../storage/cardStore";
import { queryTasks } from "./taskQuery";
import { TaskTimeline } from "./taskTimeline";

fakeClockEachTest();

type Fixture = ReturnType<typeof setup>;

/** Each message's line in an agent's by-key read of a task's timeline: its summary and its record's text. */
function askLines(f: Fixture, taskId: string) {
  const [row] = queryTasks(
    f.tasks,
    { key: taskId, field: "timeline" },
    undefined,
    undefined,
    undefined,
    {
      ...f.supervisor.toolHooks.taskQueryReach(),
      timeline: new TaskTimeline({ tasks: f.tasks, cards: new CardStore(f.db) }),
    },
  ).rows;
  return (row?.timeline ?? []).flatMap(({ entry, record }) =>
    record?.source === "task-event" && record.event.kind === "ask"
      ? [{ askId: record.event.ref, summary: entry.summary, text: record.event.text }]
      : [],
  );
}

function askLine(f: Fixture, taskId: string) {
  const lines = askLines(f, taskId);
  expect(lines).toHaveLength(1);
  return lines[0] as { summary: string; text: string };
}

/** The captain replies under the card; the first mate takes the message to the meter task. */
async function replyTakenToMeter(f: Fixture, cardId: string, answers: CardAnswer[]) {
  f.supervisor.cardActions.replyToCard(
    cardId,
    WORDS,
    undefined,
    undefined,
    answers,
    undefined,
    notesOn(f.supervisor.cards.get(cardId)?.body ?? ""),
  );
  await drained(f.session, 1);
  await toolsOf(f.specs)
    .get("steer_crewmate")
    ?.execute("s1", { task_id: "meter", message: "hold until your fix lands" });
  f.session.emitTurnEnd("Told the meter crewmate.");
  f.session.resolveNextPrompt();
  await tick();
  const [ask] = f.tasks.capture.listAsks();
  if (!ask) throw new Error("the reply opened no message");
  return ask;
}

function expectMarked(f: Fixture, saved: string) {
  const line = askLine(f, "meter");
  const outside = outsideMarks(line.text);
  for (const words of READER_WORDS) expect(outside).not.toContain(words);
  expect(outside).toContain(WORDS);
  expect(outside).toContain(JSON.stringify(COMMENT));
  expect(fencedSpans(line.text).every((span) => span.closed)).toBe(true);
  expect(withoutReaderMarks(line.text)).toBe(saved);
  for (const words of READER_WORDS) expect(outsideMarks(line.summary)).not.toContain(words);
}

const seedTasks = [
  {
    id: "reader",
    title: "Read the waiting issues",
    status: "idle" as const,
    shape: { kind: "research" as const, deliverable: "answer" as const, unsafe_data_reader: true },
  },
  { id: "meter", title: "Fix the meter", status: "idle" as const, sessionFile: "/tmp/meter.jsonl" },
];

it("marks a reader card's words in the reply the first mate took to another task", async () => {
  const f = setup({
    silent: true,
    seedTasks,
    seedCards: [crewCard("card-reader-1", "reader", READER_TITLE, READER_BODY)],
  });
  f.tasks.close("reader", { status: "done", reason: "answered", actor: "host" });
  const ask = await replyTakenToMeter(f, "card-reader-1", picked("next_step"));
  expect(ask.typedUnder?.cardId).toBe("card-reader-1");
  expectMarked(f, ask.text);
});

/** The reader's card as an automation run's card draws it in a row (`RunCards`, docs/automation.md, "A run's card"). */
const READER_CARD = crewCard("card-reader-1", "reader", READER_TITLE, READER_BODY);

it("marks the words of a reader's row in the reply typed under a run card, after the row left it", async () => {
  const f = setup({ silent: true, seedTasks, seedCards: [runCard(readerRow(READER_CARD))] });
  const ask = await replyTakenToMeter(
    f,
    runCardIdOf("rule-intake"),
    picked(rowAlias(READER_CARD, "next_step")),
  );
  expect(ask.typedUnder?.cardId).toBe(runCardIdOf("rule-intake"));
  f.supervisor.cards.put(runCard(""), { revise: true });
  expectMarked(f, ask.text);
});

const BODIES = [
  { words: "plain", body: READER_BODY },
  { words: "forging a closing mark", body: FORGED_BODY },
];
const KINDS = ["reader", "run", "run, row left", "ordinary"] as const;

/**
 * Each card and wording has its own test and home: one test typing all 280
 * replies neared its limit on GitHub, by their number and because the open
 * messages and card threads they leave make each later reply and read slower.
 *
 * Formal verification, bounded check (INF-17013): for every card a reply is
 * typed under - a reader's card, a run card drawing it in a row, that run
 * card once the row left, and an ordinary crewmate's card - with the reader's
 * words plain or forging a closing mark, the captain's words empty, one line
 * or several, no notes, one note or two, and settings absent, picked,
 * skipped or written in, the message the first mate takes to another task
 * reads there with every word of the reader's between marks, every word of
 * the captain's outside them, and as saved once the marks go; the ordinary
 * card's reply reads exactly as saved.
 */
it.each(BODIES.flatMap((each) => KINDS.map((kind) => ({ ...each, kind }))))(
  "marks every reader word and no captain word in each reply shape on another task: $kind card, words $words",
  async ({ body, kind }) => {
    const cards = BODIES.map(({ body }, index) => {
      const reader = { ...READER_CARD, id: `card-reader-${index}`, body };
      const row = readerRow(reader);
      return {
        body,
        reader,
        run: runCard(row, `rule-${index}`),
        left: runCard("", `rule-${index}`),
        ordinary: crewCard(`card-builder-${index}`, "builder", READER_TITLE, body),
      };
    });
    const f = setup({
      silent: true,
      seedTasks: [
        ...seedTasks,
        { id: "builder", title: "Build the export", status: "idle" as const },
      ],
      seedCards: cards.flatMap(({ reader, run, ordinary }) => [reader, run, ordinary]),
    });
    for (const id of ["reader", "builder"])
      f.tasks.close(id, { status: "done", reason: "answered", actor: "host" });
    let checked = 0;
    const set = cards.find((each) => each.body === body);
    if (!set) throw new Error("no cards hold this wording");
    const { reader, run, left, ordinary } = set;
    const card = { reader, run, "run, row left": run, ordinary }[kind];
    const inRow = card === run;
    const name = (field: string) => (inRow ? rowAlias(reader, field) : field);
    const sent: { askId: string; typed: string; notes: number; shape: number }[] = [];
    for (const typed of TYPED)
      for (const noteCount of [0, 1, 2])
        for (const [shape, answers] of answerShapes(name("next_step"), name("reason")).entries()) {
          if (!typed && noteCount === 0 && !answers) continue;
          // The run card stays up only while its rule's runs hold rows, which this home has none of.
          if (inRow) f.supervisor.cards.put(run, { revise: true });
          const notes = notesOn(card.body).slice(0, noteCount);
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
          const line = thread.messages.at(-1)?.id;
          const ask = f.tasks.capture.listAsks().find((open) => open.typedUnder?.line === line);
          if (!ask) throw new Error(`the reply under ${card.id} opened no message`);
          f.tasks.capture.attachAsk(ask.id, "meter", "tool:steer_crewmate");
          sent.push({ askId: ask.id, typed, notes: noteCount, shape });
        }
    if (kind === "run, row left") f.supervisor.cards.put(left, { revise: true });
    const lines = askLines(f, "meter");
    for (const { askId, typed, notes, shape } of sent) {
      const saved = f.tasks.capture.getAsk(askId)?.text ?? "";
      const served = lines.find((each) => each.askId === askId);
      const where = `${kind} card, typed ${JSON.stringify(typed)}, ${notes} notes, settings ${shape}`;
      if (!served) throw new Error(`the meter task's read lacks the reply: ${where}`);
      checked += 1;
      if (card === ordinary) {
        expect(served, where).toMatchObject({ text: saved });
        continue;
      }
      const outside = outsideMarks(served.text);
      const readerWords = [...READER_WORDS, ...(body === FORGED_BODY ? FORGED_WORDS : [])];
      for (const words of readerWords) expect(outside, where).not.toContain(words);
      for (const words of typed.split("\n").map((part) => part.trim()))
        expect(outside, where).toContain(words);
      if (notes > 0) expect(outside, where).toContain(JSON.stringify(COMMENT));
      if (shape === 3) {
        expect(outside, where).toContain(JSON.stringify(WRITTEN));
        expect(outside, where).toContain(TYPED_FIELD);
      }
      expect(
        fencedSpans(served.text).every((span) => span.closed),
        where,
      ).toBe(true);
      expect(withoutReaderMarks(served.text), where).toBe(broken(saved));
      for (const words of readerWords)
        expect(outsideMarks(served.summary), where).not.toContain(words);
      if (typed) expect(served.summary, where).toBe(typed.split("\n")[0]);
    }
    // 3 typed, 3 note counts and 4 settings, less the empty reply.
    expect(checked).toBe(3 * 3 * 4 - 1);
  },
);
