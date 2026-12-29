import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../tests/helpers/seededRandom";
import { FRAME_PRIVATE_FINDER } from "./plugins/framePrivateScript";
import {
  asPathsRead,
  findPaths,
  findRuns,
  ON_SCREEN_PATTERNS,
  onScreenDetails,
  PATH_PATTERNS,
  PrivateDetailFinder,
  RUN_PATTERNS,
} from "./privateDetails";

/** What a card's page finds in `text`, by the bridge's own script. */
const inPage = new Function(`${FRAME_PRIVATE_FINDER} return privateDetails;`)() as (
  text: string,
) => ReturnType<typeof onScreenDetails>;

/**
 * A card may hold a long log with encoded text in it, a word of thousands of letters with no space. Read from every
 * place in such a word, a pattern takes time that grows with the square of the word's length, in a Share panel the
 * person waits on, so the finder goes on past a run it found nothing in.
 *
 * Formal verification, property test. The rule: reading a pattern run by run finds exactly what reading it from every
 * place finds. The texts are short words of the characters each pattern reads, so most hold matches and near misses.
 */

describe("a pattern read run by run", () => {
  const SEED = 18665;
  const CASES = 4000;
  const next = seededRandom(SEED);
  const PIECES = [
    ..."aZ1é東_-.:@%+~/ ",
    "ab",
    "f0",
    "fe80",
    "::",
    "..",
    ".local",
    ".lan",
    ".home.arpa",
    ".internal",
    "@a.io",
    "x.com",
    "\\n",
    "\\u001b[90m",
    "\x1b[1m",
  ];

  it.each(Object.entries(RUN_PATTERNS))(
    `finds what %s finds read from every place, seed ${SEED}`,
    (_, runs) => {
      const everyPlace = new RegExp(runs.pattern.source, "gu");
      for (let round = 0; round < CASES; round++) {
        const alphabet = Array.from({ length: 2 + Math.floor(next() * 5) }, () =>
          pickFrom(next, PIECES),
        );
        let text = "";
        const length = Math.floor(next() * 80);
        while (text.length < length) text += pickFrom(next, alphabet);
        const plain = Array.from(text.matchAll(everyPlace), (match) => ({
          kind: "found",
          start: match.index,
          end: match.index + match[0].length,
        }));
        expect(findRuns(text, "found", runs), JSON.stringify(text)).toEqual(plain);
      }
    },
  );
});

describe("a 200,000-character text", () => {
  const finder = new PrivateDetailFinder(["Studio Mac"]);
  const next = seededRandom(200_000);
  const LENGTH = 200_000;
  const repeat = (piece: () => string, length = LENGTH) => {
    let text = "";
    while (text.length < length) text += piece();
    return text.slice(0, length);
  };
  const letters = (alphabet: string, length: number) =>
    repeat(() => pickFrom(next, [...alphabet]), length);
  const word = () => letters("abcdef", 2 + Math.floor(next() * 6));
  const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const SHAPES: Record<string, string> = {
    "encoded text": letters(BASE64, LENGTH),
    "a log with encoded text": repeat(
      () => `\\"**/${word()}-${word()}.test.ts\\",\\"${letters(BASE64, 14_000)}\\",`,
    ),
    "hyphenated names": repeat(() => `${word()}-`),
    "dotted names": repeat(() => `${word()}.`),
    "words of two scripts": repeat(() => pickFrom(next, ["東京", "f0", "12", "ab"])),
    "hex groups": repeat(() => `${letters("0123456789abcdef", 2)}:`),
    "drive letters before slashes": repeat(() => "a:/b"),
    "colons before slashes": repeat(() => ":/"),
    "colons before home folders": repeat(() => "a:~/"),
    "web addresses": repeat(() => "x://a/"),
    "ports in web addresses": repeat(() => "https://a:/"),
    "color codes in a web address": repeat(() => "x://\x1b[1m/"),
    "slashes as JSON writes them": repeat(() => ")\\/)@"),
  };

  it.each(Object.entries(SHAPES))(
    "of %s is read within a second, the details after it found",
    (_, shape) => {
      const text = `${shape} sam@example.com, nas.lan and fe80::1`;
      const started = performance.now();
      const found = finder.find(text);
      expect(performance.now() - started).toBeLessThan(1_000);
      expect(found.slice(-3).map(({ kind, text }) => [kind, text])).toEqual([
        ["email", "sam@example.com"],
        ["address", "nas.lan"],
        ["address", "fe80::1"],
      ]);
    },
  );
});

/**
 * The screen reads its email and short IPv6 patterns run by run too, in the window (`onScreenDetails`) and in a card's
 * page (`FRAME_PRIVATE_FINDER`), which takes the patterns' sources.
 *
 * Formal verification, property test. The rule: both find exactly what reading every on-screen pattern from every
 * place finds, joined as the screen joins them: finds that overlap are one, named by the longest, the first of two as
 * long.
 */
