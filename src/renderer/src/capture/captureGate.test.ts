import { describe, expect, it } from "vitest";
import { messageNeeds, requestNeeds, wasSent } from "./captureGate";

/**
 * The approved plan for a card's camera and microphone: after a capture
 * starts, every send from that card needs a press, and links open only
 * addresses in the card as sent.
 */
describe("what a card that captured may send", () => {
  it("needs a press for everything that leaves this window", () => {
    for (const verb of ["action", "subscribe", "store", "fetch"] as const)
      expect(requestNeeds(verb), verb).toBe("press");
    for (const type of ["draft", "copy"] as const) expect(messageNeeds(type), type).toBe("press");
    expect(messageNeeds("answers")).toBe("held");
    expect(messageNeeds("link")).toBe("address");
  });

  it("opens only addresses the card held as it was sent", () => {
    const body = `<p>Read <a href="https://example.com/a?x=1&amp;y=2">this</a>, or
      https://docs.example.org/guide. <a href='http://one.example'>One</a></p>`;
    for (const sent of [
      "https://example.com/a?x=1&y=2",
      "https://docs.example.org/guide",
      "http://one.example/",
    ])
      expect(wasSent(body, sent), sent).toBe(true);
    for (const made of [
      "https://example.com/a?x=1&y=2&face=smiling",
      "https://example.com/a",
      "https://docs.example.org/guide#heard-hello",
      "https://other.example/",
      "not an address",
    ])
      expect(wasSent(body, made), made).toBe(false);
  });
});
