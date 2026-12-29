import { cutText } from "../../shared/textCut.ts";

/** What a hidden piece is: a key in a format its issuer gives, or a value found by the name before it. */
export type HiddenKind = "secret" | "key";

/** Where a mark such as `[redacted credential]` stands in a text, and the words it was written over. */
export type HiddenPiece = { start: number; end: number; kind: HiddenKind; value: string };

/**
 * A text as the redaction writes it, with its hidden pieces in order, none over another. The values live only while
 * one read builds its answer: nothing keeps a `HiddenText`, sends it or writes it down.
 */
export type HiddenText = { text: string; hidden: readonly HiddenPiece[] };

export const plainText = (text: string): HiddenText => ({ text, hidden: [] });

/** The words the redaction read: `text` with each piece's own words back in its place. */
export function originalOf({ text, hidden }: HiddenText): string {
  let out = "";
  let at = 0;
  for (const piece of hidden) {
    out += text.slice(at, piece.start) + piece.value;
    at = piece.end;
  }
  return out + text.slice(at);
}

/** `text.slice(start, end)`. A piece the cut runs through keeps the part of its mark still there, and its whole value. */
export function sliceHidden(
  { text, hidden }: HiddenText,
  start: number,
  end = text.length,
): HiddenText {
  return {
    text: text.slice(start, end),
    hidden: hidden
      .map((piece) => ({
        ...piece,
        start: Math.max(piece.start, start) - start,
        end: Math.min(piece.end, end) - start,
      }))
      .filter((piece) => piece.start < piece.end),
  };
}

export function trimHidden(read: HiddenText): HiddenText {
  const start = read.text.length - read.text.trimStart().length;
  return sliceHidden(read, start, Math.max(start, read.text.trimEnd().length));
}

/** `parts` one after another. */
export function joinHidden(...parts: readonly (HiddenText | string)[]): HiddenText {
  let text = "";
  const hidden: HiddenPiece[] = [];
  for (const part of parts) {
    const read = typeof part === "string" ? plainText(part) : part;
    for (const piece of read.hidden)
      hidden.push({ ...piece, start: piece.start + text.length, end: piece.end + text.length });
    text += read.text;
  }
  return { text, hidden };
}

/** The text in at most `max` characters, a longer one ending in an ellipsis. */
export function clipHidden(read: HiddenText, max: number): HiddenText {
  if (read.text.length <= max) return read;
  return joinHidden(sliceHidden(read, 0, cutText(read.text, max - 1).trimEnd().length), "…");
}

/** The first line of the text, its ends trimmed. */
export function firstLineHidden(read: HiddenText): HiddenText {
  const trimmed = trimHidden(read);
  const end = trimmed.text.indexOf("\n");
  return end < 0 ? trimmed : trimHidden(sliceHidden(trimmed, 0, end));
}

export function linesHidden(read: HiddenText): HiddenText[] {
  let at = 0;
  return read.text.split("\n").map((line) => {
    const start = at;
    at += line.length + 1;
    return sliceHidden(read, start, start + line.length);
  });
}
