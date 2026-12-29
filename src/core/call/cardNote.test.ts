import { cardSchema } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { CARD_GOES_ON } from "../prompts/liveVoiceCall";
import { cardNote, cardNoteOf } from "./cardNote";

/**
 * INF-15539: on a call the voice gets the card in front's title, words and
 * choices (docs/live-voice.md, "The card in front"), but a long card's note
 * was cut through a word ("...those crews k…") and lost every choice. The
 * title and choices are to go whole, the words to end at a sentence or a
 * word, and the note to say in plain words that the card goes on.
 *
 * INF-15545: the voice answers the card in front as the captain's hand would,
 * so the note names what `infinitary-axi card show` prints - the version, each
 * button's id and words, and each question's name, kind, options, required
 * and recommended marks - and what the card's draft holds now.
 */

const card = (fields: { title: string; body: string; labels: string[] }) =>
  cardSchema.parse({
    id: "card-export-review",
    title: fields.title,
    body: fields.body,
    author: "crewmate",
    meta: "Export reports as one spreadsheet",
    priority: 1,
    status: "ready",
    createdAt: 1000,
    actions: fields.labels.map((label, index) => ({ id: `choice-${index}`, label })),
  });

const REVIEW = card({
  title: "Review of the export change: what should large teams get?",
  labels: ["Not now", "Send my choice"],
  body: [
    "<p>The export change lets each team download its reports as one spreadsheet, so people no longer copy rows by hand every Friday.</p>",
    "<p>I ran the export against the three largest teams in the test company, with real report sizes and the slowest network we support.</p>",
    "<h3>What the measurement found</h3>",
    "<ul><li>The largest team waited three minutes and fifty seconds on the slow network</li>",
    "<li>Two of the twelve runs failed when the person closed the page before the file finished</li>",
    "<li>Smaller teams saw no change: every file came in under ten seconds</li></ul>",
    "<p>One choice waits. Only teams with more than five thousand reports a month would notice its outcome, and today four customers are that large.</p>",
    "<fieldset><legend>What should a team with more than five thousand reports get?</legend>",
    '<label><input type="radio" name="large" value="leave"> Leave it as built, with a progress bar</label>',
    '<label><input type="radio" name="large" value="split"> Split the export into one file per month</label>',
    '<label><input type="radio" name="large" value="email"> Email a link when the file is ready</label></fieldset>',
    "<details><summary>What the other options would change</summary>",
    "<p>Splitting by month keeps everything on the page and needs no new servers, but a yearly report becomes twelve downloads that someone has to join together in their own spreadsheet program.</p>",
    "<p>Emailing a link needs a background worker, a place to keep the finished files for a week, and a new email template that the support team has to review before it goes out.</p>",
    "<p>Leaving it as built is the cheapest, and the progress bar already tells people how long is left, but four minutes is longer than most people keep a page open.</p></details>",
  ].join(""),
});

