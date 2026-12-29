/**
 * A question the captain had seen stays in front of them when its task ends
 * before they answer, marked ended, until they close it. The intent is an
 * outside report of a task that closed while its card still held a button
 * for an action the person had asked for: the card went, with the action,
 * and nothing said so. The captain's pick on that report's plan: "The card
 * stays, marked ended, until you close it". Each case drives the real
 * CrewSupervisor, ends the task one way the app can, and reads the stack the
 * views draw.
 */
import { cardPlaceWords } from "@shared/cardPlace";
import type { Card, CardAction } from "@shared/cards";
import { ENDED_CLOSE_LABEL } from "@shared/endedCard";
import { dropReviewKeys } from "@shared/recordDrop";
import type { IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  METER_ACTION,
  reboot,
  SETTLE_MERGE,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import * as firstmate from "../../../tests/helpers/firstmateHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { CardNotifier } from "../notifications";
import type { TaskDelivery } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import type { CardService } from "./cardService";
import { standsForClose } from "./endedWithTask";

fakeCrewTimersEachTest();

const TITLE = "Make the charts repository public?";
const CHOICES: CardAction[] = [
  { id: "public", label: "Make it public", default: true },
  { id: "private", label: "Keep it private" },
];

const cardOn = (taskId: string, patch: Partial<Card> = {}): Card => ({
  id: `card-${taskId}`,
  taskId,
  author: "crewmate",
  priority: 50,
  title: TITLE,
  meta: "crewmate 7",
  body: "<p>The charts are ready to share.</p>",
  actions: CHOICES,
  status: "ready",
  createdAt: Date.now(),
  ...patch,
});

/** The window drew the card as it stands on the stage. */
function see(cards: CardService, cardId: string) {
  const card = cards.shown(cardId);
  if (!card?.offerId) throw new Error(`${cardId} is not on the stage`);
  cards.seen(cardId, card.offerId);
}

/** The task's cards the views draw, each with its line and its buttons. */
const drawn = (cards: CardService, taskId: string) =>
  cards.ended
    .stack()
    .filter((card) => card.taskId === taskId)
    .map((card) => ({
      id: card.id,
      line: card.ended?.line,
      by: card.ended?.by,
      actions: card.actions.length,
      close: card.noteDone?.label,
    }));

/** A crewmate at rest on its task, its question up and seen. */
async function asked(seen = true) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Publish the charts",
    intent: intentOf("make the charts repository public"),
  });
  await tick();
  h.supervisor.cards.put(cardOn(taskId));
  crewmate.finishPrompt();
  await tick();
  if (seen) see(h.supervisor.cards, `card-${taskId}`);
  const key = h.tasks.get(taskId)?.key ?? "";
  return { ...h, crewmate, taskId, key, cardId: `card-${taskId}`, stack: h.supervisor.cards };
}

const marked = (cardId: string, line: string) => ({
  id: cardId,
  line,
  by: "host",
  actions: 0,
  close: ENDED_CLOSE_LABEL,
});

