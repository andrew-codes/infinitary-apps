import { describe, expect, it } from "vitest";
import { cardSections, cardSectionWords } from "./cardBodySections";
import { type CardSection, SECTION_NAME_CHARS, sameSection, sectionKey } from "./cardSectionName";

/**
 * INF-16689's approved plan, "Shared reader": "One reader lists a card's
 * sections in reading order: every heading, folded section's summary,
 * question's legend and figure's label." The call's note, command search and
 * the card's page all name a section as this reads it, so the shapes here are
 * those the cards' authors write: folds in folds, a heading in a summary, a
 * drawing with words in it, and two sections of one name.
 */

const PLAN = [
  "<p>The markers move to the store.</p>",
  "<h2>What changes</h2><p>Each marker keeps its place.</p>",
  "<details><summary><h3>For <b>the builder</b></h3></summary>",
  "<p>Read this first.</p>",
  "<details><summary>Storage   format</summary><p>One row per marker.</p></details>",
  "<p>Then the migration.</p></details>",
  '<fieldset><legend>Which day<br>ships it?</legend><label><input type="radio" name="d" value="t"> Tuesday</label></fieldset>',
  '<figure aria-label="A marker\'s life"><svg><title>Never read</title><text>moved</text></svg></figure>',
  '<figure aria-label="Unused"><svg></svg><figcaption>Sizes before and after</figcaption></figure>',
  "<h2>What changes</h2><p>Nothing on the phone.</p>",
].join("");

const section = (kind: CardSection["kind"], name: string, nth = 1, of = 1): CardSection => ({
  kind,
  name,
  nth,
  of,
});

describe("a card's sections", () => {
  it("lists every heading, fold, question and figure in reading order, folded ones included", () => {
    expect(cardSections(PLAN)).toEqual([
      section("heading", "What changes", 1, 2),
      section("fold", "For the builder"),
      section("fold", "Storage format"),
      section("question", "Which day ships it?"),
      section("figure", "A marker's life"),
      section("figure", "Sizes before and after"),
      section("heading", "What changes", 2, 2),
    ]);
  });

  it("gives each section the words under it, and an outer fold's later words back to it", () => {
    const { runs } = cardSectionWords(PLAN);
    const said = runs.map(({ section: at, words }) => [at, words.replace(/\s+/g, " ")]);
    expect(said.slice(0, 6)).toEqual([
      [-1, "The markers move to the store."],
      [0, "Each marker keeps its place."],
      [1, "Read this first."],
      [2, "One row per marker."],
      [1, "Then the migration."],
      [3, expect.stringContaining("Tuesday")],
    ]);
    expect(said.at(-1)).toEqual([6, "Nothing on the phone."]);
  });

  it("names no section for one without words, one that is hidden or one inside a drawing", () => {
    expect(
      cardSections(
        [
          "<h2> </h2><details><p>No summary.</p></details><fieldset><label>No legend</label></fieldset>",
          "<figure><svg></svg></figure><h3 hidden>Hidden</h3><div hidden><h3>Hidden too</h3></div>",
          "<svg><foreignObject><h3>Drawn</h3></foreignObject></svg><template><h3>Unused</h3></template>",
        ].join(""),
      ),
    ).toEqual([]);
  });

  it("tells two long names apart by their start alone, however they are spaced", () => {
    const long = "word ".repeat(200).trim();
    const [read] = cardSections(`<h2>${long}</h2>`);
    expect(read?.name.length).toBeLessThanOrEqual(SECTION_NAME_CHARS);
    expect(sectionKey(read?.name ?? "")).toBe(sectionKey(long));
    const one = section("fold", "Storage format");
    expect(sameSection(one, section("fold", "Storage\nformat "))).toBe(true);
    expect(sameSection(one, section("heading", "Storage format"))).toBe(false);
    expect(sameSection(one, section("fold", "Storage format", 1, 2))).toBe(false);
  });
});
