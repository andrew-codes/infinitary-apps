import { describe, expect, it } from "vitest";
import { CALLS, CARDS } from "../scripts/live-voice/calls.ts";
import { CARD_NOTE_CHARS, cardNoteOf } from "../src/core/call/cardNote.ts";
import { cardSchema } from "../src/shared/cards.ts";

/**
 * INF-17106: the call replay asks about a card longer than the note a voice
 * gets, whose answer to what its default button does sits past the cut, so a
 * voice must call work for it; its other question the note answers. This
 * holds the replay's premise: a longer note would make the work question one
 * the voice may answer straight away.
 */
describe("the replay's cut alert card", () => {
  const shown = CARDS.alert;
  const note = cardNoteOf(
    cardSchema.parse({
      id: "alert",
      title: shown?.title,
      body: shown?.body,
      author: "crewmate",
      meta: shown?.title,
      priority: 1,
      status: "ready",
      createdAt: 1_000,
      offerId: "offer-alert",
      lifecycleId: "life-alert",
      actions: shown?.actions,
    }),
  );
  const asks = CALLS.find((call) => call.stack[0] === "alert")?.requests ?? [];

  it("is cut before what Close it as used in tests does, and keeps which file the alert is about", () => {
    expect(note.chars).toBeGreaterThan(CARD_NOTE_CHARS);
    expect(note.text).not.toContain("a write to the repository's security settings");
    expect(note.text).toContain("tests/fixtures/signing/test-key.pem");
    expect(note.text).toContain('close "Close it as used in tests" (recommended)');
  });

  it("asks the question past the cut through work and the one in the note straight away", () => {
    expect(asks.map((ask) => [ask.say, ask.route])).toEqual([
      ["Which file is this alert about?", "neither"],
      ["If I press Close it as used in tests, will that actually close the alert?", "work"],
      ["Okay, thanks.", "neither"],
    ]);
  });
});
