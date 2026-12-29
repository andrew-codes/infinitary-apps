import { z } from "zod";
import { type CardCornerWords, type NoteDone, noteDoneFrom } from "./cardLeave.ts";
import { formatDateTime } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";
import {
  englishOf,
  type Said,
  type SaidPart,
  said,
  saidPart,
  saidSchema,
  wordedLine,
} from "./i18n/said.ts";
import type { PutOffUntil } from "./putOff.ts";

/**
 * A card its author ended while the captain had it in front of them
 * (INF-3071), or a question the app took down there because its task closed
 * unanswered (INF-18590, `host`): the record ends it at once, as any
 * withdrawal, but the stack keeps drawing it, marked ended, until the captain
 * closes it. Snapshot and saved-row facts, never an author's: `CardService`
 * is the one writer.
 */
export const cardEndedSchema = z.object({
  by: z.enum(["crewmate", "firstmate", "host"]),
  /** The author's reason, written for the captain; absent when it gave none. */
  reason: z.string().optional(),
  at: z.number(),
  /** The thread's app line, whole, in English for a view that words nothing itself. */
  line: z.string(),
  /**
   * The fact `line` was worded from, so each view words it in its own
   * language (`endedLineWords`); absent on a card ended before it was saved.
   */
  said: saidSchema.optional(),
  /**
   * The card stands in for its task's closing note, so it notifies once as
   * that note would (`CardNotifier`).
   */
  note: z.literal(true).optional(),
  /**
   * The captain read that news, on any view. Saved on the row only: the stack
   * the views draw says it as `Card.currentUpdateSeen`.
   */
  read: z.literal(true).optional(),
  /**
   * That note would have answered the captain's message, so the card's Close
   * answers it. Saved on the row only: the stack the views draw leaves it out.
   */
  answers: z.literal(true).optional(),
});
export type CardEnded = z.infer<typeof cardEndedSchema>;

const CLOSE = said("cardEndedClose");
const CLOSE_REST = said("cardEndedCloseRest");
/** Close's English, the ended card's one button, as an English view reads it. */
export const ENDED_CLOSE_LABEL = englishOf(CLOSE);

/** A reason as the line fills it: trimmed, with no full stop of its own before the line's. */
const reasonFill = (reason: string) => reason.trim().replace(/[.\s]+$/, "");

function savedLine(fact: Said): Pick<CardEnded, "line" | "said"> {
  return { line: englishOf(fact), said: fact };
}

/**
 * The thread's app line: who ended the card, the reason it gave, and that
 * nothing on it waits on the captain, saved as its fact beside its English.
 */
export function endedLineOf(
  by: Exclude<CardEnded["by"], "host">,
  reason?: string,
): Pick<CardEnded, "line" | "said"> {
  const why = reason === undefined ? "" : reasonFill(reason);
  if (by === "firstmate")
    return savedLine(
      why ? said("cardEndedLineFirstmateReason", { reason: why }) : said("cardEndedLineFirstmate"),
    );
  return savedLine(
    why ? said("cardEndedLineCrewmateReason", { reason: why }) : said("cardEndedLineCrewmate"),
  );
}

/** How a task closed, as the line on its unanswered question says it. */
export type TaskEnding =
  | { kind: "failed" | "dropped" | "finished" | "merged" | "released" | "closed" }
  | { kind: "carried-on"; other: string };

function taskEndedPart(task: string, ending: TaskEnding): SaidPart {
  switch (ending.kind) {
    case "failed":
      return saidPart("cardEndedTaskFailed", { task });
    case "dropped":
      return saidPart("cardEndedTaskDropped", { task });
    case "finished":
      return saidPart("cardEndedTaskFinished", { task });
    case "merged":
      return saidPart("cardEndedTaskMerged", { task });
    case "released":
      return saidPart("cardEndedTaskReleased", { task });
    case "carried-on":
      return saidPart("cardEndedTaskCarriedOn", { task, other: ending.other });
    case "closed":
      return saidPart("cardEndedTaskClosed", { task });
  }
}

