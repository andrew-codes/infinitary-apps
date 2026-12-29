import { describe, expect, it } from "vitest";
import { fileNameMatcher, fileNamePatternSchema, projectHoldsFile } from "./fileNamePatterns.ts";

// Intent: INF-17678's approved plan, parts 1 and 2 - a runbook names patterns of
// file names, and reaches a project or a review only where one matches.

/** Every string of up to `most` of the letters, the empty one left out. */
function words(letters: string[], most: number): string[] {
  let last = [""];
  const all: string[] = [];
  for (let length = 1; length <= most; length++) {
    last = last.flatMap((word) => letters.map((letter) => word + letter));
    all.push(...last);
  }
  return all;
}

/** What the docs say a pattern means, as the plainest regular expression of it. */
function meaning(pattern: string): RegExp {
  const parts = pattern.split("/").map((part) =>
    part === "**"
      ? part
      : part
          .split("")
          .map((char) => (char === "*" ? "[^/]*" : char === "?" ? "[^/]" : char))
          .join(""),
  );
  // Each folder is written with its slash after it, so ** may stand for none.
  const body = parts.map((part) => (part === "**" ? "(?:[^/]+/)*" : `${part}/`)).join("");
  return new RegExp(`^(?:[^/]+/)*${body}$`);
}

describe("file name patterns", () => {
  it("match exactly the paths the documented meaning names, for every short pattern and path", () => {
    const patterns = words(["a", "*", "?", "/"], 5).filter(
      (pattern) => fileNamePatternSchema.safeParse(pattern).success,
    );
    const paths = words(["a", "b", "/"], 5).filter((path) =>
      path.split("/").every((name) => name !== ""),
    );
    const wrong: string[] = [];
    let matched = 0;
    for (const pattern of patterns) {
      const matches = fileNameMatcher([pattern]);
      const expected = meaning(pattern);
      for (const path of paths) {
        const want = expected.test(`${path}/`);
        if (want) matched++;
        if (matches(path) !== want) wrong.push(`${pattern} on ${path}: wanted ${want}`);
      }
    }
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(matched).toBeGreaterThan(1000);
  });

  it("refuse a pattern that names no file below the project's top", () => {
    const refused = ["", "/index.html", "src/", "a//b", "../x", "src\\x.css"];
    expect(refused.filter((one) => fileNamePatternSchema.safeParse(one).success)).toEqual([]);
  });

  it("answer a hostile pattern from an added runbook without hanging", () => {
    const hostile = `${"*a".repeat(90)}b`;
    expect(fileNameMatcher([hostile])(`${"a".repeat(4000)}c/${"a".repeat(4000)}b`)).toBe(true);
    expect(fileNameMatcher([hostile])(`${"a".repeat(4000)}cb`)).toBe(false);
  });
});

describe("whether a project holds a file a runbook names", () => {
  const service = [
    "README.md",
    "go.mod",
    "go.sum",
    "main.go",
    "api/orders.go",
    "api/orders_test.go",
    "store/orders.go",
    "store/schema.sql",
    "deploy/service.yaml",
    "Dockerfile",
    "Makefile",
  ];

  it("counts a match in the project's own code, and none in samples, tests or other people's code", () => {
    const aside = [
      "docs/demo/App.tsx",
      "tests/page.css",
      "api/testdata/a.css",
      "api/fixtures/b.css",
      "vendor/ui/c.css",
      "third_party/d.css",
      "node_modules/e/e.css",
      ".github/page.tsx",
    ];
    const patterns = ["*.tsx", "*.css"];
    expect(projectHoldsFile(service, patterns)).toBe(false);
    expect(projectHoldsFile([...service, ...aside], patterns)).toBe(false);
    expect(projectHoldsFile([...service, ...aside, "web/site.css"], patterns)).toBe(true);
  });

  it("counts a project of ten files or fewer as new, and an empty list as naming nothing", () => {
    expect(projectHoldsFile(service.slice(0, 10), ["*.tsx"])).toBe(true);
    expect(projectHoldsFile([], ["*.tsx"])).toBe(true);
    expect(projectHoldsFile(service.slice(0, 11), ["*.tsx"])).toBe(false);
    expect(projectHoldsFile([], [])).toBe(false);
  });
});
