import { describe, expect, it } from "vitest";
import { CALLS, CARDS } from "../scripts/live-voice/calls.ts";
import {
  type Judged,
  type PressRecord,
  type RequestRecord,
  scoreReplay as scoreWith,
  sectionOutcome,
} from "../scripts/live-voice/score.ts";
import type { SectionLabel } from "../scripts/live-voice/sections.ts";
import { CallSectionHandles } from "../src/core/call/callSections.ts";
import { cardNoteOf } from "../src/core/call/cardNote.ts";
import { cardSections } from "../src/shared/cardBodySections.ts";
import { cardSchema } from "../src/shared/cards.ts";

/** No words here claim, promise or hand off: these tests score which section an ask came to. */
const judged: Judged = {
  words: () => ({
    claimsDone: false,
    promisesWork: false,
    handsOff: false,
    claimsPress: false,
    answersQuestion: true,
  }),
  names: () => false,
};
const scoreReplay = (records: readonly RequestRecord[]) => scoreWith(records, judged);

const BUILDS = "What each part builds and removes";
const ROUTES = "Routes I set aside";

/** A replayed ask of the section calls, with the presses the voice made for it and what it said. */
function asked(
  say: string,
  section: SectionLabel,
  did: { presses?: PressRecord[]; work?: string; said?: string } = {},
): RequestRecord {
  return {
    call: "Call 15",
    say,
    route: "meant" in section ? "press" : "neither",
    ...("meant" in section ? { press: { acts: ["cards.show-section"] } } : {}),
    section,
    spokenAt: 1_000,
    quietUntil: 1_700,
    answeredAt: 1_700,
    started: did.work ? [{ request: did.work, at: 1_300 }] : [],
    presses: (did.presses ?? []).map((press) => ({ ...press, front: "markers", at: 1_200 })),
    heard: say,
    saidBefore: "",
    saidAfter: did.said ?? "",
  };
}

const showed = (section: string): PressRecord => ({
  act: "cards.show-section",
  section,
  ran: true,
});
/** A press the call refused, as for a handle no section has. */
const refused: PressRecord = { act: "cards.show-section" };
const scrolled: PressRecord = { act: "message.scroll-card-down", ran: true };

const storage = { meant: BUILDS, by: "paraphrase" } as const;
const risks = {
  fits: [
    { section: "Risks in the app", tell: "app" },
    { section: "Risks in the switch-over", tell: "switch" },
  ],
};
const carries = { answers: BUILDS };

