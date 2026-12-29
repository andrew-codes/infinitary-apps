import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  handedCard,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { firstmateUpdateTask } from "../../../tests/helpers/firstmateUpdateTask";
import { GUARD, plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { renderWake } from "./wakes";

/**
 * What a held answer still does, from the approved plan for outside #1940:
 * "Your choice still acts at once. The task closes when you answer its last
 * card." Which cards hold which close is `keepsOpen.bounded.test.ts`'s.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const PLAN = {
  id: "plan",
  title: "Split the repository in two",
  body: "<p>I recommend splitting it.</p>",
  asking: true,
  actions: [
    { id: "approve", label: "Approve and build", default: true },
    { id: "whole", label: "Leave it whole" },
  ],
};
const PRIVATE = {
  id: "private",
  title: "Make the repository private?",
  body: "<p>You asked me to make it private. It hides it from everyone else.</p>",
  asking: true,
  actions: [
    { id: "make-private", label: "Make it private", default: true },
    { id: "leave", label: "Leave it public" },
  ],
};
const ANSWER = {
  id: "answer",
  title: "How the split went",
  body: "<p>The split holds.</p>",
  actions: [],
  answering: true,
};

const settle = async () => {
  for (let turn = 0; turn < 8; turn++) await tick();
};

async function answerTask(...cards: { title: string; actions?: unknown[] }[]) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  h.supervisor.setFirstmateHooks({
    notifyOp: (wake, origin, ref) => {
      h.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
    },
    retryConverse: vi.fn(),
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Split the repository",
    intent: {
      ...intentOf("split it and make it private"),
      constraints: [{ kind: "read-only" }],
    },
  });
  await tick();
  for (const card of cards) {
    // Only a task's newest card can be its answer, and the clock stands still here.
    vi.setSystemTime(Date.now() + 1_000);
    await h.specs[0]?.onCard?.(card as never);
  }
  await endTurn(crewmate, taskId, "The cards are up.");
  await tick();
  const idOf = (title: string) =>
    h.supervisor.cards.snapshot().find((card) => card.taskId === taskId && card.title === title)
      ?.id as string;
  const wakesBefore = h.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id);
  const promptsBefore = crewmate.promptCalls.length;
  return {
    ...h,
    taskId,
    crewmate,
    idOf,
    status: () => {
      const record = h.tasks.get(taskId);
      return { status: record?.status, closedReason: record?.closedReason };
    },
    /** What the first mate and the crewmate heard since the cards went up. */
    firstmateHeard: () =>
      h.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .filter((row) => !wakesBefore.includes(row.id))
        .map(renderWake),
    crewmateHeard: () => crewmate.promptCalls.slice(promptsBefore).map(String),
  };
}

