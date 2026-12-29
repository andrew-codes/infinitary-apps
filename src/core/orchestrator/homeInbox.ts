import { CORRECTION_CASES, CORRECTION_QUESTIONS } from "../decisions/correctionConsumer";
import type { RunNote } from "../runNote";
import type { StandIns } from "../standIns";
import type { AppDatabase } from "../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import type { TaskService } from "../tasks/taskService";

/** The home's durable inbox (design A), with the recipients that are no task reserved. */
export function openHomeInbox({
  db,
  now,
  standIns,
}: {
  db: AppDatabase;
  now: () => number;
  standIns: Pick<StandIns, "inboxGraceMs">;
}): InboxStore {
  // Dev/e2e may shorten the grace between delivery attempts, so a journey
  // that quits mid-turn sees its redelivery without waiting it out; a
  // packaged build always uses the design's.
  const inbox = new InboxStore(db, {
    now,
    ...(standIns.inboxGraceMs !== undefined ? { graceMs: standIns.inboxGraceMs } : {}),
  });
  // Declare non-task owners before any boot sweep can interpret their rows as orphan task guidance.
  inbox.reserveServiceRecipient(CORRECTION_QUESTIONS);
  inbox.reserveServiceRecipient(CORRECTION_CASES);
  return inbox;
}

/**
 * Rows a dead process left in-flight go back to pending before anything can
 * drain - the boot half of ack-after-handling (at-least-once; a rare
 * duplicate over a silent loss).
 */
export function recoverHomeInbox(
  inbox: Pick<InboxStore, "resetInFlight" | "retireTypedWakes">,
  tasks: Pick<TaskService, "listActive">,
  runNote: Pick<RunNote, "endedUnexpectedly">,
): void {
  // A lane whose turn runs on a computer that runs work stays in flight:
  // that turn went on without this process (docs/helper.md).
  inbox.resetInFlight(
    tasks
      .listActive()
      .filter((record) => record.deviceId)
      .map((record) => record.id),
    { unexpected: runNote.endedUnexpectedly },
  );
  // Retire only the obsolete typed composition request, not prose or other work.
  inbox.retireTypedWakes(FIRSTMATE_RECIPIENT, ["welcome"]);
}
