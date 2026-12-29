import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  crewCard,
  fakeClockEachTest,
  setup,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/**
 * The rule, from INF-17128 (filed by INF-17102's crewmate): a first mate emit_card with no body
 * that names task_id, related or answering has each carried out, is refused in words with nothing
 * written, or reads in its receipt that the answer mark did nothing, instead of writing only the
 * thread line. review_task_id, refused before the host, is
 * `cardTool.replyAloneReach.bounded.test.ts`'s.
 *
 * Carried out or already so: task_id naming the card's own task, by id or key; related, each task
 * it names linked from the card's record (INF-2714, the captain's "each record shows a related link
 * to my answer") and named in the receipt; answering true on a line that names the captain's
 * message, which that line then answers, or on the first mate's own card already marked answering.
 * On someone else's card, open or closed, answering true with no message named does nothing, and
 * the receipt says so (INF-16917).
 *
 * A bounded check on the real host: eight cards, each state of the three fields below, and
 * answers_message given or left out, each under a fresh captain message nobody has answered. Two
 * cards have no record of their own: a note of the app's, and an automation's card the app took
 * down once it listed nothing, whose thread still takes lines.
 */

const OTHER = { id: "a1000001", title: "Check the export on a second computer" };
const SECOND = { id: "a1000002", title: "Compare the two export formats" };
const ON_TASK = { id: "a1000003", title: "Shorten the export's first step" };
const CREW_TASK = { id: "a1000004", title: "Add the export's progress line" };
const MARKED_TASK = { id: "a1000005", title: "Test the export with no network" };
const UNKNOWN = "INF-404";
const LINE = "Both results are on the card above.";

/** What each card is, typed here and never read from the code: its record, whose it is, its mark. */
type Kind = { name: string; own: boolean; marked: boolean; filed: boolean; closed?: true };
const KINDS: Kind[] = [
  { name: "own answer", own: true, marked: true, filed: true },
  { name: "own note", own: true, marked: false, filed: true },
  { name: "own decision", own: true, marked: false, filed: true },
  { name: "own decision on a task", own: true, marked: false, filed: true },
  { name: "crewmate's note", own: false, marked: false, filed: true },
  { name: "crewmate's answer", own: false, marked: true, filed: true },
  { name: "app's note", own: false, marked: false, filed: false },
  { name: "automation's closed card", own: false, marked: false, filed: false, closed: true },
];

const TASK_IDS = ["absent", "own id", "own key", "other", "unknown"] as const;
const RELATED = ["absent", "one", "same twice and another", "own", "one unknown"] as const;
const ANSWERING = [undefined, false, true] as const;

type Fixture = ReturnType<typeof setup>;

const DECISION = {
  body: "<p>Harbor or Lighthouse.</p>",
  asking: true,
  actions: [
    { id: "harbor", label: "Harbor", default: true },
    { id: "lighthouse", label: "Lighthouse" },
  ],
};

async function emit(f: Fixture, input: Record<string, unknown>): Promise<string> {
  const answer = await toolsOf(f.specs).get("emit_card")?.execute("call", input);
  return answer?.content.map((part) => part.text).join("") ?? "";
}

async function shown(f: Fixture, input: Record<string, unknown>): Promise<string> {
  return (await emit(f, input)).match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
}

async function fixture(): Promise<Fixture> {
  const marked: Card = {
    ...crewCard("card-a1000005-checks", MARKED_TASK.id, "The checks passed", "<p>All four.</p>"),
    answering: true,
  };
  const f = setup({
    silent: true,
    seedTasks: [OTHER, SECOND, ON_TASK, CREW_TASK, MARKED_TASK].map((task) => ({
      ...task,
      status: "idle" as const,
    })),
    seedCards: [
      crewCard("card-a1000004-step", CREW_TASK.id, "The step is ready", "<p>One file.</p>"),
      marked,
    ],
  });
  await f.agent.converse("where do these stand?");
  return f;
}