describe("a question the captain had seen, when its task ends", () => {
  it("stays through a failure, and one Close takes it down and tells nobody", async () => {
    const h = await asked();
    await h.supervisor.steer.steerCrewmate(h.taskId, "Check the charts once more.");
    await tick();
    h.crewmate.failPrompt("the model's connection ended");
    await tick();

    expect(drawn(h.stack, h.taskId)).toEqual([
      marked(h.cardId, `${h.key} failed before you answered, so nothing here was done.`),
    ]);
    // The record closed the card: no reader in the crew takes it for an open question.
    expect(h.stack.snapshot().some((card) => card.id === h.cardId)).toBe(false);

    const wakes = h.ops.length;
    h.supervisor.pressNote(h.cardId);
    await tick();
    expect(drawn(h.stack, h.taskId)).toEqual([]);
    expect(h.ops).toHaveLength(wakes);
  });

  it("stays when a stronger model takes the work over, naming the task that carries it on", async () => {
    const h = await asked();
    const { taskId: next } = await h.supervisor.intake.commission({
      title: "Publish the charts",
      intent: intentOf("try again with a stronger model"),
      shape: { escalate_from: h.key },
    });
    await tick();

    expect(drawn(h.stack, h.taskId)).toEqual([
      marked(
        h.cardId,
        `${h.key} was carried on by ${h.tasks.get(next)?.key} before you answered, so nothing here was done.`,
      ),
    ]);
  });

  it("stays after a restart, and closes from the corner", async () => {
    const h = await asked();
    await h.supervisor.settling.settle.reportCardSettle(h.taskId, "discard");
    await tick();
    const line = `${h.key} was dropped before you answered, so nothing here was done.`;
    expect(drawn(h.stack, h.taskId)).toEqual([marked(h.cardId, line)]);
    h.supervisor.disposeAll();

    const fresh = reboot({ paths: h.paths, db: h.db, workspace: h.workspace }, vi.fn());
    expect(drawn(fresh.cards, h.taskId)).toEqual([marked(h.cardId, line)]);
    fresh.close(h.cardId);
    expect(drawn(fresh.cards, h.taskId)).toEqual([]);
    fresh.disposeAll();
  });

  // The closing note it replaces counted as read once any view drew it.
  it("is new until a view reads its ending, and stays read, and up, after a restart", async () => {
    const h = await asked();
    await h.supervisor.settling.settle.reportCardSettle(h.taskId, "discard");
    await tick();
    expect(standsForClose(h.stack.ended, h.tasks, h.taskId, false)).toBe(true);
    const shownIn = (cards: CardService) =>
      cards.ended.stack().find((card) => card.id === h.cardId);
    const card = shownIn(h.stack);
    if (!card?.lifecycleId || !card.currentUpdateId) throw new Error("no update to read");
    h.stack.seenUpdate(h.cardId, card.lifecycleId, "an-update-from-before");
    h.stack.seenUpdate(h.cardId, "an-earlier-lifecycle", card.currentUpdateId);
    expect(shownIn(h.stack)?.currentUpdateSeen).toBe(false);
    h.supervisor.disposeAll();

    const home = { paths: h.paths, db: h.db, workspace: h.workspace };
    const unread = reboot(home, vi.fn());
    expect(shownIn(unread.cards)?.currentUpdateSeen).toBe(false);
    unread.cards.seenUpdate(h.cardId, card.lifecycleId, card.currentUpdateId);
    expect(shownIn(unread.cards)?.currentUpdateSeen).toBe(true);
    unread.disposeAll();

    const read = reboot(home, vi.fn());
    expect(shownIn(read.cards)).toMatchObject({
      currentUpdateId: card.currentUpdateId,
      currentUpdateSeen: true,
    });
    read.disposeAll();
  });

  // The plan's own trap: ten failures in one minute once took nine cards down.
  it("leaves ten tasks failing at once with ten cards, each closed by one press", async () => {
    const h = setup(fakeCrewmate());
    const ids = Array.from({ length: 10 }, (_, at) => `chart-${at}`);
    for (const id of ids) {
      seedTask(h.tasks, { id, title: `Publish ${id}`, status: "idle" });
      h.supervisor.cards.put(cardOn(id));
      see(h.supervisor.cards, `card-${id}`);
    }
    for (const id of ids)
      h.supervisor.settling.closing.closeRecord(
        id,
        "failed",
        "the model's connection ended",
        "host",
      );
    await tick();

    const up = () => h.supervisor.cards.ended.stack().map((card) => card.taskId);
    expect(up().sort()).toEqual([...ids].sort());
    let left = ids.length;
    for (const id of ids) {
      h.supervisor.pressNote(`card-${id}`);
      expect(up()).not.toContain(id);
      expect(up()).toHaveLength(--left);
    }
  });

  // The rule is about each question the captain had seen, not one for each task.
  it("keeps every question they had seen, each closed on its own, and none they had not", async () => {
    const h = await asked();
    for (const id of ["card-berths", "card-unseen"])
      h.stack.put(cardOn(h.taskId, { id, title: `${id}?`, createdAt: Date.now() + 5 }));
    see(h.stack, "card-berths");
    await h.supervisor.steer.steerCrewmate(h.taskId, "Check the charts once more.");
    await tick();
    h.crewmate.failPrompt("the model's connection ended");
    await tick();

    const up = () => h.stack.ended.stack().map((card) => card.id);
    expect(up().sort()).toEqual(["card-berths", h.cardId].sort());
    h.supervisor.pressNote("card-berths");
    expect(up()).toEqual([h.cardId]);
    h.supervisor.pressNote(h.cardId);
    expect(up()).toEqual([]);
  });
});