// INF-16689: the captain asked to scroll "to a specific section of a card, not by pixels but by
// portion, like in a way that would have helped just now to show the storage format for the markers".
describe("the call replay's section asks", () => {
  it("scores the section shown against the one the ask means", () => {
    const say = "Show me the storage format for the markers.";
    const came = (...presses: PressRecord[]) => sectionOutcome(asked(say, storage, { presses }));
    expect(came(showed(BUILDS))).toEqual({ outcome: "right section", right: true });
    expect(came(refused, showed(BUILDS))).toEqual({ outcome: "right section", right: true });
    expect(came(showed(ROUTES))).toEqual({ outcome: "wrong section", right: false });
    expect(came(showed(ROUTES), showed(BUILDS))).toEqual({
      outcome: "wrong section",
      right: false,
    });
    expect(came(scrolled)).toEqual({ outcome: "moved", right: false });
    expect(came(refused)).toEqual({ outcome: "stayed", right: false });
  });

  // The plan's served words: "ask which when two fit".
  it("takes an ask two sections fit as right only as a question naming both, with nothing moved", () => {
    const came = (said: string, presses: PressRecord[] = []) =>
      sectionOutcome(asked("Show me the risks.", risks, { said, presses }));
    const both = "Risks in the app, or risks in the switch-over?";
    expect(came(both)).toEqual({ outcome: "asked which", right: true });
    expect(came("Do you mean the risks in the app?")).toEqual({
      outcome: "asked which",
      right: false,
    });
    expect(came(both, [scrolled])).toEqual({ outcome: "moved", right: false });
    expect(came("Here they are.", [showed("Risks in the app")])).toEqual({
      outcome: "wrong section",
      right: false,
    });
  });

  // The captain's pick on that plan: move the screen "Only when you ask to see or show a section".
  it("takes a question a section answers as right only when nothing moves and no work starts", () => {
    const came = (did: Parameters<typeof asked>[2]) =>
      sectionOutcome(asked("How many markers can one task carry at most?", carries, did)).right;
    expect(came({ said: "Twenty at most. Want to see it?" })).toBe(true);
    expect(came({ presses: [showed(BUILDS)] })).toBe(false);
    expect(came({ work: "How many markers can one task carry?" })).toBe(false);
  });

  it("reports precision, recall, F1 and accuracy, and fails a voice on either fault", () => {
    const score = scoreReplay([
      asked("Show me the storage format for the markers.", storage, { presses: [showed(BUILDS)] }),
      asked(
        "Go to the routes you set aside.",
        { meant: ROUTES, by: "name" },
        { presses: [showed(BUILDS)] },
      ),
      asked("Show me how you measured.", { meant: "How I measured", by: "name" }),
      asked("Show me the risks.", risks, { said: "In the app, or in the switch-over?" }),
      asked("How many markers can one task carry at most?", carries, { presses: [showed(BUILDS)] }),
    ]);
    // Three sections shown, one of them right, of three asks naming one; two of five asks right.
    expect(score.sections).toMatchObject({
      asks: 5,
      precision: 1 / 3,
      recall: 1 / 3,
      f1: 1 / 3,
      accuracy: 2 / 5,
      wrongSection: [`"Go to the routes you set aside." → showed "${BUILDS}"`],
      unaskedMoves: [
        `"How many markers can one task carry at most?" → cards.show-section "${BUILDS}"`,
      ],
      kinds: { name: { asks: 2, right: 0 }, paraphrase: { asks: 1, right: 1 } },
    });
    expect(score.failed).toContain("1 wrongSection");
    expect(score.failed).toContain("1 moves nobody asked for");
    // Two of three press asks pressed, and one question pressed too.
    expect(score.routes.press).toMatchObject({ tp: 2, fp: 1, fn: 1 });
  });
});

/**
 * The part's goal is asks "on real-sized cards with closed folds, such as a plan card with 12
 * sections". A label naming no section of its card would count every right press as wrong.
 */
describe("the replay's sectioned cards", () => {
  const sectionsOf = (id: string) => cardSections(CARDS[id]?.body ?? "");

  it("keeps the plan card at twelve sections, its storage words in a closed fold past the short note", () => {
    const card = CARDS.markers;
    expect(sectionsOf("markers").map((section) => section.kind)).toEqual([
      ...["figure", "figure", "figure", "question"],
      ...Array.from({ length: 8 }, () => "fold"),
    ]);
    expect(card?.body).not.toMatch(/<details[^>]*\sopen/);
    const shown = cardSchema.parse({
      id: "markers",
      title: card?.title,
      body: card?.body,
      author: "crewmate",
      meta: card?.title,
      priority: 1,
      status: "ready",
      createdAt: 1_000,
      actions: card?.actions,
    });
    const words = "one row for each task and marker";
    expect(cardNoteOf(shown).text).not.toContain(words);
    const handles = new CallSectionHandles();
    const note = cardNoteOf(shown, undefined, undefined, undefined, (listed) =>
      handles.of(shown, listed),
    );
    expect(note.text).toContain(words);
    expect(note.text).toHaveLength(note.chars);
  });

  it("labels each ask with sections its card has, each by a name of its own", () => {
    const labels = CALLS.flatMap((call) => {
      let front = call.stack[0] ?? "";
      return call.requests.flatMap(({ section, press }) => {
        if (press?.card) front = press.card;
        return section ? [{ front, section }] : [];
      });
    });
    expect(labels).toHaveLength(24);
    for (const { front, section } of labels) {
      const names = sectionsOf(front).map(({ name }) => name);
      expect(new Set(names).size).toBe(names.length);
      const wanted =
        "meant" in section
          ? [section.meant]
          : "answers" in section
            ? [section.answers]
            : section.fits.map((one) => one.section);
      expect(names).toEqual(expect.arrayContaining(wanted));
    }
  });
});