/** Puts the kind's card up and returns its id. */
async function cardOf(f: Fixture, kind: Kind): Promise<string> {
  const note = { title: `Where it stands: ${kind.name}`, body: "<p>Two of three are done.</p>" };
  const ids: Record<string, () => Promise<string>> = {
    "own answer": () => shown(f, { ...note, answering: true }),
    "own note": () => shown(f, note),
    "own decision": () => shown(f, { ...DECISION, title: "Which project gets the report?" }),
    "own decision on a task": () =>
      shown(f, { ...DECISION, title: "Shorten the first step now?", task_id: ON_TASK.id }),
    "crewmate's note": async () => "card-a1000004-step",
    "crewmate's answer": async () => "card-a1000005-checks",
    "app's note": async () => {
      const id = "card-claude-bypass";
      f.supervisor.cards.hostCards.addSystemNoteCard(id, note.title, note.body);
      return id;
    },
    "automation's closed card": async () => putAutomationCard(f),
  };
  return (await ids[kind.name]?.()) ?? "";
}

function putAutomationCard(f: Fixture): string {
  const id = "card-run-a1000006";
  f.supervisor.cards.put({
    id,
    author: "host",
    priority: 30,
    title: "Outside intake",
    meta: "Automation",
    body: "<p>Three issues came in.</p>",
    actions: [],
    status: "ready",
    createdAt: Date.now(),
  });
  return id;
}

/**
 * The captain writes under the card, and the message waits for its answer. A closed card takes an
 * answer only to the newest message of its latest showing, so it goes up again for each one.
 */
function ask(f: Fixture, kind: Kind, id: string): number {
  if (kind.closed) putAutomationCard(f);
  const asked = f.supervisor.cards.addMessage(id, "captain", "How do these relate?").id;
  if (kind.closed) f.supervisor.cards.takeDown(id, "no-rows-left");
  return asked;
}

/** The card as the record keeps it, whether or not it is still up. */
const kept = (f: Fixture, id: string) => {
  const { title, body, taskId, answering, status } = f.supervisor.cards.stored(id) ?? {};
  return { title, body, taskId, answering, status, up: f.supervisor.cards.get(id) !== undefined };
};
/** Whether the captain's newest message under an open card still waits for its answer. */
const waits = (f: Fixture, id: string) => f.supervisor.cards.get(id)?.awaiting === "answer";
const lines = (f: Fixture, id: string) =>
  f.supervisor.cards.thread(id).messages.filter((message) => message.who === "firstmate");
const relatedFrom = (f: Fixture, id: string) =>
  f.tasks.graph
    .linksFrom(id)
    .filter((link) => link.type === "related")
    .map((link) => link.toId)
    .toSorted();

