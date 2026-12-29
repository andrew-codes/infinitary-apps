import type { DrawnTurn } from "@shared/callShare";
import type { ConversationRound } from "@shared/conversation";
import type { LastTurn } from "@shared/lastTurn";
import { describe, expect, it } from "vitest";
import { newestTurn, shownStrip, stripRoundHeight } from "./strip";

/**
 * Intent: INF-6337's plan, the captain's Approve and build: the strip keeps
 * the last two rounds at rest and only the newest while a card is up, a card
 * round included. Fixture: the plan preview's conversation - a reminder sent
 * after a backlog question, then Got it pressed on the backlog card.
 * Failure: a card up leaves both rounds drawn, or the newest is not the
 * press of the card's button.
 */

const turn: LastTurn = {
  you: "also remind me to check usage on friday",
  reply: { text: "All set. I'll remind you Friday at 9:00 AM." },
  previous: {
    you: "can a panel track my backlog?",
    reply: { text: "Yes. I started a plan for it." },
  },
};
const reminded: ConversationRound = {
  id: "a:0000000000000000042",
  at: 3_000,
  kind: "message",
  you: "also remind me to check usage on friday",
  reply: { text: "All set. I'll remind you Friday at 9:00 AM." },
};
const gotIt: ConversationRound = {
  id: "o:0000000000000000008",
  at: 4_000,
  kind: "choice",
  card: {
    id: "card-backlog",
    title: "Your backlog chart",
    presentation: "note",
    taskKey: "INF-12",
  },
  label: "Got it",
};
const state = { lastTurn: turn, lastTurnSeq: 2, stripPage: { rounds: [gotIt, reminded], seq: 2 } };

describe("the strip above the message box", () => {
  it("shows the last two rounds at rest and only the newest, the card round, while a card is up", () => {
    expect(shownStrip(state, false).map((round) => round.key)).toEqual(["m:2", gotIt.id]);
    expect(shownStrip(state, true)).toEqual([
      expect.objectContaining({ kind: "choice", key: gotIt.id, label: "Got it" }),
    ]);
  });
});

/**
 * Intent: INF-15922's approved plan: "A turn is one round with one key for
 * its whole life", "one turn's spoken messages are one bubble in the strip
 * ... during the call and later", and "the pressed button's row sits under
 * the bubble that asked for it", under a card too. Fixture: a request said in
 * two parts in one turn of a call, then a card's Got it pressed by voice.
 * Failure: a second round for the turn, a key that changes, or the press
 * above its bubble or alone.
 */
describe("a call's turn on the strip", () => {
  const spokenRound = (n: number, you: string): ConversationRound => ({
    id: `a:000000000000000005${n}`,
    at: 5_000 + n,
    kind: "message",
    you,
    reply: n === 2 ? { text: "Two cards wait." } : null,
    spoken: true,
    callTurn: "c.1",
  });
  const first = spokenRound(1, "What is waiting?");
  const second = spokenRound(2, "Only the cards.");
  const live = (over: Partial<DrawnTurn["turn"]> = {}): DrawnTurn => ({
    turn: {
      key: "c.1",
      words: [{ id: "i1", text: "What is waiting?", settled: true, sent: true }],
      requests: [{ id: "r1", ask: "ask-1", text: "What is waiting?", open: true }],
      presses: [],
      hearing: false,
      working: true,
      ...over,
    },
    after: 4_000,
    openedAt: 4_500,
    heard: true,
    said: "",
  });
  const page = (...rounds: ConversationRound[]) => ({
    lastTurn: { ...turn, sentAt: 3_000 },
    lastTurnSeq: 2,
    stripPage: { rounds, seq: 2 },
  });
  const keys = (...of: Parameters<typeof shownStrip>) => shownStrip(...of).map((one) => one.key);

  it("keeps one round and one key from before its request is recorded to after the call", () => {
    expect(keys(page(gotIt, reminded), false, [live()])).toEqual([gotIt.id, "call:c.1"]);
    expect(keys(page(first, gotIt, reminded), false, [live()])).toEqual([gotIt.id, "call:c.1"]);
    const later = shownStrip(page(second, first, gotIt, reminded), false);
    expect(later.map((one) => one.key)).toEqual([gotIt.id, "call:c.1"]);
    expect(later[1]).toMatchObject({
      id: second.id,
      round: { you: "What is waiting? Only the cards.", reply: { text: "Two cards wait." } },
    });
  });

  it("leaves a request the captain took back out of its words, its work and its answer", () => {
    const undone = { reply: { text: "Nothing to undo." }, takenBack: true as const };
    const back = { ...second, ...undone } as ConversationRound;
    const both = live({
      requests: [
        { id: "r1", ask: "ask-1", text: "What is waiting?", open: true },
        { id: "r2", ask: "ask-2", text: "Only the cards.", open: false },
      ],
      answer: "Nothing to undo.",
    });
    const [round] = shownStrip(page(back, first, reminded), true, [both]);
    expect(round).toMatchObject({
      kind: "turn",
      round: { you: "What is waiting?", reply: null },
      live: { turn: { working: true, requests: [{ id: "r1" }] } },
    });
    expect(round?.kind === "turn" && round.live?.turn.answer).toBeUndefined();
    expect(round?.kind === "turn" && round.round?.takenBack).toBeUndefined();
  });

  it("stays the overlay's newest turn past a card answered by hand, until a message is newer", () => {
    const byHand: ConversationRound = { ...gotIt, id: "o:9", at: 6_000 };
    expect(newestTurn(page(byHand, reminded), [live()])?.key).toBe("call:c.1");
    const typed = { ...reminded, id: "a:9", at: 7_000 };
    expect(newestTurn(page(typed, byHand, reminded), [live()])).toBeUndefined();
  });

  it("draws the button its voice pressed as its own row under its bubble, at rest and under a card", () => {
    const pressed: ConversationRound = { ...gotIt, id: "o:9", at: 6_000, spoken: true };
    const turns = [live({ presses: [{ id: "p1", move: "card.press" }], working: false })];
    for (const cardUp of [false, true]) {
      const strip = shownStrip(page(pressed, reminded), cardUp, turns);
      expect(strip).toEqual([
        expect.objectContaining({
          key: "call:c.1",
          press: expect.objectContaining({ key: "o:9", label: "Got it" }),
        }),
      ]);
      expect(strip.map(stripRoundHeight)).toEqual([44 + 2 + 22]);
    }
    // A press by hand on the same call is a round of its own.
    expect(keys(page({ ...pressed, spoken: undefined }, reminded), false, turns)).toEqual([
      "call:c.1",
      "o:9",
    ]);
  });
});
