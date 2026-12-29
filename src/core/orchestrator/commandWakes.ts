import { z } from "zod";
import type { KindWords } from "./wakes";

/** A command that left its turn, saved so a restart can say its answer was lost. */
export const leftCommandSchema = z.object({
  id: z.string(),
  /** Names what the command does, so a repeat of it is recognized. */
  key: z.string(),
  command: z.string(),
  given: z.string(),
  asks: z.array(z.string()),
  startedAt: z.number(),
});
export type LeftCommand = z.infer<typeof leftCommandSchema>;

/**
 * The answer of a command that outlived the first mate's turn
 * (`commandWaits.ts`).
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */
export type CommandAnsweredFacts = {
  kind: "command-answered";
  /** The command's `LeftCommand.key`: a repeat before this is read takes its answer from here. */
  key: string;
  /** The command as the seat names it. */
  command: string;
  /** What it was called with, as JSON cut to an excerpt. */
  given: string;
  /** The captain's messages it was run for, which its answer brings back. */
  asks: string[];
  /** `lost` when the app closed before it answered. */
  outcome: "answered" | "refused" | "lost";
  seconds?: number;
  /** The answer or refusal, already capped for a wake. */
  answer?: string;
  /** How many pictures the answer held, which a wake cannot carry. */
  pictures?: number;
};

/** The inbox ref a late command's answer rides. */
export const COMMAND_ANSWERED_REF = "command-answered";

/** Says which of the answer's pictures are missing from a saved answer, which holds text alone. */
export function picturesLine({ pictures }: CommandAnsweredFacts): string {
  // i18n-exempt: served to the first mate in English
  return pictures
    ? `\n(${pictures} ${pictures === 1 ? "picture" : "pictures"} of the answer could not be carried here.)`
    : "";
}

export const COMMAND_WORDS: KindWords<CommandAnsweredFacts> = {
  "command-answered": (facts) => {
    // i18n-exempt: a wake served to the first mate, never shown to a person
    const named = `your command ${facts.command}, called with ${facts.given},`;
    if (facts.outcome === "lost")
      // i18n-exempt: a wake served to the first mate, never shown to a person
      return `[fm-op] Infinitary closed before ${named} answered, so its answer is lost. It may have taken effect whole, in part or not at all: check what took effect before you run it again.`;
    // i18n-exempt: a wake served to the first mate, never shown to a person
    return `[fm-op] The answer you were told to wait for: ${named} ${facts.outcome === "refused" ? "was refused" : "answered"} after ${facts.seconds ?? 0} seconds. It ran once; do not run it again for this answer.\n${facts.answer ?? ""}${picturesLine(facts)}`;
  },
};
