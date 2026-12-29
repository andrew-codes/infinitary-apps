import { cardSectionWords } from "@shared/cardBodySections";
import type { CardDraft } from "@shared/cardDrafts";
import { NOTE_DONE_ACTION_ID } from "@shared/cardLeave";
import { questionForms } from "@shared/cardQuestions";
import type { CardSection } from "@shared/cardSectionName";
import type { Card } from "@shared/cards";
import { cardVersionOf } from "@shared/cardVersion";
import { cardWords } from "@shared/cardWords";
import { cutAtSentenceOrWord } from "@shared/textCut";
import {
  type CardNoteButton,
  type CardNoteQuestion,
  cardNoteText,
  sectionLine,
} from "../prompts/liveVoiceCall";

/**
 * The longest card note the voice is given, in characters. Only the card's
 * words are shortened to it: the title, every button and every question
 * always go whole.
 */
export const CARD_NOTE_CHARS = 1_200;

/**
 * The longest note with the card's sections by handle, for a voice that can
 * bring one into view (docs/live-voice/sections.md): the captain's pick was
 * the whole card by section, up to this many characters.
 */
export const SECTIONED_NOTE_CHARS = 16_000;

/** Gives each of the card's sections its handle, in reading order (`callSections.ts`). */
export type SectionHandlesOf = (sections: readonly CardSection[]) => readonly string[];

/**
 * The buttons a call's voice may name on a card: the card's own, Decline
 * included where the stage adds it, or a note's one button (Got it, or Done
 * on a saved answer) under the id its press is recorded under.
 */
export function cardButtonsOf(card: Card): { id: string; label: string; recommended: boolean }[] {
  if (card.actions.length > 0)
    return card.actions.map((action) => ({
      id: action.id,
      label: action.label,
      recommended: action.default === true,
    }));
  return card.noteDone
    ? [{ id: NOTE_DONE_ACTION_ID, label: card.noteDone.label, recommended: false }]
    : [];
}

/** What the voice is told about the card beside its words: its buttons, its questions with their picks, and its reply field. */
type NoteParts = {
  buttons: CardNoteButton[];
  questions: CardNoteQuestion[];
  reply?: string;
};

function partsOf(
  card: Card,
  draft: CardDraft | undefined,
  held: (actionId: string) => "yes" | "click" | undefined,
): NoteParts {
  const answers = new Map((draft?.answers ?? []).map((answer) => [answer.name, answer]));
  const questions = questionForms(card.body).map((question): CardNoteQuestion => {
    // The draft keeps only the captain's own changes; an untouched question holds what the card opens with, as the window shows it.
    const answer = answers.get(question.name);
    const opening = question.opening.map((option) => option.value);
    return {
      ...question,
      ...(answer ? { picked: answer.values } : opening.length > 0 ? { picked: opening } : {}),
      ...(answer?.written ? { written: answer.written } : {}),
    };
  });
  return {
    buttons: cardButtonsOf(card).map((button) => {
      const hold = held(button.id);
      return { ...button, ...(hold ? { held: hold } : {}) };
    }),
    questions,
    ...(draft?.words.trim() ? { reply: draft.words } : {}),
  };
}

/**
 * The card in front as the voice reads it: its title, version, words,
 * buttons and questions (docs/live-voice.md, "The card in front").
 */
export function cardNote(
  card: Card,
  draft?: CardDraft,
  held: (actionId: string) => "yes" | "click" | undefined = () => undefined,
): string {
  return cardNoteOf(card, draft, held).text;
}

/**
 * The note the voice reads, naming the card's `handle` on the cards list
 * when it has one, and how long it was before `CARD_NOTE_CHARS` cut
 * it. A note longer than that keeps only the words' start, ending at a
 * sentence or a word, and says the card goes on, so the voice never ends on
 * half a word and always knows what the person can press and answer.
 * Given `handlesOf`, the note is the longer one that names each section
 * (`sectioned`).
 */
export function cardNoteOf(
  card: Card,
  draft?: CardDraft,
  held: (actionId: string) => "yes" | "click" | undefined = () => undefined,
  handle?: string,
  handlesOf?: SectionHandlesOf,
): { text: string; chars: number } {
  const title = card.title;
  const version = cardVersionOf(card);
  const parts = partsOf(card, draft, held);
  const note = (words: string, goesOn?: true) =>
    cardNoteText({
      title,
      ...(handle ? { handle } : {}),
      ...(version ? { version } : {}),
      words,
      ...parts,
      ...(goesOn ? { goesOn } : {}),
    });
  const limit = handlesOf ? SECTIONED_NOTE_CHARS : CARD_NOTE_CHARS;
  const { sections, runs } = handlesOf ? cardSectionWords(card.body) : { sections: [], runs: [] };
  if (handlesOf && sections.length > 0) return sectioned(sections, runs, handlesOf, note, limit);
  // One line per line break, so a cut can end where a heading, list item or row does.
  const lines = linesOf(cardWords(card.body));
  const whole = note(oneLine(lines));
  // A card with no words has nothing to shorten or go on with, however long its title, buttons and questions.
  if (whole.length <= limit || !lines) return { text: whole, chars: whole.length };
  // The space between the kept words and the line saying the card goes on.
  const room = limit - note("", true).length - 1;
  const words = oneLine(cutAtSentenceOrWord(lines, Math.max(0, room)));
  return { text: note(words, true), chars: whole.length };
}

const linesOf = (words: string): string =>
  words
    .replace(/\s*\n\s*/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .trim();

const oneLine = (words: string): string => words.replace(/\n/g, " ");

/**
 * The note naming every section by its handle, kind and name with the words
 * under it, in reading order. One longer than `limit` keeps the words that
 * come first, cut at a sentence or a word, and names the later sections
 * alone; only a card whose names alone pass the limit loses its last names.
 */
function sectioned(
  sections: readonly CardSection[],
  runs: readonly { section: number; words: string }[],
  handlesOf: SectionHandlesOf,
  note: (words: string, goesOn?: true) => string,
  limit: number,
): { text: string; chars: number } {
  const handles = handlesOf(sections);
  const opened = new Set<number>();
  const lines = runs.map((run) => {
    const section = sections[run.section];
    const handle = handles[run.section];
    const first = !opened.has(run.section);
    opened.add(run.section);
    return {
      words: linesOf(run.words),
      // A run that only carries an earlier section on is left out with its words.
      names: first && section !== undefined,
      say: (words: string) =>
        sectionLine(words, section && handle ? { handle, first, ...section } : undefined),
    };
  });
  const said = (kept: readonly string[]) => kept.filter(Boolean).join("\n");
  const whole = note(said(lines.map((line) => line.say(oneLine(line.words)))));
  if (whole.length <= limit) return { text: whole, chars: whole.length };
  const kept = lines.map((line) => (line.names ? line.say("") : ""));
  const length = () => note(said(kept), true).length;
  for (let last = kept.length - 1; last > 0 && length() > limit; last -= 1) kept[last] = "";
  for (const [at, line] of lines.entries()) {
    if (!line.words) continue;
    const named = kept[at] ?? "";
    if (line.names && !named) break;
    kept[at] = line.say(oneLine(line.words));
    const over = length() - limit;
    if (over <= 0) continue;
    const words = oneLine(cutAtSentenceOrWord(line.words, Math.max(0, line.words.length - over)));
    kept[at] = words ? line.say(words) : named;
    break;
  }
  return { text: note(said(kept), true), chars: whole.length };
}
