import type { TaskRecord } from "../storage/taskRecords";
import type { UsageStore } from "../storage/usageStore";
import { savedStartNotice } from "../tasks/roomRetry";
import { TaskService } from "../tasks/taskService";
import { latestCaptainAnswer } from "./captainAnswers";

/**
 * The standstill clock (docs/automation.md, "The standstill clock"): when a task last took a
 * real step, and when standing still since then is worth a look. The captain's ask was one
 * general way to see work that is not progressing instead of one rule per cause, so nothing
 * here reads why a task stands still.
 */

/** Standing this long after its last real step, a task is due its first look. */
export const FIRST_LOOK_MS = 2 * 60 * 60_000;

/**
 * A turn at work this long left something new. On 4,232 real reports, 87% of turns ran under a
 * minute (a check-back, or a nudge answered with the same words) and 3% between one and five
 * minutes, so the line falls where few turns lie. How long a turn ran is no exact sign of what
 * it left: a long turn that found nothing still counts.
 */
export const WORKING_TURN_MS = 5 * 60_000;

/** The newest moment at or before `now` a task standing since `step` was due a look: after 2 hours, then each time that doubles. */
export function newestLook(step: number, now: number): number | undefined {
  if (now - step < FIRST_LOOK_MS) return undefined;
  let standing = FIRST_LOOK_MS;
  while (now - step >= standing * 2) standing *= 2;
  return step + standing;
}

/** When work standing since `step` is next due a look: at 2 hours, then at each doubling. */
export function nextLook(step: number, now: number): number {
  const last = newestLook(step, now);
  return step + (last === undefined ? FIRST_LOOK_MS : (last - step) * 2);
}

export type RealStep = { what: StepName; at: number };
type StepName =
  | "filed"
  | "started"
  | "start failed"
  | "change opened"
  | "checks started"
  | "checks finished"
  | "review"
  | "merged"
  | "card answered"
  | "taken into a batch"
  | "blocking task closed"
  | "part closed"
  | "working turn";

// i18n-exempt: served to the first mate in English
const KIND_STEPS: Readonly<Record<string, StepName>> = {
  dispatched: "started",
  pr_opened: "change opened",
  review: "review",
  landed: "merged",
  merged: "merged",
};

export type StepHost = {
  tasks: TaskService;
  usage: Pick<UsageStore, "firstReadingAt">;
};

/**
 * The task's last real step. A hold, a link, a label, a message, a progress line and a turn
 * that left nothing new are none, so none of them stops the clock.
 */
export function lastRealStep({ tasks, usage }: StepHost, record: TaskRecord): RealStep {
  let step: RealStep = { what: "filed", at: record.createdAt };
  const take = (what: StepName, at: number | null | undefined) => {
    if (at != null && at > step.at) step = { what, at };
  };
  const steps = tasks.turns.latestSteps(record.id);
  for (const [kind, at] of steps) take(KIND_STEPS[kind]!, at);
  // i18n-exempt: served to the first mate in English
  const facts: [StepName, number | null | undefined][] = [
    // A start tried again and again without beginning work is one step, its first try: the
    // newest try would set the clock back each minute a start is retried.
    ["started", tasks.starts.firstTryAt(record.id, steps.get("dispatched"))],
    ["start failed", savedStartNotice(record.startNotice)?.at],
    ["checks started", record.delivery?.ciStartedAt],
    ["checks finished", record.delivery?.ciFinishedAt],
    ["card answered", latestCaptainAnswer(tasks, record.id)?.at],
    ["blocking task closed", tasks.graph.latestBlockerClose(record.id)],
    ...tasks.graph
      .children(record.id)
      .filter((part) => TaskService.isClosed(part) && !TaskService.isDeliveryChild(part))
      .map((part): [StepName, number | null] => ["part closed", part.closedAt]),
    // A review has no row of its own, so its steps are its builder's.
    ...tasks.graph
      .openChildren(record.id)
      .filter(TaskService.isDeliveryChild)
      .map((review): [StepName, number] => ["review", lastRealStep({ tasks, usage }, review).at]),
  ];
  for (const [what, at] of facts) take(what, at);
  const ends = tasks.turns.turnEndsSince(record.id, step.at);
  for (const [index, end] of ends.entries()) {
    if (end.at <= step.at) break;
    if (!end.report) continue;
    // Neither record alone holds every turn's start: a turn picked up again after a restart says it
    // began then, and a client may record its requests only as the turn ends. With neither, how
    // long the turn worked is unknown, not a step.
    const began = Math.min(
      tasks.turns.reportBeganAt(end.id) ?? Infinity,
      usage.firstReadingAt(record.id, ends[index + 1]?.at ?? record.createdAt, end.at) ?? Infinity,
    );
    // i18n-exempt: served to the first mate in English
    if (end.at - began >= WORKING_TURN_MS) take("working turn", end.at);
  }
  return step;
}
