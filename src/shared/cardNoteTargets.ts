import { BODY_PART_START, type CardNote } from "./cardNotes";
import { cardNoteParts, type NavigationPart, PLACE_QUESTION } from "./cardParts";
import * as m from "./i18n/messages.generated";
import type { FrameAnnotationTarget } from "./plugins/bridge";

/** Preserve identity across moved, unchanged parts; do not guess at edited parts. */
export function notePart(body: string, note: CardNote): number | undefined {
  return notePartIn(cardNoteParts(body), note);
}

/** Resolve against already-parsed parts, mapping saved source offsets before matching repeats. */
export function notePartIn(
  parts: readonly NavigationPart[],
  note: CardNote,
  originalToRendered: (start: number) => number = (start) => start,
): number | undefined {
  if (note.endKey && !parts.some((part) => part.key === note.endKey)) return undefined;
  const same = parts.filter((part) => part.key === note.key);
  return (
    same.find((part) => part.start === originalToRendered(note.start))?.start ??
    (same.length === 1 ? same[0]?.start : undefined)
  );
}

/** Comments do not change a frame target and must not repaint a selected range. */
export function sameNoteTarget(a: CardNote | undefined, b: CardNote | undefined): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.start === b.start &&
      a.key === b.key &&
      a.endKey === b.endKey &&
      a.kind === b.kind &&
      a.excerpt === b.excerpt &&
      a.span?.start === b.span?.start &&
      a.span?.end === b.span?.end &&
      a.span?.endPart === b.span?.endPart)
  );
}

/** Where a note sits in the body drawn now, as the frame reads it; undefined when its part is gone. */
export function noteTarget(
  parts: readonly NavigationPart[],
  note: CardNote,
  originalToRendered?: (start: number) => number,
): FrameAnnotationTarget | undefined {
  const start = notePartIn(parts, note, originalToRendered);
  const endPart = note.endKey
    ? notePartIn(
        parts,
        {
          ...note,
          key: note.endKey,
          start: note.span?.endPart ?? 0,
          endKey: undefined,
          span: undefined,
        },
        originalToRendered,
      )
    : undefined;
  if (start === undefined || (note.endKey && endPart === undefined)) return undefined;
  return {
    start,
    kind: note.kind,
    excerpt: note.excerpt,
    ...(note.span ? { span: { ...note.span, ...(endPart !== undefined ? { endPart } : {}) } } : {}),
  };
}

/**
 * Where a note sits once it copies none of a place's own words: one whose words take in the place's
 * question sits on that question whole and quotes the app's line for it. The part it then sits on is
 * answered beside it; undefined for any other note, which stays as it is.
 */
function onQuestion(
  parts: readonly NavigationPart[],
  target: FrameAnnotationTarget | undefined,
): { target: FrameAnnotationTarget; key: string } | undefined {
  const question = parts.find((part) => part.key.startsWith(PLACE_QUESTION));
  if (!question) return undefined;
  if (target) {
    const from = parts.find((part) => part.start === target.start);
    const to = target.span?.endPart ?? target.start;
    const holds =
      target.start === BODY_PART_START ||
      from?.key.includes(PLACE_QUESTION) ||
      (target.start <= question.start && to >= question.start);
    if (!holds) return undefined;
  }
  return {
    target: { start: question.start, kind: "question", excerpt: m.integrationsConfirmShown() },
    key: question.key,
  };
}

/**
 * A note as the host keeps it. A window from before `PLACE_QUESTION` was a part sends the words
 * themselves, as a part the saved card does not hold.
 */
export function withoutQuestionWords(body: string, note: CardNote): CardNote {
  if (note.page || !body.includes(PLACE_QUESTION)) return note;
  const parts = cardNoteParts(body);
  const question = onQuestion(parts, noteTarget(parts, note));
  if (!question) return note;
  const { endKey: _end, span: _span, place: _place, where: _where, ...kept } = note;
  return { ...kept, ...question.target, key: question.key };
}

/**
 * The note a pick in the frame makes, keyed by the part's identity and its offset in the card's own body, or the
 * queued note on the same target, which the pick opens again; undefined when the pick names no part drawn now.
 */
export function pickedNote(input: {
  picked: FrameAnnotationTarget;
  parts: readonly NavigationPart[];
  source: string;
  queued: readonly CardNote[];
  originalToRendered?: (start: number) => number;
}): CardNote | undefined {
  const { parts, source, originalToRendered } = input;
  const picked = onQuestion(parts, input.picked)?.target ?? input.picked;
  const part = parts.find((candidate) => candidate.start === picked.start);
  if (!part) return undefined;
  const sourceParts = cardNoteParts(source);
  const rendered = (start: number) => originalToRendered?.(start) ?? start;
  const original =
    sourceParts.find(
      (candidate) => candidate.key === part.key && rendered(candidate.start) === part.start,
    ) ?? sourceParts.find((candidate) => candidate.key === part.key);
  const end =
    picked.span?.endPart === undefined
      ? undefined
      : parts.find((candidate) => candidate.start === picked.span?.endPart);
  const originalEnd = end
    ? sourceParts.find(
        (candidate) => candidate.key === end.key && rendered(candidate.start) === end.start,
      )
    : undefined;
  const note: CardNote = {
    ...picked,
    start: original?.start ?? part.start,
    key: part.key,
    ...(end && picked.span
      ? { endKey: end.key, span: { ...picked.span, endPart: originalEnd?.start ?? end.start } }
      : {}),
    comment: "",
    line:
      part.start === BODY_PART_START
        ? 1
        : source.slice(0, original?.start ?? part.start).split("\n").length,
  };
  // A note on a place in the part is its own note: a pick of the whole part never opens it.
  const existing = input.queued.find(
    (queued) =>
      !queued.place &&
      queued.key === note.key &&
      notePartIn(parts, queued, originalToRendered) === picked.start &&
      JSON.stringify(noteTarget(parts, queued, originalToRendered)?.span) ===
        JSON.stringify(picked.span),
  );
  return existing ?? note;
}
