import type { CardNote } from "@shared/cardNotes";
import { noteTarget, pickedNote, withoutQuestionWords } from "@shared/cardNoteTargets";
import { cardNoteParts } from "@shared/cardParts";
import * as m from "@shared/i18n/messages.generated";
import { fenced, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import type { IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { type QuestionTasks, questionSlot, withPlaceQuestion } from "./placeQuestion";

const AT = Date.parse("2026-12-15T10:00:00.000Z");
const marked = (words: string) =>
  fenced(words, { label: GOOGLE_DATA_FENCE, value: "0123456789abcdef", at: AT });

const MESSAGE = "**Read** `Paid <invoice 2214>`?";
const QUESTION = "Allow Infinitary to use get_message?";

function askOf(message: string, question?: string): IntegrationAsk {
  return {
    id: "ia-1",
    kind: "integration",
    integration: "google",
    connection: "google#1",
    place: "Google",
    action: "read_message",
    label: "Read a message",
    effect: "reads",
    signature: "read_message:reads",
    reason: "To answer Lena.",
    input: "{}",
    at: AT,
    confirm: { message, ...(question ? { question } : {}), options: [], state: "{}" },
  };
}

function tasksWith(...asks: IntegrationAsk[]): QuestionTasks {
  const task = { delivery: { writeAsks: asks } };
  return {
    get: (id: string) => (id === "t-1" ? task : undefined),
    capture: { taskForCard: (id: string) => (id === "integration-ask-ia-1" ? task : undefined) },
  } as unknown as QuestionTasks;
}

const card = (over: Partial<Parameters<typeof withPlaceQuestion>[0]> = {}) => ({
  author: "host" as const,
  id: "integration-ask-ia-1",
  taskId: "t-1",
  body: `${questionSlot("ia-1")}<p>Your click answers only this question.</p>`,
  width: undefined,
  ...over,
});

/**
 * INF-18841's scope: "Delete Google content and Delete X content work from
 * that list". A question Google asks is kept in its ask alone, so the card
 * drawn from it says so once the words are gone.
 */
describe("a place's question on its card", () => {
  it("puts the place's words where the saved card holds the app's line, as text and never markup", () => {
    const saved = card();
    expect(saved.body).toContain(m.integrationsConfirmShown());
    const shown = withPlaceQuestion(saved, tasksWith(askOf(marked(MESSAGE), marked(QUESTION))));
    expect(shown.body).toBe(
      `<div data-inf-place-question="ia-1"><p style="white-space:pre-wrap"><strong>Read</strong> <code>Paid &lt;invoice 2214&gt;</code>?</p><p><strong>${QUESTION}</strong></p></div><p>Your click answers only this question.</p>`,
    );
  });

  it("finds the ask of a card with no task by the row the card has", () => {
    const shown = withPlaceQuestion(
      card({ taskId: undefined }),
      tasksWith(askOf(marked(MESSAGE), marked(QUESTION))),
    );
    expect(shown.body).toContain("invoice 2214");
  });

  it("says the words are no longer kept once a note took their place, or the ask was let go", () => {
    const gone = `<div data-inf-place-question="ia-1"><p>${m.integrationsConfirmGone()}</p></div><p>Your click answers only this question.</p>`;
    const note = outsideDataDeletedNote("Google content");
    expect(withPlaceQuestion(card(), tasksWith(askOf(note, note))).body).toBe(gone);
    expect(withPlaceQuestion(card(), tasksWith()).body).toBe(gone);
  });

  it("moves the marks of what changed that stand after the question, and leaves those before it", () => {
    const body = `<p>Lead.</p>${questionSlot("ia-1")}<p>After.</p>`;
    const changes = { marks: [2, body.indexOf("After.")] } as never;
    const shown = withPlaceQuestion(
      card({ body, changes }),
      tasksWith(askOf(marked(MESSAGE), marked(QUESTION))),
    );
    expect(shown.changes?.marks[0]).toBe(2);
    expect(shown.body.slice(shown.changes?.marks[1] ?? 0)).toMatch(/^After\./);
  });

  it("leaves a card an agent wrote as it is, whatever its body holds", () => {
    const written = card({ author: "crew" as never });
    expect(withPlaceQuestion(written, tasksWith(askOf(marked(MESSAGE))))).toBe(written);
  });
});

/**
 * INF-18841: "Report every remaining live gap as one list and fix them in
 * this change". A note the captain points at a card's words with carries
 * those words and their part's whole text into the draft, the thread and the
 * asker's conversation, where nothing dates them, so a note on a place's
 * question must carry none of them.
 */
describe("a note on a place's question", () => {
  const body = `<p>Lead.</p>${questionSlot("ia-1")}<p>Your click answers only this question.</p><p>Last.</p>`;
  const drawn = withPlaceQuestion(
    card({ body }),
    tasksWith(askOf(marked(MESSAGE), marked(QUESTION))),
  ).body;
  const parts = cardNoteParts(drawn);
  const at = (words: string) => drawn.indexOf(words);
  const lead = at("<p>Lead.");
  const question = at("<div data-inf-place-question");
  const after = at("<p>Your click");
  const last = at("<p>Last.");
  const whole = parts.at(-1)?.start ?? -1;
  const pick = (start: number, excerpt: string, endPart?: number) =>
    pickedNote({
      picked: {
        start,
        kind: "text",
        excerpt,
        span: { start: 0, end: 4, ...(endPart === undefined ? {} : { endPart }) },
      },
      parts,
      source: drawn,
      queued: [],
    });
  const expectNoWords = (note: CardNote | undefined) => {
    expect(JSON.stringify(note)).not.toMatch(/2214|get_message/);
    expect(note).toMatchObject({ kind: "question", excerpt: m.integrationsConfirmShown() });
  };

  it.each([
    ["words in it", question, undefined],
    ["words from before it into it", lead, question],
    ["words from it to past it", question, after],
    ["words around it", lead, last],
    ["the whole card", whole, undefined],
  ])("made on %s sits on the question whole and quotes the app's line", (_words, start, end) => {
    const note = pick(start, "Paid <invoice 2214>", end);
    expectNoWords(note);
    // It shows on the question in the card drawn and in the card saved.
    expect(note && noteTarget(parts, note)?.start).toBe(question);
    expect(note && noteTarget(cardNoteParts(body), note)?.start).toBe(body.indexOf("<p data-inf"));
    expect(note && withoutQuestionWords(body, note)).toEqual(note);
  });

  it.each([
    ["before it", lead, undefined, "Lead"],
    ["after it", after, last, "Your click answers only this question.Last"],
  ])("made on the app's own words %s keeps them", (_words, start, end, excerpt) => {
    const note = pick(start, excerpt, end);
    expect(note).toMatchObject({ kind: "text", excerpt });
    expect(note && withoutQuestionWords(body, note)).toEqual(note);
  });

  it("from a window that draws the question as any other words loses them where it is kept", () => {
    const words = '<p style="white-space:pre-wrap">Read Paid invoice 2214 ?</p>';
    const own = { kind: "text", excerpt: "invoice 2214", comment: "Which one is this?", line: 1 };
    const span = { start: 5, end: 17 };
    for (const sent of [
      { ...own, start: lead, key: words, span },
      { ...own, start: lead, key: "<p>Lead.</p>", endKey: words, span: { ...span, endPart: 12 } },
      { ...own, start: whole, key: "body:Lead. Read Paid invoice 2214 ?", span },
    ]) {
      const kept = withoutQuestionWords(body, sent);
      expectNoWords(kept);
      expect(kept.comment).toBe(own.comment);
      expect(noteTarget(cardNoteParts(body), kept)?.start).toBe(body.indexOf("<p data-inf"));
    }
  });

  it("on any other card stays as it was made", () => {
    const other = "<p>Paid invoice 2214.</p>";
    const note = { start: 0, key: "gone", kind: "text", excerpt: "2214", comment: "", line: 1 };
    expect(withoutQuestionWords(other, note)).toBe(note);
  });
});
