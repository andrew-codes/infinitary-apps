import { englishOf, type SaidPart } from "./said";

/**
 * A failure in the app's own words: its message is the English an agent or a
 * log reads, and `said` the fact a window words in its own language
 * (docs/i18n.md, "Saved facts"). `message` differs from the fact's English
 * only where an agent needs more, such as the tool to look with.
 */
export class SaidError extends Error {
  constructor(
    readonly said: SaidPart,
    message: string = englishOf(said),
  ) {
    super(message);
  }
}

/** Why something failed: the error's own words, with their fact when the app wrote them. */
export function failureLine(caught: unknown): { text: string; said?: SaidPart } {
  if (caught instanceof SaidError) return { text: caught.message, said: caught.said };
  return { text: caught instanceof Error ? caught.message : String(caught) };
}

/** `failureLine` as a fact's blank takes it: that fact, or any other error's text as it is. */
export function failureSaid(caught: unknown): string | SaidPart {
  const { text, said } = failureLine(caught);
  return said ?? text;
}
