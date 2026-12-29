import type { Card } from "@shared/cards";
import type { ConversationRound } from "@shared/conversation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { asTheVoice } from "../askedFromTheCommand";
import { CardService } from "../orchestrator/cardService";
import { receiptOf } from "../orchestrator/takeBack";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { CardStore } from "./cardStore";
import { readConversation } from "./conversationRead";

/**
 * Intent: INF-6337's approved plan, "a thread that has everything the user
 * directly interacted with - their own prompts, first mate's response,
 * cards they interacted". The rounds are written by their real owners -
 * the capture side for messages, the card service for presses and lines -
 * into one migrated database, and read back through the conversation's read.
 */
function fixture() {
  const db = freshDatabase();
  let clock = Date.UTC(2026, 10, 23, 18);
  const tick = () => {
    clock += 1_000;
    vi.setSystemTime(clock);
    return clock;
  };
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  const cards = new CardService({
    now: () => clock,
    tasks,
    cardStore: new CardStore(db),
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  seedTask(tasks, { id: "panel", title: "Chart the backlog", status: "running" });
  const message = (id: string, text: string, reply?: string) => {
    tasks.capture.openAsk({ id, text, at: tick() });
    if (reply) tasks.capture.setAskReply(id, { text: reply });
  };
  const crewCard = (id: string, title: string, taskId = "panel"): Card => {
    tick();
    const emitted = cards.emitCrewmateCard(
      taskId,
      {
        id,
        title,
        body: "<p>A panel that charts the backlog.</p>",
        actions: [
          { id: "build", label: "Approve and build", default: true },
          { id: "defer", label: "Save and defer" },
        ],
      },
      "model",
    );
    cards.closeOut({ kind: "crewmate", taskId }, "report");
    return cards.shown(emitted) as Card;
  };
  return { db, cards, tasks, message, crewCard, tick };
}

const summary = (round: ConversationRound) =>
  round.kind === "message"
    ? `message ${round.you} -> ${round.reply?.text ?? "none"}`
    : round.kind === "choice"
      ? `choice ${round.card.title}: ${round.label}`
      : `reply ${round.card.title}: ${round.you} -> ${round.answer?.text ?? "none"}`;

describe("the conversation's read", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("merges messages, the captain's own presses and lines under cards, newest first", () => {
    const { db, cards, message, crewCard, tick } = fixture();
    message("ask-1", "can a panel track my backlog?", "Yes. I started a plan for it.");
    const plan = crewCard("plan", "A panel that charts your backlog");
    tick();
    cards.resolve(plan, "build", "build");
    // A card's own script choosing is not the captain's act.
    const scripted = crewCard("scripted", "A choice the card made itself");
    tick();
    cards.resolve(scripted, "defer", "defer", undefined, "crewmate");
    const asked = crewCard("asked", "Which chart reads best?");
    tick();
    cards.addMessage(asked.id, "captain", "use bars, not lines");
    tick();
    cards.addMessage(asked.id, "crewmate", "Bars it is.");
    // Got it on a note is a press of the note's own button.
    tick();
    const noteId = cards.addFirstmateCard({
      title: "Reminder set",
      body: "<p>Friday.</p>",
      actions: [],
    });
    tick();
    expect(cards.pressNote(cards.shown(noteId) as Card)).toBe("got-it");

    const page = readConversation(db);
    expect(page.more).toBe(false);
    expect(page.rounds.map(summary)).toEqual([
      "choice Reminder set: Got it",
      "reply Which chart reads best?: use bars, not lines -> Bars it is.",
      "choice A panel that charts your backlog: Approve and build",
      "message can a panel track my backlog? -> Yes. I started a plan for it.",
    ]);
    expect(page.rounds[1]).toMatchObject({ card: { id: asked.id, taskKey: expect.any(String) } });
    expect(page.rounds[2]).toMatchObject({ card: { presentation: "decision" } });
    expect(page.rounds[0]).toMatchObject({ card: { presentation: "note" } });
  });

  // INF-15545: what a call's voice pressed or said under a card draws with the voice mark, like a message said on a call.
  it("marks a press and a line under a card that a call's voice made as spoken", () => {
    const { db, cards, crewCard, tick } = fixture();
    const asked = crewCard("asked", "Which chart reads best?");
    tick();
    asTheVoice(() => cards.addMessage(asked.id, "captain", "use bars, not lines"));
    tick();
    const noteId = cards.addFirstmateCard({
      title: "Reminder set",
      body: "<p>Friday.</p>",
      actions: [],
    });
    tick();
    const note = cards.shown(noteId) as Card;
    cards.pressNote(note, {
      id: "voice-press-1",
      ...(note.offerId ? { offerId: note.offerId } : {}),
      input: { kind: "voice" },
    });
    tick();
    cards.addMessage(asked.id, "captain", "and label the axes");

    expect(
      readConversation(db).rounds.map((round) => [
        summary(round),
        round.kind !== "message" && round.spoken === true,
      ]),
    ).toEqual([
      ["reply Which chart reads best?: and label the axes -> none", false],
      ["choice Reminder set: Got it", true],
      ["reply Which chart reads best?: use bars, not lines -> none", true],
    ]);
  });

  it("draws a line typed under the first mate's own card once, with its card and answer", () => {
    const { db, cards, tasks, tick } = fixture();
    tick();
    const id = cards.addFirstmateCard({
      title: "Your reminders",
      body: "<p>One reminder on Friday.</p>",
      actions: [],
    });
    tick();
    const line = cards.addMessage(id, "captain", "move it to Monday");
    tasks.capture.openAsk({
      id: "under-card",
      text: "move it to Monday",
      at: line.at,
      typedUnder: { cardId: id, line: line.id },
    });
    tasks.capture.setAskReply("under-card", { text: "Moved to Monday." });
    tick();
    cards.addMessage(id, "firstmate", "Moved to Monday at 9:00 AM.");

    const { rounds } = readConversation(db);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]).toMatchObject({
      kind: "reply",
      card: { id, title: "Your reminders", presentation: "note" },
      you: "move it to Monday",
      answer: { who: "firstmate", text: "Moved to Monday at 9:00 AM." },
      reply: { text: "Moved to Monday." },
    });
  });

  it("gives two lines in a row under one card only the answer that followed each", () => {
    const { db, cards, crewCard, tick } = fixture();
    const asked = crewCard("asked", "Which chart reads best?");
    tick();
    cards.addMessage(asked.id, "captain", "use bars");
    tick();
    cards.addMessage(asked.id, "captain", "and a weekly scale");
    tick();
    cards.addMessage(asked.id, "crewmate", "Bars, weekly.");

    expect(readConversation(db).rounds.map(summary)).toEqual([
      "reply Which chart reads best?: and a weekly scale -> Bars, weekly.",
      "reply Which chart reads best?: use bars -> none",
    ]);
  });

  it("pages back from a cursor with no round twice and none skipped", () => {
    const { db, message } = fixture();
    for (let n = 1; n <= 35; n += 1) message(`ask-${String(n).padStart(2, "0")}`, `message ${n}`);

    const first = readConversation(db);
    expect(first.rounds).toHaveLength(30);
    expect(first.more).toBe(true);
    const last = first.rounds.at(-1) as ConversationRound;
    const second = readConversation(db, { before: { at: last.at, id: last.id } });
    expect(second.more).toBe(false);
    const said = [...first.rounds, ...second.rounds].map((round) =>
      round.kind === "message" ? round.you : "",
    );
    expect(said).toEqual(Array.from({ length: 35 }, (_, i) => `message ${35 - i}`));
  });

  // The captain's ask that a project focus scope the conversation history,
  // pending decisions and answered cards (docs/project-focus.md).
  it("reads a page for one project with its rounds and those about no project, reading on past the rest", () => {
    const { db, cards, tasks, message, crewCard, tick } = fixture();
    seedProject(db, { id: "repo-app", name: "app", path: "/projects/app", key: "APP" });
    seedProject(db, { id: "repo-site", name: "site", path: "/projects/site", key: "SITE" });
    seedTask(tasks, {
      id: "app",
      title: "Fix the sign-in loop",
      status: "running",
      repoId: "repo-app",
    });
    seedTask(tasks, {
      id: "site",
      title: "Refresh the pricing page",
      status: "running",
      repoId: "repo-site",
    });
    seedTask(tasks, {
      id: "beta",
      kind: "question",
      title: "When does the beta ship?",
      status: "running",
    });
    const signIn = crewCard("sign-in", "Keep the old sign-in page?", "app");
    const pricing = crewCard("pricing", "Merge the new pricing page?", "site");
    tick();
    cards.addMessage(signIn.id, "captain", "keep it for a week");
    message("about-site", "how far along is the pricing page?");
    tasks.capture.attachAsk("about-site", "site", "tool:send_to_crewmate");
    // The host files a message no tool tied as a question in Scratch.
    message("about-nothing", "when does the beta ship?");
    tasks.capture.attachAsk("about-nothing", "beta", "host:fallback");
    tick();
    cards.addMessage(pricing.id, "captain", "use the blue banner");
    tick();
    cards.resolve(pricing, "defer", "defer");
    tick();
    cards.resolve(signIn, "build", "build");
    // A closed task's card keeps its project, though the board no longer lists the task.
    tasks.close("site", { status: "done", reason: "merged", actor: "host" });
    const app = tasks.get("app")?.projectId as string;

    const first = readConversation(db, { projectId: app, limit: 2 });
    expect(first.rounds.map(summary)).toEqual([
      "choice Keep the old sign-in page?: Approve and build",
      "message when does the beta ship? -> none",
    ]);
    expect(first.more).toBe(true);
    const oldest = first.rounds.at(-1) as ConversationRound;
    const second = readConversation(db, {
      projectId: app,
      limit: 2,
      before: { at: oldest.at, id: oldest.id },
    });
    expect(second.rounds.map(summary)).toEqual([
      "reply Keep the old sign-in page?: keep it for a week -> none",
    ]);
    expect(second.more).toBe(false);
    expect(readConversation(db).rounds.map(summary)).toEqual([
      "choice Keep the old sign-in page?: Approve and build",
      "choice Merge the new pricing page?: Save and defer",
      "reply Merge the new pricing page?: use the blue banner -> none",
      "message when does the beta ship? -> none",
      "message how far along is the pricing page? -> none",
      "reply Keep the old sign-in page?: keep it for a week -> none",
    ]);
  });

  // INF-6763's approved plan, part 2: the conversation shows a taken-back
  // message marked, and a replacement as edited with the earlier words.
  it("marks a taken-back message and gives a replacement the words it replaced", () => {
    const { db, tasks, message, tick } = fixture();
    message("withdrawn", "delete the old logs");
    tasks.capture.takeBack("withdrawn");
    message("first", "rename the release channel");
    tasks.capture.openAsk({
      id: "second",
      text: "rename the beta channel instead",
      correctionOf: "first",
      at: tick(),
    });
    const [second, first, withdrawn] = readConversation(db).rounds;
    expect(second).toMatchObject({ you: "rename the beta channel instead" });
    expect(second).toHaveProperty("replaces", "rename the release channel");
    expect(second).not.toHaveProperty("takenBack");
    expect(first).toMatchObject({ you: "rename the release channel", takenBack: true });
    expect(first).not.toHaveProperty("replaces");
    expect(withdrawn).toMatchObject({ you: "delete the old logs", takenBack: true });
  });

  // The captain's choice on the review of a call's finished request
  // (docs/live-voice.md, "The bridge"): words that finish a spoken request
  // replace its message, and only the whole request shows.
  it("shows a spoken request that finished the one before alone, in the conversation and the last turn", () => {
    const { db, tasks, tick } = fixture();
    const spoken = (id: string, text: string, correctionOf?: string) =>
      tasks.capture.openAsk({
        id,
        text,
        spoken: true,
        at: tick(),
        ...(correctionOf ? { correctionOf } : {}),
      });
    spoken("older", "What is waiting for me?");
    tasks.capture.setAskReply("older", { text: "Two cards are waiting." });
    spoken("first", "Show me the next.");
    spoken("whole", "Show me the next important card.", "first");
    const { rounds } = readConversation(db);
    expect(rounds.map(summary)).toEqual([
      "message Show me the next important card. -> none",
      "message What is waiting for me? -> Two cards are waiting.",
    ]);
    expect(rounds[0]).not.toHaveProperty("replaces");
    expect(tasks.capture.lastTurn()).toMatchObject({
      askId: "whole",
      previous: { askId: "older", you: "What is waiting for me?" },
    });
  });

  // Part call-turns-core of INF-15922's approved plan: "each spoken request's
  // message carries its turn as an optional field; saved conversations and
  // older apps keep reading".
  it("keeps the call's turn a spoken message was said in, and reads a message saved without one", () => {
    const { db, tasks, tick } = fixture();
    tasks.capture.openAsk({
      id: "before",
      text: "What is waiting for me?",
      spoken: true,
      at: tick(),
    });
    tasks.capture.openAsk({
      id: "spoken",
      text: "Show me the next important card.",
      spoken: true,
      callTurn: "6dccc83d.1",
      at: tick(),
    });
    const [spoken, before] = readConversation(db).rounds;
    expect(spoken).toMatchObject({
      you: "Show me the next important card.",
      spoken: true,
      callTurn: "6dccc83d.1",
    });
    expect(before).toMatchObject({ you: "What is waiting for me?", spoken: true });
    expect(before).not.toHaveProperty("callTurn");
    expect(tasks.capture.lastTurn()).toMatchObject({
      askId: "spoken",
      callTurn: "6dccc83d.1",
      previous: { askId: "before" },
    });
    expect(tasks.capture.lastTurn()?.previous).not.toHaveProperty("callTurn");
    const ask = tasks.capture.getAsk("spoken");
    expect(ask && receiptOf(ask)).toMatchObject({
      type: "user_turn",
      spoken: true,
      callTurn: "6dccc83d.1",
    });
  });
});
