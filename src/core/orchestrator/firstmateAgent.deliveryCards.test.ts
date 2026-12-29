import { readFileSync } from "node:fs";
import type { Card } from "@shared/cards";
import { parseServedInput } from "@shared/servedFrame";
import { describe, expect, it, vi } from "vitest";
import { heldTools } from "../../../tests/helpers/fakeSession";
import {
  finish,
  note,
  noticeOf,
  retries,
  states,
} from "../../../tests/helpers/firstmateDeliveryHarness";
import {
  crewCard,
  decodeContext,
  drained,
  fakeClockEachTest,
  notifyProse,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { pageTaskField, readPagedTaskQuery } from "../../../tests/helpers/taskQueryText";
import { parseTasksQueryText } from "../pi/taskTools";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { taskResolutionBody } from "../tasks/taskQuery";
import { requiredActionCard } from "./requiredActionCard";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

// Use a silent model so card actions and thread replies, not incidental model output, account for coverage.
describe("FirstmateAgent answer delivery", () => {
  type Fixture = ReturnType<typeof setup>;

  // INF-8950 finding 5: twice on 2026-12-03 the captain asked the first mate
  // about a task whose crewmate had a card up, the answer card was refused,
  // and the answer went unseen in that card's thread. A card declared
  // answering a message typed in the main input now shows as its own card.
  it("shows an answering card beside a crewmate's card when it answers a message typed in the main input (INF-8950)", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
      seedCards: [crewCard("card-t58-1", "t58", "PR 58 is ready to merge", "Merge it?")],
    });
    vi.advanceTimersByTime(1_000);
    await f.agent.converse("what happened to the PR 58 work we started last night?");
    const tools = toolsOf(f.specs);
    const answer = {
      title: "PR 58 waits for your merge",
      body: "<p>The crewmate finished it; its merge card is up.</p>",
      related: ["t58"],
    };
    // Without the declaration the refusal names the value that passes.
    await expect(tools.get("emit_card")?.execute("c1", answer)).rejects.toThrow(
      /send it again with answering true: .*infinitary-card-axi emit with id card-t58-1/,
    );
    const shown = await tools.get("emit_card")?.execute("c2", { ...answer, answering: true });
    expect(shown?.content[0]?.text).toContain("Card shown");
    await finish(f);

    expect(states(f)).toEqual(["covered"]);
    expect(retries(f)).toEqual([]);
    expect(f.supervisor.cards.snapshot().map((card) => card.title)).toEqual(
      expect.arrayContaining(["PR 58 is ready to merge", "PR 58 waits for your merge"]),
    );
  });

  it("still refuses an answering card beside a crewmate's card in a turn that read no captain message (INF-8950)", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
      seedCards: [crewCard("card-t58-1", "t58", "PR 58 is ready to merge", "Merge it?")],
    });
    // A crewmate's report wakes the first mate, and no captain message is read.
    notifyProse(
      f.db,
      f.agent,
      '[fm-op] crewmate 2 reported on task t58 "Check if PR 58 merged": ready to merge.',
      "crewmate-report",
      "t58",
    );
    await tick();
    const refused = toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", {
        title: "PR 58 is safe",
        body: "<p>Yes.</p>",
        related: ["t58"],
        answering: true,
      });
    await expect(refused).rejects.toThrow(/infinitary-card-axi emit with id card-t58-1/);
    await expect(refused).rejects.not.toThrow(/answering true/);
    expect(f.supervisor.cards.snapshot()).toHaveLength(1);
  });

  // INF-8248: ask_id "" says the card answers none of the captain's
  // messages, so the typed message the turn read does not let it pass.
  it("still refuses an answering card given an empty ask_id beside a crewmate's card", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
      seedCards: [crewCard("card-t58-1", "t58", "PR 58 is ready to merge", "Merge it?")],
    });
    vi.advanceTimersByTime(1_000);
    await f.agent.converse("what happened to the PR 58 work we started last night?");
    const refused = toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", {
        title: "PR 58 is safe",
        body: "<p>Yes.</p>",
        related: ["t58"],
        answering: true,
        ask_id: "",
      });
    await expect(refused).rejects.toThrow(/infinitary-card-axi emit with id card-t58-1/);
    await expect(refused).rejects.not.toThrow(/answering true/);
    expect(f.supervisor.cards.snapshot()).toHaveLength(1);
  });

  // A question the captain typed in someone else's card's thread is read
  // there: the first mate's line in that thread answers it, named or not.
  it("ends a message typed under someone else's card with the first mate's line in that thread", async () => {
    const f = setup({
      silent: true,
      seedCards: [
        {
          ...crewCard("card-host-1", "", "Sign-in renewed", "Renewed."),
          taskId: undefined,
          author: "host",
          meta: "app",
        },
      ],
    });
    vi.advanceTimersByTime(1_000);
    f.supervisor.cardActions.replyToCard("card-host-1", "which sign-in was it?");
    await drained(f.session, 1);
    const written = await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", { id: "card-host-1", reply: "The Claude sign-in on this Mac." });
    expect(written?.content[0]?.text).toContain('Wrote on the thread of card "Sign-in renewed"');
    await finish(f, "");
    await tick();

    expect(states(f)).toEqual(["covered"]);
    expect(retries(f)).toEqual([]);
    expect(noticeOf(f)).toBeUndefined();
  });

  // INF-2664, the captain's recorded case: they chose on the first mate's
  // card 0.4 seconds before its reply finished, the click's step started the
  // work, and that work's crewmate card answered them - yet the notice went up.
  it("counts a choice made before the reply finishes, and the card of work named for the message as its answer (INF-2664)", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("why is my mac mini having memory pressure warning?");
    const ask = f.tasks.capture.listAsks()[0];
    const shown = await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", {
        title: "Memory pressure on the Mac mini has two likely causes",
        body: "<p>A file indexer or a build is holding the most memory.</p>",
        actions: [
          { id: "find", label: "Find what's using the memory", default: true },
          { id: "wait", label: "Leave it for now" },
        ],
      });
    const cardId = shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
    // The captain's choice lands while the reply that showed the card still runs.
    f.supervisor.cardActions.act(cardId, "find");
    expect(f.tasks.capture.getAsk(ask?.id ?? "")?.answerCardId).toBe(cardId);
    await finish(f, "Here is what I found.");
    await drained(f.session, 2);
    expect(retries(f)).toEqual([]);

    // The click's step names the message on the work it starts.
    const started = await toolsOf(f.specs).get("spawn_crewmate")?.execute("s1", {
      title: "Find what is using the Mac mini's memory",
      goal: "Name the process holding the memory and how to relieve it",
      user_words: "Find what's using the memory",
      ask_id: ask?.id,
    });
    // Recorded at once; its crewmate starts behind the answer (INF-3060).
    expect(started?.content[0]?.text).toContain("it is starting now");
    await vi.waitFor(() => expect(f.crewSpecs).toHaveLength(1));
    await finish(f, "Started.");
    expect(retries(f)).toEqual([]);
    expect(noticeOf(f)).toBeUndefined();

    const work = f.tasks.list().find((task) => task.title.startsWith("Find what is using"));
    await f.crewSpecs[0]?.callbacks?.onCard?.({
      title: "A file indexer holds most of the memory",
      body: "<p>Pausing it relieves the pressure.</p>",
      answering: true,
      actions: [
        { id: "pause", label: "Pause the indexer", default: true },
        { id: "keep", label: "Keep it running" },
      ],
    });
    // Its report puts the card on the stage.
    await heldTools(f.crewSpecs[0])
      ?.find((tool) => tool.name === "report")
      ?.run({ text: "The indexer holds the memory.", summary: "Found the indexer." });
    const answer = f.supervisor.cards.openCardsFor(work?.id ?? "")[0]?.id ?? "";
    f.supervisor.cardActions.act(answer, "pause");
    expect(f.tasks.capture.getAsk(ask?.id ?? "")?.answerCardId).toBe(answer);
    expect(retries(f)).toEqual([]);
    expect(noticeOf(f)).toBeUndefined();
  });

  it("takes the notice back when an answering card of the message's work goes up, and raises the same notice if it goes unanswered again (INF-2664)", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
    });
    await f.agent.converse({ text: "is PR 58 merged?", taskId: "t58" });
    await finish(f);
    await drained(f.session, 2);
    await finish(f);
    await vi.waitFor(() => expect(noticeOf(f)).toBeDefined());
    const ask = f.tasks.capture.listAsks()[0];
    const notice = `card-ask-${ask?.id}`;

    // A later step names the message, its notice up, on the work it starts.
    notifyProse(f.db, f.agent, "[fm-op] a crewmate reported on PR 58", "agent");
    await drained(f.session, 3);
    await toolsOf(f.specs).get("spawn_crewmate")?.execute("s1", {
      title: "Check whether PR 58 merged",
      goal: "Say whether PR 58 merged",
      user_words: "is PR 58 merged?",
      ask_id: ask?.id,
    });
    await vi.waitFor(() => expect(f.crewSpecs).toHaveLength(1));
    await finish(f);
    expect(noticeOf(f)?.id).toBe(notice);

    // Its crewmate's answering card takes the notice back once it reaches
    // the stage: while it is held for the crewmate's close-out, the captain
    // sees neither, so the notice stays up.
    const work = f.tasks.list().find((task) => task.title === "Check whether PR 58 merged");
    await f.crewSpecs[0]?.callbacks?.onCard?.({
      title: "PR 58 merged",
      body: "<p>It merged into main.</p>",
      answering: true,
      actions: [
        { id: "close-out", label: "Close it out", default: true },
        { id: "recheck", label: "Check again tomorrow" },
      ],
    });
    const crewCard = () =>
      f.supervisor.cards
        .snapshot()
        .find((card) => card.taskId === work?.id && card.title === "PR 58 merged");
    expect(crewCard()?.awaiting).toBe("close-out");
    expect(noticeOf(f)?.id).toBe(notice);
    await heldTools(f.crewSpecs[0])
      ?.find((tool) => tool.name === "report")
      ?.run({ text: "PR 58 merged.", summary: "PR 58 merged." });
    expect(crewCard()?.awaiting).toBeUndefined();
    expect(noticeOf(f)).toBeUndefined();
    expect(f.tasks.capture.getAsk(ask?.id ?? "")?.delivery).toBe("covered");

    // The approved minus rule preserves this unanswered decision and its coverage.
    const answerId = f.supervisor.cards.openCardsFor(work?.id ?? "")[0]?.id ?? "";
    f.tasks.close(work?.id ?? "", { status: "done", reason: "answered", actor: "host" });
    f.supervisor.close(answerId);
    expect(f.supervisor.cards.snapshot().find((card) => card.id === answerId)).toMatchObject({
      minimized: true,
    });
    expect(f.tasks.capture.getAsk(ask?.id ?? "")?.delivery).toBe("covered");
    expect(noticeOf(f)).toBeUndefined();
    // Notice retraction requires a genuinely absent answering card. Its author
    // withdraws the unanswered offer; no captain choice or receipt is invented.
    f.supervisor.closeCard(
      answerId,
      { kind: "crewmate", taskId: work?.id ?? "" },
      "Withdraw the unanswered offer",
    );
    expect(f.supervisor.cards.snapshot().some((card) => card.id === answerId)).toBe(false);
    await vi.waitFor(() => expect(noticeOf(f)?.id).toBe(notice));
    expect(f.tasks.capture.getAsk(ask?.id ?? "")).toMatchObject({
      delivery: "unresolved",
      noticeCardId: notice,
    });
    expect(retries(f)).toHaveLength(1);

    f.supervisor.cardActions.act(notice, "leave-it");
    notifyProse(f.db, f.agent, "[fm-op] another report on PR 58", "agent");
    await drained(f.session, 4);
    await expect(
      toolsOf(f.specs)
        .get("create_task")
        ?.execute("t1", { title: "Recheck PR 58", ask_id: ask?.id }),
    ).rejects.toThrow(/has ended/);
    await finish(f);
  });

  it("says in close_card's answer when the close leaves an open message with no answering card (INF-2664)", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("what is two plus two?");
    const ask = f.tasks.capture.listAsks()[0];
    const tools = toolsOf(f.specs);
    const idOf = (shown: { content: { text?: string }[] } | undefined) =>
      shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
    const first = idOf(await tools.get("emit_card")?.execute("c1", note("four", "Four")));
    const second = idOf(await tools.get("emit_card")?.execute("c2", note("still-four", "Four")));
    const left = `The captain's message ${ask?.id} ("what is two plus two?") now has no answering card up`;
    // Another card that can answer it is still up: nothing to say.
    const kept = await tools.get("close_card")?.execute("x1", { card_id: first, reason: "twice" });
    expect(kept?.content[0]?.text).not.toContain(left);
    const closed = await tools.get("close_card")?.execute("x2", { card_id: second });
    expect(closed?.content[0]?.text).toContain(left);
    expect(closed?.content[0]?.text).toContain("shows the captain a notice that it has no answer");
    await finish(f);
  });

  // The weekly reach audit to Dec 14 counted 35 refused closes of cards
  // already closed, and every retry was refused again: the answer now says
  // nothing more is needed, and a close that withdrew nothing answers no
  // message the turn read.
  it("answers a close of a card already closed with nothing more needed, and counts it as no answer", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("what is two plus two?");
    const tools = toolsOf(f.specs);
    const shown = await tools.get("emit_card")?.execute("c1", note("four", "Four"));
    const id = shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
    await tools.get("close_card")?.execute("x1", { card_id: id });
    await finish(f);

    await f.agent.converse("and three plus three?");
    const again = await tools.get("close_card")?.execute("x2", { card_id: id });
    expect(again?.content[0]?.text).toBe(
      `Card "${id}" is already closed, so nothing more is needed to close it.`,
    );
    await finish(f);
    const newer = f.tasks.capture.listAsks().at(-1);
    expect(newer?.text).toBe("and three plus three?");
    expect(newer?.delivery).not.toBe("covered");
  });

  // INF-6317 part 1, the captain's "figure out why it didn't count the
  // earlier card interactions as answer to my message": the first mate's
  // answering decision went unchosen, the captain wrote under it that it
  // could close, and close_card withdrew it, so the notice went up for the
  // message it answered. A sign-off ends it as read instead.
  describe("the first mate signs off its own card (INF-6317)", () => {
    const decision = {
      title: "The panels plan is already in infinitary-apps",
      body: "<p>Both panels pieces are planned there.</p>",
      answering: true,
      actions: [
        { id: "ok", label: "That's what I meant", default: true },
        { id: "other", label: "I meant other work", declines: true },
      ],
    };
    const replyUnderDecision = async (f: Fixture, card: Record<string, unknown> = decision) => {
      await f.agent.converse("for infinitary-apps repo'");
      const shown = await toolsOf(f.specs).get("emit_card")?.execute("c0", card);
      const cardId = shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
      await finish(f, "Shown on a card.");
      vi.advanceTimersByTime(60_000);
      f.supervisor.cardActions.replyToCard(cardId, "this card can close now");
      await drained(f.session, 2);
      const asked = f.supervisor.cards.thread(cardId).messages.at(-1)?.id ?? 0;
      return { cardId, asked, first: f.tasks.capture.listAsks()[0]?.id ?? "" };
    };

    it("answers the message the card was shown for, with no retry and no notice", async () => {
      const f = setup({ silent: true });
      const { cardId, asked, first } = await replyUnderDecision(f);
      const signed = await toolsOf(f.specs).get("emit_card")?.execute("c1", {
        id: cardId,
        reply: "Closing it now; both pieces are being built.",
        answers_message: asked,
        signs_off: true,
      });
      expect(f.session.prompts.at(-1)).toContain("pass signs_off true with that reply");
      expect(signed?.content[0]?.text).toContain("signs the card off");
      await finish(f, "Signed the card off.");
      await tick();
      expect(f.supervisor.cards.get(cardId)).toBeUndefined();
      const thread = f.supervisor.askEnding.thread(first);
      expect(thread && f.supervisor.askEnding.state(thread)).toEqual({ kind: "answered", cardId });
      expect(states(f)).toEqual(["covered", "covered"]);
      expect(retries(f)).toEqual([]);
      expect(noticeOf(f)).toBeUndefined();
    });

    it("refuses the mark on a card that still asks, writing nothing", async () => {
      const f = setup({ silent: true });
      const { cardId, asked } = await replyUnderDecision(f, { ...decision, asking: true });
      const refused = await toolsOf(f.specs).get("emit_card")?.execute("c1", {
        id: cardId,
        reply: "Closing it now.",
        answers_message: asked,
        signs_off: true,
      });
      expect(refused?.content[0]?.text).toContain("Nothing was written: this card still asks");
      expect(f.supervisor.cards.get(cardId)).toBeDefined();
      expect(f.supervisor.cards.thread(cardId).messages.map((line) => line.who)).toEqual([
        "captain",
      ]);
    });

    // INF-6333's review: a mark on a required action's card would drop it
    // without completing or deferring the action its buttons own.
    it("neither offers nor accepts the mark on a required action's card", async () => {
      const f = setup({ silent: true });
      seedTask(f.tasks, { id: "retire", title: "Retire the job host", status: "completed" });
      f.tasks.delivery.declareRequiredActions(
        "retire",
        {
          cardId: "card-retire-1",
          offerId: "offer-1",
          actions: [
            {
              id: "remove-job-host",
              target: "the shell PC",
              title: "Remove the job host from the shell PC",
              consequence: "Until then the old job host keeps taking fleet checks on that PC.",
              instructions: ["Run the job host remover as an administrator."],
              criterion: "The PC no longer lists the job host service.",
              prerequisites: [],
              completion: { kind: "manual", label: "I removed it" },
            },
          ],
        },
        true,
      );
      const row = f.tasks.listOpen().find((task) => task.delivery?.captainAction);
      const action = row && f.tasks.delivery.presentCaptainAction(row.id);
      if (!row || !action) throw new Error("no required action");
      f.supervisor.cards.put(requiredActionCard(row.id, action, Date.now()));
      f.supervisor.cardActions.replyToCard(action.cardId, "this card can close now");
      await drained(f.session, 1);
      expect(f.session.prompts.at(-1)).toContain("this card can close now");
      expect(f.session.prompts.at(-1)).not.toContain("signs_off");
      const asked = f.supervisor.cards.thread(action.cardId).messages.at(-1)?.id ?? 0;
      const refused = await toolsOf(f.specs).get("emit_card")?.execute("c1", {
        id: action.cardId,
        reply: "Closing it now.",
        answers_message: asked,
        signs_off: true,
      });
      expect(refused?.content[0]?.text).toMatch(/^Nothing was written: /);
      expect(f.supervisor.cards.get(action.cardId)).toBeDefined();
      expect(f.supervisor.cards.thread(action.cardId).messages.map((line) => line.who)).toEqual([
        "captain",
      ]);
      expect(f.tasks.get(row.id)?.delivery?.captainAction).toBeDefined();
    });
  });

  // INF-2667 review of INF-2664: a newer message about the same work after
  // the notice was taken back has a retry of its own; the old notice, with the
  // old words, never stands in for it. Since INF-6115 it keeps its own thread.
  it("gives a newer message about the same work after a withdrawn notice its own retry (INF-2664)", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
    });
    await f.agent.converse({ text: "is PR 58 merged?", taskId: "t58" });
    await finish(f);
    await drained(f.session, 2);
    await finish(f);
    await vi.waitFor(() => expect(noticeOf(f)).toBeDefined());
    const ask = f.tasks.capture.listAsks()[0];

    notifyProse(f.db, f.agent, "[fm-op] a crewmate reported on PR 58", "agent");
    await drained(f.session, 3);
    await toolsOf(f.specs).get("spawn_crewmate")?.execute("s1", {
      title: "Check whether PR 58 merged",
      goal: "Say whether PR 58 merged",
      user_words: "is PR 58 merged?",
      ask_id: ask?.id,
    });
    await vi.waitFor(() => expect(f.crewSpecs).toHaveLength(1));
    await finish(f);
    const work = f.tasks.list().find((task) => task.title === "Check whether PR 58 merged");
    await f.crewSpecs[0]?.callbacks?.onCard?.({
      title: "PR 58 merged",
      body: "<p>It merged into main.</p>",
      answering: true,
      actions: [
        { id: "close-out", label: "Close it out", default: true },
        { id: "recheck", label: "Check again tomorrow" },
      ],
    });
    await heldTools(f.crewSpecs[0])
      ?.find((tool) => tool.name === "report")
      ?.run({ text: "PR 58 merged.", summary: "PR 58 merged." });
    expect(noticeOf(f)).toBeUndefined();

    // A newer message about that work keeps its own thread on it.
    await f.agent.converse({ text: "and did its checks pass?", taskId: work?.id ?? "" });
    await vi.waitFor(() => expect(f.tasks.capture.listAsks()).toHaveLength(2));
    const newer = f.tasks.capture.listAsks()[1];
    await finish(f);
    expect(f.tasks.capture.getAsk(newer?.id ?? "")?.continues).toBeNull();

    // The approved minus rule keeps this decision available to the newer message.
    const answerId = f.supervisor.cards.openCardsFor(work?.id ?? "")[0]?.id ?? "";
    f.tasks.close(work?.id ?? "", { status: "done", reason: "answered", actor: "host" });
    f.supervisor.close(answerId);
    expect(f.supervisor.cards.snapshot().find((card) => card.id === answerId)).toMatchObject({
      minimized: true,
    });
    expect(f.tasks.capture.getAsk(newer?.id ?? "")?.delivery).toBe("covered");
    expect(noticeOf(f)).toBeUndefined();
    // The author removes the unanswered offer, so the newer message now needs
    // its own retry, with its own words; the older notice is not substituted.
    // The older message, its retry spent, gets its own notice back with its
    // own words (INF-6115: each message ends on its own).
    f.supervisor.closeCard(
      answerId,
      { kind: "crewmate", taskId: work?.id ?? "" },
      "Withdraw the unanswered offer",
    );
    expect(f.supervisor.cards.snapshot().some((card) => card.id === answerId)).toBe(false);
    await vi.waitFor(() =>
      expect(f.tasks.capture.getAsk(newer?.id ?? "")?.delivery).toBe("retrying"),
    );
    const wakes = new InboxStore(f.db)
      .allFor(FIRSTMATE_RECIPIENT)
      .flatMap((row) => (row.facts?.kind === "answer-missing" ? [row.facts.askId] : []));
    expect(wakes).toEqual([newer?.id]);
    expect(noticeOf(f)?.id).toBe(f.tasks.capture.getAsk(ask?.id ?? "")?.noticeCardId);
    expect(noticeOf(f)?.body).toContain("is PR 58 merged?");
    expect(noticeOf(f)?.body).not.toContain("and did its checks pass?");
    expect(f.tasks.capture.getAsk(ask?.id ?? "")?.delivery).toBe("unresolved");
  });

  // INF-2664, found running the app: a decision card files its own task, which
  // ends with the card, so closing it in the step that showed it still names
  // the message it leaves without an answer.
  it("says so in close_card's answer for a decision card closed in the step that showed it (INF-2664)", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("what is two plus two?");
    const ask = f.tasks.capture.listAsks()[0];
    const tools = toolsOf(f.specs);
    const shown = await tools.get("emit_card")?.execute("c1", {
      title: "Two plus two is four",
      body: "<p>2 + 2 = 4.</p>",
      answering: true,
      actions: [
        { id: "ok", label: "Thanks", default: true },
        { id: "more", label: "Explain more" },
      ],
    });
    const id = shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
    const closed = await tools.get("close_card")?.execute("x1", { card_id: id });
    expect(closed?.content[0]?.text).toContain(
      `The captain's message ${ask?.id} ("what is two plus two?") now has no answering card up`,
    );
    await finish(f);
  });

  // INF-6317: the captain's message waited on a decision the retry showed;
  // its author closed it before anyone chose, with the retry already spent,
  // so the notice went up at once. It names that card as what the app saw.
  it("names the card its author closed before the captain chose as the notice's reason (INF-6317)", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("for the apps repo");
    await finish(f);
    await drained(f.session, 2);
    const tools = toolsOf(f.specs);
    const shown = await tools.get("emit_card")?.execute("c1", {
      title: "The panels plan is already in the apps repo",
      body: "<p>Did you mean that plan?</p>",
      actions: [
        { id: "meant", label: "That's what I meant", default: true },
        { id: "other", label: "I meant other work" },
      ],
    });
    const id = shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
    await finish(f);
    expect(states(f)).toEqual(["covered"]);
    expect(noticeOf(f)).toBeUndefined();

    notifyProse(f.db, f.agent, "[fm-op] the captain is done with that card", "agent");
    await drained(f.session, 3);
    await tools.get("close_card")?.execute("x1", { card_id: id });
    await finish(f);
    await vi.waitFor(() => expect(noticeOf(f)).toBeDefined());
    expect(noticeOf(f)?.body).toContain(
      "Your first mate showed you “The panels plan is already in the apps repo” for it, then closed that card before you chose.",
    );
    expect(retries(f)).toHaveLength(1);
  });

  // INF-2667 review of INF-2664: close_card names only the messages that
  // waited on the card it closed, never a newer message the card came before;
  // since INF-6115 the older message waits on it in a thread of its own.
  it("names in close_card's answer only the messages waiting on that card (INF-2664)", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("is PR 58 merged?");
    const first = f.tasks.capture.listAsks()[0];
    const shown = await toolsOf(f.specs).get("emit_card")?.execute("c1", note("merged", "Merged"));
    const card = shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
    await finish(f);
    // A newer message about the card's work; the card came before it.
    const work = f.tasks.capture.getAsk(first?.id ?? "")?.taskId ?? "";
    await f.agent.converse({ text: "and did its checks pass?", taskId: work });
    await drained(f.session, 2);
    await finish(f);
    const newer = f.tasks.capture.listAsks()[1];
    expect(f.tasks.capture.getAsk(newer?.id ?? "")?.continues).toBeNull();
    const thread = f.supervisor.askEnding.thread(newer?.id ?? "");
    expect(thread && f.supervisor.askEnding.state(thread).kind).not.toBe("waiting");
    notifyProse(f.db, f.agent, "[fm-op] a crewmate reported on PR 58", "agent");
    await vi.waitFor(() => expect(f.session.prompts.length).toBeGreaterThanOrEqual(3));
    const closed = await toolsOf(f.specs).get("close_card")?.execute("x1", { card_id: card });
    expect(closed?.content[0]?.text).toContain("Closed card");
    // The first message waited on the card in its own thread (INF-6115).
    expect(closed?.content[0]?.text).toContain(
      `The captain's message ${first?.id} ("is PR 58 merged?") now has no answering card up`,
    );
    expect(closed?.content[0]?.text).not.toContain(newer?.id ?? "");
    await finish(f);
  });

  it("covers a reply under its own card by the closing words written in that card's replies, and retries one that wrote none", async () => {
    const f = setup({ silent: true });
    const cardId = f.supervisor.addFirstmateCard({
      title: "Pick one",
      body: "<p>A or B.</p>",
      actions: [{ id: "a", label: "A", default: true }],
    });
    f.supervisor.cardActions.replyToCard(cardId, "why A?");
    await drained(f.session, 1);
    await finish(f, "A keeps the queue in order.");
    expect(f.supervisor.cards.thread(cardId).messages.map((message) => message.who)).toContain(
      "firstmate",
    );
    expect(states(f)).toEqual(["covered"]);
    expect(f.session.prompts).toHaveLength(1);

    // A reply the turn answered with nothing is retried, under the same card.
    f.supervisor.cardActions.replyToCard(cardId, "and why not B?");
    await drained(f.session, 2);
    await finish(f, "");
    await drained(f.session, 3);
    expect(states(f)).toEqual(["covered", "retrying"]);
    expect(f.session.prompts[2]).toContain(`a reply under your card "Pick one" (${cardId})`);
    expect(decodeContext(f.session.prompts[2] as string).about).toContain(cardId);
    await finish(f, "B hides the retry.");
    expect(states(f)).toEqual(["covered", "covered"]);
    expect(f.session.prompts).toHaveLength(3);
  });

  // INF-4667 finding 3: the first mate answers a reply under a required-action
  // card with emit_card on that id and reply, as the card's own guidance asks,
  // leaving body out, since the step's card refuses a body (INF-16311). The
  // host keeps the card and writes only the thread line, so that answer is a
  // reply on the card: once the captain confirms the step, the message has its
  // answer and no answer-missing retry follows.
  it("counts the first mate's thread answer on a required-action card as the reply that answers it", async () => {
    const f = setup({ silent: true });
    seedTask(f.tasks, { id: "action-source", title: "Update setup", status: "completed" });
    f.tasks.delivery.declareRequiredActions(
      "action-source",
      {
        cardId: "card-source",
        offerId: "offer-source",
        actions: [
          {
            id: "rebuild",
            title: "Rebuild the setup",
            target: "the computer",
            consequence: "The old setup is still running.",
            instructions: ["Rebuild the updated setup."],
            criterion: "The rebuild succeeds.",
            prerequisites: [],
            completion: { kind: "manual", label: "It succeeded" },
          },
        ],
      },
      true,
    );
    const action = f.tasks.listOpen().find((task) => task.delivery?.captainAction);
    const cardId = action?.delivery?.captainAction?.cardId ?? "";
    f.supervisor.cards.presentRequiredAction(action?.id ?? "");
    const shown = f.supervisor.cards.snapshot().find((card) => card.id === cardId);
    expect(shown).toBeDefined();

    vi.advanceTimersByTime(60_000);
    f.supervisor.cardActions.replyToCard(cardId, "where do I run the rebuild?");
    await drained(f.session, 1);
    const asked = f.supervisor.cards.thread(cardId).messages.at(-1)?.id;
    const answered = await toolsOf(f.specs).get("emit_card")?.execute("c1", {
      id: cardId,
      task_id: action?.id,
      title: shown?.title,
      answers_message: asked,
      reply: "Run it on the computer that still has the old setup.",
    });
    expect(answered?.content[0]?.text).toContain(
      `Wrote on the thread of card "${shown?.title}" (${cardId})`,
    );
    expect(answered?.content[0]?.text).toContain("The card itself is unchanged");
    await finish(f, "Answered on the card.");
    expect(states(f)).toEqual(["covered"]);
    expect(f.supervisor.cards.snapshot().find((card) => card.id === cardId)?.body).toBe(
      shown?.body,
    );
    expect(f.supervisor.cards.thread(cardId).messages.at(-1)).toMatchObject({
      who: "firstmate",
      text: "Run it on the computer that still has the old setup.",
    });

    vi.advanceTimersByTime(60_000);
    f.supervisor.cardActions.act(cardId, "confirm");
    await tick();
    const ask = f.tasks.capture.listAsks()[0];
    const thread = f.supervisor.askEnding.thread(ask?.id ?? "");
    // The message ended on the card the first mate answered it under.
    expect(thread && f.supervisor.askEnding.state(thread)).toEqual({ kind: "answered", cardId });
  });

  // INF-5202, the incident on the first mate's own note: the captain asked
  // under it, the first mate answered once in the thread naming the message
  // and left the card as it was, and the check read that write as a card
  // shown again with nothing new shown. Its wake then had the answer written
  // twice more, in the thread and in the card's body.
  describe("a thread answer on the first mate's own card it left as it was (INF-5202)", () => {
    const card = {
      id: "google-ownership",
      title: "Google sign-in ownership: partly moved",
      body: "<p>Partly: the publisher moved, the project did not.</p>",
      answering: true,
    };
    const replyUnderNote = async (f: Fixture) => {
      await f.agent.converse("did we move the google integration to the company?");
      await toolsOf(f.specs).get("emit_card")?.execute("c0", card);
      await finish(f, "Answered on a card.");
      const cardId =
        f.supervisor.cards.snapshot().find((shown) => shown.title === card.title)?.id ?? "";
      vi.advanceTimersByTime(60_000);
      f.supervisor.cardActions.replyToCard(cardId, "is that a cosmetic or a legal problem?");
      await drained(f.session, 2);
      const asked = f.supervisor.cards.thread(cardId).messages.at(-1)?.id ?? 0;
      return { cardId, asked };
    };
    const firstmateLines = (f: Fixture, cardId: string) =>
      f.supervisor.cards.thread(cardId).messages.filter((message) => message.who === "firstmate");

    it("ends the message with one answer naming it, sends no retry, and says so in the receipt", async () => {
      const f = setup({ silent: true });
      const { cardId, asked } = await replyUnderNote(f);
      const receipt = await toolsOf(f.specs)
        .get("emit_card")
        ?.execute("c1", {
          ...card,
          id: cardId,
          reply: "It is more than cosmetic, but nothing is blocked.",
          answers_message: asked,
        });
      await finish(f, "Answered in the thread.");
      expect(states(f)).toEqual(["covered", "covered"]);
      expect(retries(f)).toEqual([]);
      expect(f.session.prompts).toHaveLength(2);
      const lines = firstmateLines(f, cardId);
      expect(lines).toHaveLength(1);
      expect(lines[0]?.answersMessage).toBe(asked);
      expect(receipt?.content[0]?.text).toBe(
        `Card shown: ${card.title} (${cardId}). Your line is message ${lines[0]?.id}; it answers the captain's message ${asked} and ends that question.`,
      );

      const again = await toolsOf(f.specs)
        .get("emit_card")
        ?.execute("c2", {
          ...card,
          id: cardId,
          reply: "Again: nothing is blocked.",
          answers_message: asked,
        });
      expect(again?.content[0]?.text).toContain(
        `added as a comment: your first mate had already answered the captain's message ${asked} ("It is more than cosmetic, but nothing is blocked.")`,
      );
    });

    it("counts a line that names no message as the reply too, and says the message is still open", async () => {
      const f = setup({ silent: true });
      const { cardId, asked } = await replyUnderNote(f);
      const receipt = await toolsOf(f.specs)
        .get("emit_card")
        ?.execute("c1", { ...card, id: cardId, reply: "More than cosmetic; nothing is blocked." });
      await finish(f, "Answered in the thread.");
      expect(states(f)).toEqual(["covered", "covered"]);
      expect(retries(f)).toEqual([]);
      expect(f.session.prompts).toHaveLength(2);
      const line = firstmateLines(f, cardId)[0]?.id;
      expect(receipt?.content[0]?.text).toBe(
        `Card shown: ${card.title} (${cardId}). Your line is message ${line}, a comment: it named no message in answers_message, so the captain's message ${asked} is still open.`,
      );
    });

    // INF-6128, the captain's "what happened to this card's body? why was it
    // turned empty?": answering meant sending the card again, and the
    // placeholder body sent beside the answer replaced the card's own.
    it("keeps the card as it was when the answer leaves its body out (INF-6128)", async () => {
      const f = setup({ silent: true });
      const { cardId, asked } = await replyUnderNote(f);
      const shown = f.supervisor.cards.get(cardId);
      const receipt = await toolsOf(f.specs).get("emit_card")?.execute("c1", {
        id: cardId,
        title: card.title,
        reply: "It is more than cosmetic, but nothing is blocked.",
        answers_message: asked,
      });
      await finish(f, "Answered in the thread.");
      const kept = f.supervisor.cards.get(cardId);
      expect([kept?.title, kept?.body, kept?.actions]).toEqual([
        shown?.title,
        shown?.body,
        shown?.actions,
      ]);
      // One line, the answer: no revised line, since nothing on the card changed.
      expect(f.supervisor.cards.thread(cardId).messages.map((line) => line.who)).toEqual([
        "captain",
        "firstmate",
      ]);
      expect(firstmateLines(f, cardId)[0]?.answersMessage).toBe(asked);
      expect(states(f)).toEqual(["covered", "covered"]);
      expect(retries(f)).toEqual([]);
      expect(receipt?.content[0]?.text).toContain(`it answers the captain's message ${asked}`);
      expect(receipt?.content[0]?.text).toContain("The card itself is unchanged");
    });

    it("still records a write that revised the card as the card shown again", async () => {
      const f = setup({ silent: true });
      const { cardId, asked } = await replyUnderNote(f);
      await toolsOf(f.specs)
        .get("emit_card")
        ?.execute("c1", {
          ...card,
          id: cardId,
          body: `${card.body}<p><strong>Cosmetic or legal:</strong> more than cosmetic.</p>`,
          reply: "More than cosmetic; I added it under Cosmetic or legal.",
          answers_message: asked,
        });
      await finish(f, "Answered on the card.");
      expect(states(f)).toEqual(["covered", "covered"]);
      expect(f.tasks.capture.listAsks()[1]?.deliveryFacts.entries.at(-1)).toMatchObject({
        outcome: "action",
        kind: "card",
        ref: cardId,
      });
    });
  });
});