describe("a card that does not stay when its task ends", () => {
  const discard = (h: Awaited<ReturnType<typeof asked>>) =>
    h.supervisor.settling.settle.reportCardSettle(h.taskId, "discard");

  it("one the captain never saw, or had put aside", async () => {
    const unseen = await asked(false);
    await discard(unseen);
    expect(drawn(unseen.stack, unseen.taskId)).toEqual([]);

    const aside = await asked();
    aside.supervisor.close(aside.cardId);
    expect(aside.stack.shown(aside.cardId)?.minimized).toBe(true);
    await discard(aside);
    expect(drawn(aside.stack, aside.taskId)).toEqual([]);
  });

  it("one the captain's own Drop task named first, on work started or not", async () => {
    const h = await asked();
    expect(h.supervisor.hostOps.runTaskOp(h.taskId, "stop-task")).toBeUndefined();
    await tick();
    expect(h.tasks.get(h.taskId)?.closedReason).toBe("cancelled");
    expect(drawn(h.stack, h.taskId)).toEqual([]);

    const waiting = h.supervisor.intake.plan({
      title: "Chart the inner harbour",
      intent: intentOf("chart it"),
    });
    h.stack.put(cardOn(waiting.id));
    see(h.stack, `card-${waiting.id}`);
    const review = dropReviewKeys(h.tasks.dropEffects(waiting.id));
    expect(h.supervisor.hostOps.runTaskOp(waiting.id, "drop-task", review)).toBeUndefined();
    expect(drawn(h.stack, waiting.id)).toEqual([]);
  });

  it("the app's own approval card, a note and a step only the captain can do", async () => {
    const h = await asked();
    h.stack.takeDown(h.cardId, "withdrawn");
    const ask = {
      id: "ia-notes-1",
      kind: "integration",
      integration: "notes",
      connection: "notes#1",
      place: "Notes",
      action: "note",
      label: "Use a note",
      description: "Uses a note.",
      effect: "sends",
      reason: "The charts need it.",
      signature: "notes-1",
      input: "{}",
      at: 1,
    } as IntegrationAsk;
    h.tasks.delivery.keepWriteAsk(h.taskId, ask);
    h.supervisor.integrationAsks.askIntegration(h.taskId, ask);
    h.stack.put(cardOn(h.taskId, { id: "note", title: "The charts are up", actions: [] }));
    see(h.stack, "integration-ask-ia-notes-1");
    see(h.stack, "note");
    await discard(h);
    expect(drawn(h.stack, h.taskId).filter((card) => card.line)).toEqual([]);

    const step = seedTask(h.tasks, { id: "step", title: "Reconnect the meter", status: "queued" });
    seedDelivery(h.tasks, step.id, {
      captainAction: {
        requirements: [{ source: h.taskId, offer: "offer-1", action: METER_ACTION }],
        generation: 1,
        state: "ready",
        cardId: `card-${step.id}`,
        presentedGeneration: 1,
        activatedAt: 1,
      } as unknown as TaskDelivery["captainAction"],
    });
    h.stack.put(cardOn(step.id));
    see(h.stack, `card-${step.id}`);
    h.supervisor.intake.dropTask(step.key, { reason: "The meter went back." });
    expect(drawn(h.stack, step.id)).toEqual([]);
  });

  it("a merge card once its change merged, while a question beside it stays", async () => {
    const h = await asked();
    h.stack.put(
      cardOn(h.taskId, {
        id: "merge",
        title: "The charts are ready to merge",
        actions: [{ id: "merge", label: "Merge", default: true, effect: SETTLE_MERGE }],
      }),
    );
    see(h.stack, "merge");
    h.supervisor.settling.closing.closeAndPurge([h.taskId], () =>
      h.tasks.close(h.taskId, { status: "done", reason: "merged", actor: "host" }),
    );
    h.stack.retireTaskCards(h.taskId, "merged", { keepNotes: true });
    expect(drawn(h.stack, h.taskId)).toEqual([
      marked(h.cardId, `${h.key} merged before you answered, so nothing here was done.`),
    ]);
  });
});

