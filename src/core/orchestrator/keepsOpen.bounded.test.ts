import { type Card, splitMergeClosesLine } from "@shared/cards";
import type { DecisionCards } from "@shared/decisionCards";
import {
  APPROVAL_ROW_LIMIT,
  type BuildRowAsk,
  type ForgeWriteAsk,
  type IntegrationAsk,
  type WebReadAsk,
} from "@shared/writeAsk";
import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  completionBody,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { APPROVED, approved } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The rule, from the approved plan for outside #1940: a task never closes on
 * the captain's choice or merge, or on the first mate's own drop, while
 * another card on it still asks the captain. A crewmate's or first mate's
 * question asks, and so does the app's approval card when a row waiting on the
 * task, one on a later card included, would send or change something. A read, a web page, a note or a card the
 * captain put off holds no answer and no merge. An approval that only reads
 * still holds the first mate's own drop, as it holds its close as done.
 *
 * A bounded check: every kind of waiting card below, beside every way below
 * of ending the task's other card or the task itself, each a case of its own
 * on the real supervisor. Each case also reads what its way did, so one that
 * never ended its card cannot pass as a task held open.
 */

fakeCrewTimersEachTest();

type Harness = Pick<ReturnType<typeof setup>, "supervisor" | "tasks" | "specs">;

const QUESTION = {
  id: "private",
  title: "Make the repository private?",
  // Recommends no answer, so the app's automatic choice leaves it waiting.
  body: `<p>It hides the repository from everyone else.</p>
<fieldset data-inf-options-only><legend>When</legend>
<label><input type="radio" name="when" value="now" required> Now</label>
<label><input type="radio" name="when" value="later" required> After the split</label>
</fieldset>`,
  asking: true,
  actions: [
    { id: "make-private", label: "Make it private", default: true },
    { id: "leave", label: "Leave it public" },
  ],
};

function integrationAsk(effect: IntegrationAsk["effect"] | undefined, nth = 1): IntegrationAsk {
  return {
    id: `ia${String(nth).padStart(10, "0")}`,
    kind: "integration",
    integration: "mcp-notes",
    connection: "mcp-notes#1",
    place: "Notes",
    action: "note",
    label: "Use a note",
    description: "Uses a note.",
    ...(effect ? { effect } : {}),
    reason: "The split needs it.",
    signature: `note-${nth}`,
    input: JSON.stringify({ text: `Part ${nth}` }),
    at: nth,
  } as IntegrationAsk;
}
const FORGE_WRITE: ForgeWriteAsk = {
  id: "fw0000000001",
  kind: "github",
  host: "github.com",
  place: "GitHub",
  via: "project",
  method: "POST",
  path: "repos/octo/meter/issues/152/comments",
  body: JSON.stringify({ body: "Fixed in the next version." }),
  at: 1,
};
const PAGE: WebReadAsk = {
  id: "wr0000000001",
  kind: "web",
  url: "https://forum.meter.example/t/idle?from=12",
  place: "forum.meter.example",
  at: 1,
};
const OFFER: BuildRowAsk = {
  id: "br0000000001",
  kind: "build",
  place: "GitHub",
  issue: 152,
  issueUrl: "https://github.com/octo/meter/issues/152",
  start: "reproduce",
  title: "Reproduce the stuck sync",
  goal: "The stuck sync is reproduced or ruled out.",
  why: "The reporter says sync stops after sleep.",
  at: 1,
};

const integration = (effect: IntegrationAsk["effect"] | undefined) => (h: Harness, id: string) => {
  const ask = integrationAsk(effect);
  h.tasks.delivery.keepWriteAsk(id, ask);
  h.supervisor.integrationAsks.askIntegration(id, ask);
};
const row = (ask: ForgeWriteAsk | WebReadAsk | BuildRowAsk) => (h: Harness, id: string) => {
  h.tasks.delivery.keepWriteAsk(id, ask);
  h.supervisor.integrationAsks.askForge(id, ask);
};