describe("a first mate's line without a body that names a task or an answer", () => {
  it("carries out each of task_id, related and answering, refuses it in words and writes nothing, or says the mark did nothing", async () => {
    let cases = 0;
    for (const kind of KINDS) {
      const f = await fixture();
      const id = await cardOf(f, kind);
      ask(f, kind, id);
      const card = kept(f, id);
      expect(card, kind.name).toMatchObject({ title: expect.any(String), up: !kind.closed });
      const onTask = card.taskId ?? f.tasks.capture.taskForCard(id)?.id;
      expect(onTask !== undefined, `${kind.name} has a record`).toBe(kind.filed);
      const record = onTask ? f.tasks.get(onTask) : undefined;
      const keyOf = (taskId: string) => f.tasks.get(taskId)?.key ?? "";
      for (const taskId of TASK_IDS)
        for (const related of RELATED)
          for (const answering of ANSWERING)
            for (const answers of [true, false]) {
              if (!record && (taskId.startsWith("own") || related === "own")) continue;
              const names = {
                absent: undefined,
                "own id": record?.id,
                "own key": record?.key,
                other: OTHER.id,
                unknown: UNKNOWN,
              }[taskId];
              const refs = {
                absent: undefined,
                one: [keyOf(OTHER.id)],
                "same twice and another": [keyOf(OTHER.id), OTHER.id, keyOf(SECOND.id)],
                own: [record?.key],
                "one unknown": [keyOf(OTHER.id), UNKNOWN],
              }[related];
              const linked = {
                absent: [],
                one: [OTHER.id],
                "same twice and another": [OTHER.id, SECOND.id],
                own: [],
                "one unknown": [],
              }[related];
              const reasons = [
                ...(taskId === "other" || taskId === "unknown"
                  ? [`task_id "${names}" is not the task this card is on`]
                  : []),
                ...(related === "one unknown" ? [`unknown related task "${UNKNOWN}"`] : []),
                ...(!kind.filed && linked.length
                  ? ["this card has no task record to link related to"]
                  : []),
                ...(answering && !answers && kind.own && !kind.marked
                  ? ["answering marks a card as the captain's answer"]
                  : []),
              ];
              const where = `${kind.name}: task_id ${taskId}, related ${related}, answering ${answering}, answers_message ${answers}`;
              const asked = ask(f, kind, id);
              const written = lines(f, id).length;
              const call = emit(f, {
                id,
                reply: LINE,
                ...(names ? { task_id: names } : {}),
                ...(refs ? { related: refs } : {}),
                ...(answering === undefined ? {} : { answering }),
                ...(answers ? { answers_message: asked } : {}),
              });
              const said = await call.catch((caught: Error) => caught.message);
              for (const reason of reasons) expect(said, where).toContain(reason);
              expect(said.startsWith("Card refused: "), where).toBe(reasons.length > 0);
              expect(said.endsWith("Nothing was written."), where).toBe(reasons.length > 0);
              expect(lines(f, id).length - written, where).toBe(reasons.length ? 0 : 1);
              const ends = answers && reasons.length === 0;
              if (ends) expect(lines(f, id).at(-1)?.answersMessage, where).toBe(asked);
              expect(waits(f, id), where).toBe(!kind.closed && !ends);
              expect(said.includes("ends that question"), where).toBe(!kind.closed && ends);
              if (ends)
                expect(said, where).toContain(
                  kind.closed
                    ? "a dated clarification on the closed card"
                    : `it answers the captain's message ${asked} and ends that question.`,
                );
              expect(
                said.includes(
                  "Your answering true did nothing: a line on someone else's card marks no answer.",
                ),
                where,
              ).toBe(answering === true && !answers && !kind.own && reasons.length === 0);
              const links = reasons.length ? [] : linked;
              if (record) expect(relatedFrom(f, record.id), where).toEqual(links.toSorted());
              const receipt = `Linked to this card's record as related: ${links.map(keyOf).join(", ")}.`;
              expect(said.includes("Linked to"), where).toBe(links.length > 0);
              if (links.length) expect(said, where).toContain(receipt);
              expect(kept(f, id), `${where}: the card stays as it is`).toEqual(card);
              for (const toId of links)
                f.tasks.graph.unlink(record?.id ?? "", toId, "related", "firstmate");
              cases += 1;
            }
    }
    expect(cases).toBe(6 * 150 + 2 * 72);
  });

  for (const [mark, value] of [
    ["signs_off", true],
    ["settles", "Harbor"],
    ["puts_off", { kind: "word" }],
  ] as const)
    it(`links related beside ${mark}, and a refused task_id leaves the card up with no line`, async () => {
      const f = await fixture();
      const kind = KINDS[mark === "signs_off" ? 0 : 2] as Kind;
      const id = await cardOf(f, kind);
      const asked = ask(f, kind, id);
      const record = f.tasks.capture.taskForCard(id)?.id ?? "";
      const call = {
        id,
        reply: LINE,
        answers_message: asked,
        related: [OTHER.id],
        [mark]: value,
      };
      await expect(emit(f, { ...call, task_id: SECOND.id })).rejects.toThrow(
        /is not the task this card is on.*Nothing was written\.$/,
      );
      expect(f.supervisor.cards.get(id)).toBeDefined();
      expect(lines(f, id)).toEqual([]);
      expect(relatedFrom(f, record)).toEqual([]);
      const said = await emit(f, call);
      expect(said).toContain(
        `Linked to this card's record as related: ${f.tasks.get(OTHER.id)?.key}.`,
      );
      expect(f.supervisor.cards.get(id)).toBeUndefined();
      expect(lines(f, id).map((line) => line.text)).toEqual([LINE]);
      expect(relatedFrom(f, record)).toEqual([OTHER.id]);
    });
});

