import * as m from "./i18n/messages.generated";
import { type SaidLine, said, saidLine } from "./i18n/said";
import type { RecordBarInput } from "./recordBar";
import { taskStatusOf } from "./taskPresentation";

/**
 * The task record's Close as done (INF-3169's plan, piece 3; the design
 * skill's TaskRecord; docs/task-record.md, "One close as done"): the
 * captain's own word, from the record, that started work is done. It asks
 * once, inline, and the host closes the task as done through the one close
 * as done, which meets only the real limits.
 */
export function closeDoneLabel(): string {
  return m.recordCloseDone();
}

/**
 * Whether a record offers Close as done: started work whose start was
 * accepted, with no saved answer waiting for its own Done.
 */
export function recordOffersCloseDone(task: RecordBarInput): boolean {
  if (task.kind !== "work" || task.status !== "active" || task.answerNoteId) return false;
  return taskStatusOf(task).mark !== "starting";
}

export function closeDoneConfirm(key: string): string {
  return m.recordCloseDoneConfirm({ key });
}

/**
 * The host's refusals, each a fact beside its English, so the window that
 * asked words it in its own language: a view may speak another than the
 * first mate's computer.
 */
export function closeDoneNotStartedRefusal(key: string): SaidLine {
  return saidLine(said("recordCloseDoneNotStarted", { key }));
}

export function closeDoneClosedRefusal(key: string): SaidLine {
  return saidLine(said("recordCloseDoneClosed", { key }));
}

export function closeDoneMissingRefusal(key: string): SaidLine {
  return saidLine(said("recordCloseDoneMissing", { key }));
}

/** Another close of the same task is still running. */
export function closeDoneUnderwayRefusal(key: string, title: string): SaidLine {
  return saidLine(said("recordCloseDoneUnderway", { key, title }));
}
