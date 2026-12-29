import { savedTaskTitle } from "@shared/taskTitle";

/** What the first mate's work tools ask the host for the words a call left out. */
export type NamedWords = {
  /** The captain's messages the running call named with `ask_id`, or undefined when it named none. */
  namedWords?(): NamedMessages | undefined;
};

/** The named messages' words, and whether all of them came before the running turn. */
export type NamedMessages = { words?: string; earlier: boolean };

/** The fields that decide whose words a call carries. */
type WordFields = {
  user_words?: string | undefined;
  review_of?: string | undefined;
  escalate_from?: string | undefined;
};

/**
 * The captain's words a hand-over carries, and what its answer says of them.
 * A call that wrote none carries the messages it named once the running turn
 * holds one of them, a step of their ask included: an ask and its correction
 * go together. Earlier messages alone name what the work answers, never who
 * asked for it now, so work begun from a report never borrows their words. A
 * review or a retry takes none here, since each
 * keeps its own rule: a review reads its builder's words, and a retry keeps
 * the words it was first asked with. Empty `user_words` say the captain gave
 * none.
 */
export function carriedWords(
  call: WordFields,
  host: NamedWords,
): { words: string | undefined; note: string } {
  if (call.user_words !== undefined) return { words: call.user_words, note: "" };
  const own = call.review_of?.trim() || call.escalate_from?.trim();
  const named = own ? undefined : host.namedWords?.();
  if (!named) return { words: undefined, note: "" };
  return {
    words: named.words,
    note: `${named.words ? FILLED_WORDS_NOTE : ""}${named.earlier ? EARLIER_NOT_COPIED_NOTE : ""}`,
  };
}

/** A new task's title as the first mate wrote it, cut after a whole word when it is too long. */
export function handOverTitle(title: string): string {
  return savedTaskTitle(title.trim());
}

// i18n-exempt: a tool answer served to the first mate, never shown to a person
const FILLED_WORDS_NOTE = " It carries the captain's whole message as their words.";
// i18n-exempt: a tool answer served to the first mate, never shown to a person
const EARLIER_NOT_COPIED_NOTE =
  " ask_id names only messages from an earlier turn, so none was copied as the captain's words.";
