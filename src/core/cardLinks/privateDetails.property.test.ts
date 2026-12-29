import { PrivateDetailFinder } from "@shared/privateDetails";
import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { detailsIn, hideIn } from "./privateDetails";

/**
 * A finding of the change that hid key-like emails whole: a key won over the path it sat in, so
 * `~/Projects/xai-demo/README.md` kept its other folders readable in a shared copy, though the Share panel hides
 * paths, and `/Users/sam/xai-demo` kept the user name.
 *
 * Formal verification, property test. The rule: a path the Share panel hides is hidden whole when parts of it read as
 * a key, and showing it shows every part but those, in the panel's list and in the copy. Each text and both of its
 * copies are written side by side as it is built, never read back from the code under test.
 */

const MARK = "•••••";
const finder = new PrivateDetailFinder([]);
const namedFinder = new PrivateDetailFinder(["Studio Mac"]);

/** Words of a text, as the copy reads with every detail hidden and with every detail the author can show shown. */
type Words = { text: string; hidden: string; shown: string };

function generator(seed: number) {
  const next = seededRandom(seed);
  const pick = <T>(items: readonly T[]): T => pickFrom(next, items);
  const letters = (min: number, max: number) =>
    Array.from({ length: min + Math.floor(next() * (max - min + 1)) }, () =>
      pick([..."abcdefghijklmnopqrstuvwxyz"]),
    ).join("");
  const key = () =>
    pick([
      () => `xai-${letters(1, 8)}`,
      () => `sk-${letters(10, 14)}`,
      () => `glpat-${letters(1, 8)}`,
      () => `xoxb-${letters(1, 8)}`,
      () => `ghp_${letters(4, 12)}`,
      () => `${letters(1, 6)}@xai-${letters(1, 6)}.com`,
      () => `xai-${letters(1, 6)}@example.com`,
    ])();
  const folder = () =>
    pick(["Projects", "print-shop", "src", "notes_2", "Zürich", "東京", ".config"]);
  /** A folder's name that holds a sign: beside or between letters, or only between them where a sentence would end. */
  const signedFolder = (windows: boolean) => {
    const beside = pick([..."=#$^&~+@%", ...(windows ? "" : "*")]);
    const between = pick([..."()[]{}（）,;'’·–—!…", ...(windows ? "" : ":")]);
    const [one, two] = [letters(1, 6), letters(1, 6)];
    return pick([
      `${one}${beside}${two}`,
      `${beside}${one}`,
      `${one}${beside}`,
      `${one}${between}${two}`,
      `${one} ${two}${between}${one}`,
      `${one} ${beside}${two}`,
      `${one} (${two})`,
      `(${one}, ${two}) ${one}`,
      `${one} [${two} ${one}] ${two}`,
      `${one} & ${two}`,
      `${one} = ${two}`,
      `📁 ${one}`,
      ...(windows ? [] : [`${one}\\ ${two}`, `${one}\\ \\(${two}\\)`]),
    ]);
  };
  /** A path of one to five parts under its root, `keys` of them holding a key's form at any place, the last included. */
  const path = (keys: number, signed = false): Words => {
    const [root, slash, between] = pick([
      ["/Users/sam/", "/", "Application Support"],
      ["~/", "/", "Application Support"],
      ["file:///Users/sam/", "/", "Application%20Support"],
      ["C:\\Users\\sam\\", "\\", "AppData"],
      ["C:/Users/sam/", "/", "AppData"],
      ["C:\\\\Users\\\\sam\\\\", "\\\\", "AppData"],
      ["\\\\nas\\team\\sam\\", "\\", "Application Support"],
    ] as const);
    const count = Math.max(keys, 1 + Math.floor(next() * 5));
    const holding = new Set<number>();
    while (holding.size < keys) holding.add(Math.floor(next() * count));
    let text: string = root;
    let shown: string = root;
    for (let part = 0; part < count; part++) {
      const last = part === count - 1;
      if (holding.has(part)) {
        const secret = key();
        const before = secret.includes("@") ? "" : pick(["", "", "my.", "é"]);
        const after = secret.includes("@") ? "" : pick(["", "", ".old", ".md"]);
        text += before + secret + after;
        shown += before + MARK + after;
      } else {
        const name = last
          ? pick(["README.md", "notes"])
          : signed
            ? pick([
                folder(),
                signedFolder(slash.startsWith("\\")),
                signedFolder(slash.startsWith("\\")),
              ])
            : pick([folder(), between]);
        text += name;
        shown += name;
      }
      if (!last) {
        text += slash;
        shown += slash;
      }
    }
    return { text, hidden: MARK, shown };
  };
  const plain = (text: string): Words => ({ text, hidden: text, shown: text });
  const piece = (): Words =>
    pick([
      () => path(1),
      () => path(1),
      () => path(2),
      () => path(0),
      () => ({ text: key(), hidden: MARK, shown: "" }),
      () => plain(pick(["the invoice", "Zürich", "version 1.4.2", "std::fs"])),
    ])();
  /** Words of a sentence that hold a slash themselves, right after a path. */
  const wordsAfter = () =>
    pick([
      "",
      ", then docs/plan",
      " (see docs/plan)",
      ") and docs/plan",
      "; docs/plan",
      ": see docs/plan",
      "! Then docs/plan",
      " → docs/plan",
      " — see docs/plan",
      "'s notes, docs/plan",
      " && node scripts/run",
      ", --out=docs/plan",
    ]);
  const signedPiece = (): Words => {
    const cut = pick([
      "/Volumes/Studio Mac",
      "~/Backups/Studio Mac",
      "C:\\Backups\\Studio Mac",
      "D:/Backups/Studio Mac",
      "\\\\nas\\Backups\\Studio Mac",
    ]);
    const found = pick([
      () => path(0, true),
      () => path(0, true),
      () => path(1, true),
      () => ({ text: cut, hidden: MARK, shown: cut }),
      () => {
        const host = letters(1, 8);
        const secret = pick(["xai-", "glpat-", "xoxb-", "ghp_"]) + letters(1, 8);
        const [before, after] = pick([
          [`${host}.`, ".local"],
          ["", ".lan"],
          [`${host}.`, `.${host}.home.arpa`],
        ] as const);
        return {
          text: before + secret + after,
          hidden: MARK,
          shown: before + MARK + after,
        };
      },
    ])();
    const words = wordsAfter();
    return { text: found.text + words, hidden: MARK + words, shown: found.shown + words };
  };
  return { pick, piece, signedPiece, plain };
}

