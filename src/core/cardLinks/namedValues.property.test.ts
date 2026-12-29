import { PrivateDetailFinder } from "@shared/privateDetails";
import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { detailsIn, hideIn } from "./privateDetails";

/**
 * The ask: "The Share panel lists and hides a value that follows a sensitive name, such as API_KEY=VALUE, token: VALUE
 * or --api-key VALUE, before a card's link is created". A name can stand before ordinary words, so the author can show
 * such a value again, which they never can a key in a known format.
 */

const MARK = "•••••";
const finder = new PrivateDetailFinder([]);

/** `text` as a shared copy reads it, and what the panel lists for it. */
function shared(text: string) {
  const listed = detailsIn(finder, [text], new Set());
  const all = new Set(listed.map(({ id }) => id));
  return {
    copy: hideIn(finder, text, new Set(), []),
    listed: listed.map(({ kind, text }) => [kind, text]),
    shown: hideIn(finder, text, all, []),
  };
}

function generator(seed: number) {
  const next = seededRandom(seed);
  const pick = <T>(items: readonly T[]): T => pickFrom(next, items);
  const LETTERS = [..."ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"];
  const INNER = [...LETTERS, ..."0123456789+=~._!%^*"];
  /** A made-up value: letters at both ends and a digit inside, as no common word has. */
  const value = (extra: readonly string[] = []) =>
    `${pick(LETTERS)}${Array.from({ length: 4 + Math.floor(next() * 30) }, () => pick([...INNER, ...extra])).join("")}7${pick(LETTERS)}`;
  return { next, pick, value };
}

const NAMES = ["API_KEY", "PRINTER_API_KEY", "token", "clientSecret", "db.password", "Password"];
const PLAIN_NAMES = ["PORT", "path", "author", "keyboard", "tokens", "Queue"];

/**
 * Formal verification, property test. The rule: a value that follows a sensitive name in any of the listed forms is
 * hidden whole in a shared card, its name and every other character stay readable, the panel lists it once, and
 * showing it gives the card back as it was, also where an earlier name on its line holds no value. The same words after
 * a name that says no secret stay readable.
 */
describe("a value after a sensitive name in a shared card", () => {
  const SEED = 19519;
  const CASES = 4000;
  type Form = {
    holds: "word" | "words";
    startsLine?: true;
    write: (name: string, value: string) => string;
  };
  const flag = (name: string) => `--${name}`;
  const FORMS: Form[] = [
    { holds: "word", write: (name, value) => `export ${name}=${value}` },
    { holds: "word", write: (name, value) => `run ${name}=${value} --port 631` },
    { holds: "words", write: (name, value) => `${name}="${value}" npm start` },
    { holds: "words", write: (name, value) => `${name} = '${value}'` },
    { holds: "word", write: (name, value) => `${name}: ${value}` },
    { holds: "words", write: (name, value) => `{"port":631,"${name}":"${value}","on":true}` },
    { holds: "word", write: (name, value) => `srv ${flag(name)} ${value} --port 631` },
    { holds: "words", write: (name, value) => `srv ${flag(name)} "${value}" -v` },
    { holds: "words", write: (name, value) => `["-y","${flag(name)}","${value}","--port"]` },
    {
      holds: "word",
      startsLine: true,
      write: (name, value) => `- ${flag(name)}\n- ${value}\n- --port`,
    },
    { holds: "word", write: (name, value) => `setenv ${name} ${value}` },
  ];
  const AROUND = ["The printer answered.", "queue = front-office", "東京 3.5", "", "Keep it?"];
  /** What may stand before the form on its own line: nothing, or a sensitive name with no value of its own. */
  const LEADS = [
    "",
    "In the same session: the printer uses ",
    "Token: <token>, then ",
    "TOKEN=$TOKEN ",
    "password: the one you chose, or ",
    "srv --token --port 80; ",
    "a bearer token and ",
  ];

  it(`is hidden whole and can be shown again, for ${CASES} texts, seed ${SEED}`, () => {
    const { next, pick, value } = generator(SEED);
    for (let round = 0; round < CASES; round++) {
      const form = pick(FORMS);
      const secret = value(form.holds === "words" ? [" ", ","] : []);
      const sensitive = next() < 0.8;
      const name = pick(sensitive ? NAMES : PLAIN_NAMES);
      const [before, after] = [pick(AROUND), pick(AROUND)];
      const lead = form.startsLine ? "" : pick(LEADS);
      const written = (word: string) => `${before}\n${lead}${form.write(name, word)}\n${after}`;
      const read = shared(written(secret));
      const said = JSON.stringify(written(secret));
      expect(read.copy, said).toBe(written(sensitive ? MARK : secret));
      expect(read.listed, said).toEqual(sensitive ? [["key", secret]] : []);
      expect(read.shown, said).toBe(written(secret));
    }
  });
});

describe("words a named value holds or stands beside", () => {
  // Sentences and stand-ins as the crew's own cards hold them.
  it.each([
    "In the same session: the three commands started at the same moment.",
    "Session: 54 of 54 passed, and nothing else changed.",
    "Pass the header x-goog-api-key: $GEMINI_API_KEY to it.",
    "Run it with --token <token> or API_KEY=$API_KEY.",
    "It sends a bearer token in a bearer header.",
    "The token expired and the password changed.",
    "Authentication: signed in again after the restart.",
  ])("leaves a sentence and a stand-in readable: %s", (text) => {
    expect(shared(text)).toEqual({ copy: text, listed: [], shown: text });
  });

  // Each a value a transcript hides too, by the same names.
  it.each([
    ["Auth: ", "Basic dXNlcjpwYXNz"],
    ["Session ID: ", "8f3a2c91 (ends at noon)"],
    ["oauth: ", "maple staircase"],
    ["provider_auth: ", "maple staircase"],
    ["srv --token --password ", "maple-19"],
  ])("hides a credential of several words, or after a flag with none: %s%s", (name, value) => {
    expect(shared(name + value)).toMatchObject({ copy: name + MARK, listed: [["key", value]] });
  });

  it("never shows the part in a known format", () => {
    // Made up, in the form a provider's key takes.
    const key = "sk-ant-made0up0000";
    expect(shared(`API_KEY=${key}`)).toEqual({
      copy: `API_KEY=${MARK}`,
      listed: [["key", undefined]],
      shown: `API_KEY=${MARK}`,
    });
    expect(shared(`Cookie: a=1; b=${key}`)).toEqual({
      copy: `Cookie: ${MARK}`,
      listed: [["key", `a=1; b=${MARK}`]],
      shown: `Cookie: a=1; b=${MARK}`,
    });
  });

  it("calls a whole path or email after a name what it is, and an address's password a password", () => {
    expect(shared("password: ~/shop/pass.txt").listed).toEqual([["path", "~/shop/pass.txt"]]);
    expect(shared("token: sam@example.com").listed).toEqual([["email", "sam@example.com"]]);
    const address = "postgres://app:plum%harbor!4471@db.example:5432/x";
    expect(shared(address)).toMatchObject({
      copy: `postgres://app:${MARK}:5432/x`,
      listed: [["key", "plum%harbor!4471@db.example"]],
    });
  });
});
