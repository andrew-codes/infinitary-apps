import { describe, expect, test } from "vitest";
import { wordedNoteDone } from "./cardLeave.ts";
import {
  endedCloseOf,
  endedLineOf,
  endedLineWords,
  settledLineOf,
  type TaskEnding,
  taskEndedLineOf,
} from "./endedCard.ts";
import { inLanguage } from "./i18n/current.ts";

// INF-15156: an ended card's Close, its rest words and its ender line were
// typed English, so a window or phone in another language read them in English.
const REASON = "The crewmate on this task answered it under its own card.";

describe("an ended card's line", () => {
  test("saves its English beside the fact it was worded from, whatever the home's language", () => {
    expect(inLanguage("fr", () => endedLineOf("firstmate", REASON))).toEqual({
      line: "Your first mate ended this card: The crewmate on this task answered it under its own card. Nothing on it waits on you.",
      said: {
        m: "cardEndedLineFirstmateReason",
        a: { reason: "The crewmate on this task answered it under its own card" },
      },
    });
    expect(endedLineOf("crewmate", " ")).toEqual({
      line: "Its crewmate ended this card. Nothing on it waits on you.",
      said: { m: "cardEndedLineCrewmate" },
    });
    expect(inLanguage("de", () => settledLineOf("Use kWh, as the bills do.")).line).toBe(
      "Settled by your reply: Use kWh, as the bills do. Nothing on it waits on you.",
    );
  });

  test("reads in the window's language from its fact", () => {
    expect(inLanguage("fr", () => endedLineWords(endedLineOf("crewmate", REASON)))).toBe(
      "Son équipier a terminé cette carte : The crewmate on this task answered it under its own card. Rien n’y attend plus de vous.",
    );
    expect(inLanguage("ar", () => endedLineWords(endedLineOf("crewmate")))).toBe(
      "أنهى فرد الطاقم هذه البطاقة. لا شيء فيها بانتظارك.",
    );
  });

  test("on a card ended before its fact was saved reads as saved", () => {
    const line = "Its crewmate ended this card. Nothing on it waits on you.";
    expect(inLanguage("fr", () => endedLineWords({ line }))).toBe(line);
  });
});

// The captain's pick on the plan for an action lost with its card: "The card
// stays, marked ended, until you close it", with one line saying what ended it.
describe("the line on a question its task's close took down", () => {
  test.each<[TaskEnding, string]>([
    [{ kind: "failed" }, "INF-12 failed before you answered, so nothing here was done."],
    [{ kind: "dropped" }, "INF-12 was dropped before you answered, so nothing here was done."],
    [{ kind: "finished" }, "INF-12 finished before you answered, so nothing here was done."],
    [{ kind: "merged" }, "INF-12 merged before you answered, so nothing here was done."],
    [{ kind: "released" }, "INF-12 was released before you answered, so nothing here was done."],
    [{ kind: "closed" }, "INF-12 closed before you answered, so nothing here was done."],
    [
      { kind: "carried-on", other: "INF-13" },
      "INF-12 was carried on by INF-13 before you answered, so nothing here was done.",
    ],
  ])("says how it ended: %o", (ending, line) => {
    expect(taskEndedLineOf("INF-12", ending).line).toBe(line);
  });

  test("reads in the window's language, with the first mate's sentence as it wrote it", () => {
    const ended = taskEndedLineOf("INF-12", { kind: "dropped" }, "You no longer want it.");
    expect(inLanguage("fr", () => endedLineWords(ended))).toBe(
      "INF-12 a été écartée avant votre réponse, donc rien n’a été fait ici. Votre second : « You no longer want it. »",
    );
  });
});

describe("an ended card's Close", () => {
  test("reads Close in English, as it always did", () => {
    expect(endedCloseOf()).toMatchObject({
      label: "Close",
      restWords: "Close · nothing on it waits on you",
      closesTask: false,
    });
  });

  test("reads in the window's language whatever the home's", () => {
    const fromEnglishHome = endedCloseOf();
    expect(inLanguage("fr", () => wordedNoteDone(fromEnglishHome))).toEqual({
      label: "Fermer",
      restWords: "Fermer · rien n’y attend plus de vous",
    });
  });
});
