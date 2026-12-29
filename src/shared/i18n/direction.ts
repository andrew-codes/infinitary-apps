import { currentLanguage } from "./current.ts";
import { textDirection } from "./languages.ts";

/** The letters of `languages.ts`'s right-to-left scripts, and the mark that stands for one. */
const RIGHT_TO_LEFT_LETTER =
  /[\u200F\p{sc=Arab}\p{sc=Hebr}\p{sc=Thaa}\p{sc=Syrc}\p{sc=Nkoo}\p{sc=Adlm}\p{sc=Rohg}\p{sc=Mand}\p{sc=Samr}]/u;

/** Every letter of a line, in order, and any mark that stands for one. */
function lettersOf(line: string): string[] {
  return line.match(/[\p{L}\u200F]/gu) ?? [];
}

/** Whether a line's first letter reads right to left, which gives its direction to a text that takes one from it. */
export function opensRightToLeft(line: string): boolean {
  return RIGHT_TO_LEFT_LETTER.test(lettersOf(line)[0] ?? "");
}

/**
 * A right-to-left language's line, led by a right-to-left mark (U+200F)
 * when it opens with a Latin word, for a place that takes each text's
 * direction from its first letter, as iOS does. A line with no
 * right-to-left letter, such as a price or a name, stays as it is.
 */
export function ledRightToLeft(line: string): string {
  const turned =
    !opensRightToLeft(line) && lettersOf(line).some((letter) => RIGHT_TO_LEFT_LETTER.test(letter));
  return turned ? `\u200F${line}` : line;
}

/**
 * Words set apart in their own direction (U+2068 to U+2069), as the phones'
 * `apart` does. Words all in right-to-left letters stay bare, and so does a
 * number, whose order is the language's own.
 */
function setApart(words: string): string {
  const letters = lettersOf(words);
  const bare = letters.length
    ? letters.every((letter) => RIGHT_TO_LEFT_LETTER.test(letter))
    : /^(\d|$)/.test(words);
  return bare ? words : `\u2068${words}\u2069`;
}

/**
 * Parts joined in one row for a phone, such as a rule's name and when it
 * runs. In a language read right to left, a row that holds any of its letters
 * is led by a right-to-left mark with each part set apart, so the parts stand
 * in the language's order whatever letter the first one opens with. The
 * iPhone joins its own rows by the same rule (`PhoneWords.row`).
 */
export function joinedRow(parts: readonly string[]): string {
  const turns =
    textDirection(currentLanguage()) === "rtl" &&
    parts.some((part) => lettersOf(part).some((letter) => RIGHT_TO_LEFT_LETTER.test(letter)));
  return turns ? `\u200F${parts.map(setApart).join(" · ")}` : parts.join(" · ");
}