describe("the card note a call gives the voice", () => {
  it("gives a card that fits whole, with its title, words and choices", () => {
    const merge = card({
      title: "Merge the footer fix?",
      body: "<p>The footer no longer overlaps the last card on small windows.</p>",
      labels: ["Merge", "Not now"],
    });
    expect(cardNote(merge)).toBe(
      'Title: "Merge the footer fix?". The footer no longer overlaps the last card on small windows. Buttons: choice-0 "Merge"; choice-1 "Not now".',
    );
  });

  it("keeps a long card's title and every choice whole, ends its words where a sentence or heading ends and says the card goes on", () => {
    expect(cardNote(REVIEW)).toBe(
      'Title: "Review of the export change: what should large teams get?". ' +
        "The export change lets each team download its reports as one spreadsheet, so people no longer copy rows by hand every Friday. " +
        "I ran the export against the three largest teams in the test company, with real report sizes and the slowest network we support. " +
        "What the measurement found " +
        "- The largest team waited three minutes and fifty seconds on the slow network " +
        "- Two of the twelve runs failed when the person closed the page before the file finished " +
        "- Smaller teams saw no change: every file came in under ten seconds " +
        "One choice waits. Only teams with more than five thousand reports a month would notice its outcome, and today four customers are that large. " +
        "(The card goes on past here; you were not given the rest. For a question these words do not answer, call work with the captain's words.) " +
        'Buttons: choice-0 "Not now"; choice-1 "Send my choice". ' +
        'Questions: large (radio, "What should a team with more than five thousand reports get?"): ' +
        'leave "Leave it as built, with a progress bar", split "Split the export into one file per month", ' +
        'email "Email a link when the file is ready".',
    );
  });

  it("gives a question the card opens answered its opening answer while the draft holds none", () => {
    const card = cardSchema.parse({
      id: "card-release-version",
      title: "Confirm the release",
      body: [
        "<fieldset><legend>Release day</legend>",
        '<label><input type="radio" name="day" value="tue"> Tuesday</label>',
        '<label><input type="radio" name="day" value="thu" checked> Thursday</label></fieldset>',
        '<p><label>Version <input name="version" value="2.4" required></label></p>',
      ].join(""),
      author: "crewmate",
      meta: "Release",
      priority: 1,
      status: "ready",
      createdAt: 1000,
      actions: [{ id: "ship", label: "Ship it", default: true }],
    });
    expect(cardNote(card)).toContain(
      'Questions: day (radio, "Release day"): tue "Tuesday", thu "Thursday"; picked thu; ' +
        'version (text, "Version", required); now "2.4".',
    );
  });

  it("names the version, each button and question, and what the card's draft holds now", () => {
    const release = cardSchema.parse({
      id: "card-release-day",
      title: "Pick the release day",
      body: [
        "<p>The release is ready.</p>",
        "<fieldset><legend>Release day</legend>",
        '<label><input type="radio" name="day" value="tue" required data-inf-recommended> Tuesday</label>',
        '<label><input type="radio" name="day" value="thu" required> Thursday</label>',
        '<label><input type="radio" name="day" value="other" data-inf-write-in> Something else</label></fieldset>',
        '<label for="release-name">Release name</label><input id="release-name" name="release_name">',
      ].join(""),
      author: "crewmate",
      meta: "Release",
      priority: 1,
      status: "ready",
      createdAt: 1000,
      offerId: "offer-7",
      lifecycleId: "life-2",
      actions: [
        { id: "ship", label: "Ship it", default: true },
        { id: "merge", label: "Merge" },
      ],
    });
    const draft = {
      cardId: release.id,
      revision: 3,
      answers: [
        { name: "day", values: [], changed: true, written: "Friday after lunch" },
        { name: "release_name", values: ["Blue"], changed: true },
      ],
      words: "Tell support first",
      notes: [],
    };
    expect(cardNote(release, draft, (id) => (id === "merge" ? "yes" : undefined))).toBe(
      'Title: "Pick the release day". Version: offer-7/life-2. The release is ready. Release day Tuesday Thursday Something else Release name ' +
        'Buttons: ship "Ship it" (recommended); merge "Merge" (needs the captain\'s yes). ' +
        'Questions: day (radio, "Release day", required): tue "Tuesday" (recommended), thu "Thursday", a Something else row; picked Something else "Friday after lunch"; ' +
        'release_name (text, "Release name"); now "Blue". ' +
        'Its reply field holds: "Tell support first".',
    );
  });

  // INF-16689's approved plan with the captain's pick "The whole card by section, up to 16,000
  // characters": every section by handle, kind and name with its words, and past that length the
  // later ones by name only.
  describe("given by section", () => {
    const handles = (sections: readonly unknown[]) => sections.map((_, at) => `s${at + 1}`);
    const sectioned = (body: string) =>
      cardNoteOf(
        card({ title: "Markers", body, labels: [] }),
        undefined,
        undefined,
        undefined,
        handles,
      ).text;

    it("names each section by its handle, kind and name with the words under it", () => {
      expect(sectioned(REVIEW.body)).toContain(
        ['s1 heading "What the measurement found": - The largest team waited'].join(""),
      );
      expect(
        sectioned(
          "<p>Read this.</p><details><summary>For the builder</summary><p>First.</p><h3>Storage format</h3><p>One row.</p></details>",
        ),
      ).toBe(
        'Title: "Markers". Read this.\ns1 folded section "For the builder": First.\ns2 heading "Storage format": One row. No buttons.',
      );
    });

    it("gives a card longer than its length whole words up to it, then the later sections by name only", () => {
      const sentence = "Each marker keeps the words it was put on and the place they stood in. ";
      const body = Array.from(
        { length: 12 },
        (_, at) => `<h3>Part ${at + 1}</h3><p>${sentence.repeat(30)}</p>`,
      ).join("");
      const note = sectioned(body);
      expect(note.length).toBeLessThanOrEqual(16_000);
      // Seven parts of 2,130 characters fit whole; the next is cut and the rest are names.
      expect(note.length).toBeGreaterThan(15_800);
      const parts = note
        .replace('Title: "Markers". ', "")
        .split("\n")
        .filter((line) => /^s\d+ heading/.test(line));
      expect(parts.map((line) => line.split(" ")[0])).toEqual(
        Array.from({ length: 12 }, (_, at) => `s${at + 1}`),
      );
      expect(parts[0]).toContain(sentence.repeat(30).trim());
      expect(parts[10]).toBe('s11 heading "Part 11"');
      expect(note).toContain(CARD_GOES_ON);
    });
  });
});
