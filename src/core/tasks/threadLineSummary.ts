import { shownLineText } from "@shared/attachments";
import { noteTexts } from "@shared/cardNotes";
import type { CardMessage } from "@shared/cards";
import { reportSummary } from "@shared/feed";
import { timelineSummaryLine } from "@shared/timelineWords";

/**
 * A card thread line's summary on its task's timeline: the first sentence of
 * its words, read on into its notes, so a line of notes alone is summed up
 * by its first note's excerpt.
 */
export function threadLineSummary(
  message: Pick<CardMessage, "text" | "notes" | "words" | "files" | "sent">,
): string {
  const words = [shownLineText(message), ...noteTexts(message.notes ?? [])]
    .filter(Boolean)
    .join("\n");
  return timelineSummaryLine(reportSummary(words) || words);
}
