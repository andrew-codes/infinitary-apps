import type { Card } from "@shared/cards";
import type { TaskRecord } from "../storage/taskRecords";
import type { PlanCritiqueRun } from "../storage/taskRecordTypes";
import { TaskService } from "../tasks/taskService";
import { JOB_BOUND_MS } from "./jobBound";
import { reviewedTaskOf } from "./reviewCard";

/** The task record as the holds read it. */
type Records = { get(id: string): TaskRecord | undefined };
type HeldCard = Pick<Card, "id" | "taskId" | "author" | "reviewTaskId">;

/**
 * Whether a plan card the captain's Critique press sent away still waits
 * for its critique (docs/delivery-rigor.md, "Critiquing a plan"): while the
 * critique runs, and once its verdict is in until the planner's close-out
 * after it, which is the turn that answers the findings. A critique that
 * did not run, a planner that closed, a card the record no longer names and
 * the background-job bound from the press each end it, so nothing keeps a
 * plan away for good. Read from the record alone, so after a restart a
 * running critique still holds the card; the restart ends every turn, so
 * it is the close-out a finished one waits for.
 */
export function critiqueHolds(
  record: TaskRecord | undefined,
  card: Pick<Card, "id" | "taskId">,
  closeOut: boolean,
  now: number,
): boolean {
  if (!record || TaskService.isClosed(record) || card.taskId !== record.id) return false;
  const critique = record.delivery?.planCritique;
  const run = critique?.run;
  if (run?.cardId !== card.id || critique?.shown?.cardId !== card.id) return false;
  return runHolds(run, closeOut, now);
}

/**
 * Whether a Review finding card the captain's Advise press sent away still
 * waits for its advice (docs/delivery-rigor.md, "Advising on review
 * findings"), read as a critique's hold is, with the reviewer in the
 * planner's place. The card outlives its review's passing close, and a
 * closed reviewer ends no turn, so once the advice is in nothing holds it.
 */
function adviceHolds(
  builder: TaskRecord | undefined,
  reviewer: TaskRecord | undefined,
  card: Pick<Card, "id">,
  closeOut: boolean,
  now: number,
): boolean {
  if (!builder || TaskService.isClosed(builder)) return false;
  const run = builder.delivery?.reviewAdvice?.find((entry) => entry.cardId === card.id)?.run;
  const answered = closeOut || !reviewer || TaskService.isClosed(reviewer);
  return run !== undefined && runHolds(run, answered, now);
}

/** One run's hold on its card from the press: while it runs, then until its author answered it. */
function runHolds(
  run: Pick<PlanCritiqueRun, "state" | "awayAt">,
  answered: boolean,
  now: number,
): boolean {
  if (run.awayAt === undefined || now - run.awayAt >= JOB_BOUND_MS) return false;
  if (run.state === "running") return true;
  return run.state === "done" && !answered;
}

/** Whether a card waits off the stack for the critique or the advice its captain asked for. */
export function secondReadHolds(
  tasks: Records,
  card: HeldCard,
  closeOut: boolean,
  now: number,
): boolean {
  const builder = reviewedTaskOf(card, tasks);
  if (builder)
    return adviceHolds(
      tasks.get(builder),
      card.taskId ? tasks.get(card.taskId) : undefined,
      card,
      closeOut,
      now,
    );
  return critiqueHolds(card.taskId ? tasks.get(card.taskId) : undefined, card, closeOut, now);
}

/**
 * The card that waits off the stack for its critique or advice and is this
 * task's to answer for: a planner's plan card, or a Review finding card, for
 * the builder it asks about and the reviewer that wrote it alike.
 */
export function awayCardOf(
  tasks: Records,
  record: TaskRecord | undefined,
  now: number,
): string | undefined {
  if (!record) return undefined;
  const run = record.delivery?.planCritique?.run;
  if (run && critiqueHolds(record, { id: run.cardId, taskId: record.id }, false, now))
    return run.cardId;
  const builder = record.shape?.kind === "review" ? parentOf(tasks, record) : record;
  const entries = builder?.delivery?.reviewAdvice;
  if (!builder || !entries?.length) return undefined;
  return entries.find((entry) => {
    const reviewer = entry.run?.reviewerId ? tasks.get(entry.run.reviewerId) : undefined;
    if (builder !== record && reviewer?.id !== record.id) return false;
    return adviceHolds(builder, reviewer, { id: entry.cardId }, false, now);
  })?.cardId;
}

function parentOf(tasks: Records, record: TaskRecord): TaskRecord | undefined {
  return record.parentId ? tasks.get(record.parentId) : undefined;
}
