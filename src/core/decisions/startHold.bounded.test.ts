/**
 * INF-15301's approved plan, part start-merge-setting, the captain's pick
 * "Set at start; only a named exception or risk rule holds it": the merge
 * offer's hold decision for a task the first mate set at its start to merge
 * by itself under one direction. The offer holds when that direction no
 * longer stands as cited, either kept reading of its words is missing or unsure, the
 * change's declared ratings fall outside its merge rule or inside its ask
 * rule, or the merge question answered ask naming it; an unsure, none,
 * abstained or failed answer, or an ask naming another direction, holds
 * nothing. The gate, the batch and the dispatch read the decision through
 * `answerAsks`, which settleOwners.startSetMerge.test.ts drives end to end.
 *
 * A bounded check: every declared rating on every dimension (3^7, and none
 * declared), every reading the reading question can keep or not keep, every
 * kind of answer and every way the cited direction can stand or not.
 */
import { RISK_DIMENSIONS, type RiskDeclaration, type RiskLevel } from "@shared/cards";
import type { DecisionAnswer } from "@shared/decisions";
import { expect, it } from "vitest";
import { type MergeDirection, type RadarReading, startHold } from "./mergeQuestion";
import type { MergeWords } from "./mergeWords";

const CITED = { id: "d-meter-fixes", revision: 3 };
const WORDS =
  "In meter, a fix for a broken main or a held batch merges on its own once all checks pass.";

const LEVELS: RiskLevel[] = ["low", "medium", "high"];

/** Every declaration of one level per dimension, and none declared. */
function* declarations(): Generator<RiskDeclaration | undefined> {
  yield undefined;
  const total = LEVELS.length ** RISK_DIMENSIONS.length;
  for (let n = 0; n < total; n++) {
    let rest = n;
    const declared: Partial<RiskDeclaration> = {};
    for (const dimension of RISK_DIMENSIONS) {
      declared[dimension] = { level: LEVELS[rest % LEVELS.length] as RiskLevel, why: "declared" };
      rest = Math.floor(rest / LEVELS.length);
    }
    yield declared as RiskDeclaration;
  }
}

const READINGS: (RadarReading | undefined)[] = [
  undefined,
  "none",
  "unsure",
  "merge-all-low",
  "merge-no-high",
  "ask-any-high",
  "ask-not-all-low",
  ...RISK_DIMENSIONS.map((dimension) => `ask-high-${dimension}` as const),
];

const ANSWERS: (Pick<DecisionAnswer, "outcome" | "value"> | undefined)[] = [
  undefined,
  { outcome: "answered", value: `merge:d:${CITED.id}` },
  { outcome: "answered", value: `ask:d:${CITED.id}` },
  { outcome: "answered", value: "ask:d:d-other" },
  { outcome: "answered", value: "none" },
  { outcome: "answered", value: "unsure" },
  { outcome: "abstained", value: "unsure" },
  { outcome: "failed", value: "unsure" },
];

const STANDS: MergeDirection = {
  ...CITED,
  text: WORDS,
  scope: "meter",
  origin: "captain-turn",
  heard: { from: "turn" },
};
const DIRECTIONS: [string, MergeDirection | undefined][] = [
  ["stands", STANDS],
  ["revised", { ...STANDS, revision: CITED.revision + 1 }],
  ["unheard", { ...STANDS, heard: undefined }],
  ["not the captain's", { ...STANDS, origin: "agent" }],
  ["retired", undefined],
];

/** Whether the change's ratings let the reading's rule merge or make it ask, from its words. */
function ruleHolds(reading: RadarReading, risk: RiskDeclaration | undefined): boolean {
  const levels = risk ? RISK_DIMENSIONS.map((dimension) => risk[dimension].level) : undefined;
  switch (reading) {
    case "merge-all-low":
      return !levels || levels.some((level) => level !== "low");
    case "merge-no-high":
      return !levels || levels.includes("high");
    case "ask-any-high":
      return !levels || levels.includes("high");
    case "ask-not-all-low":
      return !levels || levels.some((level) => level !== "low");
    default: {
      if (!reading.startsWith("ask-high-")) return false;
      const dimension = reading.slice("ask-high-".length) as keyof RiskDeclaration;
      return !risk || risk[dimension].level === "high";
    }
  }
}

