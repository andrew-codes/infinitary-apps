import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { parseParts, pseudoParts } from "../scripts/generate-messages.ts";
import { setCurrentLanguage } from "../src/shared/i18n/current.ts";
import {
  languageFormatTag,
  PSEUDO_LANGUAGES,
  SOURCE_LANGUAGE,
} from "../src/shared/i18n/languages.ts";
import { loadEveryLanguage } from "../src/shared/i18n/load.ts";
import * as compiled from "../src/shared/i18n/messages.generated.ts";

/**
 * The rule the compiled modules keep (docs/i18n.md, "The catalog"), however
 * they are written for the build (INF-17491): in every language, every message
 * the catalog has answers the catalog's own words with the caller's blanks
 * filled, and a count picks its plural form and is written as that language
 * writes numbers. Every message of every language is checked, a plural one at
 * each of `COUNTS`.
 */

type Entry = string | ({ plural: string } & Record<string, string>);

// Enough counts to reach every plural form of every shipped language.
const COUNTS = [0, 1, 2, 3, 5, 11, 21, 22, 101, 1.5, 1000, 1_000_000];
// A blank's value is the caller's own text, which the words must not reread.
const given = (name: string) => `<${name} $& {x} \`\${y}\`>`;

function catalog(tag: string): Record<string, Entry> {
  const folder = join(import.meta.dirname, "../src/shared/i18n/messages", tag);
  return Object.assign(
    {},
    ...readdirSync(folder).map((file) => JSON.parse(readFileSync(join(folder, file), "utf8"))),
  );
}

const english = catalog(SOURCE_LANGUAGE);
const messages = compiled as unknown as Record<string, ((input?: object) => string) | undefined>;

/** What the catalog's `words` say once filled; a pseudo-language's are made from English's. */
function filled(words: string, tag: string, fill: (name: string) => string): string {
  const parts = parseParts(words, tag, []);
  const pseudo = PSEUDO_LANGUAGES.find((name) => name === tag);
  return (pseudo ? pseudoParts(pseudo, parts) : parts)
    .map((part) => ("text" in part ? part.text : fill(part.placeholder)))
    .join("");
}

function blanksOf(entry: Entry): string[] {
  const forms = typeof entry === "string" ? [entry] : Object.values(entry);
  return forms.flatMap((words) =>
    parseParts(words, "", []).flatMap((part) => ("placeholder" in part ? [part.placeholder] : [])),
  );
}

afterEach(() => setCurrentLanguage("en"));

test("every language answers every message in its catalog's words", async () => {
  await loadEveryLanguage();
  const wrong: string[] = [];
  let checked = 0;
  for (const tag of compiled.CATALOG_LANGUAGES) {
    setCurrentLanguage(tag);
    const pseudo = PSEUDO_LANGUAGES.some((name) => name === tag);
    const own = pseudo ? english : catalog(tag);
    // A pseudo-language keeps English's plural forms and numbers.
    const locale = languageFormatTag(pseudo ? SOURCE_LANGUAGE : tag);
    const categories = new Set<string>();
    for (const [id, source] of Object.entries(english)) {
      const message = messages[id];
      // A panel's and the phone's messages compile elsewhere.
      if (!message) continue;
      const entry = own[id] ?? source;
      const selector = typeof source === "string" ? undefined : source.plural;
      for (const count of selector ? COUNTS : [undefined]) {
        const input = Object.fromEntries(blanksOf(source).map((name) => [name, given(name)]));
        const fill = (name: string) =>
          name === selector
            ? new Intl.NumberFormat(languageFormatTag(tag)).format(count ?? 0)
            : given(name);
        let words: string;
        if (typeof entry === "string") words = entry;
        else {
          const category = new Intl.PluralRules(locale).select(count ?? 0);
          categories.add(category);
          words = entry[category] ?? entry.other ?? "";
        }
        const answer = message(selector ? { ...input, [selector]: count } : input);
        if (answer !== filled(words, tag, fill))
          wrong.push(`${tag} ${id} ${count ?? ""}: ${answer}`);
        checked++;
      }
    }
    expect([...categories].sort(), tag).toEqual(
      new Intl.PluralRules(locale).resolvedOptions().pluralCategories.sort(),
    );
  }
  expect(wrong.slice(0, 10)).toEqual([]);
  expect(checked).toBeGreaterThan(compiled.CATALOG_LANGUAGES.length * 5000);
  console.info(`checked ${checked} wordings in ${compiled.CATALOG_LANGUAGES.length} languages`);
});
