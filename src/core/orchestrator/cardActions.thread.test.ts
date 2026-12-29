import { readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AttachmentRef } from "@shared/attachments";
import { REPLY_SETTINGS_HEAD } from "@shared/cardAnswerLines";
import { DECLINE_ACTION_ID } from "@shared/cardLeave";
import { CARD_ANSWERS_TOO_LONG, type Card } from "@shared/cards";
import { typedWords } from "@shared/servedFrame";
import { describe, expect, it, vi } from "vitest";
import {
  answersPastBound,
  askedOn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  fakeQueuedSteerCrewmate,
  intentOf,
  served,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { pngImage } from "../../../tests/helpers/images";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { attachmentPath } from "../attachments";
import { initOverflowDir } from "../overflow";
import { seedTask } from "../tasks/seedTask";
import { DECLINE_WORDS, DECLINED_STEP_WORDS, THREAD_STEER_PREAMBLE } from "./captainWakes";
import { renderWake } from "./wakes";

fakeCrewTimersEachTest();

/**
 * Cards as threads, phase 1 (captain-approved 2026-09-20, R4 of
 * `fm3000-card-close-decision-model-s1`). A card is the head of a
 * conversation with its author, and what the captain types under a
 * crewmate's card is a captain steer to that crewmate - never a Firstmate
 * turn, and never a close.
 */
describe("CrewSupervisor: the card thread", () => {
  function withRequiredAction() {
    const h = setup(fakeCrewmate());
    seedTask(h.tasks, {
      id: "required-source",
      title: "Update the setup files",
      status: "completed",
    });
    h.tasks.delivery.declareRequiredActions(
      "required-source",
      {
        cardId: "card-source",
        offerId: "offer-source",
        actions: [
          {
            id: "rebuild",
            target: "the computer",
            title: "Rebuild the setup",
            consequence: "The new setup is not running yet.",
            instructions: ["Rebuild using the updated files."],
            criterion: "The rebuild succeeds.",
            prerequisites: [],
            completion: { kind: "manual", label: "The rebuild succeeded" },
          },
        ],
      },
      true,
    );
    const row = h.tasks.listOpen().find((task) => task.delivery?.captainAction);
    expect(row).toBeDefined();
    const taskId = row?.id ?? "missing";
    h.supervisor.cards.presentRequiredAction(taskId);
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId) as Card;
    return { h, taskId, card };
  }

  it("INF-1137 friction 2 keeps failure output and repair replies on a required-action card without confirming it", async () => {
    const { h, taskId, card } = withRequiredAction();
    const converse = vi.fn();
    h.supervisor.setFirstmateHooks({
      notifyOp: vi.fn(),
      retryConverse: vi.fn(),
      converseAboutCard: converse,
    });
    const output = "It failed. Output: error: Cannot build fm-placer-0.1.0.drv";
    h.supervisor.cardActions.replyToCard(card.id, output);
    expect(converse).toHaveBeenCalledWith(
      card.id,
      output,
      undefined,
      undefined,
      undefined,
      expect.any(Number),
      undefined,
      undefined,
    );
    expect(() => h.supervisor.cardActions.act(card.id, "confirm")).toThrow();
    // Reopening and repeating a refused confirmation must not erase the pending reply.
    h.supervisor.cards.presentRequiredAction(taskId);
    expect(() => h.supervisor.cardActions.act(card.id, "confirm")).toThrow();
    expect(h.tasks.get(taskId)?.status).toBe("open");
    expect(h.supervisor.cards.thread(card.id).messages).toMatchObject([
      { who: "captain", text: output },
    ]);
    const answer =
      "I have asked the crew to repair the setup files. Keep the rebuild unconfirmed until it succeeds.";
    // The step's card takes the first mate's answer as a reply alone, the
    // write emit_card makes with body left out (docs/required-actions.md).
    expect(
      h.supervisor.cards.replyAs(
        { actor: "firstmate" },
        { cardId: card.id, text: answer, answersMessage: askedOn(h.supervisor, card.id) },
      ),
    ).toMatchObject({ cardId: card.id, effect: "reply-only" });
    const current = h.supervisor.cards.snapshot().find((entry) => entry.id === card.id);
    expect(current).toMatchObject({
      body: card.body,
      title: card.title,
      actions: card.actions,
      offerId: card.offerId,
    });
    expect(h.supervisor.cards.thread(card.id).messages.at(-1)).toMatchObject({
      who: "firstmate",
      text: answer,
    });
    expect(h.tasks.get(taskId)?.status).toBe("open");
    // Only the captain's explicit success confirmation completes the operation.
    h.supervisor.cardActions.act(card.id, "confirm");
    expect(h.tasks.get(taskId)?.delivery?.captainAction?.state).toBe("confirmed");
    await tick();
  });
  it("INF-1160 sends a normal required-action failure choice and its output, then reoffers the outstanding action", async () => {
    const { h, taskId, card } = withRequiredAction();
    const converse = vi.fn();
    h.supervisor.setFirstmateHooks({
      notifyOp: vi.fn(),
      retryConverse: vi.fn(),
      converseAboutCard: converse,
    });
    const output = "error: Cannot build fm-placer-0.1.0.drv";
    const answers = [{ name: "anything_else", values: [], changed: true, written: output }];
    expect(card.actions.find((action) => action.id === "failed")).toMatchObject({
      label: "It failed",
    });
    h.supervisor.cardActions.act(card.id, "failed", "chrome", { answers });
    const reopened = h.supervisor.cards.snapshot().find((entry) => entry.id === card.id) as Card;
    expect(reopened.offerId).not.toBe(card.offerId);
    expect(reopened).toMatchObject({
      title: card.title,
      body: card.body,
      actions: card.actions,
      awaiting: "answer",
    });
    expect(h.tasks.get(taskId)?.status).toBe("open");
    expect(h.supervisor.cards.thread(card.id).messages.at(-1)).toMatchObject({
      who: "captain",
      text: `It failed\n\n${output}`,
    });
    expect(converse).toHaveBeenCalledWith(
      card.id,
      `It failed\n\n${output}`,
      undefined,
      undefined,
      undefined,
      expect.any(Number),
      undefined,
      undefined,
    );
    expect(() => h.supervisor.cardActions.act(card.id, "confirm")).toThrow();
    await tick();
  });
  // INF-7234, the captain's "decline simply sends a message, and it doesn't
  // close the card, so i currently have no way to close this card": Decline
  // on a step only the captain can do drops the step and closes its card,
  // and the first mate hears the no once, with the words and the steps left
  // waiting on it.
  it("INF-7234 Decline with words drops the required action, closes its card and tells the first mate once", async () => {
    const { h, taskId, card } = withRequiredAction();
    seedTask(h.tasks, { id: "restart-source", title: "Restart the service", status: "completed" });
    h.tasks.delivery.declareRequiredActions(
      "restart-source",
      {
        cardId: "card-restart-source",
        offerId: "offer-restart-source",
        actions: [
          {
            id: "restart",
            target: "the computer",
            title: "Restart the setup",
            consequence: "The service runs the old setup.",
            instructions: ["Restart the computer."],
            criterion: "The service runs the new setup.",
            prerequisites: [taskId],
            completion: { kind: "manual", label: "It restarted" },
          },
        ],
      },
      true,
    );
    const waiting = h.tasks
      .listOpen()
      .find((task) => task.id !== taskId && task.delivery?.captainAction);
    const converse = vi.fn();
    const notifyCaptainChoice = vi.fn();
    h.supervisor.setFirstmateHooks({
      notifyOp: vi.fn(),
      notifyCaptainChoice,
      retryConverse: vi.fn(),
      converseAboutCard: converse,
    });
    const words = "ok i'm letting the crew drive it. declining this card now";
    const answers = [{ name: "anything_else", values: [], changed: true, written: words }];
    h.supervisor.cardActions.act(card.id, DECLINE_ACTION_ID, "chrome", { answers });
    expect(h.supervisor.cards.snapshot().find((entry) => entry.id === card.id)).toBeUndefined();
    expect(h.tasks.get(taskId)).toMatchObject({ status: "dropped", closedReason: "cancelled" });
    expect(h.tasks.get(taskId)?.delivery?.captainAction?.state).toBe("cancelled");
    expect(h.supervisor.cards.thread(card.id).messages).toEqual([]);
    expect(converse).not.toHaveBeenCalled();
    expect(notifyCaptainChoice).toHaveBeenCalledTimes(1);
    const heard = renderWake(notifyCaptainChoice.mock.calls[0]?.[0]);
    expect(heard).toContain(DECLINE_WORDS);
    expect(heard).toContain(DECLINED_STEP_WORDS);
    expect(heard).toContain(words);
    expect(heard).toContain(`${waiting?.key} "Restart the setup"`);
    expect(heard).toContain("move each waiting step's wait onto that task");
    await tick();
  });
  // INF-7234's review: Decline drops a step, so a click from an offer the
  // card no longer shows is refused, as its confirmation is, and drops nothing.
  it("INF-7234 refuses a Decline from a stale offer of a required-action card", async () => {
    const { h, taskId, card } = withRequiredAction();
    const submission = {
      id: "click-stale-offer",
      lifecycleId: card.lifecycleId,
      offerId: "an-older-offer",
    };
    expect(() =>
      h.supervisor.cardActions.act(card.id, DECLINE_ACTION_ID, "chrome", undefined, submission),
    ).toThrow();
    expect(h.tasks.get(taskId)?.status).toBe("open");
    expect(h.tasks.get(taskId)?.delivery?.captainAction?.state).toBe("ready");
    expect(h.supervisor.cards.snapshot().find((entry) => entry.id === card.id)).toBeDefined();
    await tick();
  });
  // INF-7234 part 2: words typed with Not now on such a card reached no one.
  it("INF-7234 Not now with words puts the required action off and passes the words to the first mate", async () => {
    const { h, taskId, card } = withRequiredAction();
    const notifyCaptainChoice = vi.fn();
    h.supervisor.setFirstmateHooks({
      notifyOp: vi.fn(),
      notifyCaptainChoice,
      retryConverse: vi.fn(),
      converseAboutCard: vi.fn(),
    });
    const words = "skip this one, the crew is doing it";
    const answers = [{ name: "anything_else", values: [], changed: true, written: words }];
    h.supervisor.cardActions.act(card.id, "defer", "chrome", { answers });
    expect(h.supervisor.cards.snapshot().find((entry) => entry.id === card.id)).toBeUndefined();
    expect(h.tasks.get(taskId)?.status).toBe("open");
    expect(h.tasks.get(taskId)?.delivery?.captainAction?.state).toBe("deferred");
    expect(notifyCaptainChoice).toHaveBeenCalledTimes(1);
    expect(renderWake(notifyCaptainChoice.mock.calls[0]?.[0])).toContain(words);
    await tick();
  });
  // INF-2225, carrying out INF-2214's approved shared cards: the DOP-217
  // required action named a remover the captain could not find. Another
  // task's crewmate reads the card, corrects the words in place and answers
  // the captain's message by name, with no grant and no second card. Nothing
  // here touches a PC or runs the remover.
  it("INF-2225 corrects a required action's remover path and answers the captain on the same card", async () => {
    const { h, taskId, card } = withRequiredAction();
    const converse = vi.fn();
    h.supervisor.setFirstmateHooks({
      notifyOp: vi.fn(),
      retryConverse: vi.fn(),
      converseAboutCard: converse,
    });
    const remover = "C:\\FleetCheckSetup\\shell-pc-job-host-remove.cmd";
    h.supervisor.cardActions.replyToCard(
      card.id,
      "Where is the remover? I cannot find it on the PC.",
    );
    expect(converse).toHaveBeenCalledTimes(1);
    const { taskId: helper } = await h.supervisor.intake.commission({
      title: "Find the remover",
      intent: intentOf("find the remover path"),
    });
    await tick();
    const spec = h.specs[0];
    const read = JSON.parse((await spec?.onReadCard?.(card.id)) as string);
    const asked = read.thread.at(-1).id as number;
    expect(read).toMatchObject({
      id: card.id,
      waitingOn: { messageId: asked },
      requiredAction: { generation: 1, state: "ready" },
    });
    const source = read.requiredAction.requirements[0].source as string;

    const corrected = await spec?.onReviseRequiredAction?.({
      action: card.id,
      source,
      actionId: "rebuild",
      expectedGeneration: 1,
      patch: { instructions: [`Run ${remover} as an administrator.`] },
      reason: "The instructions named no remover path",
      operationId: "op-remover-path",
      sameAction: true,
    });
    const key = h.tasks.get(helper)?.key;
    expect(corrected).toContain(
      `Revised card "Rebuild the setup" (${card.id}) as the crewmate on ${key}.`,
    );
    expect(corrected).toContain("Its required action is at generation 2.");
    expect(
      spec?.onReply?.({ cardId: card.id, text: `It is at ${remover}.`, answersMessage: asked }),
    ).toContain(`it answers the captain's message ${asked} and ends that question`);

    const cards = h.supervisor.cards.snapshot();
    expect(cards.filter((entry) => entry.taskId === taskId)).toHaveLength(1);
    expect(cards.filter((entry) => entry.taskId === helper)).toEqual([]);
    const now = cards.find((entry) => entry.id === card.id) as Card;
    expect(now.body).toContain("FleetCheckSetup");
    expect(h.tasks.get(taskId)?.delivery?.captainAction).toMatchObject({
      generation: 2,
      state: "ready",
    });
    expect(
      h.supervisor.cards
        .thread(card.id)
        .messages.map((message) => [
          message.who,
          message.contributor?.taskId,
          message.answersMessage,
        ]),
    ).toEqual([
      ["captain", undefined, undefined],
      ["host", helper, undefined],
      ["crewmate", helper, asked],
    ]);
    // The first mate was asked once, and nothing asked the captain again.
    expect(converse).toHaveBeenCalledTimes(1);
    // The confirmation offered at generation 1 cannot complete generation 2.
    expect(h.tasks.delivery.completeCaptainAction(taskId, 1, "confirmed")).toBe(false);
    expect(h.tasks.get(taskId)?.status).toBe("open");
    await tick();
  });

  async function withCard(
    harness: ReturnType<typeof setup>,
    input: { title: string; body?: string; actions?: Card["actions"] } = { title: "Owner note" },
  ) {
    const { taskId } = await harness.supervisor.intake.commission({
      title: "Owner",
      intent: intentOf("emit a card"),
    });
    await tick();
    harness.specs[0]?.onCard?.({
      title: input.title,
      body: input.body ?? "<p>The body.</p>",
      actions: input.actions ?? [],
    });
    await tick();
    const card = harness.cards().find((entry) => entry.title === input.title) as Card;
    return { taskId, card };
  }

  it("sends the captain's reply to the crewmate as a steer, verbatim under the host preamble", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { taskId, card } = await withCard(harness);

    const thread = harness.supervisor.cardActions.replyToCard(
      card.id,
      "  the checks failed on windows  ",
    );
    await tick();

    // On the record the moment it was typed, trimmed but not reworded.
    expect(thread).toMatchObject({
      cardId: card.id,
      messages: [{ who: "captain", text: "the checks failed on windows" }],
    });
    expect(harness.threads.at(-1)).toMatchObject({ cardId: card.id });

    // Delivered to the crewmate's own session, not to Firstmate.
    const steer = vi.mocked(crewmate.steer).mock.calls.at(-1)?.[0] ?? "";
    expect(steer).toContain(THREAD_STEER_PREAMBLE);
    expect(steer).toContain("the checks failed on windows");
    expect(steer).toContain(card.id);
    expect(harness.ops).toEqual([]);

    const steered = harness.tasks.timeline(taskId).find((event) => event.kind === "steered");
    expect(steered?.data).toMatchObject({ via: "thread", cardId: card.id });
  });

  it("carries reply settings as context and records them without resolving or merging", async () => {
    const crew = fakeCrewmate();
    const harness = setup(crew);
    const { taskId, card } = await withCard(harness);
    const answers = [
      { name: "look", values: ['{"tiltDeg":57}'], changed: true, json: true as const },
    ];
    const thread = harness.supervisor.cardActions.replyToCard(
      card.id,
      "revise this",
      undefined,
      undefined,
      answers,
    );
    await tick();
    // The thread keeps his words and the settings apart (FI3-617); the
    // author still reads them together, permission wording included.
    expect(thread.messages.at(-1)).toMatchObject({ who: "captain", text: "revise this", answers });
    expect(vi.mocked(crew.steer).mock.calls.at(-1)?.[0]).toContain(
      `${typedWords("revise this")}\n${REPLY_SETTINGS_HEAD}\n- look: {"tiltDeg":57} (JSON), changed`,
    );
    expect(
      harness.tasks.timeline(taskId).find((event) => event.kind === "steered")?.data,
    ).toMatchObject({ via: "thread" });
    expect(harness.cards().some((entry) => entry.id === card.id)).toBe(true);
    expect(
      harness.cardStore.observations(card.id).find((event) => event.kind === "message_ref")
        ?.payload,
    ).toMatchObject({ answers });
    expect(harness.tasks.get(taskId)?.status).toBe("active");
    expect(harness.workspace.landTaskWork).not.toHaveBeenCalled();
    expect(() =>
      harness.supervisor.cardActions.replyToCard(
        card.id,
        "build it",
        undefined,
        undefined,
        answersPastBound(),
      ),
    ).toThrow(CARD_ANSWERS_TOO_LONG);
  });

  it("hands a builder each reply under its basis card with the settings it was sent with", async () => {
    const crew = fakeCrewmate();
    const harness = setup(crew);
    const { taskId, card } = await withCard(harness, { title: "Two dials" });
    const answers = [
      { name: "look", values: ['{"tiltDeg":57}'], changed: true, json: true as const },
    ];
    harness.supervisor.cardActions.replyToCard(
      card.id,
      "tilt it more",
      undefined,
      undefined,
      answers,
    );
    await tick();
    harness.specs[0]?.onReport?.("Two dials, the second tilted.");
    crew.emit({ type: "turn_end", taskId });
    crew.finishPrompt();
    await tick();
    await harness.supervisor.intake.commission({
      title: "Build the dial",
      intent: intentOf("build it"),
      shape: { basis: harness.tasks.get(taskId)?.key ?? taskId },
    });
    await tick();
    // The thread shows his words alone; the builder reads the reply as its
    // author did, settings included (FI3-617).
    expect(crew.promptCalls.at(-1)).toContain(
      `What was said under its card, newest last:\n- captain: tilt it more\n${REPLY_SETTINGS_HEAD}\n- look: {"tiltDeg":57} (JSON), changed`,
    );
  });

  it("resolves nothing: the card and its buttons stay exactly where they were", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { card } = await withCard(harness, {
      title: "Pick one",
      body: "<p>Await the queue.</p><p>Mocking the clock leaves write order uncertain.</p>",
      actions: [
        { id: "go", label: "Go", default: true },
        { id: "wait", label: "Wait" },
      ],
    });

    harness.supervisor.cardActions.replyToCard(card.id, "what about the other one?");
    await tick();

    const still = harness.cards().find((entry) => entry.id === card.id);
    expect(still).toMatchObject({ id: card.id, status: "ready" });
    expect(still?.actions).toEqual(card.actions);
    expect(harness.cardStore.chosenAction(card.id)).toBeUndefined();
  });

  it("refuses a reply to a card that takes none, and to a closed one", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { card, taskId } = await withCard(harness);

    // The welcome takes no reply (docs/card-threads.md, "Who answers a card").
    const welcome = harness.supervisor.cards.addRecordedFirstmateNote(
      { title: "Welcome aboard", body: "<p>Type below.</p>" },
      () => {},
      { replies: false },
    );
    await tick();
    expect(() => harness.supervisor.cardActions.replyToCard(welcome, "hello")).toThrow(
      /takes no reply/,
    );
    expect(() => harness.supervisor.cardActions.replyToCard("ghost", "hello")).toThrow(
      /Unknown card/,
    );
    expect(() => harness.supervisor.cardActions.replyToCard(card.id, "   ")).toThrow(
      /needs some words/,
    );

    // Read a completed ordinary note, not one still awaiting its author's turn (INF-1879).
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    harness.supervisor.pressNote(card.id);
    await tick();
    expect(() => harness.supervisor.cardActions.replyToCard(card.id, "too late")).toThrow(
      /is closed/,
    );
  });

  it("puts the revised line and then the author's answer in the thread when it revises with a reply", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { card } = await withCard(harness, { title: "Pick one" });
    harness.supervisor.cardActions.replyToCard(card.id, "the second option is wrong");
    await tick();

    const id = card.id.replace(/^card-[^-]+-/, "");
    const revision = { id, title: "Pick one", body: "the body, corrected", actions: [] };

    // An update alone does not answer him: refused, card and thread unchanged.
    expect(() => harness.specs[0]?.onCard?.(revision)).toThrow(/waits on your answer/);
    expect(harness.supervisor.cards.thread(card.id).messages.map((m) => m.who)).toEqual([
      "captain",
    ]);

    harness.specs[0]?.onCard?.({
      ...revision,
      reply: "You are right; I corrected the second option.",
      answersMessage: askedOn(harness.supervisor, card.id),
    });
    await tick();

    const messages = harness.supervisor.cards.thread(card.id).messages;
    expect(messages.map((message) => message.who)).toEqual(["captain", "host", "crewmate"]);
    expect(messages[1]?.text).toBe("Changed the card");
    expect(messages[2]?.text).toBe("You are right; I corrected the second option.");
  });

  it("lets the crewmate answer in its own card's thread and refuses another task's", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { card } = await withCard(harness);

    const spec = harness.specs[0];
    expect(spec?.onReply?.({ cardId: card.id, text: "rebased; the checks pass again" })).toContain(
      "Replied in the thread",
    );
    expect(harness.supervisor.cards.thread(card.id).messages).toMatchObject([
      { who: "crewmate", text: "rebased; the checks pass again" },
    ]);
    // Refusals are tool text, never throws - a conversational miss is guidance.
    expect(spec?.onReply?.({ cardId: "ghost", text: "hello" })).toContain("Unknown card");
    expect(spec?.onReply?.({ cardId: card.id, text: "  " })).toContain("needs some words");
  });

  it("makes an unanswered captain message the crewmate's turn, so a report wakes nobody", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { taskId, card } = await withCard(harness, { title: "Owner note" });

    harness.supervisor.cardActions.replyToCard(card.id, "and the flaky retry - keep it?");
    await tick();
    crewmate.emit({ type: "assistant_delta", taskId, text: "Unrelated progress landed." });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();

    expect(harness.sorts.at(-1)).toMatchObject({
      taskId,
      verdict: "routine",
      rule: "thread-unanswered",
    });
    expect(harness.ops.filter((line) => line.includes("Unrelated progress"))).toEqual([]);
  });

  it("stops holding the turn once the crewmate has answered in the thread", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { taskId, card } = await withCard(harness, { title: "Owner note" });

    harness.supervisor.cardActions.replyToCard(card.id, "and the flaky retry - keep it?");
    await tick();
    harness.specs[0]?.onReply?.({
      cardId: card.id,
      text: "kept it; the checks still pass",
      answersMessage: askedOn(harness.supervisor, card.id),
    });
    crewmate.emit({ type: "assistant_delta", taskId, text: "Kept the retry as asked." });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();

    expect(harness.sorts.at(-1)?.rule).not.toBe("thread-unanswered");
    expect(harness.ops.at(-1)).toContain("Kept the retry as asked.");
  });

  // INF-990 friction 3: a reply asking for a code change went 41 minutes
  // with no sign of work. The crewmate's one interim line shows at once,
  // and the captain's reply still waits for its real answer.
  it("keeps the captain's reply waiting after the crewmate's interim line, until its answer", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { taskId, card } = await withCard(harness, { title: "Owner note" });
    const awaiting = () =>
      harness.supervisor.cards.snapshot().find((shown) => shown.id === card.id)?.awaiting;

    harness.supervisor.cardActions.replyToCard(
      card.id,
      "rename review to audit and rerun the evaluations",
    );
    await tick();
    const interim = "Renaming review to audit now; the evaluations take about twenty minutes.";
    expect(
      harness.specs[0]?.onReply?.({ cardId: card.id, text: interim, interim: true }),
    ).toContain("still waits for your answer");
    expect(harness.supervisor.cards.thread(card.id).messages.map((m) => m.text)).toEqual([
      "rename review to audit and rerun the evaluations",
      interim,
    ]);
    expect(awaiting()).toBe("answer");
    // A turn that ends after the interim line alone still owes the answer.
    crewmate.emit({ type: "assistant_delta", taskId, text: "Renamed half of it." });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    expect(harness.sorts.at(-1)?.rule).toBe("thread-unanswered");
    expect(awaiting()).toBe("answer");

    harness.specs[0]?.onReply?.({
      cardId: card.id,
      text: "Renamed; the evaluations pass.",
      answersMessage: askedOn(harness.supervisor, card.id),
    });
    expect(awaiting()).not.toBe("answer");
  });

  it("reads an interim line under a card nobody waits on as an ordinary reply", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { card } = await withCard(harness);
    expect(
      harness.specs[0]?.onReply?.({ cardId: card.id, text: "Still on it.", interim: true }),
    ).toContain("Replied in the thread");
  });

  it("carries the thread's state onto the crew line and the context section", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { taskId, card } = await withCard(harness);
    expect(harness.supervisor.facts.crewStatus(taskId)[0]?.thread).toBeUndefined();

    harness.supervisor.cardActions.replyToCard(card.id, "what about X?");
    await tick();
    expect(harness.supervisor.facts.crewStatus(taskId)[0]?.thread).toBe(
      "thread: 1 message, last from captain",
    );
    expect(harness.supervisor.cards.threadActivitySince(0)).toMatchObject([
      {
        card: { id: card.id },
        count: 1,
        last: { who: "captain", text: "what about X?" },
        owed: "author",
      },
    ]);
    // Everything before the window is already behind the Firstmate.
    expect(harness.supervisor.cards.threadActivitySince(Date.now() + 1000)).toEqual([]);
  });

  it("keeps a crewmate's note when its task closes done, and sends a reply on it to the Firstmate", async () => {
    const crewmate = fakeCrewmate();
    const converseAboutCard = vi.fn();
    const harness = setup(crewmate);
    harness.supervisor.setFirstmateHooks({
      notifyOp: (wake) => harness.ops.push(served(wake)),
      retryConverse: vi.fn(),
      converseAboutCard,
    });
    const { taskId, card: note } = await withCard(harness, { title: "Release is out" });
    harness.specs[0]?.onReport?.("The release is published.");
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    expect(harness.cards().map((entry) => entry.id)).toContain(note.id);

    const closed = await harness.supervisor.settling.done.close(taskId, {
      why: "released",
      evidence: "v1.2.3 published",
    });
    await tick();
    expect(closed.text).toContain("v1.2.3 published");
    expect(harness.tasks.get(taskId)).toMatchObject({ status: "done", closedReason: "released" });

    expect(harness.cards().map((entry) => entry.id)).toContain(note.id);

    // Its author is gone, so the Firstmate takes the captain's reply.
    harness.supervisor.cardActions.replyToCard(note.id, "which build is it?");
    expect(converseAboutCard).toHaveBeenCalledWith(
      note.id,
      "which build is it?",
      undefined,
      undefined,
      undefined,
      expect.any(Number),
      undefined,
      undefined,
    );
    expect(crewmate.promptCalls.some((call) => call.includes("which build is it?"))).toBe(false);
  });

  it("routes a captain reply on a Firstmate card as a captain turn, not a crewmate steer", async () => {
    const crewmate = fakeCrewmate();
    const converseAboutCard = vi.fn();
    const harness = setup(crewmate);
    harness.supervisor.setFirstmateHooks({
      notifyOp: (wake) => harness.ops.push(served(wake)),
      retryConverse: vi.fn(),
      converseAboutCard,
    });
    const cardId = harness.supervisor.addFirstmateCard({
      title: "Pick one",
      body: "<p>A or B.</p>",
      actions: [{ id: "a", label: "A", default: true }],
    });
    await tick();
    const thread = harness.supervisor.cardActions.replyToCard(cardId, "the second option is wrong");
    expect(thread.messages).toMatchObject([{ who: "captain", text: "the second option is wrong" }]);
    // The turn keeps the saved line (INF-6115 piece 3) and leaves the last filter in place (INF-6860).
    expect(converseAboutCard).toHaveBeenCalledWith(
      cardId,
      "the second option is wrong",
      undefined,
      undefined,
      undefined,
      thread.messages[0]?.id,
      undefined,
      undefined,
    );
    const answers = [
      { name: "look", values: ['{"tiltDeg":57}'], changed: true, json: true as const },
    ];
    harness.supervisor.cardActions.replyToCard(
      cardId,
      "revise this",
      undefined,
      undefined,
      answers,
    );
    expect(converseAboutCard).toHaveBeenLastCalledWith(
      cardId,
      expect.stringContaining('"tiltDeg":57'),
      undefined,
      undefined,
      undefined,
      expect.any(Number),
      undefined,
      undefined,
    );
    expect(
      harness.cardStore
        .observations(cardId)
        .filter((event) => event.kind === "message_ref")
        .at(-1)?.payload,
    ).toMatchObject({ answers });
    expect(crewmate.steer).not.toHaveBeenCalled();
  });

  // INF-1623: the crew includes the first mate on its own cards.
  it("shows the answer the Firstmate's revision carries after its closing words answered, and refuses one without it in that turn", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    harness.supervisor.setFirstmateHooks({
      notifyOp: (wake) => harness.ops.push(served(wake)),
      retryConverse: vi.fn(),
      converseAboutCard: vi.fn(),
    });
    const body = "<h2>Options</h2><p>A or B.</p>";
    const cardId = harness.supervisor.addFirstmateCard({
      id: "pick",
      title: "Pick one",
      body,
      actions: [{ id: "a", label: "A", default: true }],
    });
    await tick();
    harness.supervisor.cardActions.replyToCard(cardId, "the second option is wrong");
    expect(
      harness.supervisor.cards.recordFirstmateThreadAnswer(cardId, "You are right; B is wrong."),
    ).toBe(true);
    const revision = {
      id: "pick",
      title: "Pick one",
      body: "<h2>Options</h2><p>A or C.</p>",
      actions: [{ id: "a", label: "A", default: true }],
    };
    expect(() => harness.supervisor.addFirstmateCard(revision)).toThrow(/under which heading/);
    harness.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    harness.supervisor.addFirstmateCard({
      ...revision,
      reply: "I replaced B with C under Options.",
    });
    await tick();
    expect(
      harness.supervisor.cards
        .thread(cardId)
        .messages.map((message) => [message.who, message.text]),
    ).toEqual([
      ["captain", "the second option is wrong"],
      ["firstmate", "You are right; B is wrong."],
      ["host", "Changed “Options”"],
      ["firstmate", "I replaced B with C under Options."],
    ]);
  });

  it("rides an image on a crewmate thread steer", async () => {
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { card } = await withCard(harness);
    const image = pngImage;
    harness.supervisor.cardActions.replyToCard(card.id, "see this", [image]);
    await tick();
    expect(crewmate.steer).toHaveBeenCalledWith(
      expect.stringContaining("see this"),
      [image],
      expect.stringMatching(/^rows:\d+:/),
    );
  });

  it("names a dropped text file in the thread and the steer, beside its preview and pointer", async () => {
    initOverflowDir(scratchDir("infinitary-overflow-"));
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { card } = await withCard(harness);
    const text = "a\r\nb\r\n".repeat(900);
    const thread = harness.supervisor.cardActions.replyToCard(
      card.id,
      "see",
      undefined,
      undefined,
      undefined,
      [{ text, name: "log.txt" }],
    );
    await tick();
    const shown = thread.messages.at(-1)?.text ?? "";
    expect(shown).toContain("see\n\n[attached file: log.txt]\n");
    const pointer = /full text: (\S+\.txt)\]/.exec(shown)?.[1] ?? "";
    expect(readFileSync(pointer, "utf8")).toBe(text);
    expect(crewmate.steer).toHaveBeenCalledWith(
      expect.stringContaining("[attached file: log.txt]"),
      undefined,
      expect.stringMatching(/^rows:\d+:/),
    );
    rmSync(pointer);
  });

  it("keeps a queued reply's picture as a message-owned copy: served from it later, and held when the copy is gone", async () => {
    const crewmate = fakeQueuedSteerCrewmate();
    const harness = setup(crewmate);
    const { taskId, card } = await withCard(harness);
    // This backend takes guidance between turns: the reply waits on the lane.
    const thread = harness.supervisor.cardActions.replyToCard(card.id, "see this", [
      { ...pngImage, name: "shot.png" },
    ]);
    await tick();
    expect(thread.messages.at(-1)?.text).toBe("see this\n[attached 1 picture: shot.png]");
    const [row] = harness.inbox.allFor(taskId);
    expect(row?.facts).toMatchObject({ kind: "attachments-kept" });
    const kept = row?.facts as unknown as { attachments: AttachmentRef[] };
    const refs = kept.attachments;
    expect(refs).toHaveLength(1);
    const file = attachmentPath(refs[0] as AttachmentRef);
    const bytes = readFileSync(file);
    rmSync(file);
    crewmate.finishPrompt();
    await tick();
    // Blocked: nothing was sent as words alone, the row stays, the feed says so.
    expect(crewmate.promptCalls.some((text) => text.includes("see this"))).toBe(false);
    expect(harness.inbox.allFor(taskId)).toHaveLength(1);
    expect(
      harness.events.filter(
        (event) => event.type === "firstmate_note" && event.text.includes("is not available"),
      ),
    ).toHaveLength(1);
    writeFileSync(file, bytes);
    await harness.supervisor.watch.sweepInbox(Date.now() + 60_000);
    await tick();
    expect(crewmate.promptCalls.at(-1)).toContain(
      `${typedWords("see this")}\n\n[attached: 1 picture: shot.png]`,
    );
    expect(crewmate.promptImageCalls.at(-1)).toEqual([expect.objectContaining(pngImage)]);
  });
});