/**
 * A send past a full approval card: it waits on a later card, not up while
 * this one is. The rows between the first and the last are kept naming the
 * card already, since each arrival draws every row again.
 */
const beyondTheCard = (h: Harness, id: string) => {
  const raise = (nth: number, effect: IntegrationAsk["effect"]) => {
    const ask = integrationAsk(effect, nth);
    h.tasks.delivery.keepWriteAsk(id, ask);
    h.supervisor.integrationAsks.askIntegration(id, ask);
    return h.tasks.get(id)?.delivery?.writeAsks?.find((kept) => kept.id === ask.id)?.card;
  };
  const full = raise(1, "reads");
  for (let nth = 2; nth < APPROVAL_ROW_LIMIT; nth++)
    h.tasks.delivery.keepWriteAsk(id, { ...integrationAsk("reads", nth), card: full });
  raise(APPROVAL_ROW_LIMIT, "reads");
  const later = raise(APPROVAL_ROW_LIMIT + 1, "sends");
  const up = h.supervisor.cards.snapshot().filter((card) => card.author === "host");
  if (up.length !== 1 || up[0]?.id !== full)
    throw new Error("the full approval card is not up alone");
  if (!later || later === full) throw new Error("the send joined the full card");
};

const putOff = async (h: Harness, taskId: string) => {
  await h.specs[0]?.onCard?.({
    ...QUESTION,
    body: "<p>It hides the repository from everyone else.</p>",
    actions: [
      ...QUESTION.actions,
      { id: "later", label: "Not until I ask", until: { kind: "word" } },
    ],
  } as never);
  const card = h.supervisor.cards
    .snapshot()
    .find((entry) => entry.taskId === taskId && entry.title === QUESTION.title);
  // The card service's own resolution, since a click waits for the turn that put the card up to end.
  h.supervisor.cards.resolve(card as Card, "later", "later");
  if (h.supervisor.cards.snapshot().some((entry) => entry.id === card?.id))
    throw new Error("the card put off is still up");
};

type Waiting = {
  what: string;
  asks: boolean;
  /** Holds the first mate's own drop, where that differs from `asks`. */
  holdsDrop?: true;
  /** Leaves no card up. */
  noCard?: true;
  raise: (h: Harness, taskId: string) => unknown;
};
const WAITING: readonly Waiting[] = [
  { what: "a crewmate's question", asks: true, raise: (h) => h.specs[0]?.onCard?.(QUESTION) },
  {
    what: "a first mate's question",
    asks: true,
    raise: (h, taskId) => h.supervisor.addFirstmateCard({ ...QUESTION, taskId }),
  },
  { what: "an approval that changes something", asks: true, raise: integration("changes") },
  { what: "an approval that sends something", asks: true, raise: integration("sends") },
  { what: "an approval that names no effect", asks: true, raise: integration(undefined) },
  { what: "a write where the project lives", asks: true, raise: row(FORGE_WRITE) },
  { what: "an offer to start work", asks: true, raise: row(OFFER) },
  { what: "a send waiting on a later approval card", asks: true, raise: beyondTheCard },
  {
    what: "an approval that only reads",
    asks: false,
    holdsDrop: true,
    raise: integration("reads"),
  },
  { what: "a web page to open", asks: false, raise: row(PAGE) },
  {
    what: "a note",
    asks: false,
    raise: (h) =>
      h.specs[0]?.onCard?.({
        id: "fyi",
        title: "The split is measured",
        body: "<p>Two parts.</p>",
        actions: [],
      }),
  },
  { what: "a card the captain put off", asks: false, noCard: true, raise: putOff },
  { what: "nothing", asks: false, noCard: true, raise: () => undefined },
];

const PLAN = {
  id: "plan",
  title: "Split the repository in two",
  body: "<p>I recommend splitting it.</p>",
  asking: true,
  actions: [
    { id: "approve", label: "Approve and build", default: true },
    { id: "later", label: "Leave it whole" },
  ],
};
const ANSWER = {
  id: "plan",
  title: "How the split went",
  body: "<p>The split holds.</p>",
  actions: [],
  answering: true,
};