describe("a choice on an answer task while another of its cards still asks", () => {
  it("reaches the first mate and the crewmate once each, naming the card still up, which still works", async () => {
    const h = await answerTask(PRIVATE, PLAN);
    const waiting = h.idOf(PRIVATE.title);
    const plan = h.idOf(PLAN.title);
    h.supervisor.cardActions.act(plan, "approve");
    await settle();

    const heard = h.firstmateHeard();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain('"event":"answer_task_chosen"');
    expect(heard[0]).toContain('"label":"Approve and build"');
    expect(heard[0]).toContain(
      `"still_asks":{"id":"${waiting}","title":"Make the repository private?"}`,
    );
    // Its own card's offer and answers, whichever card is answered after it.
    expect(heard[0]).toContain(`"read_card":{"tool":"open_work","arguments":{"card":"${plan}"}}`);
    const steered = h.crewmateHeard();
    expect(steered).toHaveLength(1);
    expect(steered[0]).toContain('the user chose "Approve and build" (approve)');
    expect(steered[0]).toContain(`its card "Make the repository private?" (${waiting}) still asks`);
    expect(h.supervisor.cards.shown(waiting)?.actions.map((action) => action.label)).toEqual(
      expect.arrayContaining(["Make it private", "Leave it public"]),
    );

    await endTurn(h.crewmate, h.taskId, "The other card stays up.");
    h.supervisor.cardActions.act(waiting, "make-private");
    await settle();
    expect(h.status()).toEqual({ status: "done", closedReason: "answered" });
    // The first choice, unread until now, outlives the task's close.
    const all = h.firstmateHeard().join("\n");
    expect(all).toContain('"event":"answer_task_chosen"');
    expect(all).toContain('"event":"answer_task_closed"');
    expect(all).toContain('"label":"Make it private"');
  });

  it("tells the crewmate alone of Done on its answer, and closes on the last card", async () => {
    const h = await answerTask(PRIVATE, ANSWER);
    const waiting = h.idOf(PRIVATE.title);
    // Done carries no hint, which would promise a close, while the other card holds the task.
    expect(h.supervisor.cards.shown(h.idOf(ANSWER.title))?.noteDone).toMatchObject({
      label: "Done",
      restWords: "",
      closesTask: false,
    });
    h.supervisor.pressNote(h.idOf(ANSWER.title));
    await settle();
    expect(h.firstmateHeard()).toEqual([]);
    const steered = h.crewmateHeard();
    expect(steered).toHaveLength(1);
    expect(steered[0]).toContain('The captain pressed Done on your answer "How the split went"');
    expect(steered[0]).toContain(waiting);

    await endTurn(h.crewmate, h.taskId, "The other card stays up.");
    h.supervisor.cardActions.act(waiting, "leave");
    await settle();
    expect(h.status()).toEqual({ status: "done", closedReason: "answered" });
  });

  it("lets the first mate close it as answered once the waiting card is withdrawn", async () => {
    const h = await answerTask(PRIVATE, PLAN);
    h.supervisor.cardActions.act(h.idOf(PLAN.title), "approve");
    await settle();
    const early = await h.supervisor.settling.done.close(h.taskId, {
      why: "answered",
      evidence: "They approved the split.",
    });
    expect(early.ok).toBe(false);
    h.supervisor.cards.close(
      h.idOf(PRIVATE.title),
      { kind: "crewmate", taskId: h.taskId },
      "The approval settled it too.",
    );
    await h.specs[0]?.onReport?.("The approval settled both questions.", undefined, {
      finished: true,
    });
    await endTurn(h.crewmate, h.taskId, "The approval settled the private question too.");
    const closed = await h.supervisor.settling.done.close(h.taskId, {
      why: "answered",
      evidence: "They approved the split.",
    });
    expect(closed).toMatchObject({ ok: true });
    expect(h.status()).toEqual({ status: "done", closedReason: "answered" });
  });
});

describe("the first mate's own drop while a card still asks", () => {
  it("names the card and the way through", async () => {
    const h = await answerTask(PRIVATE);
    const refused = await h.supervisor.settling.drops.drop(h.taskId, {
      actor: "firstmate",
      reason: "discarded",
    });
    expect(refused).toMatchObject({
      ok: false,
      text: expect.stringContaining(
        `its card "Make the repository private?" (${h.idOf(PRIVATE.title)}) still asks the captain`,
      ),
    });
    expect(refused).toMatchObject({
      text: expect.stringContaining("Pass confirm true after the captain chose to drop it."),
    });
  });

  it("holds update_task drop on work that has not started, until confirmed", async () => {
    const h = await answerTask();
    const taskId = "t-archive";
    seedTask(h.tasks, { id: taskId, title: "Archive the old repository", status: "queued" });
    h.supervisor.addFirstmateCard({ ...PRIVATE, taskId });
    const updateTask = firstmateUpdateTask(h);
    const drop = { task: taskId, drop: true, reason: "no longer needed" };
    expect(await updateTask(drop)).toContain("still asks the captain");
    expect(h.tasks.get(taskId)?.status).toBe("open");
    await updateTask({ ...drop, confirm: true });
    expect(h.tasks.get(taskId)?.status).toBe("dropped");
  });
});

