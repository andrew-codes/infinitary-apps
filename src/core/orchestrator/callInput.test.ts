/**
 * The one drawing of a call's input on an approval card (docs/integrations.md,
 * "The rules"; INF-18817's approved plan and its pick "Its first two lines;
 * the rest opens on the row"). No case here names a field the drawing knows:
 * it reads only a value's form.
 */
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import { inputLines } from "./callInput";

describe("a call's input drawn by its form alone (INF-18817)", () => {
  it("draws a tool nobody has met: nested fields, lists, and text that holds fields", () => {
    const drawn = inputLines(
      JSON.stringify({
        zorble: { depth: 3, tags: ["amber", "teal"] },
        payload: '{"crate":"B-12","fragile":true}',
        empty: "",
      }),
      "ia1",
    );
    expect(drawn).toContain(
      "<dt>zorble</dt><dd><dl><dt>depth</dt><dd>3</dd><dt>tags</dt><dd><ul><li>amber</li><li>teal</li></ul></dd></dl></dd>",
    );
    expect(drawn).toContain(
      "<dd><dl><dt>crate</dt><dd>B-12</dd><dt>fragile</dt><dd>true</dd></dl></dd>",
    );
    expect(drawn).toContain("<dt>empty</dt><dd>&quot;&quot;</dd>");
  });

  it("shows text as given when its fields would hide part of it", () => {
    const twice = '{"to":"lena","to":"omar"}';
    expect(inputLines(JSON.stringify({ body: twice }), "ia1")).toContain(
      "<dd>{&quot;to&quot;:&quot;lena&quot;,&quot;to&quot;:&quot;omar&quot;}</dd>",
    );
  });

  it("folds a long text under its start run together, says how much opens, and marks it for its row", () => {
    const text = `Hi Lena,\nThe studio is booked.\n${"We record at ten. ".repeat(30)}The end.`;
    const drawn = inputLines(JSON.stringify({ to: "lena", note: text }), "ia1#2");
    const [, summary = "", rest = ""] =
      /<summary>(.*?)<\/summary><div>([\s\S]*?)<\/div>/s.exec(drawn) ?? [];
    expect(drawn).toContain('data-inf-fold="ia1#2/1"');
    expect(summary).toContain("Hi Lena, The studio is booked. We record at ten.");
    expect(summary).toContain("…</span>");
    expect(summary).not.toContain("The end.");
    expect(summary).toContain(m.cardAskShowAll({ count: text.length }));
    expect(rest).toBe(text);
  });

  it.each([
    ["160 characters", "a".repeat(160), false],
    ["161 characters", "a".repeat(161), true],
    ["two lines", "a\nb", false],
    ["three lines", "a\nb\nc", true],
  ])("folds past 160 characters or two lines: %s", (_size, text, folds) => {
    expect(inputLines(JSON.stringify({ any: text }), "ia1").includes("<details")).toBe(folds);
    // A card of one call shows everything whole.
    expect(inputLines(JSON.stringify({ any: text }))).not.toContain("<details");
  });
});