type Started = Awaited<ReturnType<typeof started>>;
async function started(
  waiting: Waiting,
  given: { answer: boolean; card?: object; decisionCards?: DecisionCards },
) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  // The app chooses only on a project's task (`decisionCards`).
  if (given.decisionCards) {
    seedProject(h.db, {
      id: "meter",
      name: "meter",
      path: scratchDir("infinitary-meter-"),
      origin: "https://github.com/meter-co/meter.git",
      delivery: "direct-pr",
    });
    h.repos.configure("meter", { decisionCards: given.decisionCards });
  }
  const { taskId } = await h.supervisor.intake.commission({
    title: "Split the repository",
    ...(given.decisionCards ? { repoId: "meter" } : {}),
    intent: {
      ...intentOf("split it and make it private"),
      ...(given.answer ? { constraints: [{ kind: "read-only" as const }] } : {}),
    },
  });
  await tick();
  await waiting.raise(h, taskId);
  const other = h.supervisor.cards.snapshot().find((card) => card.taskId === taskId)?.id;
  if (!waiting.noCard && !other) throw new Error(`${waiting.what} drew no card`);
  // Only a task's newest card can be its answer, and the clock stands still here.
  vi.setSystemTime(Date.now() + 1_000);
  if (given.card) await h.specs[0]?.onCard?.(given.card as never);
  // Read before the turn ends, when the app's automatic choice takes the card down.
  const cardId = h.supervisor.cards
    .snapshot()
    .find((card) => card.taskId === taskId && card.id !== other)?.id as string;
  await endTurn(crewmate, taskId, "The cards are up.");
  await tick();
  return { ...h, crewmate, taskId, cardId };
}

function answered(h: Started, how: { settles: string } | { signsOff: true }) {
  h.supervisor.cardActions.replyToCard(h.cardId, "split it, that is all");
  return h.specs[0]?.onReply?.({
    cardId: h.cardId,
    text: "The split is settled.",
    answersMessage: askedOn(h.supervisor, h.cardId),
    ...how,
  });
}

const settle = async () => {
  for (let turn = 0; turn < 8; turn++) await tick();
};

/** Where the task stands after a way ran, and what the way did: how its card ended, or whether the drop took. */
type Outcome = { status: string | undefined; did: unknown };
type Way = { how: string; run: (waiting: Waiting) => Promise<Outcome> };
const onAnswerTask = (
  how: string,
  given: { card: object; decisionCards?: DecisionCards },
  end: (h: Started) => unknown,
): Way => ({
  how,
  run: async (waiting) => {
    const h = await started(waiting, { answer: true, ...given });
    await end(h);
    await settle();
    return { status: h.tasks.get(h.taskId)?.status, did: h.cardStore.ending(h.cardId) };
  },
});
const drop = (
  how: string,
  input: { actor: "firstmate" | "captain"; reason: "discarded" | "cancelled"; confirm?: true },
): Way => ({
  how,
  run: async (waiting) => {
    const h = await started(waiting, { answer: false });
    const result = await h.supervisor.settling.drops.drop(h.taskId, input);
    await settle();
    return { status: h.tasks.get(h.taskId)?.status, did: result.ok };
  },
});

/** Each way an answer task's card ends, with the ending its row keeps whether or not the task closes. */
const ANSWERS: readonly { way: Way; ending: object }[] = [
  {
    way: onAnswerTask("the captain's choice", { card: PLAN }, (h) =>
      h.supervisor.cardActions.act(h.cardId, "approve"),
    ),
    ending: { how: "chose", by: "captain", choice: "approve" },
  },
  {
    way: onAnswerTask(
      "the app's automatic choice",
      { card: PLAN, decisionCards: "choose" },
      () => {},
    ),
    ending: { how: "chose", by: "host", choice: "approve" },
  },
  {
    way: onAnswerTask("Done on the answer", { card: ANSWER }, (h) =>
      h.supervisor.pressNote(h.cardId),
    ),
    ending: { how: "answer-done", by: "captain" },
  },
  {
    way: onAnswerTask("a reply that settles the card", { card: PLAN }, (h) =>
      answered(h, { settles: "split it" }),
    ),
    ending: { how: "settled", by: "crewmate" },
  },
  {
    way: onAnswerTask("a reply that signs the answer off", { card: ANSWER }, (h) =>
      answered(h, { signsOff: true }),
    ),
    ending: { how: "signed-off", by: "crewmate" },
  },
];

