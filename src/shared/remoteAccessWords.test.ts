import { expect, it } from "vitest";
import { inLanguage } from "./i18n/current";
import * as m from "./i18n/messages.generated";
import { remoteAllowsLine, remoteAllowsWords } from "./remoteAccessWords";

/**
 * INF-17551: the organization's remote access line joined its catalog words
 * with an English colon in every language. Each language's own colon is in
 * the glossaries (.claude/skills/infinitary-design/copy/glossary/): French
 * puts a no-break space before it, and Chinese and Japanese use the
 * full-width one with no space.
 */
it.each([
  ["en", ": "],
  ["fr", "\u00a0: "],
  ["ja", "："],
  ["zh-Hans", "："],
  ["zh-Hant", "："],
] as const)("names what the organization allows with %s's own colon", (tag, colon) => {
  inLanguage(tag, () => {
    const named = `${m.settingsPolicyHeading()} · ${m.settingsPolicyRemote()}`;
    expect(remoteAllowsLine([])).toBe(`${named}${colon}${m.settingsPolicyRemoteOff()}`);
    expect(remoteAllowsLine(["phones", "work-computers"])).toBe(
      `${named}${colon}${remoteAllowsWords(["phones", "work-computers"])}`,
    );
  });
});
