import { KEY_HIDDEN } from "../keyFormats";

/**
 * Recovery codes: what lets someone in without the usual second step. A
 * site writes one as 8 digits or two short groups, far under the shortest
 * run the key shapes judge (`keyShapes.ts`), so a code is told only by words
 * naming it. A page (`keyShapes.ts`) and a downloaded file
 * (`downloadKeys.ts`) share this rule of what names a code and what one is.
 */

/** The names sites give such codes. */
const CODE_LABEL =
  /\b(?:recovery|back ?up|scratch|emergency|one time|single use)(?: (?:verification|authentication|access|login|sign ?in|security|2fa))? codes?\b/i;

/** Some text with `recovery_codes`, `BACKUP-CODES` and `backupCodes` written as the words they are. */
export function labelWords(text: string): string {
  return text.replace(/[_-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

export function namesCodes(text: string): boolean {
  return CODE_LABEL.test(labelWords(text));
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CODE_WORD = /[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g;
/** What stands beside a code in a list: its number, a ticked box, whether it was used, as `Code 1: ...` or `{"code":"...","used":false}`. */
const BESIDE_CODE = /^(?:(?:code)?\d{0,2}|x|used|unused|true|false)$/i;

function sameLength(words: string[]): boolean {
  return words.every((word) => word.length === words[0]?.length);
}

/** The words of a line that holds words, numbers, bullets and quotes alone, without what stands beside a code; none for any other line. */
function wordsAlone(text: string): string[] {
  if (/[^\w\s"'`,;|[\]{}()*#.:=•-]/.test(text)) return [];
  return (text.match(CODE_WORD) ?? []).filter((word) => !BESIDE_CODE.test(word));
}

/** Whether the text is codes and nothing else but their numbers, bullets and quotes, as a line of a code list is. */
export function onlyCodes(text: string): boolean {
  const words = wordsAlone(text);
  if (words.length === 0 || words.join("").length < 6) return false;
  const evenly = sameLength(words) && words.some((word) => /\d/.test(word));
  return words.every((word) => {
    if (DATE.test(word)) return false;
    if (/\d/.test(word) || evenly) return true;
    // No digit fell in this one: two even groups, or one long word in one case.
    const groups = word.split("-");
    if (groups.length > 1) return word.length >= 8 && sameLength(groups);
    return words.length === 1 && /^(?:[a-z]{8,}|[A-Z]{8,})$/.test(word);
  });
}

/** A code among other words: spaced groups of digits, or a run with a digit that is long or in groups. */
const CODE_AMONG_WORDS =
  /(?<![\w@/.-])(?:\d{3,5}(?: \d{3,5})+|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)(?![\w@-])/g;

/** Text close to words naming codes, with what looks like a code among its words hidden. */
export function hideCodesAmongWords(text: string): string {
  return text.replace(CODE_AMONG_WORDS, (word) => {
    if (DATE.test(word) || !/\d/.test(word)) return word;
    const grouped = /[ -]/.test(word) && word.length >= 7;
    return grouped || /^\d{6,}$/.test(word) || word.length >= 10 ? KEY_HIDDEN : word;
  });
}

function hideWords(text: string): string {
  return text.replace(CODE_WORD, (word) => (BESIDE_CODE.test(word) ? word : KEY_HIDDEN));
}

/** Text that a label says holds codes, with them hidden. */
export function hideCodes(text: string): string {
  return onlyCodes(text) ? hideWords(text) : hideCodesAmongWords(text);
}

/**
 * The lengths of a code's groups and the case of its letters, so a code no
 * digit fell in is told from a word by the codes listed beside it. Nothing
 * for digits alone, and for a name's own shape, as `Settings` has.
 */
function shapeOf(code: string): string | undefined {
  if (/^\d[\d-]*$/.test(code) || /^[A-Z][a-z]+$/.test(code)) return undefined;
  const letters = `${/[a-z]/.test(code) ? "a" : ""}${/[A-Z]/.test(code) ? "A" : ""}`;
  return `${letters} ${code.split("-").map((group) => group.length)}`;
}

/**
 * The recovery codes some page's words list, when any of them names codes:
 * each line that is nothing but codes, or what follows the colon of one
 * naming them. A page is read whole before it is judged, so the words may
 * stand after the codes, as a button's `Download recovery codes` does.
 *
 * Harder to meet than a file's line: a page holds lone words, such as a
 * button's, so a line with no digit counts only in the shape of a code
 * listed beside it.
 */
export class PageCodes {
  private readonly codes = new Set<string>();
  private readonly shapes = new Set<string>();

  constructor(texts: readonly string[]) {
    if (!texts.some(namesCodes)) return;
    const lines = texts.flatMap((text) => text.split("\n"));
    for (const line of lines) {
      const said = namesCodes(line) ? line.slice(line.indexOf(":") + 1) : line;
      if (!/\d/.test(said) || !onlyCodes(said)) continue;
      for (const word of said.match(CODE_AMONG_WORDS) ?? [])
        if (!BESIDE_CODE.test(word)) this.codes.add(word);
      for (const word of wordsAlone(said)) {
        this.codes.add(word);
        const shape = /\d/.test(word) ? shapeOf(word) : undefined;
        if (shape) this.shapes.add(shape);
      }
    }
    for (const line of lines) {
      const words = wordsAlone(line);
      if (words.every((word) => this.shapes.has(shapeOf(word) ?? "")))
        for (const word of words) this.codes.add(word);
    }
  }

  /** The text with each listed code hidden wherever it stands, as on a button that copies one. */
  hide(text: string): string {
    if (this.codes.size === 0) return text;
    return text
      .split("\n")
      .map((line) => this.hideIn(line))
      .join("\n");
  }

  private hideIn(line: string): string {
    const words = wordsAlone(line);
    if (words.length > 0 && words.every((word) => this.codes.has(word))) return hideWords(line);
    return line.replace(CODE_AMONG_WORDS, (word) => (this.codes.has(word) ? KEY_HIDDEN : word));
  }
}