/** A crewmate's card that closed: its task's record stays, and its thread still takes lines. */
const CLOSED_NOTE: Kind = {
  name: "crewmate's closed note",
  own: false,
  marked: false,
  filed: true,
  closed: true,
};
const OTHERS = [...KINDS.filter((kind) => !kind.own), CLOSED_NOTE];

/** Puts someone else's card up as its writer reads it, with a revision to name. */
function raise(f: Fixture, kind: Kind, id: string): void {
  if (kind.name === "automation's closed card") putAutomationCard(f);
  else if (kind === CLOSED_NOTE)
    f.supervisor.cards.put(crewCard(id, CREW_TASK.id, "The step shipped", "<p>One file.</p>"));
  else f.supervisor.cards.put(f.supervisor.cards.get(id) as Card);
}

/** Without `revises` the write names no expected_revision, so only its reply is written. */
type Write = { revises?: "new words" | "the same words"; reply: boolean; answers: boolean };
const WRITES: Write[] = [
  { reply: true, answers: true },
  { reply: true, answers: false },
  ...(["new words", "the same words"] as const).flatMap((revises) =>
    [true, false].flatMap((reply) => [true, false].map((answers) => ({ revises, reply, answers }))),
  ),
];
const ASKS_AGAIN = { card: "card-a1000004-old", why: "The file moved." };
const MARKS = [
  { call: {}, named: [] },
  { call: { holds_place: false }, named: [] },
  { call: { holds_place: true }, named: ["holds_place"] },
  { call: { asks_again: ASKS_AGAIN }, named: ["asks_again"] },
  {
    call: { holds_place: true, asks_again: ASKS_AGAIN },
    named: ["holds_place", "asks_again"],
  },
];

/**
 * The rule, from INF-17157 (filed by INF-17128's crewmate): a first mate emit_card with a body on a
 * card it did not write that names related, answering, holds_place or asks_again has each carried
 * out, is refused in words with nothing written, or, where it lands as a line, reads in its receipt
 * that the answer mark did nothing (INF-16917), instead of being written without it.
 *
 * Carried out or already so: related, each task linked from the card's record and named in the
 * receipt; answering true on a reply naming the captain's message, which it then answers, or on a
 * revision of a card already marked, whose mark stays. holds_place true and asks_again are the
 * card author's own, so they are always refused.
 *
 * A bounded check on the real host: five cards of someone else's, a line and each revision with or
 * without a reply and answers_message, and each state of the four fields below, each under a fresh
 * captain message nobody has answered.
 */
