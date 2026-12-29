import { describe, expect, it } from "vitest";
import { HEX_DIGITS, madeUpKeys } from "../../../tests/helpers/madeUpKeys";
import { KEY_HIDDEN } from "../keyFormats";
import { hidePageKeys } from "./keyShapes";
import { type BrowserNode, keysHidden } from "./outline";

/**
 * The recovery codes a page shows never reach the crewmate once the captain
 * has held the page (INF-4121's approved answer names a recovery code as
 * something to keep from it; docs/task-browser.md, "A signed-in page"), on
 * made-up codes only.
 */

const draw = madeUpKeys(17_760);
const DIGITS = "0123456789";
const LOWER = "abcdefghijklmnopqrstuvwxyz0123456789";
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** A page's nodes in reading order, each a role and its words. */
function page(...parts: [role: string, name: string][]): BrowserNode[] {
  const nodes = parts.map(([role, name], at) => ({
    id: `n${at}`,
    role,
    name,
    ignored: false,
    childIds: [],
    properties: {},
  }));
  const childIds = nodes.map((node) => node.id);
  const root = { id: "root", role: "RootWebArea", name: "Account", ignored: false, properties: {} };
  return [{ ...root, childIds }, ...nodes];
}

function namesRead(nodes: BrowserNode[]): string[] {
  return keysHidden(nodes)
    .nodes.slice(1)
    .map((node) => node.name);
}

/** The codes sites issue, in the lengths and letters they use. */
const CODES: { name: string; code: () => string }[] = [
  {
    name: "two groups of 5 hexadecimal digits",
    code: () => `${draw(5, HEX_DIGITS)}-${draw(5, HEX_DIGITS)}`,
  },
  { name: "8 digits", code: () => draw(8, DIGITS) },
  { name: "8 digits in two spaced groups", code: () => `${draw(4, DIGITS)} ${draw(4, DIGITS)}` },
  { name: "10 small letters and digits", code: () => draw(10, LOWER) },
  {
    name: "three groups of 4 capitals and digits",
    code: () => [4, 4, 4].map((size) => draw(size, BASE32)).join("-"),
  },
];

const text = (name: string): [string, string] => ["StaticText", name];

/** The ways a page lays its codes out. */
const PAGES: { name: string; nodes: (codes: string[]) => BrowserNode[] }[] = [
  {
    name: "a list far below its heading, a paragraph and links between",
    nodes: (codes) =>
      page(
        ["heading", "Recovery codes"],
        text("Use one when you cannot reach your phone."),
        text("Keep them in a"),
        ["link", "password manager"],
        text("or print them."),
        ...codes.map(text),
      ),
  },
  {
    name: "a list named only by the button after it",
    nodes: (codes) =>
      page(["heading", "Save these now"], ...codes.map(text), ["button", "Download backup codes"]),
  },
  {
    name: "one block of text, a line of words over the numbered codes",
    nodes: (codes) =>
      page(
        ["heading", "Your backup codes"],
        text(["Print these, please!", ...codes.map((code, at) => `${at + 1}. ${code}`)].join("\n")),
      ),
  },
  {
    name: "a button beside each code that copies it",
    nodes: (codes) =>
      page(
        ["heading", "Two-factor recovery codes"],
        ...codes.flatMap((code): [string, string][] => [text(code), ["button", `Copy ${code}`]]),
      ),
  },
];

const COUNT = 10;
const ROUNDS = 200;

describe("recovery codes a page shows", () => {
  it.each(
    PAGES.flatMap((layout) =>
      CODES.map((kind) => ({ layout, kind, name: `${layout.name}: ${kind.name}` })),
    ),
  )("are never in what the crewmate reads: $name", ({ layout, kind }) => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const codes = Array.from({ length: COUNT }, kind.code);
      const read = namesRead(layout.nodes(codes)).join("\n");
      for (const code of codes) expect(read).not.toContain(code);
    }
  });

  it("hides a single code after its name's colon, and among the words beside it", () => {
    const short = "a1b2c3d4";
    expect(hidePageKeys(`Recovery code: ${short}`)).toBe(`Recovery code: ${KEY_HIDDEN}`);
    expect(
      namesRead(page(text("Your recovery code"), text("Write down 4820-1937 today."))),
    ).toEqual(["Your recovery code", `Write down ${KEY_HIDDEN} today.`]);
  });

  it("hides a whole key that stands close to words naming codes", () => {
    const [head, tail] = ["aBcDeFgH", "1234567890aB"];
    expect(hidePageKeys(`Recovery codes and ${head}+${tail}`)).toBe(
      `Recovery codes and ${KEY_HIDDEN}`,
    );
  });

  it("leaves a codes page's other words, buttons, dates and short numbers", () => {
    const words: [string, string][] = [
      ["link", "Settings"],
      ["button", "DOWNLOAD"],
      text("ann-example"),
      text("long-term"),
      text("2026-12-24"),
      text("Made on 2026-12-24 at 09:05. 10 codes are left."),
      ["link", "someone@example.com"],
      ["heading", "Recovery codes"],
    ];
    const nodes = page(...words, text("48201937"), text("59312048"));
    expect(namesRead(nodes)).toEqual([...words.map(([, name]) => name), KEY_HIDDEN, KEY_HIDDEN]);
  });

  it("leaves such numbers and words on a page that names no codes", () => {
    const words = [
      text("Booking reference"),
      text("AB12CD34"),
      text("48201937"),
      text("abc12-9f3e7"),
    ];
    expect(namesRead(page(...words))).toEqual(words.map(([, name]) => name));
  });
});
