import type { InsertTaskEvent, TaskEvent } from "../storage/taskEventStore";
import type { TaskClosedReason, TaskRecord } from "../storage/taskRecords";
import type { TaskChange } from "./taskWriter";

/** The task event each close reason writes (`TaskService.close`). */
export const CLOSE_EVENT_KIND: Record<TaskClosedReason, InsertTaskEvent["kind"]> = {
  landed: "landed",
  merged: "merged",
  released: "status",
  answered: "status",
  settled: "status",
  finished: "status",
  cancelled: "status",
  discarded: "status",
  failed: "failed",
  superseded: "status",
};

/** The kinds of line a close writes. Of these only `failed` may fold, and never a close: `KEPT_KEYS` keeps its `status`. */
const CLOSE_KINDS: ReadonlySet<string> = new Set(Object.values(CLOSE_EVENT_KIND));

/** A line `TaskService.close` wrote; its data names the status and reason it closed with. */
export function isCloseLine(event: Pick<TaskEvent, "kind" | "data">): boolean {
  const { status, reason } = event.data ?? {};
  return (
    CLOSE_KINDS.has(event.kind) && (status === "done" || status === "dropped") && Boolean(reason)
  );
}

/** The line that closed a task as its record stands, its newest one with that status and reason. */
export function closeLineOf(
  events: readonly TaskEvent[],
  record: Pick<TaskRecord, "status" | "closedReason">,
): TaskEvent | undefined {
  return events.findLast(
    (event) =>
      isCloseLine(event) &&
      event.data?.status === record.status &&
      event.data?.reason === record.closedReason,
  );
}

/**
 * The tasks one committed change closed, read from the close events
 * `close` writes (each names its status and reason), so a listener on
 * `onChange` hears a close without reading the rows again.
 */
export function closedIn(change: Pick<TaskChange, "events">): string[] {
  return change.events.flatMap((event) => {
    const data = event.data;
    const reason = data?.reason;
    const closing =
      typeof reason === "string" &&
      Object.hasOwn(CLOSE_EVENT_KIND, reason) &&
      CLOSE_EVENT_KIND[reason as TaskClosedReason] === event.kind &&
      typeof data?.status === "string" &&
      data.status !== "open" &&
      data.status !== "active";
    return closing ? [event.taskId] : [];
  });
}