it("holds a start-set merge only for the cited direction's own exception or risk rule, for every rating, reading, answer and direction", () => {
  let cases = 0;
  for (const risk of declarations())
    for (const reading of READINGS)
      for (const answer of ANSWERS)
        for (const [state, current] of DIRECTIONS) {
          const expected =
            state !== "stands" ||
            reading === undefined ||
            reading === "unsure" ||
            ruleHolds(reading, risk) ||
            (answer?.outcome === "answered" && answer.value === `ask:d:${CITED.id}`);
          const kept = { radar: reading, words: "permits" as const };
          const held = startHold(CITED, current, kept, answer, risk, false) !== undefined;
          if (held !== expected)
            expect(held, JSON.stringify({ risk, reading, answer, state })).toBe(expected);
          cases++;
        }
  expect(cases).toBe((LEVELS.length ** RISK_DIMENSIONS.length + 1) * 14 * 8 * 5);
});

const ALL_LOW = Object.fromEntries(
  RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "declared" }]),
) as RiskDeclaration;
const UNDO_HIGH: RiskDeclaration = { ...ALL_LOW, undo: { level: "high", why: "declared" } };

const WORDS_READ: (MergeWords | undefined)[] = [
  undefined,
  "permits",
  "permits-bans-some",
  "asks",
  "bans-some",
  "bans-all",
  "nothing",
  "unsure",
];

/**
 * INF-18256's report, the merge a direction never permitted: the first mate
 * cited a direction on how work is done, and the setting merged under it. A
 * merge set at start stands only while the cited direction's own words were
 * read as permitting merges, and no direction's ban holds it. The ratings are
 * the three an answer can turn on here: none declared, all low and one high.
 */
it("holds a start-set merge unless the cited direction's words permit merging and nothing bans it, for every words reading", () => {
  let cases = 0;
  for (const words of WORDS_READ)
    for (const banned of [false, true])
      for (const risk of [undefined, ALL_LOW, UNDO_HIGH])
        for (const radar of READINGS)
          for (const answer of ANSWERS)
            for (const [state, current] of DIRECTIONS) {
              const merges =
                !banned &&
                state === "stands" &&
                (words === "permits" || words === "permits-bans-some") &&
                radar !== undefined &&
                radar !== "unsure" &&
                !ruleHolds(radar, risk) &&
                !(answer?.outcome === "answered" && answer.value === `ask:d:${CITED.id}`);
              const hold = startHold(CITED, current, { radar, words }, answer, risk, banned);
              if ((hold === undefined) !== merges)
                expect(hold, JSON.stringify({ words, banned, risk, radar, answer, state })).toBe(
                  merges ? undefined : "held",
                );
              cases++;
            }
  expect(cases).toBe(8 * 2 * 3 * 14 * 8 * 5);
});

it("names why it holds: a ban, the direction moved, an unclear reading, words that permit nothing, its risk rule, or the question's ask", () => {
  const askCited = { outcome: "answered" as const, value: `ask:d:${CITED.id}` };
  const permits = "permits" as const;
  const held = (
    kept: Parameters<typeof startHold>[2],
    risk: RiskDeclaration | undefined = ALL_LOW,
    answer?: typeof askCited,
    current: MergeDirection | undefined = STANDS,
  ) => startHold(CITED, current, kept, answer, risk, false);
  expect(startHold(CITED, STANDS, { radar: "none", words: permits }, askCited, ALL_LOW, true)).toBe(
    "banned",
  );
  expect(startHold(CITED, undefined, {}, undefined, ALL_LOW, false)).toBe("changed");
  expect(held({ radar: "unsure", words: permits })).toBe("unread");
  expect(held({ radar: "none", words: "unsure" })).toBe("unread");
  expect(held({ radar: "none" })).toBe("unread");
  expect(held({ radar: "none", words: "nothing" })).toBe("unpermitted");
  expect(held({ radar: "none", words: "asks" })).toBe("unpermitted");
  expect(
    startHold(
      CITED,
      STANDS,
      { radar: "merge-all-low", words: permits },
      undefined,
      undefined,
      false,
    ),
  ).toBe("risk");
  expect(held({ radar: "none", words: permits }, ALL_LOW, askCited)).toBe("ask");
  expect(held({ radar: "merge-all-low", words: permits })).toBeUndefined();
});
