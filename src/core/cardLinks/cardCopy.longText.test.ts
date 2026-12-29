import type { ShareChoices, ShareLook } from "@shared/cardLinks";
import { type Card, cardSchema } from "@shared/cards";
import { PrivateDetailFinder } from "@shared/privateDetails";
import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { cardCopy } from "./cardCopy";

/**
 * The Share panel's preview of a card holding a long log, built on the first mate's computer while the person waits:
 * a crewmate's report pasted a test run's output, a word of encoded text 14,000 characters long among its lines.
 */

const next = seededRandom(18_665);
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const encoded = (length: number) =>
  Array.from({ length }, () => pickFrom(next, [...BASE64])).join("");

function logCard(length: number): Card {
  let log = "";
  while (log.length < length)
    log += `{\\"file\\":\\"**/cart-${log.length}.test.ts\\",\\"snapshot\\":\\"${encoded(14_000)}\\"}\\n`;
  return cardSchema.parse({
    id: "card-long-log",
    status: "ready",
    author: "crewmate",
    priority: 10,
    title: "The checkout test run",
    meta: "crewmate",
    body: `<p>The run printed this:</p><pre>${log.slice(0, length)}</pre><p>It ran on studio-mac.local for sam@example.com in /Users/sam/Projects/shop.</p>`,
    actions: [{ id: "ok", label: "Got it" }],
    createdAt: Date.parse("2026-12-10T18:00:00Z"),
    taskId: "9e2a781e",
  });
}

const CHOICES: ShareChoices = { show: [], hide: [], leaveOut: [], days: 7 };
const LOOK: ShareLook = { style: "", language: "en" };

describe("the Share panel's preview of a card holding a long log", () => {
  it("is built within a second for a 200,000-character text, with the details after it hidden", () => {
    const started = performance.now();
    const copy = cardCopy({
      card: logCard(200_000),
      look: LOOK,
      choices: CHOICES,
      finder: new PrivateDetailFinder([]),
      readFile: () => undefined,
    });
    expect(performance.now() - started).toBeLessThan(1_000);
    // Encoded text holds slashes, so parts of it read as paths and are listed too.
    expect(copy.details.map(({ kind, text }) => [kind, text])).toEqual(
      expect.arrayContaining([
        ["address", "studio-mac.local"],
        ["email", "sam@example.com"],
        ["path", "/Users/sam/Projects/shop"],
      ]),
    );
    expect(copy.previewHtml).toContain("It ran on ••••• for ••••• in •••••.");
  });
});
