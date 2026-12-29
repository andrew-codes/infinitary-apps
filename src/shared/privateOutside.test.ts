import { describe, expect, it } from "vitest";
import { withoutPrivateDetails } from "./privateOutside";

// Intent: the captain's answer on what counts as personal (INF-16010's plan, part words-outside): "only information
// that when exposed can be used to affect the user. like email, ip address, keys etc. user’s first name, local machine
// names, user name etc are fine". Words the system draws outside the window, such as a notification, carry no email,
// numbered network address or key, and keep every other word (docs/private-details.md, "Words the system draws").

const EMAIL = "[hidden email address]";
const ADDRESS = "[hidden network address]";
const KEY = "[hidden key]";

describe("words the system draws outside the window", () => {
  it.each([
    [
      "Sign in to Claude as sam.lee@northwind.example\nThe second account signs in with its own email.",
      `Sign in to Claude as ${EMAIL}\nThe second account signs in with its own email.`,
    ],
    [
      "Kun’s MacBook Pro answered on 192.168.1.24 and fe80::1c2b:3a4d.",
      `Kun’s MacBook Pro answered on ${ADDRESS} and ${ADDRESS}.`,
    ],
    [
      "Run your first mate here instead of on Studio Mac.",
      "Run your first mate here instead of on Studio Mac.",
    ],
    [
      "Copy GitHub token ghp_x7Q2mK9vL4tR8wN1bC6zP3sD5fH0jY2uE8aG for ~/Projects/studio-site",
      `Copy GitHub token ${KEY} for ~/Projects/studio-site`,
    ],
    ["Reach sam@studio-mac.local over SSH", "Reach sam@studio-mac.local over SSH"],
  ])("%s", (text, expected) => {
    expect(withoutPrivateDetails(text)).toBe(expected);
  });
});

/**
 * Formal verification, property test: in any text built from realistic notification words and planted details, the
 * output is the text with each planted email, numbered address and key swapped for its stand-in, and nothing else
 * changed. The expected text is built from the same pieces, never read back from the code under test.
 */
describe("every counted detail leaves as its stand-in", () => {
  const SEED = 16016;
  const CASES = 2000;
  let state = SEED;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const run = (alphabet: string, min: number, max: number) => {
    let out = "";
    const length = min + Math.floor(next() * (max - min + 1));
    for (let i = 0; i < length; i++) out += pick([...alphabet]);
    return out;
  };
  const LOWER = "abcdefghijklmnopqrstuvwxyz";
  const ALNUM = `${LOWER}ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`;
  const HEX = "0123456789abcdef";
  const octet = () => String(Math.floor(next() * 256));
  const group = () => run(HEX, 1, 4);
  const PLANTED: ReadonlyArray<[string, () => string]> = [
    [
      EMAIL,
      () =>
        `${run(LOWER, 1, 8)}${pick(["", ".", "+"])}${run(LOWER, 1, 6)}@${run(LOWER, 2, 8)}.${pick(["com", "io", "co.uk", "example"])}`,
    ],
    [ADDRESS, () => [octet(), octet(), octet(), octet()].join(".")],
    [ADDRESS, () => Array.from({ length: 8 }, group).join(":")],
    [ADDRESS, () => `${group()}:${group()}::${group()}`],
    [KEY, () => `sk-ant-api03-${run(ALNUM, 12, 40)}`],
    [KEY, () => `${pick(["ghp_", "gho_"])}${run(ALNUM, 20, 36)}`],
    [KEY, () => `AKIA${run("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 16, 16)}`],
  ];
  const FILLER = [
    "Decision in infinitary",
    "Ready to merge",
    "Kun’s Mac mini",
    "Sam’s iPhone asks to use this computer",
    "sam@studio-mac.local",
    "~/Projects/studio-site",
    "version 1.4.2",
    "at 9:05 AM",
    "std::fs",
    "東京",
  ];
  const SEPARATORS = [" ", ", ", ". ", " (", ") ", "\n", ": "];

  it(`holds for ${CASES} texts, seed ${SEED}`, () => {
    for (let round = 0; round < CASES; round++) {
      let text = "";
      let expected = "";
      const pieces = 1 + Math.floor(next() * 6);
      for (let i = 0; i < pieces; i++) {
        const separator = pick(SEPARATORS);
        text += separator;
        expected += separator;
        if (next() < 0.5) {
          const [standIn, make] = pick(PLANTED);
          text += make();
          expected += standIn;
        } else {
          const filler = pick(FILLER);
          text += filler;
          expected += filler;
        }
      }
      expect(withoutPrivateDetails(text), JSON.stringify(text)).toBe(expected);
    }
  });
});
