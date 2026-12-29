import type { MessageName } from "@shared/i18n/messages.generated";
import { type Said, said, saidLine, saidSchema } from "@shared/i18n/said";
import type { TaskEventView } from "@shared/tasks";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "./taskService";

/** What a close recorded beyond its reason's own word, with its fact where the app wrote it. */
export type ClosingNote = { note: string | null; noteSaid?: Said };

/**
 * The closes whose saved line opens with the reason's own word, which the
 * record's closed line says already: the message holding the rest, or null
 * where the rest is only words the captain, the crew or a tool wrote.
 */
const BEYOND_REASON: Partial<Record<MessageName, MessageName | null>> = {
  recordClosedBuilderClosed: "recordClosedNoteBuilderClosed",
  recordClosedCrewAnswerCarriesOn: "recordClosedNoteAnswerCarriesOn",
  recordClosedCrewAnswerReported: "recordClosedNoteAnswerReported",
  recordClosedCrewNoAnswerReported: "recordClosedNoteNoAnswerReported",
  recordClosedCrewResultHandedOn: "recordClosedNoteResultHandedOn",
  recordClosedDroppedWhy: null,
  recordClosedFailed: null,
  recordClosedFailedUnknown: "recordClosedNoteUnknownError",
  recordClosedFinishedWith: null,
  recordClosedNoLongerWanted: "recordClosedNoteNoLongerWanted",
  recordClosedParentClosed: "recordClosedNoteParentClosed",
  recordClosedParentDropped: "recordClosedNoteParentDropped",
  recordClosedProgramDropped: "recordClosedNoteProgramDropped",
  recordClosedProgramEnded: "recordClosedNoteProgramEnded",
  recordClosedProgramRead: "recordClosedNoteProgramRead",
  recordClosedReviewSupersededNewerRepair: "recordClosedNoteNewerRepair",
  recordClosedReviewSupersededPastTime: "recordClosedNotePastTime",
};

/** The closing event's words as the closed line adds them after the reason's own word. */
export function closingNoteOf(
  record: Pick<TaskRecord, "closedReason">,
  close: Pick<TaskEventView, "text" | "data"> | undefined,
): ClosingNote {
  let words = (close?.text ?? "").replace(/^(?:dropped|superseded) - /, "").trim();
  for (const lead of [`${record.closedReason}: `, `${record.closedReason} - `])
    if (words.startsWith(lead)) words = words.slice(lead.length);
  if (!words || words === record.closedReason) return { note: null };
  // A shape a later version saved would fail the whole record's schema; its English still shows.
  const saved = saidSchema.safeParse(close?.data?.said);
  if (!saved.success) return { note: words };
  const beyond = BEYOND_REASON[saved.data.m as MessageName];
  if (beyond === null) return { note: words };
  return { note: words, noteSaid: beyond ? { ...saved.data, m: beyond } : saved.data };
}

/** Where the work of a task closed as carried on stands, in the record's words (INF-1825). */
export function carriedOnNote({
  key,
  state,
}: NonNullable<ReturnType<TaskService["graph"]["carriedOn"]>>): ClosingNote {
  const line = saidLine(
    state === "done"
      ? said("recordClosedCarriedDone", { key })
      : state === "dropped"
        ? said("recordClosedCarriedDropped", { key })
        : said("feedCarriedOnBy", { key }),
  );
  return { note: line.text, noteSaid: line.said };
}
