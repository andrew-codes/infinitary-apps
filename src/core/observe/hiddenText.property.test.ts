import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { KEY_FORMATS } from "../../shared/keyFormats";
import { NAMED_FORMS, spacedValues } from "../../shared/namedValues";
import { cutText } from "../../shared/textCut";
import {
  clipHidden,
  firstLineHidden,
  type HiddenText,
  joinHidden,
  linesHidden,
  originalOf,
  sliceHidden,
  trimHidden,
} from "./hiddenText";
import { hideObserveText, redactObserveText } from "./redact";

/**
 * A person can show one secret the app hid (docs/private-details.md, "Hidden secrets"), so each hidden piece
 * says what it was written over. The rules, checked over seeded random texts:
 *
 * Putting every hidden piece back gives exactly the text that was read, and the text with its marks is the one every
 * reader got before the pieces were known.
 */

const SEED = 19599;
const CASES = 6000;

/** Invented values in every form a session writes one, with the marks, quotes and line ends that meet them. */
const PARTS = [
  "the printer",
  "Your session: three files changed",
  " ",
  " ",
  "\n",
  "\r\n",
  '"',
  "'",
  "`",
  "\\",
  ",",
  "=",
  ": ",
  "🖨️",
  "DEMO_PASSWORD=",
  "password: ",
  "PRIVATE_KEY=",
  "signing key:\n",
  '"api_key": "',
  "--token ",
  '"--api-key", "',
  "- --password\n- ",
  "setenv PRINTER_TOKEN ",
  "Authorization: Bearer ",
  "Bearer ",
  "https://sam:",
  "@printer.example/queue",
  "lantern-4417-harbour",
  "quiet.otter~90210",
  ["sk", "ant", "api03", "Zq8rT2vW9xYb4NcLm7Pd"].join("-"),
  ["sk", "proj", "Zq8rT2vW9xYb4NcLm7Pd"].join("-"),
  ["ghp", "Zq8rT2vW9xYb4NcLm7Pd"].join("_"),
  ["glpat", "Zq8rT2vW9xYb4NcLm7Pd"].join("-"),
  ["AKIA", "ZQ8RT2VW9XYB4NCL"].join(""),
  "-----BEGIN PRIVATE KEY-----\nTWFkZSB1cA\n-----END PRIVATE KEY-----",
  "[redacted credential]",
  "[redacted key]",
] as const;

/** The redaction as every reader had it: each pattern's own `String.replace`, in this order. */
const MARKS: readonly (readonly [RegExp, string])[] = [
  [KEY_FORMATS.privateKey, "[redacted key]"],
  [KEY_FORMATS.anthropic, "[redacted api key]"],
  [KEY_FORMATS.openai, "[redacted api key]"],
  [KEY_FORMATS.xai, "[redacted api key]"],
  [KEY_FORMATS.github, "[redacted token]"],
  [KEY_FORMATS.githubPat, "[redacted token]"],
  [KEY_FORMATS.gitlab, "[redacted token]"],
  [KEY_FORMATS.atlassian, "[redacted token]"],
  [NAMED_FORMS.header, "[redacted credential]"],
  [NAMED_FORMS.bearer, "Bearer [redacted]"],
  [NAMED_FORMS.assignment, "[redacted credential]"],
  [KEY_FORMATS.awsKeyId, "[redacted api key]"],
  [KEY_FORMATS.slack, "[redacted token]"],
  [KEY_FORMATS.googleClientSecret, "[redacted api key]"],
  [KEY_FORMATS.googleApiKey, "[redacted api key]"],
];

function replaced(text: string): string {
  let out = text;
  for (const [pattern, mark] of MARKS) out = out.replace(pattern, mark);
  for (const form of NAMED_FORMS.spaced)
    for (const { start, end } of spacedValues(out, form).reverse())
      out = `${out.slice(0, start)}[redacted credential]${out.slice(end)}`;
  return out;
}

function* texts(): Generator<{ text: string; next: () => number }> {
  const next = seededRandom(SEED);
  for (let made = 0; made < CASES; made += 1)
    yield {
      text: Array.from({ length: 1 + Math.floor(next() * 14) }, () => pickFrom(next, PARTS)).join(
        "",
      ),
      next,
    };
}

/** Each piece stands inside its text, in order, over no other. */
function expectInOrder({ text, hidden }: HiddenText): void {
  let at = 0;
  for (const piece of hidden) {
    expect(piece.start).toBeGreaterThanOrEqual(at);
    expect(piece.end).toBeGreaterThan(piece.start);
    at = piece.end;
  }
  expect(at).toBeLessThanOrEqual(text.length);
}

describe("the pieces a redaction hides", () => {
  it("gives back exactly the text it read, and writes the marks every reader already got", () => {
    let several = 0;
    for (const { text } of texts()) {
      const read = hideObserveText(text);
      expect(originalOf(read)).toBe(text);
      expect(read.text).toBe(replaced(text));
      expect(redactObserveText(text)).toBe(read.text);
      expectInOrder(read);
      for (const piece of read.hidden)
        expect(read.text.slice(piece.start, piece.end)).toContain("[redacted");
      if (read.hidden.length > 1) several += 1;
    }
    // Most of what can go wrong is one hidden piece beside or under another.
    expect(several).toBeGreaterThan(CASES / 10);
  });

  it("cuts, trims and joins a text as a plain string's, and keeps each whole value through the cut", () => {
    for (const { text, next } of texts()) {
      const read = hideObserveText(text);
      const start = Math.floor(next() * (read.text.length + 1));
      const end = start + Math.floor(next() * (read.text.length - start + 1));
      const max = 1 + Math.floor(next() * 60);
      const line = read.text.trim().split("\n")[0]?.trim() ?? "";
      const cut = `${cutText(read.text, max - 1).trimEnd()}…`;
      const views: [HiddenText, string][] = [
        [sliceHidden(read, start, end), read.text.slice(start, end)],
        [trimHidden(read), read.text.trim()],
        [firstLineHidden(read), line],
        [clipHidden(read, max), read.text.length > max ? cut : read.text],
        [joinHidden(read, " · ", read), `${read.text} · ${read.text}`],
        ...linesHidden(read).map((one, index): [HiddenText, string] => [
          one,
          read.text.split("\n")[index] ?? "",
        ]),
      ];
      const values = new Set(read.hidden.map((piece) => piece.value));
      for (const [view, words] of views) {
        expect(view.text).toBe(words);
        expectInOrder(view);
        for (const piece of view.hidden) expect(values).toContain(piece.value);
      }
    }
  });
});