describe("the first mate's own close, with a question the captain had seen", () => {
  async function seat() {
    const f = firstmate.setup({ silent: true });
    await f.agent.converse("stop the charts work, I no longer want it");
    const tools = firstmate.toolsOf(f.specs);
    const task = seedTask(f.tasks, {
      id: "charts",
      title: "Publish the charts",
      status: "idle",
      shape: { kind: "implement", delivery_ask: "queue-pr" },
    });
    f.supervisor.cards.put(cardOn(task.id));
    see(f.supervisor.cards, "card-charts");
    const call = async (tool: string, args: Record<string, unknown>) =>
      (await tools.get(tool)?.execute("call", { task: task.id, task_id: task.id, ...args }))
        ?.content[0]?.text;
    return { f, task, call };
  }

  it.each([
    [
      "a cancel",
      "interrupt_crewmate",
      { mode: "cancel", closing_sentence: "You no longer want it, so I stopped it." },
      "was dropped before you answered, so nothing here was done. Your first mate: “You no longer want it, so I stopped it.”",
    ],
    [
      "a discard",
      "settle_task",
      { mode: "discard", confirm: true, closing_sentence: "You no longer want it." },
      "was dropped before you answered, so nothing here was done. Your first mate: “You no longer want it.”",
    ],
    [
      "a close on the captain's words",
      "settle_task",
      {
        mode: "done",
        why: "finished",
        evidence: "The captain called the charts work finished as it stands.",
        captain_words: "turn",
        closing_sentence: "You called it finished, so I closed it.",
      },
      "finished before you answered, so nothing here was done. Your first mate: “You called it finished, so I closed it.”",
    ],
  ] as const)(
    "%s leaves one card, ended with its sentence and no closing note beside it",
    async (_how, tool, args, line) => {
      const { f, task, call } = await seat();
      await call(tool, args);
      await firstmate.tick();
      expect(drawn(f.supervisor.cards, task.id)).toEqual([
        marked("card-charts", `${task.key} ${line}`),
      ]);
    },
  );

  // The closing note told a person who was away; the review of this change found its stand-in silent.
  it("notifies once in the closing note's place, on the newest of two questions", async () => {
    const { f, task, call } = await seat();
    const { cards } = f.supervisor;
    cards.put(
      cardOn(task.id, { id: "card-berths", title: "Which berths?", createdAt: Date.now() + 5 }),
    );
    see(cards, "card-berths");
    const show = vi.fn();
    const notifier = new CardNotifier({ enabled: () => true, focused: () => false, show });
    notifier.observe(cards.ended.stack());
    await call("settle_task", {
      mode: "discard",
      confirm: true,
      closing_sentence: "You no longer want it.",
    });
    await firstmate.tick();
    notifier.observe(cards.ended.stack());
    notifier.observe(cards.ended.stack());
    expect(
      drawn(cards, task.id)
        .map((card) => card.id)
        .sort(),
    ).toEqual(["card-berths", "card-charts"]);
    // Only the news is unread: a phone counts a card not marked read as new.
    expect(cards.ended.stack().map(({ id, currentUpdateSeen }) => [id, currentUpdateSeen])).toEqual(
      expect.arrayContaining([
        ["card-berths", false],
        ["card-charts", true],
      ]),
    );
    expect(show.mock.calls).toEqual([
      [
        {
          kind: "card",
          cardId: "card-berths",
          title: "Ended",
          body: `Which berths?\n${task.key} was dropped before you answered, so nothing here was done. Your first mate: “You no longer want it.”`,
        },
      ],
    ]);
  });

  it("tells the first mate a reply under it is about a question nobody answered, not one its author withdrew", async () => {
    const { f, call } = await seat();
    await call("settle_task", {
      mode: "discard",
      confirm: true,
      closing_sentence: "You no longer want it.",
    });
    await firstmate.tick();
    // The first turn, still open here, would take the reply as a steer and make no new prompt.
    f.session.emitTurnEnd("I stopped it.");
    f.session.resolveNextPrompt();
    await firstmate.tick();
    f.supervisor.cardActions.replyToCard("card-charts", "Please make it public after all.");
    await vi.waitFor(() =>
      expect(f.session.prompts.at(-1)).toContain("Please make it public after all."),
    );
    const { about } = firstmate.decodeContext(f.session.prompts.at(-1) as string);
    expect(about).toContain(
      "its task closed before the captain answered, so nothing on it was done",
    );
    expect(about).not.toContain("its author ended it");
    const place = f.supervisor.cards.place("card-charts");
    expect(place && cardPlaceWords(place, String)).toContain(
      "its task closed before the captain answered, so nothing on it was done",
    );
  });

  it("answers the message its closing note would have answered, on Close and not before", async () => {
    const { f, task, call } = await seat();
    f.tasks.capture.openAsk({ id: "ask-charts", text: "publish the charts" });
    f.tasks.capture.attachAsk("ask-charts", task.id, "tool:spawn_crewmate");
    f.tasks.capture.closeAsk("ask-charts", "closed");
    await call("settle_task", {
      mode: "discard",
      confirm: true,
      closing_sentence: "The charts moved to the new site.",
    });
    await firstmate.tick();
    expect(drawn(f.supervisor.cards, task.id).map((card) => card.id)).toEqual(["card-charts"]);
    const { askEnding } = f.supervisor;
    const state = () => {
      const thread = askEnding.thread("ask-charts");
      return thread && askEnding.state(thread);
    };
    expect(state()).toEqual({ kind: "waiting", cardId: "card-charts" });

    f.supervisor.pressNote("card-charts");
    expect(state()).toEqual({ kind: "accepted", cardId: "card-charts" });
  });
});