describe("the screen read run by run", () => {
  const SEED = 19199;
  const CASES = 4000;
  const next = seededRandom(SEED);
  const PIECES = [
    ..."aZ1é_-.:@%+ ",
    "fe80",
    "::",
    "1.2",
    "192.168.1.20",
    ".local",
    "@a.io",
    "x.com",
    "sk-",
    "xai-",
    "ghp_",
    "AKIA",
    "\x1b[90m",
  ];
  const everyPlace = ON_SCREEN_PATTERNS.map(({ kind, pattern }) => ({
    kind,
    pattern: new RegExp(pattern.source, "gu"),
  }));
  const plainReading = (text: string) => {
    const finds = everyPlace
      .flatMap(({ kind, pattern }) =>
        Array.from(text.matchAll(pattern), (match) => ({
          kind,
          start: match.index,
          end: match.index + match[0].length,
          longest: match[0].length,
        })),
      )
      .sort((a, b) => a.start - b.start);
    const joined: typeof finds = [];
    for (const find of finds) {
      const last = joined.at(-1);
      if (!last || find.start >= last.end) joined.push({ ...find });
      else {
        last.end = Math.max(last.end, find.end);
        if (find.longest > last.longest)
          Object.assign(last, { kind: find.kind, longest: find.longest });
      }
    }
    return joined.map(({ kind, start, end }) => ({
      kind,
      start,
      end,
      text: text.slice(start, end),
    }));
  };

  it(`finds in the window and in a card's page what reading from every place finds, seed ${SEED}`, () => {
    for (let round = 0; round < CASES; round++) {
      const alphabet = Array.from({ length: 2 + Math.floor(next() * 5) }, () =>
        pickFrom(next, PIECES),
      );
      let text = "";
      const length = Math.floor(next() * 80);
      while (text.length < length) text += pickFrom(next, alphabet);
      const plain = plainReading(text);
      expect(onScreenDetails(text), JSON.stringify(text)).toEqual(plain);
      expect(inPage(text), JSON.stringify(text)).toEqual(plain);
    }
  });

  const LENGTH = 200_000;
  const words = seededRandom(LENGTH);
  const letters = (alphabet: string) => {
    let text = "";
    while (text.length < LENGTH) text += pickFrom(words, [...alphabet]);
    return text;
  };
  const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const WORDS: Record<string, string> = {
    "encoded text after a key's prefix": `sk-${letters(`${BASE64}-_`)}`,
    "digits around periods": letters("0123456789."),
    "hex digits and periods": `1.2${letters("0123456789abcdef.-")}`,
    "hex groups with colons": letters("0123456789abcdef:"),
    "an email's name with no @ after it": `@${letters(`${BASE64.slice(0, 62)}._%+-`)}`,
  };

  it.each(Object.entries(WORDS))(
    "reads a 200,000-character word of %s within a second, the details after it found",
    (_, word) => {
      const text = `${word} sam@example.com and fe80::1`;
      for (const read of [onScreenDetails, inPage]) {
        const started = performance.now();
        const found = read(text);
        expect(performance.now() - started).toBeLessThan(1_000);
        expect(found.slice(-2).map(({ kind, text }) => [kind, text])).toEqual([
          ["email", "sam@example.com"],
          ["address", "fe80::1"],
        ]);
      }
    },
  );
});

/**
 * A path starts after a colon or a color code, except inside a web address. Asked from each colon of a long word, the
 * question "does a web address start earlier in this word" reads back to the word's start, so the finder marks each
 * such colon and color code once, in a pass over the text, before the patterns read it (`asPathsRead`).
 *
 * Formal verification, property test. The rule: reading the marked text finds exactly what the patterns find read
 * over the text as written, with a look back for a web address at each colon in place of the marks.
 */
describe("paths read with the colons of web addresses marked", () => {
  const SEED = 19200;
  const CASES = 6000;
  const next = seededRandom(SEED);
  const IN_ADDRESS = String.raw`(?:\bhttps?:|\w://[^\s"'<>\x60]*)`;
  const lookingBack = PATH_PATTERNS.map(
    ({ source }) =>
      new RegExp(
        source
          .replaceAll(String.raw`(?<!\bhttps?:)`, `(?<!${IN_ADDRESS})`)
          .replaceAll(String.raw`\x01`, "")
          .replaceAll(String.raw`\x02`, ""),
        "gu",
      ),
  );
  const PIECES = [
    ..."aZ1é_-.:@%+~/\\ \"'<>`,;!?()[]{}*&#$=°×\x00\x01\x02",
    "://",
    "x://",
    "http:",
    "https:",
    "file:",
    "file://",
    "smb://",
    "C:",
    "C:/",
    "c:\\",
    "/Users",
    "/home",
    "~/",
    "\x1b[1m",
    "\x1b[0m",
    "\\n",
    "\\/",
    ".local",
    "//nas",
    "a:/b",
    "/x/.test(",
    "Application Support",
    "&&",
    "'s",
  ];

  it(`finds what the patterns find with a look back for a web address, seed ${SEED}`, () => {
    let marked = 0;
    for (let round = 0; round < CASES; round++) {
      const alphabet = Array.from({ length: 2 + Math.floor(next() * 6) }, () =>
        pickFrom(next, PIECES),
      );
      let text = "";
      const length = Math.floor(next() * 80);
      while (text.length < length) text += pickFrom(next, alphabet);
      const { read, place } = asPathsRead(text);
      if (read.includes("\x01") || read.includes("\x02")) marked++;
      const asWritten = read.replaceAll("\x01", ":").replaceAll("\x02", "\x00");
      const plain = lookingBack.flatMap((pattern) =>
        Array.from(asWritten.matchAll(pattern), (match) => ({
          kind: "path",
          start: place(match.index),
          end: place(match.index + match[0].length),
        })),
      );
      expect(findPaths(text), JSON.stringify(text)).toEqual(plain);
    }
    expect(marked).toBeGreaterThan(CASES / 20);
  });
});