// INF-87 / INF-86: the actual INF-64 offer and submitted answer, not a padded plan.
it("recovers the complete accepted plan through the answer-close wake's task read", async () => {
  const fixture = JSON.parse(readFileSync("tests/fixtures/accepted-plan/inf64.json", "utf8"));
  const taskId = "accepted-plan";
  const cardId = `card-${taskId}-split`;
  const card: Card = {
    ...crewCard(cardId, taskId, fixture.title, fixture.body),
    width: "wide",
    actions: fixture.actions,
  };
  const { agent, session, supervisor, specs, tasks, db } = setup({
    seedTasks: [
      {
        id: taskId,
        title: fixture.taskTitle,
        status: "idle",
        outcome: fixture.report,
        shape: { kind: "plan", deliverable: "answer" },
        intent: {
          goal: fixture.taskTitle,
          userWords: fixture.userWords,
          constraints: [{ kind: "read-only" }],
        },
      },
    ],
    seedCards: [card],
  });
  try {
    supervisor.cardActions.act(cardId, "start-next", "chrome", { answers: fixture.answers });
    await tick();
    expect(session.prompts).toHaveLength(1);
    const served = session.prompts[0]!;
    const wake = parseServedInput(served)!.find((part) => part.kind === "wake")!;
    const handoff = JSON.parse(wake.body.replace("[fm-op] ", ""));
    // The receipt alone was insufficient: follow the read it actually supplies.
    expect(handoff.read).toEqual({ tool: "tasks", arguments: { key: tasks.get(taskId)!.key } });
    const query = heldTools(specs[0]).find((tool) => tool.name === handoff.read.tool)!;
    const result = await query.run(handoff.read.arguments);
    const reads = [result.text!];
    for (const omitted of parseTasksQueryText(result.text!).omitted) {
      reads.push(
        ...(await pageTaskField(
          (args) => query.run(args),
          handoff.read.arguments.key,
          omitted.field,
        )),
      );
    }
    const row = readPagedTaskQuery(reads)[0]!;
    expect(row.outcome).toBe(fixture.report);
    expect(row.card).toBe(fixture.body);
    expect(row.resolution).toMatchObject({ action: "start-next", answers: fixture.answers });
    expect(taskResolutionBody(row, "offer")).toBe(fixture.body);
    expect(row.reports?.at(-1)?.text).toBe(fixture.report);
    expect(tasks.get(taskId)?.status).toBe("done");
    session.emitTurnEnd("Read the accepted specification.");
    session.resolveNextPrompt();
    await tick();
    // A second click cannot redeliver approval or start a second builder.
    expect(
      supervisor.cardActions.act(cardId, "start-next", "chrome", { answers: fixture.answers }),
    ).toEqual({});
    await tick();
    expect(session.prompts).toHaveLength(1);
  } finally {
    agent.dispose();
    db.close();
  }
});

