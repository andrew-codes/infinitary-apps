import { describe, expect, it } from "vitest";
import { readInline, readSaid } from "./saidMarks";

/**
 * What the Crewmate tab reads from a crewmate's own words (issue #243, "render the
 * report text through a small Markdown subset - bold, inline code, lists, headings -
 * and leave anything beyond that as text"; issue #652, closed as its duplicate:
 * a reply's `**What I tried:**` labels in a bulleted list show their asterisks).
 */

const text = (value: string) => ({ kind: "text", text: value });
const bold = (...parts: object[]) => ({ kind: "bold", parts });
const code = (value: string) => ({ kind: "code", text: value });
const para = (...parts: object[]) => ({ kind: "text", parts });
const item = (...blocks: object[]) => ({ blocks });

describe("a crewmate's words", () => {
  it("with no marks come back whole, blank lines and leading spaces kept, so plain words draw as before", () => {
    const words =
      "First I read the Settings code.\n\n  Then the toggle.\nThe tests pass: 12 of 12.";
    expect(readSaid(words)).toEqual([para(text(words))]);
  });

  it("read bold labels and inline code in a bulleted reply as marks, not asterisks (issue 652)", () => {
    const words = [
      "I looked into why the toggle missed the dark theme.",
      "",
      "- **What I tried:** reading the theme from `usePreferences()` on first draw.",
      "- **What I found:** the row drew before the saved theme arrived.",
    ].join("\n");
    expect(readSaid(words)).toEqual([
      para(text("I looked into why the toggle missed the dark theme.")),
      {
        kind: "list",
        ordered: false,
        start: 1,
        items: [
          item(
            para(
              bold(text("What I tried:")),
              text(" reading the theme from "),
              code("usePreferences()"),
              text(" on first draw."),
            ),
          ),
          item(
            para(
              bold(text("What I found:")),
              text(" the row drew before the saved theme arrived."),
            ),
          ),
        ],
      },
    ]);
  });

  it("read a heading, a numbered list's own numbers and a nested list inside its item (issue 243)", () => {
    const words = [
      "### Where it stands",
      "",
      "3. The **Settings** tests pass.",
      "4. The toggle is reachable with `Tab`:",
      "   - Light",
      "   - Dark",
      "5. Pictures next.",
    ].join("\n");
    expect(readSaid(words)).toEqual([
      { kind: "heading", parts: [text("Where it stands")] },
      {
        kind: "list",
        ordered: true,
        start: 3,
        items: [
          item(para(text("The "), bold(text("Settings")), text(" tests pass."))),
          item(para(text("The toggle is reachable with "), code("Tab"), text(":")), {
            kind: "list",
            ordered: false,
            start: 1,
            items: [item(para(text("Light"))), item(para(text("Dark")))],
          }),
          item(para(text("Pictures next."))),
        ],
      },
    ]);
  });

  it("leave every other mark as the text it was (issue 243)", () => {
    const words =
      "2 * 3 = 6, a lone ** mark, ***three***, __under__, *one*, <b>a tag</b>, [a link](https://example.com), > a quote";
    expect(readSaid(words)).toEqual([para(text(words))]);
  });

  it("keep a fenced block's lines exactly, reading no mark inside it, and drop its fence lines", () => {
    const words = [
      "Run:",
      "```sh",
      "# a comment, not a heading",
      "pnpm test -- --reporter **dot**",
      "- not a list item",
      "```",
      "Done.",
    ].join("\n");
    expect(readSaid(words)).toEqual([
      para(text("Run:")),
      {
        kind: "code",
        text: "# a comment, not a heading\npnpm test -- --reporter **dot**\n- not a list item",
      },
      para(text("Done.")),
    ]);
  });

  it("keep a fence that has not closed yet as code to the end, as words still streaming do", () => {
    expect(readSaid("```ts\nconst theme = **saved**;")).toEqual([
      { kind: "code", text: "const theme = **saved**;" },
    ]);
  });

  it("keep a fenced block inside the numbered item it is indented under, the numbers going on", () => {
    const words = [
      "1. Run the tests:",
      "   ```",
      "   pnpm test",
      "   ```",
      "2. Read the result.",
    ].join("\n");
    expect(readSaid(words)).toEqual([
      {
        kind: "list",
        ordered: true,
        start: 1,
        items: [
          item(para(text("Run the tests:")), { kind: "code", text: "pnpm test" }),
          item(para(text("Read the result."))),
        ],
      },
    ]);
  });

  it("continue an item with its indented paragraph, and end the list at words that are not indented", () => {
    const words = [
      "- **Tried:** the pills",
      "",
      "  They kept the old theme.",
      "",
      "Next, the row.",
    ].join("\n");
    expect(readSaid(words)).toEqual([
      {
        kind: "list",
        ordered: false,
        start: 1,
        items: [item(para(bold(text("Tried:")), text(" the pills\n\nThey kept the old theme.")))],
      },
      para(text("Next, the row.")),
    ]);
  });
});

describe("a line's inline marks", () => {
  it("pair only on their own line, so a lone mark never bolds the lines after it", () => {
    expect(readInline("Use **kwargs\nand more**")).toEqual([text("Use **kwargs\nand more**")]);
  });

  it("keep marks inside inline code as text, and let bold hold code", () => {
    expect(readInline("`**x**` and **run `pnpm test` now**")).toEqual([
      code("**x**"),
      text(" and "),
      bold(text("run "), code("pnpm test"), text(" now")),
    ]);
  });

  it("pair a closing mark with the nearest opening one, so pairs nest", () => {
    expect(readInline("**a **b** c**")).toEqual([bold(text("a "), bold(text("b")), text(" c"))]);
  });

  it("leave a backtick with no partner of its own length as text", () => {
    expect(readInline("a ` tick and ``two``")).toEqual([text("a ` tick and "), code("two")]);
  });
});
