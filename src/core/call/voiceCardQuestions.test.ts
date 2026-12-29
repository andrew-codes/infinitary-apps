import { cardSchema } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { CALL_SETUP, MARKING_INSTRUCTIONS, MOVING_CALL_SETUP } from "../prompts/liveVoiceCall";
import { CARD_NOTE_CHARS, cardNoteOf } from "./cardNote";

/**
 * INF-17106: given a card note cut before the sentence saying its button
 * writes to the repository's security settings, a call's voice said it did
 * not know whether the button would close the alert, and said the button's
 * words back, instead of calling work, whose first mate reads the whole card.
 * The captain approved these words on that task's card.
 */

const alertCard = cardSchema.parse({
  id: "alert",
  title: "A test key in the repository tripped a secret alert",
  body: [
    "<p>No, there is no problem: the key the alert found is one the tests make up, and it opens nothing.</p>",
    `<h3>What the alert points at</h3><p>${"GitHub's secret scanning flagged a private key in the signing tests' fixture. ".repeat(14)}</p>`,
    "<h3>Closing the alert</h3><p>Closing it is a write to the repository's security settings, so it waits for your click.</p>",
  ].join(""),
  author: "crewmate",
  meta: "alert",
  priority: 1,
  status: "ready",
  createdAt: 1_000,
  actions: [
    { id: "leave", label: "Leave it open" },
    { id: "close", label: "Close it as used in tests", default: true },
  ],
});

describe("a question about the card in front that its note does not answer", () => {
  it("is told, after a cut note, to call work with the captain's words", () => {
    const note = cardNoteOf(alertCard);
    expect(note.chars).toBeGreaterThan(CARD_NOTE_CHARS);
    expect(note.text).not.toContain("a write to the repository's security settings");
    expect(note.text).toContain(
      "(The card goes on past here; you were not given the rest. For a question these words do not answer, call work with the captain's words.)",
    );
  });

  it("goes to work on every call, and only the note's own words are answered straight away", () => {
    for (const setup of [CALL_SETUP, MOVING_CALL_SETUP])
      expect(setup.instructions).toContain(
        "and questions that the card note's own words answer. A question about the card in front that its note does not answer, such as what pressing one of its buttons will do, goes to work like any other question.",
      );
    expect(MOVING_CALL_SETUP.instructions).toContain(
      "- Everything else still goes to work, including anything about a card that is not in front, and any question about the card in front that its note does not answer.",
    );
  });

  it("is answered with a yes or no, the fact or the reason, never said back or met with I don't know", () => {
    for (const setup of [CALL_SETUP, MOVING_CALL_SETUP])
      expect(setup.instructions).toContain(
        "5. Keep every reply short and spoken: no lists, no markdown. Answer the question asked with a yes or no, the fact or the reason. Never answer a question by saying it, the card's title or a button's words back. When neither this call nor the card note holds the answer, call work instead of saying you don't know.",
      );
  });

  it("is delegated on GPT-Live, which marks rather than calls work", () => {
    expect(MARKING_INSTRUCTIONS).toContain(
      "- What was already said on this call or the card note's own words answer the question. A question about the card in front that its note does not answer is delegated.",
    );
    expect(MARKING_INSTRUCTIONS).not.toContain("or the card in front answers the question");
  });
});
