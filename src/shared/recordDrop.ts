import type { DropTaskReview } from "./cards";
import * as m from "./i18n/messages.generated.ts";
import { englishOf, type Said, said } from "./i18n/said.ts";
import type { RecordBarEnd } from "./recordBar";
import type { DropEffects } from "./tasks";

/**
 * The captain's Drop task (FI3-243, from the accepted plan FI3-242; in every
 * open state since FI3-565 piece 4). Both are the one drop (INF-3169's piece
 * 4, `TaskDrop`): on never-started work the record is dropped/cancelled and
 * its open parts stay planned, never cascaded; on started work its crewmate
 * stops and a copy of its unfinished work is kept. The
 * top-right minus only hides the record, so its name is not the action that
 * ends the task.
 */

export const DROP_WORDS = {
  get task() {
    return m.recordDropTask();
  },
  get stale() {
    return m.recordDropReviewStale();
  },
};
export const DROP_TASK_LABEL = englishOf(said("recordDropTask"));
export const DROP_CANCEL_LABEL = m.recordDropCancel();
export const HIDE_RECORD_LABEL = "Hide";

/** Preset reason. Not a field the captain fills in. */
export const NO_LONGER_WANTED = "No longer wanted";

/** The record's Activity line for such a close, a fact each reader words in its own language. */
export const DROPPED_BEFORE_START_SAID: Said = said("recordClosedBeforeStart");
export const DROPPED_BEFORE_START_ACTIVITY = englishOf(DROPPED_BEFORE_START_SAID);

/** Typed fact on the close event. Activity reads this, never the sentence. */
export const DROP_BEFORE_START = "beforeStart";

export const DROP_REVIEW_STALE = englishOf(said("recordDropReviewStale"));

/** Drop task's one question, saying whether unfinished work is kept (the captain's `end_verb`). */
export function dropConfirmLead(key: string, started = false): string {
  return started
    ? `Drop ${key}? It ends the task and keeps a copy of its unfinished work.`
    : `Drop ${key}? It won't start, and there is no unfinished work to keep. Its record stays.`;
}

/** The cards a drop takes down before the captain answered them, one sentence each. */
export function dropOpenCardsLine(
  questions: readonly { title: string }[] | null | undefined,
): string | null {
  if (!questions?.length) return null;
  return questions.map(({ title }) => m.recordDropOpenCard({ title })).join(" ");
}

export function dropWaitingLine(waiting: readonly { key: string }[]): string | null {
  if (waiting.length === 0) return null;
  if (waiting.length === 1) {
    return `${waiting[0]?.key} is still waiting on this work. Dropping this task will not start it.`;
  }
  const keys = waiting.map((task) => task.key).join(", ");
  return `${waiting.length} tasks are still waiting on this work (${keys}). Dropping this task will not start them.`;
}

export function dropUnderwayLine(underway: readonly { key: string }[]): string | null {
  if (underway.length === 0) return null;
  const keys = underway.map((task) => task.key).join(", ");
  return underway.length === 1
    ? `${keys} is already working and will not be stopped.`
    : `${underway.length} tasks are already working (${keys}) and will not be stopped.`;
}

/**
 * What a drop does to the task's open parts (INF-3169's one drop): they stay
 * planned, and one that started keeps working.
 */
export function dropPartsLine(
  parts: readonly { key: string; title: string; started?: boolean }[],
): string | null {
  if (parts.length === 0) return null;
  const started = parts.filter((part) => part.started).map((part) => part.key);
  const planned = parts.filter((part) => !part.started).map((part) => part.key);
  const lines: string[] = [];
  if (planned.length === 1) lines.push(`Its part ${planned[0]} stays planned.`);
  else if (planned.length > 1)
    lines.push(`Its ${planned.length} parts (${planned.join(", ")}) stay planned.`);
  if (started.length === 1) lines.push(`Its part ${started[0]} has started and keeps working.`);
  else if (started.length > 1)
    lines.push(`Its ${started.length} parts that started (${started.join(", ")}) keep working.`);
  return lines.join(" ");
}

/**
 * Drop task's first press on the record: never-started work whose record
 * lists no effects is refused, since the question could not name what the
 * drop leaves behind. Worded at the call, so the window says it in its own
 * language and the phone's generated record in the source language.
 */
export function dropRefusalOf(
  end: RecordBarEnd,
  effects: DropEffects | null | undefined,
): string | null {
  return end === "drop-task" && !effects ? m.recordDropReviewStale() : null;
}

/**
 * Drop task's question on the record: its lead, then the cards it takes
 * down unanswered (`TaskDetail.openQuestions`), then, for never-started
 * work, what happens to its parts and to the tasks waiting on it or already
 * working.
 */
export function dropQuestionOf(
  key: string,
  end: RecordBarEnd,
  effects: DropEffects | null | undefined,
  questions?: readonly { title: string }[],
): string {
  const consequences =
    end === "drop-task" && effects
      ? [
          dropPartsLine(effects.parts),
          dropWaitingLine(effects.waiting),
          dropUnderwayLine(effects.underway),
        ]
      : [];
  return [dropConfirmLead(key, end === "stop-task"), dropOpenCardsLine(questions), ...consequences]
    .filter(Boolean)
    .join(" ");
}

export function dropStartedRefusal(taskKey: string): string {
  return `Cannot drop ${taskKey}: it just started.`;
}

export function dropIneligibleRefusal(taskKey: string): string {
  return `Cannot drop ${taskKey}: it is not unstarted work.`;
}

export function dropMissingRefusal(taskKey: string): string {
  return `Cannot drop ${taskKey}: that task is not here.`;
}

/** Keys the captain confirmed, in a stable order. */
export function dropReviewKeys(effects: {
  parts: readonly { key: string }[];
  waiting: readonly { key: string }[];
  underway: readonly { key: string }[];
}): DropTaskReview {
  const keys = (rows: readonly { key: string }[]) => rows.map((row) => row.key).sort();
  return {
    parts: keys(effects.parts),
    waiting: keys(effects.waiting),
    underway: keys(effects.underway),
  };
}

export function sameDropReview(left: DropTaskReview, right: DropTaskReview): boolean {
  const same = (a: readonly string[], b: readonly string[]) => {
    if (a.length !== b.length) return false;
    const rightKeys = [...b].sort();
    return [...a].sort().every((key, index) => key === rightKeys[index]);
  };
  return (
    same(left.parts, right.parts) &&
    same(left.waiting, right.waiting) &&
    same(left.underway, right.underway)
  );
}
