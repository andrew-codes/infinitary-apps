import type { Card } from "@shared/cards";
import { type TaskEnding, taskEndedLineOf } from "@shared/endedCard";
import { DROP_BEFORE_START } from "@shared/recordDrop";
import { mergingClose } from "../storage/changeProjection";
import type { TaskRecord } from "../storage/taskRecords";
import { CLOSE_EVENT_KIND } from "../tasks/taskCloses";
import type { TaskService } from "../tasks/taskService";
import type { EndedCards } from "./endedCards";
import { questionsLostBy } from "./lostQuestions";
import { reviewedTaskOf } from "./reviewCard";

type Tasks = Pick<TaskService, "get" | "eventsOfKinds">;

/** How a closed record ended, as its unanswered question's line says it. */
function endingOf(record: TaskRecord, data: Record<string, unknown>): TaskEnding {
  const reason = record.closedReason;
  // A release counts as a merging close too, and says more than one.
  if (reason !== "released" && mergingClose(reason)) return { kind: "merged" };
  switch (reason) {
    case "failed":
    case "released":
      return { kind: reason };
    case "cancelled":
    case "discarded":
      return { kind: "dropped" };
    case "finished":
    case "answered":
      return { kind: "finished" };
    default: {
      // Superseded work names what took it over: the task that carries it on,
      // or the attempt that replaced it. A part that only left with its parent
      // names none, so its line says no more than that it closed.
      const other = data.carriedBy ?? data.escalated_to;
      return typeof other === "string" && other
        ? { kind: "carried-on", other }
        : { kind: "closed" };
    }
  }
}

/**
 * The questions a task's close leaves in front of the captain, marked ended,
 * with the line each carries (docs/card-authoring.md, "A question its task's
 * close took down"): the ones the close took down unanswered
 * (`questionsLostBy`) but the app's own. Undefined when there are none, for a
 * task not closed, and for the captain's own Drop task, whose confirm line
 * named each card first. `via` marks that press on started work; a captain's
 * cancel without one, such as removing the computer the work ran on, named no
 * card.
 */
export function questionsEndedWith(
  tasks: Tasks,
  taskId: string,
  stage: () => readonly Card[],
):
  | {
      /** Keeps `card` marked ended when it is one of them and the captain had seen it. Saved in the caller's write. */
      keep(ended: Pick<EndedCards, "endWithTask">, card: Card, at: number): Card | undefined;
    }
  | undefined {
  const record = tasks.get(taskId);
  if (!record?.closedReason) return undefined;
  const lost = new Set(questionsLostBy(tasks, taskId).map((question) => question.cardId));
  if (lost.size === 0) return undefined;
  const close = tasks
    .eventsOfKinds(taskId, [CLOSE_EVENT_KIND[record.closedReason]])
    .findLast(({ data }) => data?.status === record.status && data?.reason === record.closedReason);
  const data = close?.data ?? {};
  if (
    close?.actor === "captain" &&
    record.closedReason === "cancelled" &&
    (typeof data.via === "string" || data[DROP_BEFORE_START] === true)
  )
    return undefined;
  const sentence = typeof data.closingSentence === "string" ? data.closingSentence : undefined;
  // Read whole before any card leaves: each question is kept as the stage last showed it.
  const last = new Map(stage().map((card) => [card.id, card]));
  const line = taskEndedLineOf(record.key || record.id, endingOf(record, data), sentence);
  return {
    keep: (ended, card, at) =>
      card.author !== "host" && lost.has(card.id)
        ? ended.endWithTask(last.get(card.id), at, line)
        : undefined,
  };
}

/**
 * Whether a question the task's last close left marked ended stands in for
 * its closing note, so one ending never leaves two cards. The newest such card
 * takes the note's place: it notifies as the note would, and answers the
 * captain's message when the note would have (`answering`).
 */
export function standsForClose(
  ended: Pick<EndedCards, "values" | "standIn">,
  tasks: Pick<TaskService, "get">,
  taskId: string,
  answering: boolean,
): boolean {
  const closedAt = tasks.get(taskId)?.closedAt;
  if (closedAt == null) return false;
  const newest = [...ended.values()]
    .filter(
      (card) =>
        card.ended?.by === "host" &&
        card.ended.at >= closedAt &&
        (card.taskId === taskId || reviewedTaskOf(card, tasks) === taskId),
    )
    .toSorted((a, b) => b.createdAt - a.createdAt)[0];
  if (newest) ended.standIn(newest.id, answering);
  return newest !== undefined;
}