// INF-4452's case, fixed by INF-4453 from the captain's words: "any turn ending
// reply should count as the line and show up". A question typed while another
// message's plan card was on screen joined that plan's covered chain, so no
// retry came, and the words-only answer reached no screen.
it("shows a words-only answer as the reply line while another message's card is on screen", async () => {
  const f = setup({ silent: true });
  const finish = async (text: string) => {
    f.session.emitTurnEnd(text);
    f.session.resolveNextPrompt();
    await tick();
  };
  await f.agent.converse("design a pull request comment flow");
  await toolsOf(f.specs).get("spawn_crewmate")?.execute("s1", {
    title: "Plan the pull request comment flow",
    goal: "Design the flow",
    user_words: "design a pull request comment flow",
  });
  await vi.waitFor(() => expect(f.crewSpecs).toHaveLength(1));
  await finish("Started the plan.");
  const plan = f.tasks.list().find((task) => task.title === "Plan the pull request comment flow");
  await f.crewSpecs[0]?.callbacks?.onCard?.({
    title: "Plan: a crewmate answers comments on its pull request",
    body: "<p>My plan.</p>",
    answering: true,
    actions: [
      { id: "approve", label: "Approve and build", default: true },
      { id: "defer", label: "Save and defer" },
    ],
  });
  const planCard = f.supervisor.cards.openCardsFor(plan?.id ?? "")[0];
  expect(planCard).toBeDefined();
  await f.agent.converse({
    text: "the batch cut failed - are we fixing it?",
    visibleCardId: planCard?.id ?? "",
  });
  await vi.waitFor(() => expect(f.tasks.capture.listAsks()).toHaveLength(2));
  const answer = "Yes. A crewmate started fixing the failed cut.";
  await finish(answer);
  expect(f.tasks.capture.listAsks().at(-1)?.delivery).toBe("covered");
  expect(f.tasks.capture.lastTurn()).toMatchObject({
    you: "the batch cut failed - are we fixing it?",
    reply: { text: answer, eligibility: "completed" },
  });
  expect(f.events.filter((event) => event.type === "firstmate_reply").at(-1)).toMatchObject({
    text: answer,
  });
});