/** Reads `pieces` as one text: the copy hides each detail whole, and shows it again without any key. */
function check(finder: PrivateDetailFinder, pieces: readonly Words[]) {
  const text = pieces.map((each) => each.text).join("");
  expect(hideIn(finder, text, new Set(), []), JSON.stringify(text)).toBe(
    pieces.map((each) => each.hidden).join(""),
  );
  const details = detailsIn(finder, [text], new Set());
  expect(hideIn(finder, text, new Set(details.map(({ id }) => id)), []), JSON.stringify(text)).toBe(
    // A key alone has nothing to show, so it reads as the mark in both copies.
    pieces.map((each) => each.shown || each.hidden).join(""),
  );
  return { text, details };
}

describe("a path holding a key's form in a shared copy", () => {
  const SEED = 17607;
  const CASES = 3000;

  it(`is hidden whole, and shown again without the key, for ${CASES} texts, seed ${SEED}`, () => {
    const { pick, piece, plain } = generator(SEED);
    for (let round = 0; round < CASES; round++) {
      const pieces: Words[] = [];
      for (let left = pick([1, 2, 3, 4]); left > 0; left--)
        pieces.push(plain(pick([" ", ", ", "\n", " (", ": ", ". "])), piece());
      pieces.push(plain(pick(["", ".", ", then", "\n"])));
      const { text, details } = check(finder, pieces);
      const listed = details.flatMap((detail) => (detail.kind === "path" ? [detail.text] : []));
      const paths = pieces.flatMap((each) =>
        each.hidden === MARK && each.shown ? [each.shown] : [],
      );
      expect(listed, JSON.stringify(text)).toEqual([...new Set(paths)]);
    }
  });

  // A key's form may hold characters a path's folder does not, so it runs on where the path stops.
  it.each([
    ["~/keys/ATATT3xFf=Tq9wE8", `~/keys/${MARK}`],
    [
      "/Users/sam/-----BEGIN PRIVATE KEY-----\nMIGHAgEA\n-----END PRIVATE KEY-----",
      `/Users/sam/${MARK}`,
    ],
  ])("hides a path and the key that runs past it as one: %j", (path, shown) => {
    const text = `It wrote ${path} today.`;
    expect(hideIn(finder, text, new Set(), [])).toBe(`It wrote ${MARK} today.`);
    const ids = detailsIn(finder, [text], new Set()).map(({ id }) => id);
    expect(hideIn(finder, text, new Set(ids), [])).toBe(`It wrote ${shown} today.`);
  });
});

/**
 * The ask: "In a shared card, a path whose folder holds a character such as = or (, a computer's name cut by a path, and
 * a local network name holding a key's form are each hidden whole", without taking the ordinary words after a path.
 *
 * Formal verification, property test. The rule: a path whose folders' names hold signs, a computer's name a path runs
 * into and a local network name holding a key's form are each hidden whole, the words after them stay readable, and
 * showing one shows every part but a key.
 */
describe("a path with signs, a cut computer name and a key-like network name in a shared copy", () => {
  const SEED = 18535;
  const CASES = 4000;

  it(`are each hidden whole, and no word after them, for ${CASES} texts, seed ${SEED}`, () => {
    const { pick, piece, signedPiece, plain } = generator(SEED);
    for (let round = 0; round < CASES; round++) {
      const pieces: Words[] = [];
      // A bracket opens only before the first path: words in brackets after a path, up to a later slash, read as the
      // rest of its folder's name, as plain words there do.
      pieces.push(plain(pick(["", "Look in ", "("])), signedPiece());
      for (let left = pick([0, 1, 2]); left > 0; left--)
        pieces.push(
          plain(pick([" ", ", ", "\n", ": ", ". "])),
          pick([signedPiece, signedPiece, piece])(),
        );
      check(namedFinder, pieces);
    }
  });
});
