/**
 * The codes program output holds right before a word: a terminal's color or style code and a line break or tab written
 * as `\n` or `\t`. Each ends in a letter, so the word after one reads as the rest of a longer word, and a search for a
 * word's start misses it.
 */

/** A terminal's code: its escape character as it is, written out as code writes it (`\u001b[90m`) or lost (`[90m`). */
export const TERMINAL_CODE = String.raw`(?:(?:[\x1b\u241b]|\^\[|\\(?:u001[bB]|x1[bB]|0?33|e))\[[\d;:?]*[A-Za-z]|\[\d[\d;:]*m)`;

/** Right after a terminal's code, or a line break or tab as code writes it. */
export const AFTER_CODE = String.raw`(?<=${TERMINAL_CODE}|\\[nrt])`;
