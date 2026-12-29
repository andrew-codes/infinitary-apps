import { PANEL_SUMMARY_TEXT_MAX } from "@shared/plugins/panelSummary";
import { afterEach, describe, expect, it } from "vitest";
import { PANEL_UNRESPONSIVE_LINE } from "./frames/FrameMount";
import { frameRailAction, panelRail, railProp, shortParts, summaryLine } from "./panelRail";

/**
 * A panel on its rail, from its own code (docs/ui-plugins.md, "A panel's
 * cards", piece 5): what it says it holds, checked like any input, and
 * whether a panel whose presence is its code's is on its rail.
 */

afterEach(() => panelRail.forget("desk"));

describe("what a panel says on its rail", () => {
  it("keeps what it holds, at most four short parts, and clears it", () => {
    const rail = railProp("desk", true, false);
    expect(rail.collapsed).toBe(true);
    rail.summarize([{ text: "2 waiting", strong: true }, { text: "1 working" }]);
    expect(panelRail.get("desk").summary).toEqual([
      { text: "2 waiting", strong: true },
      { text: "1 working" },
    ]);
    expect(() => rail.summarize([{ text: "x".repeat(33) }])).toThrow("at most 4 parts");
    expect(() =>
      rail.summarize([{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }, { text: "e" }]),
    ).toThrow("at most 4 parts");
    rail.summarize(null);
    expect(panelRail.get("desk").summary).toBeNull();
  });

  it("keeps one line among the parts, with its lead and tone, and refuses a second", () => {
    const rail = railProp("desk", true, false);
    rail.summarize([
      { line: "reported: Steady as she goes.", lead: "SCR-1", tone: "info" },
      { text: "now" },
    ]);
    const summary = panelRail.get("desk").summary ?? [];
    expect(summaryLine(summary)).toEqual({
      line: "reported: Steady as she goes.",
      lead: "SCR-1",
      tone: "info",
    });
    expect(summaryLine([{ text: "now" }])).toBeNull();
    rail.summarize([{ line: "x".repeat(500) }]);
    expect(() => rail.summarize([{ line: "x".repeat(501) }])).toThrow("a line of at most 500");
    expect(() => rail.summarize([{ line: "a" }, { line: "b" }])).toThrow("a line");
    expect(() => rail.summarize([{ line: "a", tone: "loud" } as never])).toThrow("a line");
    expect(() => rail.summarize([{ line: "a", lead: "x".repeat(33) }])).toThrow("a line");
  });

  it("lets only a panel whose presence is its own code's decide whether it shows", async () => {
    expect(() => railProp("desk", false, false).show(false)).toThrow(
      '"presence": { "code": true }',
    );
    expect(panelRail.get("desk").shown).toBeUndefined();
    railProp("desk", false, true).show(true);
    expect(panelRail.get("desk").shown).toBe(true);
    await frameRailAction("desk", true)("rail.show", false);
    expect(panelRail.get("desk").shown).toBe(false);
    await expect(frameRailAction("desk", true)("rail.show", "yes")).rejects.toThrow(
      "true or false",
    );
    railProp("desk", false, true).show(false, "There are no tasks yet");
    expect(panelRail.get("desk")).toMatchObject({ shown: false, why: "There are no tasks yet" });
    await frameRailAction("desk", true)("rail.show", { shown: false, why: "Nothing here" });
    expect(panelRail.get("desk").why).toBe("Nothing here");
    await frameRailAction("desk", true)("rail.show", true);
    expect(panelRail.get("desk")).toMatchObject({ shown: true, why: null });
    await expect(
      frameRailAction("desk", true)("rail.show", { shown: false, why: "x".repeat(61) }),
    ).rejects.toThrow("at most 60 characters");
    await expect(frameRailAction("desk", true)("rail.other", 1)).rejects.toThrow(
      "is not one of a panel's rail actions",
    );
  });

  it("can say a stopped panel stopped, which fits the header and is not a count", () => {
    expect(PANEL_UNRESPONSIVE_LINE.length).toBeLessThanOrEqual(PANEL_SUMMARY_TEXT_MAX);
    panelRail.summarize("desk", [{ text: PANEL_UNRESPONSIVE_LINE }]);
    expect(panelRail.get("desk").summary).toEqual([{ text: PANEL_UNRESPONSIVE_LINE }]);
  });
});

/**
 * The approved plan for less memory at rest (part "panels-let-go"): a page
 * let go is born again from the place its panel kept, and the age a
 * collapsed panel shows stays current with no page to tick it.
 */
describe("what a panel keeps for its next page", () => {
  it("hands the next page the place the panel last kept, and forgets it when the panel leaves", async () => {
    expect(railProp("desk", true, false).kept).toBeNull();
    await frameRailAction("desk", false)("rail.keep", { expanded: ["landed"], stop: "row:t1" });
    await railProp("desk", true, false).keep({ expanded: ["working"], stop: "row:t2" });
    expect(railProp("desk", false, false).kept).toEqual({ expanded: ["working"], stop: "row:t2" });
    panelRail.forget("desk");
    expect(panelRail.kept("desk")).toBeNull();
  });

  it("keeps at most 4,096 bytes of JSON, as a card does", async () => {
    await frameRailAction("desk", false)("rail.keep", "x".repeat(4_094));
    await expect(frameRailAction("desk", false)("rail.keep", "x".repeat(4_095))).rejects.toThrow(
      "rail.keep: at most 4096 bytes",
    );
    expect(panelRail.kept("desk")).toBe("x".repeat(4_094));
  });

  it("draws an age part in the feed's words at the time it is drawn", () => {
    const at = 1_766_000_000_000;
    railProp("desk", true, false).summarize([
      { line: "merged: Fixed the footer.", lead: "INF-12", tone: "ok" },
      { since: at },
    ]);
    const summary = panelRail.get("desk").summary ?? [];
    expect(shortParts(summary, at + 30_000)).toEqual([{ text: "now" }]);
    expect(shortParts(summary, at + 3 * 60_000)).toEqual([{ text: "3m" }]);
    expect(shortParts(summary, at + 2 * 3_600_000)).toEqual([{ text: "2h" }]);
    expect(() => railProp("desk", true, false).summarize([{ since: -1 }])).toThrow(
      "any may be an age",
    );
  });
});
