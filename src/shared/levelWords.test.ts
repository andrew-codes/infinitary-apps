import { describe, expect, it } from "vitest";
import { inLanguage } from "./i18n/current";
import { isPseudoLanguage } from "./i18n/languages";
import { CATALOG_LANGUAGES } from "./i18n/messages.generated";
import {
  levelForFirstmate,
  levelList,
  levelModel,
  levelModels,
  levelName,
  levelWord,
  levelWordInSentence,
} from "./levelWords";
import { SLOTS } from "./modelSlots";
import { reasoningSchema, reasoningWord } from "./reasoning";

// INF-3961's answer, approved by the captain: people read a level's old
// words (High, Medium, Low) as the reasoning, so a level is named by how hard
// the task is. No level word may be one the reasoning also uses.
it("names every level with a word the reasoning never uses", () => {
  const reasoning = reasoningSchema.shape.level.options.map((level) =>
    reasoningWord({ level }).toLowerCase(),
  );
  for (const slot of SLOTS) {
    expect(reasoning).not.toContain(levelWord(slot).toLowerCase());
    expect(reasoning).not.toContain(levelName(slot));
    expect(levelList([slot])).not.toMatch(/\b(low|medium|high)\b/);
  }
});

// The captain's ask to rename the premium level to on demand, with every
// translation following. The saved value stays premium; only its words change.
describe("the level the person asks for", () => {
  const onDemand: Record<string, string> = {
    en: "On demand",
    ar: "عند الطلب",
    cs: "Na vyžádání",
    de: "Auf Abruf",
    es: "Bajo demanda",
    fr: "À la demande",
    ja: "オンデマンド",
    ko: "온디맨드",
    pl: "Na żądanie",
    "pt-BR": "Sob demanda",
    ru: "По запросу",
    vi: "Theo yêu cầu",
    "zh-Hans": "按需",
    "zh-Hant": "隨需",
  };

  it("reads On demand in every language the app speaks", () => {
    const spoken = CATALOG_LANGUAGES.filter((tag) => !isPseudoLanguage(tag));
    expect(Object.keys(onDemand).sort()).toEqual([...spoken].sort());
    for (const tag of spoken)
      expect(
        inLanguage(tag, () => levelWord("premium")),
        tag,
      ).toBe(onDemand[tag]);
  });

  it("keeps a noun's capital inside a sentence, as German's Auf Abruf does", () => {
    expect(inLanguage("de", () => levelWordInSentence("premium"))).toBe("auf Abruf");
    expect(inLanguage("en", () => levelWordInSentence("premium"))).toBe("on demand");
  });

  it("reads on demand in English sentences and names its saved value to the first mate", () => {
    expect(levelModel("premium")).toBe("an on demand model");
    expect(levelModels("premium")).toBe("on demand models");
    expect(levelList(["premium", "high"])).toBe("on demand and hard tasks");
    expect(levelForFirstmate("premium")).toBe("premium (On demand)");
  });
});