describe("a first mate's write with a body on a card it did not write", () => {
  it("carries out related and answering, refuses what it cannot carry out and writes nothing, or says the mark did nothing", async () => {
    let cases = 0;
    for (const kind of OTHERS)
      for (const write of WRITES) {
        // A host for each write keeps the thread every case reads short.
        const f = await fixture();
        const id = kind === CLOSED_NOTE ? "card-a1000004-shipped" : await cardOf(f, kind);
        const other = f.tasks.get(OTHER.id)?.key ?? "";
        for (const related of ["absent", "one", "one unknown"] as const)
          for (const answering of [undefined, true])
            for (const { call, named } of MARKS) {
              const { revises, reply, answers } = write;
              const answersThem = reply && answers;
              const reasons = [
                ...(related === "one unknown" ? [`unknown related task "${UNKNOWN}"`] : []),
                ...(related === "one" && !kind.filed
                  ? ["this card has no task record to link related to"]
                  : []),
                ...(named.length ? [`${named.join(", ")} belong to the card's own author`] : []),
                ...(revises && kind.closed ? ["the card is closed"] : []),
                ...(revises && !kind.closed && !kind.filed ? ["the app wrote this card"] : []),
                ...(revises && answering && !answersThem && !kind.marked
                  ? ["answering marks a card of your own as the captain's answer"]
                  : []),
              ];
              const where = `${kind.name}: ${revises ?? "a line"}, reply ${reply}, answers_message ${answers}, related ${related}, answering ${answering}, ${JSON.stringify(call)}`;
              raise(f, kind, id);
              const asked = f.supervisor.cards.addMessage(id, "captain", "Which file is it?").id;
              if (kind.closed) f.supervisor.cards.takeDown(id, "no-rows-left");
              const card = kept(f, id);
              const revision = f.supervisor.cards.cardRead(id)?.revision;
              expect(revision, where).toBeTruthy();
              const written = lines(f, id).length;
              const body = revises === "the same words" ? card.body : `<p>File ${cases}.</p>`;
              const said = await emit(f, {
                id,
                title: card.title,
                body,
                ...(revises ? { expected_revision: revision } : {}),
                ...(reply ? { reply: LINE } : {}),
                ...(answers ? { answers_message: asked } : {}),
                ...(related === "absent" ? {} : { related: [other] }),
                ...(related === "one unknown" ? { related: [other, UNKNOWN] } : {}),
                ...(answering ? { answering } : {}),
                ...call,
              }).catch((caught: Error) => caught.message);

              const refused = reasons.length > 0;
              expect(/^(Card refused: |Nothing changed on card )/.test(said), where).toBe(refused);
              if (refused)
                expect(
                  reasons.some((reason) => said.includes(reason)),
                  `${where}: ${said}`,
                ).toBe(true);
              expect(lines(f, id).length - written, where).toBe(!refused && reply ? 1 : 0);
              const revised = !refused && revises === "new words";
              expect(kept(f, id), where).toEqual({ ...card, ...(revised ? { body } : {}) });
              const ends = !refused && answersThem;
              if (ends) expect(lines(f, id).at(-1)?.answersMessage, where).toBe(asked);
              expect(waits(f, id), where).toBe(!kind.closed && !ends);
              const comment = !refused && reply && !answers && revises !== "new words";
              expect(said.includes("Your answering true did nothing"), where).toBe(
                comment && answering === true,
              );
              const record = card.taskId ?? "";
              const links = !refused && related === "one" ? [OTHER.id] : [];
              expect(relatedFrom(f, record), where).toEqual(links);
              expect(
                said.includes(`Linked to this card's record as related: ${other}.`),
                where,
              ).toBe(links.length > 0);
              for (const toId of links) f.tasks.graph.unlink(record, toId, "related", "firstmate");
              cases += 1;
            }
      }
    expect(cases).toBe(5 * 300);
  });
});

/**
 * The rule, from INF-18081 (filed by INF-17157's crewmate): a first mate emit_card with a body on a
 * card it did not write, naming no expected_revision so that it lands as a thread line, either acts
 * on each of task_id, review_task_id, its title, body and choices and answering, or is refused in
 * words with nothing written, or its receipt names each one the line left out.
 *
 * Carried out or already so: task_id naming the card's own task, and answering true on a line that
 * answers the captain's message. Refused: task_id naming another task, as on a line without a body,
 * and review_task_id, which labels the findings only a card's own body relays. Named as left out: a
 * title, body or choices that differ from the card's, and answering true on a line that answers
 * nothing.
 *
 * A bounded check on the real host: five cards of someone else's, and each state of the seven
 * fields below, each under a fresh captain message nobody has answered.
 */