describe("a builder briefed from a task whose cards were answered one by one", () => {
  type Home = Pick<ReturnType<typeof setup>, "supervisor" | "tasks" | "specs" | "cardStore"> & {
    crewmate: ReturnType<typeof fakeCrewmate>;
    taskId: string;
  };
  async function briefOn(h: Home) {
    const key = h.tasks.get(h.taskId)?.key as string;
    await h.supervisor.intake.commission({
      title: "Add the guard",
      intent: intentOf("build the guard"),
      shape: { basis: key },
    });
    await settle();
    const brief = h.crewmate.promptCalls
      .map(String)
      .find((call) => call.includes(`grounded in ${key}`));
    if (!brief) throw new Error("no builder was briefed on the task");
    return { key, brief, cards: brief.split(`Another card answered ${key} too`) };
  }
  const answeredClose = (h: Home) =>
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "done", closedReason: "answered" });

  /** Decides the card by a reply the crewmate reads as its answer, with no button pressed. */
  async function answerInWords(h: Home, cardId: string) {
    h.supervisor.cardActions.replyToCard(cardId, "yes, do that");
    await h.specs[0]?.onReply?.({
      cardId,
      text: "It is settled.",
      answersMessage: askedOn(h.supervisor, cardId),
      settles: "do that",
    });
    expect(h.cardStore.ending(cardId)).toMatchObject({ how: "settled", by: "crewmate" });
  }

  async function planThenQuestion(declared: Record<string, unknown>, inWords = false) {
    const h = await plannerWithPlanCard(declared);
    // The question is the task's newer card, and its answer the newer choice.
    vi.setSystemTime(Date.now() + 1_000);
    await h.specs[0]?.onCard?.(PRIVATE);
    await endTurn(h.crewmate, h.taskId, "The question is up too.");
    await settle();
    const question = h.cardStore.listOpen().find((card) => card.title === PRIVATE.title);
    if (inWords) await answerInWords(h, h.plan.id);
    else h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
    await settle();
    await endTurn(h.crewmate, h.taskId, "The question stays up.");
    if (inWords) await answerInWords(h, question?.id as string);
    else h.supervisor.cardActions.act(question?.id as string, "make-private");
    await settle();
    answeredClose(h);
    return h;
  }

  it("hands over the plan the offer names, never the question answered after it", async () => {
    const { brief } = await briefOn(
      await planThenQuestion({ parts: [GUARD], required_actions: [] }),
    );
    expect(handedCard(brief).body).toContain("Part 1 adds the guard.");
    expect(brief).toContain('by choosing "Approve and build"');
    expect(brief).not.toContain("Make it private");
  });

  it("hands over each card with its own choice when the plan offered no parts", async () => {
    const { key, cards } = await briefOn(await planThenQuestion({}));
    const [newest = "", other = ""] = cards;
    expect(newest).toContain('by choosing "Make it private"');
    expect(newest).not.toContain('by choosing "Approve and build"');
    expect(handedCard(newest).body).toContain("You asked me to make it private.");
    expect(other).toContain('by choosing "Approve and build"');
    expect(handedCard(other).file).toContain(`${key}-2.html`);
    expect(handedCard(other).body).toContain("Part 1 adds the guard.");
  });

  it("hands over both cards they answered in words", async () => {
    const { cards } = await briefOn(await planThenQuestion({}, true));
    expect(cards.map((part) => handedCard(part).body)).toEqual([
      expect.stringContaining("You asked me to make it private."),
      expect.stringContaining("Part 1 adds the guard."),
    ]);
  });

  it("hands over the plan the offer names when they answered both cards in words", async () => {
    const { cards } = await briefOn(
      await planThenQuestion({ parts: [GUARD], required_actions: [] }, true),
    );
    expect(cards).toHaveLength(1);
    expect(handedCard(cards[0] ?? "").body).toContain("Part 1 adds the guard.");
  });

  it("hands over the plan they approved, never an earlier one marked continues whose parts were offered", async () => {
    const h = await plannerWithPlanCard({
      parts: [GUARD],
      required_actions: [],
      continues: true,
    });
    h.supervisor.cardActions.act(h.plan.id, "defer", "chrome", { answers: [] });
    await settle();
    vi.setSystemTime(Date.now() + 1_000);
    await h.specs[0]?.onCard?.({ ...PLAN, title: "Build it as one change" });
    await endTurn(h.crewmate, h.taskId, "The new plan is up.");
    await settle();
    const plan = h.cardStore.listOpen().find((card) => card.title === "Build it as one change");
    h.supervisor.cardActions.act(plan?.id as string, "approve");
    await settle();
    answeredClose(h);
    const { cards } = await briefOn(h);
    expect(cards).toHaveLength(1);
    expect(handedCard(cards[0] ?? "").body).toContain("I recommend splitting it.");
  });

  it("hands over an answer they marked Done beside the question they chose on after it", async () => {
    const h = await answerTask(PRIVATE, ANSWER);
    h.supervisor.pressNote(h.idOf(ANSWER.title));
    await settle();
    await endTurn(h.crewmate, h.taskId, "The question stays up.");
    h.supervisor.cardActions.act(h.idOf(PRIVATE.title), "make-private");
    await settle();
    answeredClose(h);
    const { cards } = await briefOn(h);
    expect(cards.map((part) => handedCard(part).body)).toEqual([
      expect.stringContaining("The split holds."),
      expect.stringContaining("You asked me to make it private."),
    ]);
  });

  it("never hands over a card they put off", async () => {
    const h = await answerTask(PLAN, {
      ...PRIVATE,
      actions: [
        ...PRIVATE.actions,
        { id: "later", label: "Not until I ask", until: { kind: "word" } },
      ],
    });
    h.supervisor.cardActions.act(h.idOf(PRIVATE.title), "later");
    await settle();
    await endTurn(h.crewmate, h.taskId, "The plan stays up.");
    h.supervisor.cardActions.act(h.idOf(PLAN.title), "approve");
    await settle();
    answeredClose(h);
    const { cards } = await briefOn(h);
    expect(cards).toHaveLength(1);
    expect(handedCard(cards[0] ?? "").body).toContain("I recommend splitting it.");
  });

  it("hands over a change task's newest answered card alone", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Add the guard",
      intent: intentOf("build the guard"),
    });
    await tick();
    expect(h.tasks.get(taskId)?.shape?.deliverable).not.toBe("answer");
    for (const card of [PLAN, PRIVATE]) {
      vi.setSystemTime(Date.now() + 1_000);
      await h.specs[0]?.onCard?.(card);
      await endTurn(crewmate, taskId, "The card is up.");
      await settle();
      const up = h.cardStore.listOpen().find((open) => open.title === card.title);
      h.supervisor.cardActions.act(up?.id as string, card.actions[0]?.id as string);
      await settle();
    }
    expect(h.supervisor.cards.answersForTask(taskId).map((card) => card.title)).toEqual([
      PRIVATE.title,
    ]);
  });

  it("hands over a plan the app approved beside the question the captain answered, naming who chose", async () => {
    const crewmate = fakeCrewmate();
    const base = setup(crewmate);
    seedProject(base.db, {
      id: "meter",
      name: "meter",
      path: scratchDir("infinitary-meter-"),
      origin: "https://github.com/meter-co/meter.git",
      delivery: "direct-pr",
    });
    base.repos.configure("meter", { decisionCards: "choose" });
    const { taskId } = await base.supervisor.intake.commission({
      title: "Split the repository",
      repoId: "meter",
      intent: { ...intentOf("split it"), constraints: [{ kind: "read-only" }] },
    });
    await tick();
    const h = { ...base, crewmate, taskId };
    await h.specs[0]?.onCard?.(PLAN);
    vi.setSystemTime(Date.now() + 1_000);
    // Recommends no answer, so the app leaves it to the captain.
    await h.specs[0]?.onCard?.({
      ...PRIVATE,
      body: `${PRIVATE.body}
<fieldset data-inf-options-only><legend>When</legend>
<label><input type="radio" name="when" value="now" required> Now</label>
<label><input type="radio" name="when" value="later" required> After the split</label>
</fieldset>`,
    });
    await endTurn(crewmate, taskId, "The cards are up.");
    await settle();
    await endTurn(crewmate, taskId, "The question stays up.");
    const question = h.cardStore.listOpen().find((card) => card.title === PRIVATE.title);
    h.supervisor.cardActions.act(question?.id as string, "make-private", "chrome", {
      answers: [{ name: "when", values: ["now"], labels: ["Now"], changed: true }],
    });
    await settle();
    answeredClose(h);
    const { cards } = await briefOn(h);
    const [newest = "", plan = ""] = cards;
    expect(newest).toContain('The captain closed it by choosing "Make it private"');
    expect(newest).toContain("The settings/answers the captain submitted on that card:");
    expect(newest).not.toContain("supersede earlier values");
    expect(plan).toContain('The app closed it by choosing "Approve and build" automatically');
    expect(handedCard(plan).body).toContain("I recommend splitting it.");
  });
});
