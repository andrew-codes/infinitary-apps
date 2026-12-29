/**
 * One press on a card of 250 calls reaches its asker as one message (INF-18817's approved plan: up to 250 waiting calls
 * share a card, and the asker hears once), so its answers share one length: `MESSAGE_EXCERPT_LIMIT` (`src/core/overflow.ts`)
 * for a crewmate that can open a file, a crewmate's whole tool answer for the first mate, whose crewmate can, and eight where no file can help. The answers are a server's as the service hands them on, fenced as outside words.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fencedAnswer, fencedSpans } from "@shared/outsideData";
import { beforeEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appTool } from "../axi/appToolWords";
import { initOverflowDir } from "../overflow";
import type { WriteAskSent } from "./githubGateway";
import { writeAnsweredOf } from "./integrationAsks";
import type { AnswerAsker } from "./sharedAnswers";
import { renderWake } from "./wakes";

const ROWS = 250;
/** What one message holds of answers, as docs/integrations.md states it. */
const SHARED = 10_000;
const UNFILED = 400_000;
const FIRSTMATE = 50_000;

let dir = "";
beforeEach(() => {
  dir = scratchDir("infinitary-shared-answers-");
  initOverflowDir(dir);
});

const answerOf = (n: number) =>
  fencedAnswer(
    JSON.stringify({
      booking: n,
      guest: `guest${n}@example.com`,
      note: "A window table. ".repeat(20),
    }),
    { label: "mcp-data", value: n.toString(16).padStart(16, "0"), at: Date.UTC(2026, 11, 26) + n },
  );

const sent = (over: Partial<WriteAskSent>): WriteAskSent => ({
  ok: true,
  call: "add_booking",
  place: "Club desk",
  outcome: { kind: "ran" },
  ...over,
});

const told = (outcomes: readonly { id: string; sent: WriteAskSent }[], asker: AnswerAsker) => {
  const [first, ...rest] = outcomes;
  if (!first) throw new Error("no outcome");
  return renderWake({
    facts: {
      ...writeAnsweredOf(first, rest, asker),
      ...(asker === "firstmate" ? { to: "firstmate" as const } : {}),
    },
  });
};

const rows = (over: Partial<WriteAskSent> = {}) =>
  Array.from({ length: ROWS }, (_, n) => ({
    id: `ask-${n}.`,
    sent: sent({ answer: answerOf(n), ...over }),
  }));

describe("the answers of one press on 250 calls", () => {
  it("names every call's outcome whole, holds the oldest answers whole within one length and keeps each other one in a file", () => {
    const words = told(rows(), "crewmate");
    for (let n = 0; n < ROWS; n++)
      expect(words).toContain(`ask-${n}. (add_booking) to Club desk, once, and it ran.`);
    const spans = fencedSpans(words);
    expect(spans.every((span) => span.closed)).toBe(true);
    // The answers' own lengths, worked out from the input: the oldest that fit.
    let room = SHARED;
    let whole = 0;
    while (answerOf(whole).length <= room) room -= answerOf(whole++).length;
    expect(whole).toBeGreaterThan(1);
    expect(spans.map((span) => JSON.parse(span.words).booking)).toEqual(
      Array.from({ length: whole }, (_, n) => n),
    );
    const files = readdirSync(dir).map((name) => join(dir, name));
    expect(files).toHaveLength(ROWS - whole);
    expect(files.map((file) => readFileSync(file, "utf8")).sort()).toEqual(
      Array.from({ length: ROWS - whole }, (_, n) => answerOf(whole + n)).sort(),
    );
    for (const file of files) expect(words).toContain(file);
    expect(words).toContain(`Its answer, ${answerOf(ROWS - 1).length} characters, is left out`);
  });

  /** An answer of exactly this many characters, told apart by its number. */
  const long = (n: number, length: number) => `${n}: `.padEnd(length, "The meter idles. ");
  const page = (n: number, length: number) => ({
    id: `page-${n}.`,
    sent: sent({
      ask: {
        id: `page-${n}`,
        kind: "web",
        url: `https://forum.example/${n}`,
        place: "forum.example",
        at: n,
      },
      call: `GET https://forum.example/${n}`,
      place: "forum.example",
      outcome: { kind: "answered", status: 200, requestId: null },
      answer: long(n, length),
    }),
  });

  it("hands a reader two web pages of 24,000 characters whole, in no file", () => {
    const words = told([page(1, 24_000), page(2, 24_000)], "reader");
    expect(words).toContain(long(1, 24_000));
    expect(words).toContain(long(2, 24_000));
    expect(readdirSync(dir)).toEqual([]);
  });

  it.each(["crewmate", "firstmate", "reader", "elsewhere"] as const)(
    "hands a %s two answers of 6,000 characters kept only for some days whole, in no file",
    (asker) => {
      const dated = (n: number) => ({
        id: `ask-${n}.`,
        sent: sent({ answer: long(n, 6_000), dated: true }),
      });
      const words = told([dated(1), dated(2)], asker);
      expect(words).toContain(long(1, 6_000));
      expect(words).toContain(long(2, 6_000));
      expect(readdirSync(dir)).toEqual([]);
    },
  );

  // Eight answers fill the length exactly; the ninth is named by the way its asker has.
  const nine = (most: number, over: Partial<WriteAskSent> = {}) =>
    Array.from({ length: 9 }, (_, n) => ({
      id: `ask-${n}.`,
      sent: sent({ answer: long(n, most / 8), ...over }),
    }));
  const again = "ask Club desk again with a new call that only reads";
  it.each([
    {
      who: "a reader's page",
      asker: "reader",
      most: UNFILED,
      of: Array.from({ length: 9 }, (_, n) => page(n, UNFILED / 8)),
      way: `${appTool("web_read")}, which opens it at once now`,
      files: 0,
    },
    {
      who: "a reader's call",
      asker: "reader",
      most: UNFILED,
      of: nine(UNFILED),
      way: again,
      files: 0,
    },
    {
      who: "a call from another computer",
      asker: "elsewhere",
      most: UNFILED,
      of: nine(UNFILED),
      way: again,
      files: 0,
    },
    {
      who: "the first mate's dated call",
      asker: "firstmate",
      most: UNFILED,
      of: nine(UNFILED, { dated: true }),
      way: again,
      files: 0,
    },
    {
      who: "the first mate's call",
      asker: "firstmate",
      most: FIRSTMATE,
      of: nine(FIRSTMATE),
      way: "start a crewmate whose brief names that file",
      files: 1,
    },
  ] as const)("names the way to read $who past its length", ({ asker, most, of, way, files }) => {
    const words = told(of, asker);
    for (let n = 0; n < 8; n++) expect(words).toContain(long(n, most / 8));
    expect(words).not.toContain(long(8, most / 8));
    expect(words).toContain(way);
    const kept = readdirSync(dir).map((name) => join(dir, name));
    expect(kept).toHaveLength(files);
    for (const file of kept) expect(words).toContain(file);
  });

  it("gives a call alone in its message its whole answer, whatever its length", () => {
    const long = fencedAnswer("A window table. ".repeat(1_000), {
      label: "mcp-data",
      value: "00000000000000aa",
      at: Date.UTC(2026, 11, 26),
    });
    expect(told([{ id: "ask-1.", sent: sent({ answer: long }) }], "crewmate")).toContain(long);
    expect(readdirSync(dir)).toEqual([]);
  });
});