describe("a first mate's write with a body that lands as a line on a card it did not write", () => {
  it("acts on task_id, review_task_id and answering, refuses what it cannot, or names each part the line left out", async () => {
    let cases = 0;
    for (const kind of OTHERS)
      for (const taskId of ["absent", "own", "other"] as const) {
        if (taskId === "own" && !kind.filed) continue;
        // A host for each card and task_id keeps the thread every case reads short.
        const f = await fixture();
        const id = kind === CLOSED_NOTE ? "card-a1000004-shipped" : await cardOf(f, kind);
        for (const review of [false, true])
          for (const title of ["same", "new"] as const)
            for (const body of ["same", "new"] as const)
              for (const choices of ["none", "new"] as const)
                for (const answering of [undefined, true])
                  for (const answers of [false, true]) {
                    raise(f, kind, id);
                    const asked = f.supervisor.cards.addMessage(id, "captain", "Which file?").id;
                    if (kind.closed) f.supervisor.cards.takeDown(id, "no-rows-left");
                    const card = kept(f, id);
                    const record = card.taskId ?? f.tasks.capture.taskForCard(id)?.id;
                    const named = { absent: undefined, own: record, other: OTHER.id }[taskId];
                    const reasons = [
                      ...(taskId === "other"
                        ? [`task_id "${named}" is not the task this card is on`]
                        : []),
                      ...(review
                        ? ["review_task_id belongs to the card's own task and author"]
                        : []),
                    ];
                    const leftOut = [
                      ...(title === "new" ? ["title"] : []),
                      ...(body === "new" ? ["body"] : []),
                      ...(choices === "new" ? ["choices"] : []),
                    ];
                    const where = `${kind.name}: task_id ${taskId}, review_task_id ${review}, title ${title}, body ${body}, choices ${choices}, answering ${answering}, answers_message ${answers}`;
                    const written = lines(f, id).length;
                    const said = await emit(f, {
                      id,
                      title: title === "same" ? card.title : `Changed ${cases}`,
                      body: body === "same" ? card.body : `<p>File ${cases}.</p>`,
                      reply: LINE,
                      ...(named ? { task_id: named } : {}),
                      ...(review ? { review_task_id: OTHER.id } : {}),
                      ...(choices === "new" ? { actions: DECISION.actions, asking: true } : {}),
                      ...(answering ? { answering } : {}),
                      ...(answers ? { answers_message: asked } : {}),
                    }).catch((caught: Error) => caught.message);

                    const refused = reasons.length > 0;
                    expect(/^(Card refused: |Nothing changed on card )/.test(said), where).toBe(
                      refused,
                    );
                    if (refused)
                      expect(
                        reasons.some((reason) => said.includes(reason)),
                        `${where}: ${said}`,
                      ).toBe(true);
                    expect(lines(f, id).length - written, where).toBe(refused ? 0 : 1);
                    expect(kept(f, id), `${where}: the card stays as it is`).toEqual(card);
                    const ends = !refused && answers;
                    if (ends) expect(lines(f, id).at(-1)?.answersMessage, where).toBe(asked);
                    expect(waits(f, id), where).toBe(!kind.closed && !ends);
                    const sentence = `so the ${leftOut.join(", ")} you sent were left out`;
                    expect(said.includes("you sent were left out"), `${where}: ${said}`).toBe(
                      !refused && leftOut.length > 0,
                    );
                    if (!refused && leftOut.length) expect(said, where).toContain(sentence);
                    expect(
                      said.match(/Your answering true did nothing/g)?.length ?? 0,
                      `${where}: ${said}`,
                    ).toBe(!refused && !answers && answering ? 1 : 0);
                    cases += 1;
                  }
      }
    expect(cases).toBe((5 * 3 - 2) * 64);
  });
});
