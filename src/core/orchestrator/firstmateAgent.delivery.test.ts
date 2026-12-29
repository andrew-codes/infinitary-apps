import { readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AttachmentRef } from "@shared/attachments";
import { describe, expect, it, vi } from "vitest";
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
  notesBinding,
  notifyProse,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { jpegImage, pngImage } from "../../../tests/helpers/images";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { attachmentPath } from "../attachments";
import { inSeatCommands } from "../axi/appToolWords";
import { IntegrationSettingsStore, IntegrationsService } from "../integrations";
import { initOverflowDir, type MessageFile, withPastedFiles } from "../overflow";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { ANSWER_NOTICE_TITLE, ANSWER_ONLY_REFUSAL } from "./answerDelivery";
import { ANSWER_MISSING_OPENING } from "./captainWakes";
import { emoteMark } from "./emoteMarks";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

// Use a silent model so the delivery ledger records only actions the test drives.
describe("FirstmateAgent answer delivery", () => {
  it("covers a message a card was shown for, with no retry and no notice", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("what is two plus two?");
    await toolsOf(f.specs).get("emit_card")?.execute("c1", note("four", "Four"));
    await finish(f);
    expect(states(f)).toEqual(["covered"]);
    expect(f.session.prompts).toHaveLength(1);
    expect(new InboxStore(f.db).allFor(FIRSTMATE_RECIPIENT)).toEqual([]);
    expect(noticeOf(f)).toBeUndefined();
  });

  // INF-1108: the first mate's held integration call raises the app's own
  // approval card, so the message it answered is covered by that card.
  it("covers a message the app raised an integration approval card for, on that card's row", async () => {
    const f = setup({
      silent: true,
      integrations: (supervisor) =>
        new IntegrationsService({
          bindings: [notesBinding()],
          store: new IntegrationSettingsStore(scratchDir("infinitary-agent-integrations-")),
          asks: {
            keep: (taskId, ask) => f.tasks.delivery.keepWriteAsk(taskId, ask),
            keepForFirstmate: (ask) => supervisor.integrationAsks.askIntegrationForFirstmate(ask),
            take: (taskId, askId) => f.tasks.delivery.takeWriteAsk(taskId, askId),
            record: (taskId, askId, outcome) =>
              f.tasks.delivery.recordWriteAskOutcome(taskId, askId, outcome),
          },
        }),
    });
    await f.agent.converse("add my library books reminder to Notes");
    const held = await toolsOf(f.specs)
      .get("use_integration")
      ?.execute("u1", {
        name: "Notes",
        action: "add_note",
        input: { text: "Return the library books by Friday" },
        reason: "The captain asked me to remember the library books.",
      });
    expect(held?.content[0]?.text).toContain("The app raised its approval card");
    await finish(f, "The app is asking you on its card.");
    expect(states(f)).toEqual(["covered"]);
    expect(retries(f)).toEqual([]);
    const card = f.supervisor.cards
      .snapshot()
      .find((shown) => shown.id.startsWith("integration-ask-"));
    expect(card).toBeDefined();
    expect(f.tasks.capture.listAsks()[0]?.taskId).toBe(
      f.tasks.capture.openCardTaskFor(card?.id ?? "")?.id,
    );
  });

  it("counts a steer the app only saved for a held account as an action", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        { id: "t1", title: "Add pagination", status: "idle", sessionFile: "/tmp/t1.jsonl" },
      ],
    });
    vi.spyOn(f.supervisor.steer, "steerCrewmate").mockResolvedValue("recorded-held");
    await f.agent.converse("tell the crew to use cursors");
    // Guidance passed on with no answer asked makes the task the message's
    // work; a question asked there is the request's (askRequestTie.test.ts).
    const steered = await toolsOf(f.specs)
      .get("steer_crewmate")
      ?.execute("s1", { task_id: "t1", message: "Use cursors.", response_mode: "guidance-only" });
    expect(steered?.content[0]?.text).toBeDefined();
    await finish(f);
    expect(states(f)).toEqual(["covered"]);
    expect(f.session.prompts).toHaveLength(1);
  });

  // INF-5578's audit, finding 1: a question asked of a long-running task for
  // the captain's message waits for its answer, not for the task to close.
  it("ties a question asked of a task to the message, and asks for its card when the answer brings none", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        { id: "t1", title: "Cut the batch alpha", status: "idle", sessionFile: "/tmp/t1.jsonl" },
      ],
    });
    const inbox = new InboxStore(f.db);
    const answer = (responseId: string, text: string) => {
      const [request] = inbox.pendingResponses("t1");
      if (!request) throw new Error("No open request on t1");
      inbox.submitResponse(
        { requestId: request.id, responseId, status: "answered" },
        { task: "t1", session: null },
        text,
      );
      f.agent.pokeInbox();
    };
    const steer = (id: string, message: string, ask_id?: string) =>
      toolsOf(f.specs)
        .get("steer_crewmate")
        ?.execute(id, { task_id: "t1", message, ...(ask_id === undefined ? {} : { ask_id }) });
    await f.agent.converse("will updating get the new alpha?");
    await steer("s1", "Will updating get the new alpha?");
    await finish(f, "I'll answer you once it reports.");
    expect(states(f)).toEqual(["covered"]);
    expect(f.tasks.get("t1")?.status).toBe("active");

    // The turn that reads the answer asks a follow-up for the same message,
    // naming it beside the answer's wake (INF-11307).
    answer("r1", "Yes, updating gets the alpha.");
    await drained(f.session, 2);
    await steer("s2", "Which channel does it come from?", f.tasks.capture.listAsks()[0]?.id);
    await finish(f, "Asked which channel.");
    expect(states(f)).toEqual(["covered"]);
    expect(retries(f)).toEqual([]);

    // The follow-up's answer brings no card: the one retry asks for it.
    answer("r2", "The alpha channel.");
    await drained(f.session, 3);
    await finish(f, "Updating gets the alpha from the alpha channel.");
    await drained(f.session, 4);
    expect(retries(f)).toHaveLength(1);
    expect(f.tasks.get("t1")?.status).toBe("active");
  });

  // The captain's choice on the review of INF-5578's finding 1: the answer a
  // message waits on gets a turn of its own, and "carry on" there keeps the tie.
  it("serves the answer a message waits on in a turn of its own, where a carry-on steer keeps the tie", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        { id: "t1", title: "Cut the batch alpha", status: "idle", sessionFile: "/tmp/t1.jsonl" },
      ],
    });
    const inbox = new InboxStore(f.db);
    await f.agent.converse("will updating get the new alpha?");
    await toolsOf(f.specs)
      .get("steer_crewmate")
      ?.execute("s1", { task_id: "t1", message: "Will updating get the new alpha?" });
    await finish(f, "I'll answer you once it reports.");

    // Another wake waits on the lane when the answer comes back.
    notifyProse(f.db, f.agent, "[fm-op] another task reported", "agent");
    const [request] = inbox.pendingResponses("t1");
    if (!request) throw new Error("No open request on t1");
    inbox.submitResponse(
      { requestId: request.id, responseId: "r1", status: "answered" },
      { task: "t1", session: null },
      "Yes, updating gets the alpha.",
    );
    f.agent.pokeInbox();
    await drained(f.session, 2);
    expect(f.session.prompts[1]).toContain("Yes, updating gets the alpha.");
    expect(f.session.prompts[1]).not.toContain("another task reported");

    // "Carry on" to the same task leaves the tie: the message is due on this
    // turn's answer, not on the task's close.
    await toolsOf(f.specs).get("steer_crewmate")?.execute("s2", {
      task_id: "t1",
      message: "Carry on.",
      response_mode: "guidance-only",
      ask_id: f.tasks.capture.listAsks()[0]?.id,
    });
    await finish(f, "Updating gets the alpha.");
    await drained(f.session, 3);
    expect(retries(f)).toHaveLength(1);
    expect(f.tasks.get("t1")?.status).toBe("active");
  });

  it("never carries the answer a message waits on on a captain's turn", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        { id: "t1", title: "Cut the batch alpha", status: "idle", sessionFile: "/tmp/t1.jsonl" },
      ],
    });
    const inbox = new InboxStore(f.db);
    await f.agent.converse("will updating get the new alpha?");
    await toolsOf(f.specs)
      .get("steer_crewmate")
      ?.execute("s1", { task_id: "t1", message: "Will updating get the new alpha?" });
    await finish(f, "I'll answer you once it reports.");
    const [request] = inbox.pendingResponses("t1");
    if (!request) throw new Error("No open request on t1");
    // The answer lands while the captain's next message is already on its way.
    inbox.submitResponse(
      { requestId: request.id, responseId: "r1", status: "answered" },
      { task: "t1", session: null },
      "Yes, updating gets the alpha.",
    );
    await f.agent.converse("and what about the phone app?");
    expect(f.session.prompts[1]).toContain("and what about the phone app?");
    expect(f.session.prompts[1]).not.toContain("Yes, updating gets the alpha.");
    await toolsOf(f.specs).get("emit_card")?.execute("c1", note("phone", "The phone app"));
    await finish(f, "Noted.");
    await drained(f.session, 3);
    expect(f.session.prompts[2]).toContain("Yes, updating gets the alpha.");
    expect(f.session.prompts[2]).not.toContain("and what about the phone app?");
  });

  it("parks a captain's message sent while the answer's turn runs, so a card there answers only the earlier one", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        { id: "t1", title: "Cut the batch alpha", status: "idle", sessionFile: "/tmp/t1.jsonl" },
      ],
    });
    const inbox = new InboxStore(f.db);
    await f.agent.converse("will updating get the new alpha?");
    await toolsOf(f.specs)
      .get("steer_crewmate")
      ?.execute("s1", { task_id: "t1", message: "Will updating get the new alpha?" });
    await finish(f, "I'll answer you once it reports.");
    const [request] = inbox.pendingResponses("t1");
    if (!request) throw new Error("No open request on t1");
    inbox.submitResponse(
      { requestId: request.id, responseId: "r1", status: "answered" },
      { task: "t1", session: null },
      "Yes, updating gets the alpha.",
    );
    f.agent.pokeInbox();
    await drained(f.session, 2);

    // The captain speaks while the answer's turn runs: the words wait.
    await f.agent.converse("and what about the phone app?");
    await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", {
        ...note("alpha", "Updating gets the alpha"),
        ask_id: f.tasks.capture.listAsks()[0]?.id,
      });
    await finish(f, "Shown.");
    await drained(f.session, 3);
    expect(f.session.prompts[1]).not.toContain("and what about the phone app?");
    expect(f.session.prompts[2]).toContain("and what about the phone app?");
    expect(f.session.prompts[2]).not.toContain("Yes, updating gets the alpha.");
    const [first, second] = f.tasks.capture.listAsks();
    expect(first?.text).toBe("will updating get the new alpha?");
    expect(first?.delivery).toBe("covered");
    expect(second?.delivery).not.toBe("covered");
  });

  // INF-5578's audit, finding 1: a change the task refused stops counting as
  // the message's work, whichever tool path refused it, so the message does
  // not wait for the task to close; the task stays about the message.
  it.each([
    ["update_task", { task: "t1", withdraw_merge: true }],
    ["settle_task", { task_id: "t1", mode: "done", why: "answered" }],
    ["link_tasks", { from: "t2", to: "t1", type: "blocks", remove: true }],
  ] as const)(
    "a change %s refused ties the message and asks for its card while the task stays open",
    async (tool, input) => {
      const f = setup({
        silent: true,
        seedTasks: [
          { id: "t1", title: "Cut the batch alpha", status: "idle", sessionFile: "/tmp/t1.jsonl" },
          { id: "t2", title: "Write the notes", status: "idle", sessionFile: "/tmp/t2.jsonl" },
        ],
      });
      await f.agent.converse("take back the alpha's merge and close it");
      const result = await toolsOf(f.specs).get(tool)?.execute("u1", input);
      expect(f.tasks.get("t1")?.status).not.toMatch(/done|dropped/);
      expect(result?.content[0]?.text).toBeDefined();
      await finish(f, "That could not be done.");
      await drained(f.session, 2);
      expect(retries(f)).toHaveLength(1);
      expect(f.tasks.timeline("t1").some((event) => event.kind === "ask")).toBe(true);
    },
  );

  it("does not count a lookup or closing words: one output-only retry, served alone, then covered by an answer", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        { id: "t1", title: "Add pagination", status: "idle", sessionFile: "/tmp/t1.jsonl" },
      ],
    });
    const steer = vi.spyOn(f.supervisor.steer, "steerCrewmate");
    await f.agent.converse("how is pagination going?");
    const tools = toolsOf(f.specs);
    await tools.get("tasks")?.execute("q1", {});
    // An operational wake that arrives meanwhile is not carried on the retry.
    notifyProse(f.db, f.agent, "[fm-op] a different thing happened", "agent");
    await finish(f, "It is going well.");
    await drained(f.session, 2);
    expect(f.session.prompts[1]).toContain(ANSWER_MISSING_OPENING);
    expect(f.session.prompts[1]).toContain("how is pagination going?");
    expect(f.session.prompts[1]).not.toContain("a different thing happened");
    expect(states(f)).toEqual(["retrying"]);
    expect(f.session.thinkingLevels.at(-1)).toBe("medium");

    // Every tool that changes work or settings answers with a refusal.
    for (const [name, params] of [
      ["steer_crewmate", { task_id: "t1", message: "go" }],
      ["update_task", { task: "t1", title: "Renamed" }],
      [
        "record_knowledge",
        { action: "publish", request_id: "x", kind: "concept", title: "y", text: "told" },
      ],
    ] as const) {
      const refused = await tools.get(name)?.execute(`r-${name}`, params);
      expect(refused?.content[0]?.text).toBe(inSeatCommands(ANSWER_ONLY_REFUSAL));
    }
    expect(steer).not.toHaveBeenCalled();
    expect(f.tasks.get("t1")?.title).toBe("Add pagination");

    await tools.get("emit_card")?.execute("c1", {
      ...note("pagination-on-track", "Pagination is on track"),
      related: ["t1"],
    });
    await finish(f);
    expect(states(f)).toEqual(["covered"]);
    expect(noticeOf(f)).toBeUndefined();
    await drained(f.session, 3);
    expect(f.session.prompts[2]).toContain("a different thing happened");
    expect(f.session.prompts[2]).not.toContain(ANSWER_MISSING_OPENING);
  });

  // INF-16917, the first mate's Dec 22 session: its card for a message typed in
  // the main input was refused beside a crewmate's plan card, and it wrote its
  // answer there as a reply alone with answering true. The receipt said only
  // "a comment; it ends no question", so it ended its turn on that comment.
  it("tells a first mate whose line on a crewmate's card passed answering true that the line answers nothing and the typed message is still open (INF-16917)", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t165", title: "Plan structural cures", status: "idle" }],
      seedCards: [crewCard("card-t165-plan", "t165", "Plan: six structural cures", "Six cures.")],
    });
    vi.advanceTimersByTime(1_000);
    await f.agent.converse("did the critique start?");
    const askId = f.tasks.capture.listAsks()[0]?.id;
    const tools = toolsOf(f.specs);
    const answer = {
      title: "The critique started",
      body: "<p>Your click started it, and it is reading the plan now.</p>",
      related: ["t165"],
    };
    await expect(tools.get("emit_card")?.execute("c1", answer)).rejects.toThrow(
      /on screen\. When this card answers the message the captain typed to you, send it again with answering true: a line on that card does not answer that message\. Otherwise write on that card/,
    );
    const line = {
      id: "card-t165-plan",
      reply: "Yes, the critique started: it is reading this plan now.",
      answering: true,
    };
    const written = await tools.get("emit_card")?.execute("c2", line);
    expect(written?.content[0]?.text).toContain(
      `a comment; it ends no question. The card itself is unchanged (title, body, choices). Your answering true did nothing: a line on someone else's card marks no answer. Your line does not answer the captain's message ${askId} ("did the critique start?"), typed to you in the main message box, which is still open: send your own card with answering true to answer it.`,
    );

    // Once its own answering card is up, nothing is left open to name.
    await tools.get("emit_card")?.execute("c3", { ...answer, answering: true });
    const again = await tools.get("emit_card")?.execute("c4", line);
    expect(again?.content[0]?.text).toContain(
      "Your answering true did nothing: a line on someone else's card marks no answer.",
    );
    expect(again?.content[0]?.text).not.toContain("still open");
    await finish(f);
    expect(states(f)).toEqual(["covered"]);
  });

  it("does not count a refused card or a reaction after it, names the card that owns the work, and raises one notice when the retry fails too", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
      seedCards: [crewCard("card-t58-1", "t58", "PR 58 is merged", "Already shown.")],
    });
    await f.agent.converse({ text: "is PR 58 merged? <b>now</b>", taskId: "t58" });
    const tools = toolsOf(f.specs);
    await expect(
      tools.get("emit_card")?.execute("c1", {
        title: "PR 58 is merged",
        body: "<p>Restating.</p>",
        related: ["t58"],
      }),
    ).rejects.toThrow(/infinitary-card-axi emit with id card-t58-1/);
    f.session.emitDelta(emoteMark("nod"));
    await finish(f, "SECRET closing words <script>alert(1)</script>");
    await drained(f.session, 2);
    expect(states(f)).toEqual(["retrying"]);
    // Shared cards (INF-2214): the retry names the card that owns the work.
    expect(f.session.prompts[1]).toContain(
      "the crewmate's card card-t58-1 is already on screen for that work. They typed this to you, so a line on that card does not answer it: send your card again with infinitary-card-axi emit and answering true.",
    );

    // The retry shows nothing either: one notice, and no second retry.
    await finish(f, "Still nothing.");
    await vi.waitFor(() => expect(noticeOf(f)).toBeDefined());
    const ask = f.tasks.capture.listAsks()[0];
    const notice = noticeOf(f);
    expect(notice).toMatchObject({
      id: `card-ask-${ask?.id}`,
      author: "host",
      title: ANSWER_NOTICE_TITLE,
    });
    expect(notice?.actions.map((action) => action.id)).toEqual(["ask-again", "leave-it"]);
    expect(notice?.body).toContain("is PR 58 merged? &lt;b&gt;now&lt;/b&gt;");
    expect(notice?.body).not.toContain("SECRET");
    expect(JSON.stringify(f.supervisor.cards.snapshot())).not.toContain("SECRET");
    expect(ask).toMatchObject({ delivery: "unresolved", noticeCardId: `card-ask-${ask?.id}` });
    expect(retries(f)).toHaveLength(1);
    f.agent.pokeInbox();
    await tick();
    expect(f.session.prompts).toHaveLength(2);
  });

  // INF-8644: the captain asked from the main input, the first mate's card
  // was refused because the crewmate's note on related work was up, and it
  // wrote a line in that note's thread naming no message. The line brought
  // nothing forward and notified nobody, so it is a comment, not the answer:
  // the message keeps its one retry and then its notice.
  it("keeps the retry and the notice for a message sent from the main input when the only answer is a comment on a crewmate's card (INF-8644)", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
      seedCards: [crewCard("card-t58-1", "t58", "PR 58 is merged", "Already shown.")],
    });
    vi.advanceTimersByTime(1_000);
    await f.agent.converse("is PR 58 merged?");
    const tools = toolsOf(f.specs);
    const comment = {
      id: "card-t58-1",
      title: "PR 58 is merged",
      body: "<p>Already shown.</p>",
      reply: "Yes, PR 58 merged this morning.",
    };
    await expect(
      tools.get("emit_card")?.execute("c1", {
        title: "PR 58 is merged",
        body: "<p>Restating.</p>",
        related: ["t58"],
      }),
    ).rejects.toThrow(/infinitary-card-axi emit with id card-t58-1/);
    const written = await tools.get("emit_card")?.execute("c2", comment);
    expect(written?.content[0]?.text).toContain('Wrote on the thread of card "PR 58 is merged"');
    expect(written?.content[0]?.text).toContain("a comment; it ends no question");
    await finish(f, "Answered on its card.");
    await drained(f.session, 2);

    expect(states(f)).toEqual(["retrying"]);
    expect(f.tasks.capture.listAsks()[0]?.answeredAt).toBeNull();
    expect(retries(f)).toHaveLength(1);
    expect(f.supervisor.cards.thread("card-t58-1").messages.map((line) => line.who)).toContain(
      "firstmate",
    );

    // The retry writes the same comment: the notice goes up for the captain.
    await toolsOf(f.specs).get("emit_card")?.execute("c3", comment);
    await finish(f, "Answered on its card again.");
    await vi.waitFor(() => expect(noticeOf(f)).toBeDefined());
    expect(states(f)).toEqual(["unresolved"]);
  });

  // #505 (INF-11744's reproduction): the first mate's card was refused, it
  // wrote a line on the crewmate's card as the refusal's first sentence says,
  // and the retry told it to write on that card again, so the message ended in
  // the notice. The retry now names the step that answers a message typed in
  // the main input.
  it("tells the retry to send the refused card again with answering true when only a line on the crewmate's card followed a message typed in the main input (#505)", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t505", title: "Fix the staging sync", status: "idle" }],
      seedCards: [crewCard("card-t505-merge", "t505", "Merge the staging sync fix?", "Merge it?")],
    });
    vi.advanceTimersByTime(1_000);
    await f.agent.converse("did the protected test run?");
    const tools = toolsOf(f.specs);
    const answer = {
      title: "The protected test has not run",
      body: "<p>Its secret use was declined, so the test never started.</p>",
      related: ["t505"],
    };
    await expect(tools.get("emit_card")?.execute("c1", answer)).rejects.toThrow(
      /infinitary-card-axi emit with id card-t505-merge/,
    );
    const written = await tools.get("emit_card")?.execute("c2", {
      id: "card-t505-merge",
      reply: "The protected test has not run yet.",
    });
    expect(written?.content[0]?.text).toContain("a comment; it ends no question");
    await finish(f, "Answered on its card.");
    await drained(f.session, 2);

    expect(states(f)).toEqual(["retrying"]);
    const retry = f.session.prompts[1] ?? "";
    expect(retry).toContain(
      "Your card was refused because the crewmate's card card-t505-merge is already on screen for that work. They typed this to you, so a line on that card does not answer it: send your card again with infinitary-card-axi emit and answering true.",
    );
    expect(retry).not.toContain("write on it with");
    expect(retry).not.toContain("answer in the card's thread");

    // The retry does what its wake says: the answering card shows beside the crewmate's.
    const shown = await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c3", { ...answer, answering: true });
    expect(shown?.content[0]?.text).toContain("Card shown");
    await finish(f);

    expect(states(f)).toEqual(["covered"]);
    expect(noticeOf(f)).toBeUndefined();
    expect(retries(f)).toHaveLength(1);
    expect(f.supervisor.cards.snapshot().map((card) => card.title)).toEqual(
      expect.arrayContaining(["Merge the staging sync fix?", "The protected test has not run"]),
    );
  });

  it("sends the message again on Ask again as a fresh linked turn with the same hint, and Leave it runs nothing", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
    });
    await f.agent.converse({ text: "is PR 58 merged?", taskId: "t58" });
    await finish(f);
    await drained(f.session, 2);
    await finish(f);
    await vi.waitFor(() => expect(noticeOf(f)).toBeDefined());
    const first = f.tasks.capture.listAsks()[0];
    const prompts = f.session.prompts.length;

    f.supervisor.cardActions.act(`card-ask-${first?.id}`, "leave-it");
    await tick();
    expect(f.session.prompts).toHaveLength(prompts);
    expect(noticeOf(f)).toBeUndefined();
    expect(f.tasks.capture.getAsk(first?.id ?? "")?.delivery).toBe("unresolved");

    // Ask again on a second notice (the first is gone): a fresh turn, linked.
    const g = setup({
      silent: true,
      seedTasks: [{ id: "t58", title: "Check if PR 58 merged", status: "idle" }],
    });
    initOverflowDir(scratchDir("infinitary-retry-files-"));
    const messageFiles: MessageFile[] = [];
    withPastedFiles("", [{ name: "notes.txt", text: "Check the attached result." }], messageFiles);
    await g.agent.converse({ text: "is PR 58 merged?", taskId: "t58", messageFiles });
    await finish(g);
    await drained(g.session, 2);
    await finish(g);
    await vi.waitFor(() => expect(noticeOf(g)).toBeDefined());
    const original = g.tasks.capture.listAsks()[0];
    g.supervisor.cardActions.act(`card-ask-${original?.id}`, "ask-again");
    await vi.waitFor(() => expect(g.session.prompts).toHaveLength(3));
    expect(g.session.prompts[2]).toContain("[user]\nis PR 58 merged?");
    const again = g.tasks.capture.listAsks().at(-1);
    expect(again?.id).not.toBe(original?.id);
    expect(again).toMatchObject({
      text: "is PR 58 merged?",
      messageFiles,
      hintTaskId: "t58",
      delivery: "pending",
      deliveryFacts: { retryOf: original?.id },
    });
    expect(noticeOf(g)).toBeUndefined();
    // The original stays unresolved, and is never retried or noticed again.
    expect(g.tasks.capture.getAsk(original?.id ?? "")?.delivery).toBe("unresolved");
  });

  // INF-1433: Ask again must send the retained pictures, even with no words.
  it.each(["What is in these pictures?", ""])(
    "resends the original pictures and their names with Ask again (%j)",
    async (text) => {
      const f = setup({ silent: true });
      const images = [
        { ...pngImage, name: "screenshot.png" },
        { ...jpegImage, name: "photo.jpg" },
      ];
      await f.agent.converse({ text, images });
      await finish(f);
      await drained(f.session, 2);
      await finish(f);
      await vi.waitFor(() => expect(noticeOf(f)).toBeDefined());
      const original = f.tasks.capture.listAsks()[0];
      expect(original?.attachments).toHaveLength(2);

      f.supervisor.cardActions.act(`card-ask-${original?.id}`, "ask-again");
      await vi.waitFor(() => expect(f.session.prompts).toHaveLength(3));
      expect(f.session.promptImages[2]).toEqual(images);
      const again = f.tasks.capture.listAsks().at(-1);
      expect(again).toMatchObject({ text, deliveryFacts: { retryOf: original?.id } });
      expect(
        again?.attachments?.map(({ name, mimeType, bytes, sha256 }) => ({
          name,
          mimeType,
          bytes,
          sha256,
        })),
      ).toEqual(
        original?.attachments?.map(({ name, mimeType, bytes, sha256 }) => ({
          name,
          mimeType,
          bytes,
          sha256,
        })),
      );
      for (const [index, attachment] of (again?.attachments ?? []).entries()) {
        expect(readFileSync(attachmentPath(attachment)).toString("base64")).toBe(
          images[index]?.data,
        );
      }
      expect(noticeOf(f)).toBeUndefined();
    },
  );

  // The same intent excludes a partial resend when one retained picture is unavailable.
  it.each(["missing", "changed"])(
    "does not resend words or a subset of pictures when a saved picture is %s",
    async (condition) => {
      const f = setup({ silent: true });
      await f.agent.converse({
        text: "Compare these pictures",
        images: [
          { ...pngImage, name: "first.png" },
          { ...jpegImage, name: "second.jpg" },
        ],
      });
      await finish(f);
      await drained(f.session, 2);
      await finish(f);
      await vi.waitFor(() => expect(noticeOf(f)).toBeDefined());
      const original = f.tasks.capture.listAsks()[0];
      const attachment = original?.attachments?.[1] as AttachmentRef;
      if (condition === "missing") rmSync(attachmentPath(attachment));
      else writeFileSync(attachmentPath(attachment), Buffer.from(pngImage.data, "base64"));

      f.supervisor.cardActions.act(`card-ask-${original?.id}`, "ask-again");
      await tick();
      expect(f.session.prompts).toHaveLength(2);
      expect(f.tasks.capture.listAsks()).toHaveLength(1);
      expect(f.events).toContainEqual({
        type: "firstmate_note",
        text: expect.stringContaining('The picture "second.jpg" is not available'),
      });
    },
  );

  it("judges each message by the actions after it: a card before a steered message does not cover it", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("first question");
    await toolsOf(f.specs).get("emit_card")?.execute("c1", note("first", "First answer"));
    await f.agent.converse("second question");
    expect(f.session.steers).toHaveLength(1);
    await finish(f);
    await drained(f.session, 2);
    const [first, second] = f.tasks.capture.listAsks();
    expect(first?.delivery).toBe("covered");
    expect(second?.delivery).toBe("retrying");
    // The retry asks about the second message alone; the first, whose card is
    // up for the captain, is only among the open messages in the turn's facts.
    const retry = f.session.prompts[1]?.slice(f.session.prompts[1].indexOf(ANSWER_MISSING_OPENING));
    expect(retry).toContain("second question");
    expect(retry).not.toContain("first question");
  });

  // INF-1610 piece 2: the first mate reads every message of the captain's
  // still waiting for its answer in its turn facts, with how it stands.
  it("lists a message whose work runs on among the open messages, and drops it once its answer is accepted", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("build the personal panels in isolation");
    await toolsOf(f.specs).get("spawn_crewmate")?.execute("spawn", {
      title: "Build personal panels in isolation",
      goal: "Build the panels in isolation",
      user_words: "build the personal panels in isolation",
    });
    await finish(f, "Started the panels.");
    const task = f.tasks.list().find((row) => row.title === "Build personal panels in isolation");
    const open = () =>
      decodeContext(f.agent.buildContextBlock()).open_asks as unknown as
        | Record<string, unknown>[]
        | undefined;
    expect(open()).toEqual([
      expect.objectContaining({
        ask_id: f.tasks.capture.listAsks()[0]?.id,
        state: "working",
        running: [`${task?.key}: Build personal panels in isolation`],
      }),
    ]);
    const ask = f.tasks.capture.listAsks()[0];
    f.tasks.close(task?.id ?? "", { status: "done", reason: "answered", actor: "host" });
    f.tasks.capture.markAnswered(ask?.id ?? "", null);
    expect(open()).toBeUndefined();
  });

  // INF-8248: ask_id "" declares work that answers none of the captain's
  // messages, so a card shown that way leaves the message read beside it
  // without its answer, and the retry asks for one.
  it("does not count a card shown with an empty ask_id as the read message's answer", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("what is two plus two?");
    await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", { ...note("tide-table", "Tide table refreshed"), ask_id: "" });
    expect(f.tasks.capture.listAsks()[0]?.deliveryFacts.entries).toEqual([]);
    await finish(f);
    await drained(f.session, 2);
    expect(f.session.prompts[1]).toContain(ANSWER_MISSING_OPENING);
    expect(states(f)).toEqual(["retrying"]);
    await toolsOf(f.specs).get("emit_card")?.execute("c2", note("four", "Four"));
    await finish(f);
    expect(states(f)).toEqual(["covered"]);
  });

  it("covers both messages when the action came after both were read", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("first question");
    await f.agent.converse("second question");
    await toolsOf(f.specs).get("emit_card")?.execute("c1", note("both", "Both answered"));
    await finish(f);
    expect(states(f)).toEqual(["covered", "covered"]);
    expect(f.session.prompts).toHaveLength(1);
  });

  it("leaves a steered message the turn never read to the turn that does, with none of this turn's actions", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("first question");
    f.session.holdSteers();
    await f.agent.converse("second question");
    await toolsOf(f.specs).get("emit_card")?.execute("c1", note("first", "First answer"));
    await finish(f);
    const [first, second] = f.tasks.capture.listAsks();
    expect(first?.delivery).toBe("covered");
    // Not judged, and the card shown after it was steered in never counted for it.
    expect(second).toMatchObject({ delivery: "pending", deliveryFacts: { entries: [] } });
    // Its own turn serves it as the captain's words and judges it there.
    await drained(f.session, 2);
    expect(f.session.prompts[1]).toContain("[user]\nsecond question");
    expect(retries(f)).toEqual([]);
    f.session.emitDelta(emoteMark("nod"));
    await finish(f);
    expect(states(f)).toEqual(["covered", "covered"]);
  });

  // INF-8950 finding 3: Antigravity's session tells a steer's read only when
  // the turn ends, while the model already acts on its words; naming that
  // message was refused, and the message was answered a second time.
  it("lets the running turn name a message steered into it before its session tells the read, and answers it once", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("first question");
    f.session.holdSteers();
    await f.agent.converse("promote my current running alpha build to stable");
    const second = f.tasks.capture.listAsks()[1];
    const shown = await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", { ...note("promote", "Promoting the alpha"), ask_id: second?.id });
    expect(shown?.content[0]?.text).not.toContain("waits for its own step");
    f.session.readSteers();
    f.session.emitDelta(emoteMark("nod"));
    await finish(f);
    expect(states(f)).toEqual(["covered", "covered"]);
    expect(f.session.prompts).toHaveLength(1);
    expect(retries(f)).toEqual([]);
  });

  it("delivers a named steered message again when the session hands it back unread, with none of this turn's actions", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("first question");
    f.session.holdSteers();
    await f.agent.converse("second question");
    const second = f.tasks.capture.listAsks()[1];
    await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", { ...note("second", "Second answer"), ask_id: second?.id });
    f.session.emitDelta(emoteMark("nod"));
    await finish(f);
    expect(f.tasks.capture.getAsk(second?.id ?? "")).toMatchObject({
      delivery: "pending",
      deliveryFacts: { entries: [] },
    });
    await drained(f.session, 2);
    expect(f.session.prompts[1]).toContain("[user]\nsecond question");
  });

  // Audit row 5: recovery is shared by resolved provider errors and throws.
  // The durable lane must own the live input and read steers exactly once.
  it.each(["provider", "thrown"] as const)(
    "recovers live words and steers after a %s failure without a second ask",
    async (failure) => {
      const f = setup({ silent: true });
      const inbox = new InboxStore(f.db);
      await f.agent.converse({ text: "count the fenders", images: [pngImage] });
      await f.agent.converse("also count the lines");
      const originalIds = f.tasks.capture.listAsks().map((ask) => ask.id);
      if (failure === "thrown") f.session.rejectNextPrompt("Connection error.");
      else {
        f.session.emitTurnFailed("Connection error.");
        f.session.resolveNextPrompt();
      }
      await tick();
      expect(states(f)).toEqual(["held", "held"]);
      const parked = inbox.allFor(FIRSTMATE_RECIPIENT);
      expect(parked).toHaveLength(2);
      expect(f.session.prompts).toHaveLength(1);
      expect(retries(f)).toEqual([]);
      f.supervisor.cardActions.act("card-fm-turn-failure", "retry-firstmate");
      await drained(f.session, 2);
      const userWords = f.session.prompts[1]!.slice(f.session.prompts[1]!.indexOf("[user]"));
      for (const words of ["count the fenders", "also count the lines"])
        expect(userWords.split(words)).toHaveLength(2);
      expect(f.session.promptImages[1]).toEqual([
        { mimeType: pngImage.mimeType, data: pngImage.data },
      ]);
      await toolsOf(f.specs).get("emit_card")?.execute("answer", note("counts", "The counts"));
      await finish(f);
      expect(f.tasks.capture.listAsks().map((ask) => ask.id)).toEqual(originalIds);
      expect(states(f)).toEqual(["covered", "covered"]);
      expect(inbox.allFor(FIRSTMATE_RECIPIENT)).toEqual([]);
      expect(noticeOf(f)).toBeUndefined();
      console.log(
        JSON.stringify({
          intent: "audit row 5 same-ask recovery",
          failure,
          asks: f.tasks.capture
            .listAsks()
            .map(({ id, turnState, delivery }) => ({ id, turnState, delivery })),
          lane: inbox.allFor(FIRSTMATE_RECIPIENT),
          prompts: f.session.prompts.length,
        }),
      );
    },
  );

  // Deleting Retry's resend path must also preserve messages rejected before
  // a model starts (audit row 5's one-ask requirement).
  it.each(["session", "directions"] as const)(
    "retries a %s preparation failure on its original ask",
    async (failure) => {
      const options = {
        silent: true,
        failCreate: failure === "session" ? "Conversation could not start." : "",
      };
      const f = setup(options);
      const unavailable =
        failure === "directions"
          ? vi
              .spyOn(f.knowledge!, "availability")
              .mockReturnValue({ state: "unavailable", reason: "The folder could not be read." })
          : undefined;
      await f.agent.converse("count the fenders");
      const originalIds = f.tasks.capture.listAsks().map((ask) => ask.id);
      expect(new InboxStore(f.db).allFor(FIRSTMATE_RECIPIENT)).toHaveLength(1);
      expect(f.session.prompts).toEqual([]);
      options.failCreate = "";
      unavailable?.mockRestore();
      if (failure === "session")
        f.supervisor.cardActions.act("card-fm-turn-failure", "retry-firstmate");
      else f.agent.pokeInbox();
      await drained(f.session, 1);
      await toolsOf(f.specs).get("emit_card")?.execute("answer", note("fenders", "Twelve fenders"));
      await finish(f);
      expect(f.tasks.capture.listAsks().map((ask) => ask.id)).toEqual(originalIds);
      expect(states(f)).toEqual(["covered"]);
    },
  );

  it("holds a message a failed turn read and judges it when a turn serves it again", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("hello");
    f.session.emitTurnFailed("Response incomplete: max_time_limit");
    f.session.resolveNextPrompt();
    await tick();
    // The failure keeps today's handling: its own card, and no answer-missing retry.
    expect(states(f)).toEqual(["held"]);
    expect(f.supervisor.cards.snapshot().map((card) => card.id)).toEqual(["card-fm-turn-failure"]);
    expect(retries(f)).toEqual([]);
    f.supervisor.cardActions.act("card-fm-turn-failure", "retry-firstmate");
    await tick();
    expect(f.session.prompts).toHaveLength(2);
    expect(f.session.prompts[1]).toContain("[user]\nhello");
    await toolsOf(f.specs).get("emit_card")?.execute("c1", note("hi", "Hello"));
    await finish(f);
    expect(states(f)).toEqual(["covered"]);
    expect(f.session.prompts).toHaveLength(2);
  });

  it("serves a message sent during the retry as a turn of its own, where its work is not refused", async () => {
    const f = setup({
      silent: true,
      seedTasks: [
        { id: "t1", title: "Add pagination", status: "idle", sessionFile: "/tmp/t1.jsonl" },
      ],
    });
    vi.spyOn(f.supervisor.steer, "steerCrewmate").mockResolvedValue("mid-turn");
    await f.agent.converse("how is pagination going?");
    await finish(f);
    await drained(f.session, 2);
    expect(states(f)).toEqual(["retrying"]);

    // The retry is running and may only show an answer: the new message is not
    // steered into it, so it neither meets the refusals nor is judged by it.
    await f.agent.converse("tell the crew to use cursors");
    expect(f.session.steers).toEqual([]);
    expect(new InboxStore(f.db).allFor(FIRSTMATE_RECIPIENT)).toHaveLength(1);
    f.session.emitDelta(emoteMark("nod"));
    await finish(f);
    expect(states(f)).toEqual(["covered", "pending"]);
    // Still open: the turn that serves it attaches it to the work it acts on.
    expect(f.tasks.capture.listAsks().map((ask) => ask.turnState)).toEqual(["closed", "open"]);

    // Its own turn serves it as the captain's words, and the steer lands.
    await drained(f.session, 3);
    expect(f.session.prompts[2]).toContain("[user]\ntell the crew to use cursors");
    const steered = await toolsOf(f.specs)
      .get("steer_crewmate")
      ?.execute("s1", { task_id: "t1", message: "Use cursors.", response_mode: "guidance-only" });
    expect(steered?.content[0]?.text).not.toBe(inSeatCommands(ANSWER_ONLY_REFUSAL));
    await finish(f);
    expect(states(f)).toEqual(["covered", "covered"]);
    expect(f.tasks.capture.listAsks().at(-1)).toMatchObject({
      turnState: "closed",
      taskId: "t1",
      attachedVia: "tool:steer_crewmate",
    });
  });

  it("checks no operational wake: nothing a person said, so nothing is retried", async () => {
    const f = setup({ silent: true });
    notifyProse(f.db, f.agent, "[fm-op] a schedule fired", "scheduled");
    await drained(f.session, 1);
    await finish(f);
    f.agent.pokeInbox();
    await tick();
    expect(f.session.prompts).toHaveLength(1);
    expect(f.tasks.capture.listAsks()).toEqual([]);
  });
});
