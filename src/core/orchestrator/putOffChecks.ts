import type { PutOffUntil } from "@shared/putOff";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import type { PutOffs } from "./putOffs";

/** What a put-off's moment is checked against: the clock, the task record and Automation. */
export type PutOffCheckHost = {
  now(): number;
  resolveTask(keyOrId: string): TaskRecord | undefined;
  /** Throws, saying why, when nothing connected tells the event (`PutOffs.check`). */
  checkEvent(until: PutOffUntil): void;
};

/** The card stack's clock and task record beside its put-offs, as both paths check a moment against them. */
export function putOffCheckHostOf(
  host: { now(): number; tasks: Pick<TaskService, "resolve"> },
  putOffs: Pick<PutOffs, "check">,
): PutOffCheckHost {
  return {
    now: () => host.now(),
    resolveTask: (keyOrId) => host.tasks.resolve(keyOrId),
    checkEvent: (until) => putOffs.check(until),
  };
}

/**
 * Whether a put-off's moment can come true (docs/card-authoring.md "Not
 * until"): a time still to come, an open task other than the card's own, or
 * an event something connected tells. The one check a Not until choice
 * emit_card offers and a put-off by the captain's reply both pass, so
 * neither waits on a moment that cannot come. A close of the card's own
 * task is refused (#1000): a put-off is let go when its own task closes, so
 * the card would never come back. `subject` names what carries the moment
 * in the refusal, which says what passes; a close keeps the task's id.
 */
export function checkPutOffUntil(
  until: PutOffUntil,
  host: PutOffCheckHost,
  subject: string,
  ownTask?: string,
): { until: PutOffUntil } | { refusal: string } {
  switch (until.kind) {
    case "date":
      if (!Number.isFinite(until.at))
        return {
          // i18n-exempt: a refusal served only to the author's model
          refusal: `${subject} at is not a time. Give an ISO time with its offset, such as 2026-11-20T09:00:00-08:00.`,
        };
      if (until.at <= host.now())
        return {
          // i18n-exempt: a refusal served only to the author's model
          refusal: `${subject} at has already passed. Name a time still to come.`,
        };
      return { until };
    case "close": {
      const awaited = until.task ? host.resolveTask(until.task) : undefined;
      if (!awaited)
        return {
          // i18n-exempt: a refusal served only to the author's model
          refusal: `${subject} task "${until.task}" names no task. Give the key of the task it waits for.`,
        };
      if (TaskService.isClosed(awaited))
        return {
          // i18n-exempt: a refusal served only to the author's model
          refusal: `${awaited.key} has already closed, so there is nothing to wait for. Ask the question now, or name another task.`,
        };
      if (ownTask !== undefined && awaited.id === ownTask)
        return {
          // i18n-exempt: a refusal served only to the author's model
          refusal: `${subject} task ${awaited.key} is this card's own task, and a put-off is let go when its own task closes, so the card would never come back. Name another task, a time or the captain's word.`,
        };
      return { until: { kind: "close", task: awaited.id } };
    }
    case "event":
      try {
        host.checkEvent(until);
      } catch (error) {
        return {
          // i18n-exempt: a refusal served only to the author's model
          refusal: `${subject} event cannot be waited for. ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      return { until };
    case "word":
      return { until };
  }
}
