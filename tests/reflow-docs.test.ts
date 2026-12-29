import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { marked } from "marked";
import { describe, expect, it } from "vitest";
import { LONG_LINE, reflowMarkdown, sentenceLineFiles } from "../scripts/reflow-docs.ts";
import { pickFrom, seededRandom } from "./helpers/seededRandom";

const REPO_ROOT = resolve(__dirname, "..");

describe("one sentence per line", () => {
  it("holds the docs, the primitives and the design skill to it", () => {
    const files = sentenceLineFiles(REPO_ROOT);
    expect(files).toContain("docs/testing.md");
    expect(files).toContain("primitives/README.md");
    expect(files).toContain(".claude/skills/infinitary-design/readme.md");
    expect(files.some((file) => file.includes("/vendor/"))).toBe(false);
    const unfinished = files.filter((file) => {
      const text = readFileSync(join(REPO_ROOT, file), "utf8");
      return reflowMarkdown(text) !== text;
    });
    // Fix with: node scripts/reflow-docs.ts --write
    expect(unfinished).toEqual([]);
  });

  it("puts each sentence of a paragraph or a list item on a line of its own", () => {
    expect(reflowMarkdown("One rule. Two rules! Three? `Four` ends.\n")).toBe(
      "One rule.\nTwo rules!\nThree?\n`Four` ends.\n",
    );
    expect(reflowMarkdown("- **Bold lead.** Then a second.\n  1. Nested one. And two.\n")).toBe(
      "- **Bold lead.**\n  Then a second.\n  1. Nested one.\n     And two.\n",
    );
  });

  it("joins a hard-wrapped paragraph before it splits it", () => {
    expect(reflowMarkdown("A sentence wrapped\nover two lines. And a\nsecond one.\n")).toBe(
      "A sentence wrapped over two lines.\nAnd a second one.\n",
    );
  });

  it("splits no abbreviation, code span, tag, or place a line would leave its paragraph", () => {
    const kept = [
      "Use a stub, e.g. `Foo`, or a fake, i.e. Bar, before it runs.",
      'Run `pnpm check. Then` and <a title="x. Y">this</a> together.',
      "The count fell in 2026. 1. is not a list here.",
      "It ends with a dash. - not a list item.",
    ];
    for (const text of kept) expect(reflowMarkdown(text)).toBe(text);
  });

  it("ends a sentence at a one-letter unit after a number, as at an ordinary word", () => {
    // Main's check failed on docs/ios.md: "within 15 s." read as an initial, so the
    // reflow wanted these two sentences joined on one line.
    const text =
      "Failed rounds wait 2, 4 and 8 s and so on, so a computer that comes back is found within 15 s.\n" +
      "A welcome that replays brings every push the phone missed.\n";
    expect(reflowMarkdown(text)).toBe(text);
  });

  it("leaves code, tables, headings, HTML, quotes and hard breaks as written", () => {
    const kept = [
      "# A heading. With two sentences.",
      "```\nCode. Stays.\n```",
      "| A. B. | C |\n| --- | --- |\n| D. E. | F |",
      "<details>\nRaw HTML. Stays.\n</details>",
      "> A quote. Stays.",
      "A hard break.  \nKept. As written.",
      "---\nname: front-matter\ndescription: One. Two.\n---",
    ];
    for (const text of kept) expect(reflowMarkdown(text)).toBe(text);
  });

  it("changes nothing on a second pass", () => {
    const text = readFileSync(join(REPO_ROOT, "docs/testing.md"), "utf8");
    const once = reflowMarkdown(text.replaceAll("\n- ", "\n- Lead. "));
    expect(reflowMarkdown(once)).toBe(once);
  });
});

