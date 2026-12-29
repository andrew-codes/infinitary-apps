/**
 * Which answer to another computer or phone this process is making now, told
 * to whatever keeps it for a crash file (docs/crash-file.md). Each stretch of
 * making one is synchronous, so one note at a time is enough: an answer
 * written over several turns is noted on each of them (`OVER_TURNS`,
 * `deviceRequest.ts`).
 */
type KeepNote = (channel: string | null) => void;

let keepNote: KeepNote = () => {};

/** Hands each note to `keep` from now on: the channel as an answer begins, null once it is made. */
export function keepAnswerNotes(keep: KeepNote): void {
  keepNote = keep;
}

/**
 * Runs `make` with `channel` noted. The channel must be one this app defines:
 * a name the other end made up could carry its words into a crash file.
 */
export function whileAnswering<T>(channel: string, make: () => T): T {
  keepNote(channel);
  try {
    return make();
  } finally {
    keepNote(null);
  }
}
