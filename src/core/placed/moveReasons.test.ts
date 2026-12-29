import { chipWords, HERE, SYSTEM_WORDS } from "@shared/deviceNames";
import { type DeviceChip, deviceChipSchema, deviceSystemSchema } from "@shared/devices";
import { inLanguage } from "@shared/i18n/current";
import { isPseudoLanguage, SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { loadLanguage } from "@shared/i18n/load";
import { CATALOG_LANGUAGES } from "@shared/i18n/messages.generated";
import { englishOf, type Said, wordSaid } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import type { MoveRefusal } from "./automaticPlacement";
import {
  leftCopyStays,
  missingPrograms,
  noAnswer,
  noAnswerWaiting,
  noReadingWaiting,
  notSignedIn,
  otherChip,
  otherSystem,
  platformUnread,
  refusedKept,
  refusedNoLonger,
  signInUnread,
} from "./moveReasons";

/**
 * Intent: INF-17558, "In every language, the reasons a computer in a task's
 * Move to a computer picker cannot take the task ... read in that language",
 * and "The words served to the first mate must stay as they are": the English
 * below is typed as it was served before the facts.
 */

const SYSTEMS = deviceSystemSchema.options;
const CHIPS = deviceChipSchema.options;
const PLACES = [
  { there: "Mac mini", name: "Mac mini" },
  { there: null, name: HERE.this },
];

describe("why a computer cannot take a started task", () => {
  it("keeps the English served before for every system a computer runs and a task needs", () => {
    for (const { there, name } of PLACES)
      for (const runs of [undefined, ...SYSTEMS])
        for (const first of SYSTEMS)
          for (const needs of [[first], ...SYSTEMS.map((second) => [first, second]), SYSTEMS])
            expect(otherSystem(there, runs, needs).text).toBe(
              `${name} runs ${runs ? SYSTEM_WORDS[runs] : "a system Infinitary cannot read"}, and this task runs on ${needs.map((each) => SYSTEM_WORDS[each]).join(" or ")}.`,
            );
  });

  it("keeps the English served before for every chip a computer has and a task needs", () => {
    const needed: DeviceChip[][] = [["arm64"], ["x64"]];
    for (const { there, name } of PLACES)
      for (const system of SYSTEMS)
        for (const needs of needed)
          for (const has of [undefined, ...CHIPS.filter((chip) => !needs.includes(chip))])
            expect(otherChip(there, has, system, needs).text).toBe(
              `${name} has ${has ? chipWords(has, system) : "a chip Infinitary cannot read"}, and this task runs on ${needs.map((each) => chipWords(each, system)).join(" or ")}.`,
            );
  });

  it("keeps the English served before for what it lacks or could not say", () => {
    for (const { there, name } of PLACES) {
      expect(platformUnread(there)).toMatchObject({
        text: `Infinitary could not read what ${name} runs.`,
      });
      expect(platformUnread(there)).not.toHaveProperty("unanswered");
      expect(platformUnread(there, true)).toMatchObject({ unanswered: true });
      expect(missingPrograms(there, ["git", "pnpm"]).text).toBe(
        `${name} does not have git, pnpm, which this task needs.`,
      );
      expect(signInUnread(there, "github.com").text).toBe(
        `Infinitary could not read whether ${name} is signed in to github.com.`,
      );
      expect(notSignedIn(there, "github.com", "ledger").text).toBe(
        `${name} is not signed in to github.com, where ledger lives.`,
      );
    }
  });

  it("keeps the English served before for a move the app asked itself", () => {
    for (const { there, name } of PLACES) {
      expect(refusedKept(there).text).toBe(`The task was kept on ${name} before it moved.`);
      expect(refusedNoLonger(there).text).toBe(
        `By the end of its turn, ${name} could no longer take it: it was outside its hours, already busy or short of room.`,
      );
      expect(englishOf(noReadingWaiting(there))).toBe(
        `${name} did not answer whether it can take the task (no current reading of its line and room). The move waits and asks again.`,
      );
    }
  });

  const factOf = (refusal: MoveRefusal): Said => {
    if (!refusal.said) throw new Error(`"${refusal.text}" has no fact`);
    return refusal.said;
  };
  const reasons = (there: string | null): Said[] => [
    factOf(platformUnread(there)),
    factOf(otherSystem(there, "linux", ["macos"])),
    factOf(otherSystem(there, "windows", ["macos", "linux"])),
    factOf(otherChip(there, "x64", "macos", ["arm64"])),
    factOf(otherChip(there, "x64", "linux", ["arm64"])),
    factOf(otherChip(there, "arm64", "windows", ["x64"])),
    factOf(missingPrograms(there, ["docker"])),
    factOf(signInUnread(there, "github.com")),
    factOf(notSignedIn(there, "github.com", "ledger")),
    noAnswer(there, "ETIMEDOUT"),
    noAnswerWaiting(there, "ETIMEDOUT"),
    noReadingWaiting(there),
    factOf(refusedKept(there)),
    factOf(refusedNoLonger(there)),
    leftCopyStays(there, "ETIMEDOUT"),
  ];

  it("reads in each language the app offers, naming another computer and no computer for this one", async () => {
    const offered = CATALOG_LANGUAGES.filter(
      (tag) => tag !== SOURCE_LANGUAGE && !isPseudoLanguage(tag),
    );
    expect(offered.length).toBeGreaterThan(10);
    for (const tag of offered) {
      await loadLanguage(tag);
      for (const { there } of PLACES)
        for (const fact of reasons(there)) {
          const english = inLanguage(SOURCE_LANGUAGE, () => wordSaid(fact));
          const words = inLanguage(tag, () => wordSaid(fact));
          expect(words, `${tag} ${fact.m}`).toBeTruthy();
          expect(words, `${tag} ${fact.m}`).not.toBe(english);
          expect(words?.includes("Mac mini"), `${tag} ${fact.m}`).toBe(there !== null);
        }
    }
  });
});
