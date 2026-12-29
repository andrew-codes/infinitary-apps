import { foldForSearch } from "@shared/searchText";

/**
 * The two word rules the task search applies before SQLite's tokenizer sees
 * the words (docs/task-record.md, "Searching the record by its words"). The
 * tokenizer is FTS5's `porter unicode61` with diacritics folded and `#` kept
 * as a word character; a tokenizer of our own would need native code, so the
 * rules rewrite the text instead, the same way for a part and a search:
 *
 * - `#` stays with the number after it, so `#878` finds pull request 878 and
 *   not "878 ms"; a part also carries the bare number beside it, so a search
 *   for `878` still finds `PR #878`. Any other `#` separates words.
 * - Each Chinese or Japanese character is a word of its own: unicode61 keeps a
 *   run of them as one word, so 检索 would never match inside 任务记录的检索功能.
 *   A typed run becomes a phrase of its characters.
 */
// i18n-exempt: SQLite tokenizer options, never shown to a person
export const TASK_SEARCH_TOKENIZER = "porter unicode61 remove_diacritics 2 tokenchars '#'";

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HASH_NUMBER = /^#(\d+)/;
const WORD = /[\p{L}\p{N}]/u;

/** A part's words as the index takes them, with each output character's place in the input. */
export type RewrittenWords = { text: string; origin: number[] };

/**
 * `text` with the word rules applied. `bareNumbers` adds the bare number after
 * each `#<number>` (a part's words); a search's words leave it out. `origin`
 * maps each character of the result to the input character it came from, so a
 * match the index finds in the result can be cut from the input.
 */
export function rewriteWords(text: string, bareNumbers: boolean): RewrittenWords {
  const folded = foldForSearch(text);
  // Lowercasing can change a string's length (a dotted capital I); the map then
  // reads the folded text, which differs from the input only in letter case.
  const source = folded.length === text.length ? folded : text;
  let out = "";
  const origin: number[] = [];
  const emit = (chars: string, at: number) => {
    out += chars;
    for (let index = 0; index < chars.length; index++) origin.push(at);
  };
  let index = 0;
  while (index < source.length) {
    const char = source[index] ?? "";
    if (char === "#") {
      const number = HASH_NUMBER.exec(source.slice(index, index + 32))?.[1];
      if (number) {
        emit(" ", index);
        for (let offset = 0; offset <= number.length; offset++)
          emit(source[index + offset] ?? "", index + offset);
        if (bareNumbers) emit(` ${number}`, index + number.length);
        emit(" ", index + number.length);
        index += number.length + 1;
        continue;
      }
      emit(" ", index);
      index += 1;
      continue;
    }
    const code = source.codePointAt(index) ?? 0;
    const whole = String.fromCodePoint(code);
    if (CJK.test(whole)) {
      emit(" ", index);
      for (let offset = 0; offset < whole.length; offset++)
        emit(whole[offset] ?? "", index + offset);
      emit(" ", index + whole.length - 1);
      index += whole.length;
      continue;
    }
    emit(char, index);
    index += 1;
  }
  return { text: out, origin };
}

/** A part's words as the index stores them. */
export function indexWords(text: string): string {
  return rewriteWords(text, true).text;
}

/**
 * Words too common to tell tasks apart: a search drops them, so "the" in a
 * search adds nothing to a task's count of words held. Kept short and English,
 * as Knowledge's search keeps its own; every other word counts.
 */
const STOP_WORDS = new Set(
  // i18n-exempt: stop words matched against typed words, never shown to a person
  (
    "a an and are as at be but by do does for from had has have how i if in into is it its " +
    // i18n-exempt: stop words matched against typed words, never shown to a person
    "me my no not of on or our so that the their them then there these they this to us was " +
    // i18n-exempt: stop words matched against typed words, never shown to a person
    "we were what when where which who why will with you your"
  ).split(" "),
);

/** The most words one search ranks by; the rest of a longer search are left out. */
export const TASK_SEARCH_MAX_WORDS = 16;

/**
 * A search's words as FTS5 phrases, one per word or quoted phrase, in the
 * order typed, stop words dropped and repeats counted once. Each phrase is a
 * quoted FTS5 string, so nothing typed is read as query syntax.
 */
export function searchPhrases(typed: string): string[] {
  const terms: string[] = [];
  const quoted = /"([^"]*)"|(\S+)/g;
  for (const match of foldForSearch(typed).matchAll(quoted)) {
    const phrase = match[1] !== undefined;
    const term = (match[1] ?? match[2] ?? "").trim();
    if (!term || !WORD.test(term)) continue;
    if (!phrase && STOP_WORDS.has(term.replace(/[^\p{L}\p{N}]/gu, ""))) continue;
    const words = rewriteWords(term, false).text.replace(/\s+/g, " ").trim();
    if (!words || !WORD.test(words)) continue;
    const literal = `"${words.replace(/"/g, '""')}"`;
    if (!terms.includes(literal)) terms.push(literal);
    if (terms.length === TASK_SEARCH_MAX_WORDS) break;
  }
  return terms;
}
