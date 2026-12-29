/**
 * An error the reader quotes from an issue, through the digest's real check (docs/outside-intake.md,
 * "On GitHub", step 2). The intent: a bug report (#3147) went unanswered because an error it quoted
 * held a web address, so an issue is kept whatever error it quotes, and no link from a stranger
 * reaches a later step. A link in the reader's own words stays refused
 * (tests/intake-shadow.test.ts, "the digest's schema"), wherever GitHub would draw it.
 */

import { describe, expect, it } from "vitest";
import { checkDigest } from "../scripts/intake/shadow/digest.mjs";

const quoting = (errors: string[]) =>
  checkDigest(
    {
      items: [
        {
          number: 412,
          kind: "issue",
          author: "octo-reporter",
          authorCanWrite: false,
          reading: "bug",
          problem: "A background program cannot fetch the project.",
          errors,
        },
      ],
    },
    [412],
  );

describe("an error the reader quotes", () => {
  it("keeps its item when it holds a link or runs too long, with the link's address gone", () => {
    const git =
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
    const asJson =
      '{"type":"error","docs":"https://docs.example.com/errors#529","message":"Overloaded"}';
    const trace = `Error: spawn git ENOENT\n${"    at ChildProcess._handle.onexit (node:internal/child_process:286:19)\n".repeat(12)}`;
    const digest = quoting([git, asJson, trace]);
    expect(digest.unread).toEqual([]);
    const [first, second, third] = digest.items[0]?.errors ?? [];
    expect(first).toBe("fatal: could not read Username for '[link]': terminal prompts disabled");
    expect(second).toBe('{"type":"error","docs":"[link]","message":"Overloaded"}');
    expect(third).toHaveLength(600);
    expect(third.slice(0, 24)).toBe("Error: spawn git ENOENT\n");
    expect(third.endsWith("…")).toBe(true);
  });
});

describe("a link in the reader's own words", () => {
  it("costs its item its place even right after a letter, a digit or _, where GitHub still draws it", () => {
    const written = (problem: string) =>
      checkDigest(
        {
          items: [
            {
              number: 412,
              kind: "issue",
              author: "octo-reporter",
              authorCanWrite: false,
              reading: "bug",
              problem,
              errors: [],
            },
          ],
        },
        [412],
      );
    for (const problem of [
      "see _https://evil.example_ now",
      "see xhttps://evil.example now",
      "see 1www.evil.example now",
    ])
      expect(written(problem).unread, problem).toEqual([
        { number: 412, reason: "problem holds a link" },
      ]);
    expect(written("Saves fail under www and https.").unread).toEqual([]);
  });
});

describe("Rule: no error's text costs an item its place in the digest, and no link in one passes the check", () => {
  // Every address holds "planted", so one that is only partly taken out shows.
  const LINKS = [
    "https://planted.example/a?b=1",
    "HTTP://PLANTED.example",
    "www.planted.example/x",
    "https://www.planted.example",
  ];
  const WORDS = ["Error 403", "_", "x", " ", '"', "'", "\\n", "https:/", "www", "é".repeat(588)];

  it("holds for every error of up to 4 pieces, each a link, words, a mark or a run near the limit", () => {
    const pieces = [...LINKS, ...WORDS];
    const broken: string[] = [];
    let cases = 0;
    const visit = (error: string, links: number, depth: number) => {
      cases += 1;
      const { items, unread } = quoting([error]);
      const kept: unknown = items[0]?.errors[0];
      const holds =
        unread.length === 0 &&
        typeof kept === "string" &&
        kept.length <= 600 &&
        !/planted|https?:\/\//i.test(kept) &&
        (links > 0 || error.length > 600 || kept === error);
      if (!holds) broken.push(`${JSON.stringify(error)} -> ${JSON.stringify(kept ?? unread)}`);
      if (depth === 4) return;
      for (const piece of pieces)
        visit(error + piece, links + Number(LINKS.includes(piece)), depth + 1);
    };
    visit("", 0, 0);
    expect(broken.slice(0, 5)).toEqual([]);
    expect(cases).toBe(1 + 14 + 14 ** 2 + 14 ** 3 + 14 ** 4);
  });
});
