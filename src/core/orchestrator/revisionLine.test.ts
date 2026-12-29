import { setCurrentLanguage } from "@shared/i18n/current";
import { wordedLine } from "@shared/i18n/said";
import { afterEach, describe, expect, it } from "vitest";
import { revisionLine } from "./revisionLine";

/**
 * The line a revision writes in a card's thread (INF-11335, the captain's
 * "why this card keeps getting advised? bug?": every revision of a review
 * card read "revised: <title>", whatever it changed).
 */

const question = `<fieldset><legend>What should happen with the finding?</legend><label><input type="radio" name="finding" value="fix" data-inf-recommended> Fix it before merging</label><label><input type="radio" name="finding" value="later"> File it for later</label><label><input type="radio" name="finding" value="other" data-inf-write-in> Something else</label></fieldset>`;
const review = (findings: string, checked: string, asked = question) =>
  `<p>One finding is left before this change can merge.</p><h2>Findings</h2><p>${findings}</p><h2>Checked</h2><p>${checked}</p>${asked}`;
const actions = [
  { id: "send", label: "Send choice", default: true },
  { id: "not-now", label: "Not now" },
];
const card = (body: string, more: Partial<{ title: string; actions: typeof actions }> = {}) => ({
  title: "Review of the export fix: one finding left",
  body,
  actions,
  ...more,
});

/** The English the line is saved in, which agents and views that word no fact read. */
const savedEnglish = (...versions: Parameters<typeof revisionLine>) =>
  revisionLine(...versions).text;

describe("revisionLine", () => {
  it("names the section a recheck changed and says the question and its choices are unchanged", () => {
    expect(
      savedEnglish(
        card(review("The export skips empty rows.", "Reviewed at 3d60118.")),
        card(review("The export skips empty rows.", "Reviewed again at 96c7082.")),
      ),
    ).toBe("Changed “Checked”; the question and its choices are unchanged");
  });

  it("names new choices and drops the unchanged clause", () => {
    expect(
      savedEnglish(
        card(review("The export skips empty rows.", "Reviewed at 3d60118.")),
        card(
          review("The export skips empty rows. The header row is fixed.", "Reviewed at 3d60118."),
          {
            actions: [...actions, { id: "merge-anyway", label: "Merge with the finding" }],
          },
        ),
      ),
    ).toBe("Changed “Findings” and the choices");
  });

  it("names a changed question", () => {
    const narrower = question.replace("Something else", "Ask me again");
    expect(
      savedEnglish(
        card(review("The export skips empty rows.", "Reviewed at 3d60118.")),
        card(review("The export skips empty rows.", "Reviewed at 3d60118.", narrower)),
      ),
    ).toBe("Changed the question and “Checked”");
  });

  it("names a decision's new title and keeps the clause off", () => {
    const body = review("The export skips empty rows.", "Reviewed at 3d60118.");
    expect(savedEnglish(card(body), card(body, { title: "Review of the export fix: ready" }))).toBe(
      "Changed the title",
    );
  });

  it("never says a note's question is unchanged: a note asks none", () => {
    expect(
      savedEnglish(
        card(review("The export skips empty rows.", "Reviewed at 3d60118.", ""), { actions: [] }),
        card(review("The export skips empty rows.", "Reviewed again at 96c7082.", ""), {
          actions: [],
        }),
      ),
    ).toBe("Changed “Checked”");
  });

  it("never says a merge card's question is unchanged: its button merges the version shown", () => {
    const merge = [
      {
        id: "merge",
        label: "Merge",
        default: true,
        effect: { kind: "merge" as const, after: "close" as const },
      },
    ];
    expect(
      savedEnglish(
        { ...card("<h2>Checked</h2><p>Tests pass.</p>"), actions: merge },
        { ...card("<h2>Checked</h2><p>Tests and journeys pass.</p>"), actions: merge },
      ),
    ).toBe("Changed “Checked”");
  });

  it("names three sections and counts the rest", () => {
    const sections = (words: string[]) =>
      ["Why", "What changed", "Findings", "Checked", "Risk"]
        .map((heading, at) => `<h2>${heading}</h2><p>${words[at]}</p>`)
        .join("");
    expect(
      savedEnglish(
        card(`${sections(["One.", "Two.", "Three.", "Four.", "Five."])}${question}`),
        card(`${sections(["One!", "Two!", "Three!", "Four!", "Five!"])}${question}`),
      ),
    ).toBe(
      "Changed “Why”, “What changed”, “Findings” and 2 more sections; the question and its choices are unchanged",
    );
  });

  // INF-16969, the captain's pick on INF-16680's review: a card with its own
  // style sheet, or a figure drawn on its own canvas, is compared as prose.
  it("names the section a styled card's recheck changed and compares its question", () => {
    const styled = (checked: string, asked = question) =>
      "<style>.inf-review h2{letter-spacing:.02em}</style>" +
      `<div class="inf-review">${review("The export skips empty rows.", checked, asked)}</div>` +
      '<figure aria-label="Rows exported"><canvas width="510" height="40"></canvas><script>draw()</script></figure>';
    expect(
      savedEnglish(
        card(styled("Reviewed at 3d60118.")),
        card(styled("Reviewed again at 96c7082.")),
      ),
    ).toBe("Changed “Checked”; the question and its choices are unchanged");
    const narrower = question.replace("Something else", "Ask me again");
    expect(
      savedEnglish(
        card(styled("Reviewed at 3d60118.")),
        card(styled("Reviewed at 3d60118.", narrower)),
      ),
    ).toBe("Changed the question and “Checked”");
  });

  it("calls a change under no heading the text", () => {
    expect(
      savedEnglish(
        card(`<p>The export skips empty rows.</p><p>Reviewed at 3d60118.</p>${question}`),
        card(`<p>The export skips empty rows.</p><p>Reviewed again at 96c7082.</p>${question}`),
      ),
    ).toBe("Changed the text; the question and its choices are unchanged");
  });

  it("says the card when what it changed has no place: a removal", () => {
    expect(
      savedEnglish(
        card(`<p>The export skips empty rows.</p><p>Reviewed at 3d60118.</p>${question}`),
        card(`<p>The export skips empty rows.</p>${question}`),
      ),
    ).toBe("Changed the card; the question and its choices are unchanged");
  });

  it("never says a plan's question is unchanged: with no field to answer, its body is what it asks", () => {
    const plan = (body: string) => ({
      title: "Plan: put the rain outlook above the hourly table",
      body,
      actions: [
        { id: "agree", label: "Agree the plan", default: true },
        { id: "defer", label: "Leave it waiting" },
      ],
    });
    expect(
      savedEnglish(
        plan(
          "<p>Put the rain outlook above the hourly table. Keep the table in its current order.</p>",
        ),
        plan(
          "<p>Place the rain outlook above the table at both text sizes. Keep the hourly rows in order.</p>",
        ),
      ),
    ).toBe("Changed the text");
  });
});