/**
 * The thread's app line on a question its task's close took down: which task
 * ended and how, that nothing on the card was done, and the first mate's
 * closing sentence when it gave one, saved as its fact beside its English.
 */
export function taskEndedLineOf(
  task: string,
  ending: TaskEnding,
  sentence?: string,
): Pick<CardEnded, "line" | "said"> {
  const line = taskEndedPart(task, ending);
  const words = sentence?.trim();
  return savedLine(words ? said("cardEndedTaskSentence", { line, sentence: words }) : line);
}

/** The ended line in the process's language; a card ended before its fact was saved reads its line as saved. */
export function endedLineWords(ended: Pick<CardEnded, "line" | "said">): string {
  return wordedLine({ text: ended.line, said: ended.said });
}

/**
 * The action a card the captain's reply settled is recorded under (#454,
 * the captain's pick on INF-11646: "Marked settled by your reply, your
 * words kept as its answer"): its author marked its thread answer as
 * settling the card, and the card ended as a sign-off ends one. Shared, so
 * the card store and the question refusal read the same id.
 */
export const SETTLED_BY_REPLY_ACTION_ID = "settled-by-reply";

/**
 * The thread's app line on a card the captain's reply settled: their reply
 * decided it, the reason its author gave, and that nothing on it waits on
 * them, saved as its fact beside its English as every ended line is.
 */
export function settledLineOf(reason: string): Pick<CardEnded, "line" | "said"> {
  return savedLine(said("cardEndedSettledLine", { reason: reasonFill(reason) }));
}

/**
 * The action a card its author put off on the captain's thread words is
 * recorded under (INF-13176 part put-off-by-reply): its author named the
 * captain's message asking to see the card later, and the card left the
 * stack until its moment as a Not until click leaves it. Shared, so the
 * past card and the phones' past-ending words read the same id.
 */
export const PUT_OFF_BY_REPLY_ACTION_ID = "put-off-by-reply";

/** A time within this long words as a time of day alone; a later one names its day too. */
const SAME_DAY_MS = 20 * 60 * 60 * 1000;

/**
 * The thread's app line on a card put off by the captain's reply: what
 * brings it back, saved as its fact beside its English. A time within the
 * day is a time of day each view words itself; a later one is worded with
 * its day once, in the language of the process that ends the card.
 */
export function putOffLineOf(
  until: PutOffUntil,
  now: number,
  taskName?: string,
): Pick<CardEnded, "line" | "said"> {
  switch (until.kind) {
    case "date":
      return savedLine(
        said("cardEndedPutOffTimeLine", {
          time:
            until.at - now < SAME_DAY_MS
              ? { time: until.at }
              : formatDateTime(until.at, {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                }),
        }),
      );
    case "close":
      return savedLine(said("cardEndedPutOffCloseLine", { task: taskName ?? until.task }));
    case "event":
      return savedLine(said("cardEndedPutOffEventLine", { source: until.integration }));
    case "word":
      return savedLine(said("cardEndedPutOffWordLine"));
  }
}

/**
 * The ended card's one button, sent as a note's (`Card.noteDone`) so every
 * view, a phone from before ended cards included, draws Close where the
 * choices were and presses it through the note's own request. It is worded
 * in the core's language beside its facts, so a view that speaks another
 * words it in its own (`wordedNoteDone`).
 */
export function endedCloseOf(): NoteDone {
  return noteDoneFrom({ label: CLOSE, restWords: CLOSE_REST }, false);
}

/** The corner minus closes an ended card too: nothing on it can wait. */
export function endedCornerOf(): CardCornerWords {
  return {
    icon: "minus",
    label: m.cardEndedClose(),
    restWords: m.cardEndedCloseRest(),
    operation: "read",
  };
}
