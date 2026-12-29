import { describe, expect, it } from "vitest";
import {
  changePresentationDraftSchema,
  fullStory,
  type ShortStory,
  shortStorySchema,
} from "./changePresentation";
import { RISK_DIMENSIONS } from "./risk";

// Intent: INF-15990's approved plan, "The builder writes six short fields and the app fills in
// the rest", with a second reader to "check that no fact the captain decides on is lost". The
// rule: whatever a builder writes in the six fields, the saved story says it in the same words,
// and a risk dimension left out is refused rather than rated.

const VERSIONS = {
  base: "0b3d86887b0494f86a0a07cbe22990db142807a1",
  head: "5ca2d466ee21f9733827383f23df81f3874e0d10",
};
const ALL_LOW = Object.fromEntries(RISK_DIMENSIONS.map((dimension) => [dimension, "low"]));
const STORY = {
  title: "fix(cart): keep the total when a line is removed",
  why: "Removing a line left the old total on screen.",
  changed: ["The total follows each removed line."],
  checked: [{ check: "Cart tests", result: "14 passed." }],
  risk: ALL_LOW,
  open: [],
};

const saved = (story: unknown) =>
  changePresentationDraftSchema.parse(
    fullStory(shortStorySchema.parse(story) as ShortStory, VERSIONS),
  );

describe("the short story's six fields", () => {
  it("rates each risk dimension as its author did and refuses one left out, in every combination", () => {
    // Each dimension left out, low, or raised either way: 4 choices for each of the 7.
    const choices = [
      undefined,
      { said: "low", level: "low" },
      { said: "medium: Every checkout reads this total.", level: "medium" },
      { said: "high: A wrong total is charged.", level: "high" },
    ] as const;
    let tried = 0;
    for (let code = 0; code < choices.length ** RISK_DIMENSIONS.length; code++) {
      const picks = RISK_DIMENSIONS.map(
        (dimension, at) =>
          [dimension, choices[Math.floor(code / choices.length ** at) % choices.length]] as const,
      );
      const risk = Object.fromEntries(
        picks.flatMap(([dimension, pick]) => (pick ? [[dimension, pick.said]] : [])),
      );
      const read = shortStorySchema.safeParse({ ...STORY, risk });
      tried++;
      if (picks.some(([, pick]) => !pick)) {
        if (read.success) expect.fail(`accepted ${JSON.stringify(risk)}`);
        continue;
      }
      if (!read.success) expect.fail(`refused ${JSON.stringify(risk)}`);
      const full = fullStory(read.data as ShortStory, VERSIONS);
      for (const [dimension, pick] of picks) {
        const { level, why } = full.risk[dimension];
        if (level !== pick?.level || (level !== "low" && `${level}: ${why}` !== pick.said))
          expect.fail(`${dimension} said ${pick?.said} and was saved ${level}: ${why}`);
      }
    }
    expect(tried).toBe(16_384);
  });

  it.each(["medium", "high:", "medium: ", "severe: It breaks.", "", `high: ${"x".repeat(101)}`])(
    "refuses a risk of %j, which names no level or no reason the card can show",
    (said) => {
      expect(
        shortStorySchema.safeParse({ ...STORY, risk: { ...ALL_LOW, undo: said } }).success,
      ).toBe(false);
    },
  );

  it("saves each written line in its own words, over 2,000 generated stories", () => {
    let state = 20261227;
    const next = (below: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
      return Math.floor((state / 2 ** 32) * below);
    };
    const PIECES = [
      "low",
      "medium: ",
      "high:",
      "Before:",
      "**After:**",
      "`rm -rf`",
      "it’s",
      "don't",
      '"quoted"',
      "<b>tag</b>",
      "| cell |",
      "$(whoami)",
      "\n",
      "\n\n",
      "\\n",
      "合計",
      "🙂",
      "é",
      "1,440 px",
      "a".repeat(600),
      "- item",
      "#12",
      "\t",
      "  ",
    ];
    // Edge spaces are the schema's to trim, so a line starts and ends on a letter.
    const line = () =>
      `A${Array.from({ length: next(6) }, () => PIECES[next(PIECES.length)]).join(" ")}z`;
    const lines = (least: number, most: number) =>
      Array.from({ length: least + next(most - least + 1) }, line);
    for (let story = 0; story < 2_000; story++) {
      const given = {
        ...STORY,
        title: `Fix ${story}`,
        why: line(),
        changed: lines(1, 5),
        checked: lines(1, 6).map((check) => ({ check, result: line() })),
        open: lines(0, 8),
      };
      const kept = saved(given);
      expect({
        title: kept.title,
        why: kept.why,
        changed: kept.whatChanged,
        checked: kept.checked,
        open: kept.unfinished,
      }).toEqual({
        title: given.title,
        why: [given.why],
        changed: given.changed,
        checked: given.checked,
        open: given.open,
      });
    }
  });
});