const OWN_DROP = drop("the first mate's own drop", { actor: "firstmate", reason: "discarded" });

/** The captain's own word to drop, which no waiting card holds. */
const NEVER_HELD: readonly Way[] = [
  drop("the first mate's confirmed drop", {
    actor: "firstmate",
    reason: "discarded",
    confirm: true,
  }),
  drop("the captain's drop", { actor: "captain", reason: "cancelled" }),
];

describe("a task stays open while another card on it still asks the captain", () => {
  for (const waiting of WAITING)
    describe(`beside ${waiting.what}`, () => {
      for (const { way, ending } of ANSWERS)
        it(`on ${way.how}`, async () => {
          expect(await way.run(waiting)).toEqual({
            status: waiting.asks ? "active" : "done",
            did: ending,
          });
        });

      it(`on ${OWN_DROP.how}`, async () => {
        const held = waiting.asks || waiting.holdsDrop === true;
        expect(await OWN_DROP.run(waiting)).toEqual({
          status: held ? "active" : "dropped",
          did: !held,
        });
      });

      for (const way of NEVER_HELD)
        it(`on ${way.how}`, async () => {
          expect(await way.run(waiting)).toEqual({ status: "dropped", did: true });
        });

      it("on the captain's merge, as its card says", async () => {
        const h = await approved({ checkWatch: true });
        await h.supervisor.steer.steerCrewmate(h.taskId, "offer the merge");
        await waiting.raise(h, h.taskId);
        await h.specs[0]?.onCard?.({
          id: h.card.id,
          requiredActions: [],
          title: "Ready to merge",
          body: completionBody("<p>The pull request is ready.</p>"),
          actions: [{ id: "merge", default: true, effect: { kind: "merge", after: "close" } }],
        } as never);
        h.crewmate.finishPrompt();
        await tick();
        const card = h
          .cards()
          .find((entry) => entry.actions.some((action) => action.effect?.kind === "merge"));
        const saved = h.supervisor.cards.get(card?.id as string)?.body ?? "";
        expect(splitMergeClosesLine(saved)).toMatchObject({
          words: expect.any(String),
          closes: !waiting.asks,
        });
        h.supervisor.cardActions.act(card?.id as string, "merge");
        await vi.waitFor(() => expect(h.forge.merges).toEqual([APPROVED]));
        await settle();
        expect(h.tasks.get(h.taskId)?.status).toBe(waiting.asks ? "active" : "done");
      });
    });

  it("closes a review on its answer while the reviewer's other question waits on the builder", async () => {
    const h = setup(fakeCrewmate());
    seedTask(h.tasks, { id: "builder", title: "Split the repository", status: "idle" });
    seedTask(h.tasks, {
      id: "review",
      title: "Review the split",
      status: "idle",
      parentId: "builder",
      shape: {
        kind: "review",
        kind_source: "host:review",
        basis: "builder",
        deliverable: "answer",
      },
    });
    const [first, second] = [PLAN, QUESTION].map((card) =>
      h.supervisor.cards.emitCrewmateCard("review", card, "Scripted model"),
    ) as [string, string];
    h.supervisor.cards.resolve(h.supervisor.cards.get(first) as Card, "approve", "approve");
    await settle();
    expect(h.cardStore.ending(first)).toEqual({ how: "chose", by: "captain", choice: "approve" });
    expect(h.supervisor.cards.get(second)?.title).toBe(QUESTION.title);
    expect(h.tasks.get("review")?.status).toBe("done");
  });
});