/**
 * A thread written before a language change follows it (INF-16972, filed
 * from INF-10468: the line was saved only as words in the app's language, and
 * docs/i18n.md, "Saved facts", asks for a fact the window words).
 */
describe("a revision line shown after a language change", () => {
  afterEach(() => setCurrentLanguage("en"));

  it("reads in the window's language, its English saved beside the fact", () => {
    const body = review("The export skips empty rows.", "Reviewed at 3d60118.");
    const line = revisionLine(
      card(body),
      card(body, {
        title: "Review of the export fix: ready",
        actions: [...actions, { id: "merge-anyway", label: "Merge with the finding" }],
      }),
    );
    expect(line.text).toBe("Changed the title and the choices");
    setCurrentLanguage("de");
    expect(wordedLine(line)).toBe("Titel und Auswahl geändert");
  });

  it("words a repeated heading's number and the sections it counts in the reader's language", () => {
    const steps = (words: string[]) =>
      ["Sign-in", "Sign-in", "Checks", "Cost", "Risk"]
        .map((heading, at) => `<h2>${heading}</h2><p>${words[at]}</p>`)
        .join("");
    const line = revisionLine(
      card(`${steps(["One.", "Two.", "Three.", "Four.", "Five."])}${question}`),
      card(`${steps(["One.", "Two!", "Three!", "Four!", "Five!"])}${question}`),
    );
    expect(line.text).toBe(
      "Changed “Sign-in 2”, “Checks”, “Cost” and 1 more section; the question and its choices are unchanged",
    );
    setCurrentLanguage("de");
    expect(wordedLine(line)).toBe(
      "„Sign-in 2“, „Checks“, „Cost“ und 1 weiterer Abschnitt geändert; Frage und Auswahl unverändert",
    );
  });
});
