import { z } from "zod";
import * as m from "./i18n/messages.generated.ts";

/** Where a found task's words matched, as the tasks tool and `inf:tasks:search` name it. */
export const taskMatchPlaceSchema = z.enum([
  "key",
  "title",
  "goal",
  "report",
  "card",
  // i18n-exempt: a match's place, a name on the wire
  "card answer",
  // i18n-exempt: a match's place, a name on the wire
  "captain's message",
  // i18n-exempt: a match's place, a name on the wire
  "thread reply",
]);
export type TaskMatchPlace = z.infer<typeof taskMatchPlaceSchema>;

/**
 * Why a search of earlier work found a row (docs/task-record.md, "Searching
 * the record by its words"): the place its words matched, that place's own id
 * where it has one, and, outside the key and title, a snippet of its words on
 * one line.
 */
export const taskMatchSchema = z.object({
  in: taskMatchPlaceSchema,
  ref: z.string().optional(),
  snippet: z.string().optional(),
});
export type TaskMatchView = z.infer<typeof taskMatchSchema>;

const PLACE_WORDS: Readonly<Partial<Record<TaskMatchPlace, () => string>>> = {
  goal: m.taskMatchGoal,
  report: m.taskMatchReport,
  card: m.taskMatchCard,
  "card answer": m.taskMatchAnswer,
  "captain's message": m.taskMatchMessage,
  "thread reply": m.taskMatchReply,
};

/**
 * The line a found row shows under its title: the place and its snippet. Null
 * for a match in the key or title, which the row already shows, and for a
 * place this build cannot name.
 */
export function taskMatchLine(
  match: { in: string; snippet?: string } | undefined,
): { place: string; snippet: string } | null {
  if (!match?.snippet) return null;
  const words = PLACE_WORDS[match.in as TaskMatchPlace];
  return words ? { place: words(), snippet: match.snippet } : null;
}
