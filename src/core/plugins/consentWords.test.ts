import { inLanguage } from "@shared/i18n/current";
import { PSEUDO_LANGUAGES } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { CATALOG_LANGUAGES } from "@shared/i18n/messages.generated";
import { SAID_MARK, wordSaidMarks } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import { panelConsentBody, panelConsentTitle } from "./consentWords";

/**
 * The record's views 1.5 (docs/ui-plugins.md): a panel that reads the captain's cards, answers,
 * threads or messages asks first, and its consent card names them in the
 * captain's words, in every language the catalog ships: the reader's, never the home's
 * (docs/i18n.md, "Saved facts").
 */
const SOURCE = { author: "Acme", spec: "/panels/choices", folder: true };
const CARD_VIEWS = {
  v_cards_v1: m.panelViewCards,
  v_card_answers_v1: m.panelViewCardAnswers,
  v_card_threads_v1: m.panelViewCardThreads,
  v_captain_messages_v1: m.panelViewCaptainMessages,
} as const;

/** The card as a window in `language` draws it, saved by a home that speaks Japanese. */
function consentFor(language: string): string {
  const saved = inLanguage("ja", () =>
    panelConsentBody({
      source: SOURCE,
      capabilities: { sql: Object.keys(CARD_VIEWS) as (keyof typeof CARD_VIEWS)[] },
    }),
  );
  return inLanguage(language, () => wordSaidMarks(saved));
}

describe("a panel's consent card for the card views", () => {
  it("names your cards, answers, threads and messages to the first mate in English", () => {
    const body = consentFor("en");
    expect(body).toContain(
      "Your cards and what you chose on them, your answers on cards, the threads under your cards and your messages to the first mate",
    );
  });

  it("names each card view in the reader's own language, never by its view name, in every catalog language", () => {
    const languages = CATALOG_LANGUAGES.filter(
      (tag) => !(PSEUDO_LANGUAGES as readonly string[]).includes(tag),
    );
    expect(languages).toContain("de");
    for (const language of languages) {
      const reads =
        consentFor(language)
          .split("</dt>")[2]
          ?.match(/>([^<]*)<\/dd>/)?.[1] ?? "";
      for (const [view, words] of Object.entries(CARD_VIEWS)) {
        const named = inLanguage(language, () => words());
        // Each language words it once, in the catalog's own words for that view.
        expect(reads.toLowerCase(), `${language} ${view}`).toContain(named.toLowerCase());
        if (language !== "en")
          expect(named, `${language} ${view}`).not.toBe(inLanguage("en", () => words()));
        expect(reads, language).not.toContain(view);
      }
    }
    expect(consentFor("de")).toContain("deine Antworten auf Karten");
  });
});

/**
 * Outside issue #2052: a folder's panel that names no maker says so in a sentence under the whole
 * folder, and a project's panel is from its project, never by it.
 */
describe("where a panel's consent card says it is from", () => {
  const capabilities = { reads: ["tasks.board" as const] };
  const from = (body: string) =>
    /<dt>From<\/dt><dd>(.*?)<\/dd>/.exec(
      body.replaceAll(new RegExp(` ${SAID_MARK}="[^"]*"`, "g"), ""),
    )?.[1];

  it("names the whole folder, on Windows and a Mac alike, and says a nameless panel shows as your own", () => {
    for (const [spec, shown] of [
      ["D:\\panels\\my-clock", "D:\\panels\\<b>my-clock</b>"],
      ["/Users/ana/panels/my-clock", "/Users/ana/panels/<b>my-clock</b>"],
    ] as const) {
      expect(
        from(panelConsentBody({ source: { author: null, spec, folder: true }, capabilities })),
      ).toBe(
        `<code class="inf-grants-source">${shown}</code><span class="inf-grants-quiet">It names no maker, so it shows as one of your own panels.</span>`,
      );
      expect(
        from(panelConsentBody({ source: { author: "Acme", spec, folder: true }, capabilities })),
      ).toBe(`<b>Acme</b> <code class="inf-grants-source">${shown}</code>`);
    }
    expect(panelConsentTitle("My clock", null)).toBe("Add the My clock panel?");
    expect(panelConsentTitle("My clock", "Acme")).toBe("Add the My clock panel by Acme?");
  });

  it("reads a project's panel as from its project in its title and its update", () => {
    expect(panelConsentTitle("Deploys", { project: "harbour" })).toBe(
      "Add the Deploys panel from harbour?",
    );
    const body = panelConsentBody({
      source: {
        author: "harbour",
        project: true,
        spec: ".infinitary/panels/deploys",
        folder: false,
      },
      capabilities,
      update: { title: "Deploys", version: "3f2a91c07d1e" },
    });
    expect(body).toContain("a panel from harbour, asks for something different");
    expect(body).not.toContain("by harbour");
  });

  it("opens an update that stops naming its maker with that, and says it asks for more only when it does", () => {
    const update = { title: "My clock", version: null, dropsMaker: "Acme" };
    const source = { author: null, spec: "/panels/my-clock", folder: true };
    const drops = m.cardConsentUpdateDropsMaker({ title: "My clock", maker: "Acme" });
    const asks = m.cardConsentUpdateAsks({ title: "My clock" });
    const same = panelConsentBody({
      source,
      capabilities,
      update: { ...update, sameGrants: true },
    });
    expect(same).toContain(drops);
    expect(same).not.toContain(asks);
    const more = panelConsentBody({ source, capabilities, update });
    expect(more).toContain(drops);
    expect(more).toContain(asks);
  });
});