// INF-17330: a line a change adds or edits under docs/ or primitives/ that is over 200 characters "is broken at its
// punctuation into lines that render exactly as before. It never asks for lines the change did not touch, and a merge
// batch is not checked." Tables, code, headings and links stay as written.
describe("a changed line over 200 characters", () => {
  // docs/forge.md's sentence on the batch's generators, as a change once wrote it.
  const long =
    "This repository's batch runs the phone's generators, the app parts list's, the published contract's, the seats' call templates' and the migration order's this way (`docs/testing.md`, \"The swept batch\"); a change built on an older compiler carries only its files.";
  const broken = [
    "This repository's batch runs the phone's generators,",
    "the app parts list's,",
    "the published contract's,",
    "the seats' call templates' and the migration order's this way (`docs/testing.md`,",
    '"The swept batch");',
    "a change built on an older compiler carries only its files.",
  ].join("\n");
  const all = (markdown: string) => new Set(markdown.split("\n").map((_, line) => line));
  /** The page as a reader sees it: outside a code block a line break is a space. */
  const rendered = (markdown: string) =>
    (marked.parse(markdown, { async: false }) as string)
      .split(/(<pre>[\s\S]*?<\/pre>)/)
      .map((part) => (part.startsWith("<pre>") ? part : part.replaceAll("\n", " ")))
      .join("");

  it("breaks at its punctuation, stays broken, and only where the change wrote it", () => {
    expect(long.length).toBeGreaterThan(LONG_LINE);
    expect(reflowMarkdown(`${long}\n`, { changed: new Set([0]) })).toBe(`${broken}\n`);
    expect(reflowMarkdown(`- ${long}`, { changed: new Set([0]) })).toBe(
      `- ${broken.replaceAll("\n", "\n  ")}`,
    );
    expect(reflowMarkdown(`${broken}\n`)).toBe(`${broken}\n`);
    expect(reflowMarkdown(`${long}\n`)).toBe(`${long}\n`);
    expect(reflowMarkdown(`${long}\nA second sentence.`, { changed: new Set([1]) })).toBe(
      `${long}\nA second sentence.`,
    );
  });

  it("leaves tables, code, headings, quotes and links as written", () => {
    const clause = "one, two; three: four, ".repeat(12);
    const kept = [
      `## ${clause}`,
      `| ${clause} |\n| --- |`,
      `\`\`\`\n${clause}\n\`\`\``,
      `> ${clause}`,
      `\`${clause}\``,
      // One backtick closes only at one backtick, so a longer run inside is code too.
      `\`a \`\`\` b ${clause}\``,
      `[${clause}](https://example.org/a)`,
      `<a title="${clause}">here</a>`,
    ];
    for (const text of kept) expect(reflowMarkdown(text, { changed: all(text) })).toBe(text);
  });

  const pages = () =>
    sentenceLineFiles(REPO_ROOT)
      .filter((file) => file.startsWith("docs/") || file.startsWith("primitives/"))
      .map((file) => readFileSync(join(REPO_ROOT, file), "utf8"));

  /** What must hold of one page and the lines a change touched in it. */
  function holds(text: string, changed: ReadonlySet<number>) {
    const out = reflowMarkdown(text, { changed });
    expect(rendered(out)).toBe(rendered(text));
    // What --write wrote passes the check's one-sentence-per-line half.
    expect(reflowMarkdown(out)).toBe(out);
    // Breaking adds nothing to a page's length, which scripts/page-notes.ts counts this way.
    expect(reflowMarkdown(out, { keepBreaks: false })).toBe(
      reflowMarkdown(text, { keepBreaks: false }),
    );
    // A line the change did not touch is still there, in order.
    const written = out.split("\n");
    let from = 0;
    for (const [index, line] of text.split("\n").entries()) {
      if (changed.has(index)) continue;
      const found = written.indexOf(line, from);
      expect(found, `line ${index + 1}: ${line.slice(0, 80)}`).toBeGreaterThanOrEqual(0);
      from = found + 1;
    }
    return out;
  }

  it("renders every page of docs/ and primitives/ as before, whichever of its lines changed", () => {
    const next = seededRandom(17330);
    let broke = 0;
    for (const text of pages()) {
      const once = holds(text, all(text));
      if (once !== text) broke++;
      expect(reflowMarkdown(once, { changed: all(once) })).toBe(once);
      holds(text, new Set([...all(text)].filter(() => next() < 0.3)));
    }
    expect(broke).toBeGreaterThan(20);
  });

  it("renders generated paragraphs as before, with block syntax after every kind of break (seed 7)", () => {
    const next = seededRandom(7);
    const words = [
      ..."the check reads one version of a page".split(" "),
      ...[
        "`a, b: c`",
        "[the page, twice](docs/a.md)",
        "**bold, then**",
        "(as here)",
        "<kbd>a, b</kbd>",
        "e.g.",
      ],
      ...[
        "-",
        "- x",
        "+",
        "*",
        "1.",
        "2)",
        "#",
        "##",
        ">",
        "|",
        "| a |",
        "---",
        "--- |",
        "===",
        "___",
        "***",
        ":--",
      ],
      ...[
        "```",
        "~~~",
        "<div>",
        "<!--",
        "[x]:",
        "[^1]:",
        "a|b",
        "12:45",
        "\\,",
        "“quoted,”",
        "[a, b]",
      ],
    ];
    const marks = ["", "", "", ",", ";", ":", ".", ",)", ':"'];
    const leads = ["", "- ", "1. ", "  - "];
    let broke = 0;
    for (let run = 0; run < 3000; run++) {
      const body = Array.from(
        { length: 20 + Math.floor(next() * 60) },
        () => pickFrom(next, words) + pickFrom(next, marks),
      );
      const text = reflowMarkdown(`${pickFrom(next, leads)}Start ${body.join(" ")} end.`);
      const out = holds(text, all(text));
      if (out !== text) broke++;
      expect(reflowMarkdown(out, { changed: all(out) })).toBe(out);
    }
    expect(broke).toBeGreaterThan(1500);
  });
});
