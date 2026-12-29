import type { HeldRecords } from "../storage/projectedRecords";
import type { TaskDelivery, TaskRecord } from "../storage/taskRecords";
import { reportHeadline } from "./recordActivity";

/**
 * The closed rows the board's row cache keeps (`boardCache.ts`), without the
 * saved words no board read draws: the brief, the spawn intent, the final
 * report and the delivery's change stories, live validation, check repair
 * record and closing policies. On a record shaped like a long-used home
 * (`tests/e2e/captainSizedRecord.ts`) the week's closed rows held about
 * 40 MB of the background's heap at rest, most of it those words.
 *
 * A live row stays whole: the kept copy holds every live record already
 * (`keptTaskRecords.ts`), so a lean copy would save nothing there, and the
 * readers of a live row's waits and posture read its check repair record.
 *
 * Each word left out is still a field of the record, read from the saved
 * record when something asks for it, so no reader ever sees it blank; the
 * board's own reads never ask (`boardRecords.property.test.ts`).
 */

/** The record fields a lean row reads from the saved record. */
const RECORD_FIELDS = ["prompt", "intent", "outcome"] as const;

/** The delivery fields a lean row reads from the saved record; `deliveryViewOf` leaves out the same. */
export const DELIVERY_WORDS = [
  "presentation",
  "presentations",
  "liveValidation",
  "ciRepair",
  "closedPolicies",
] as const;

/**
 * Each lean row's outcome headline, worked out from the whole record when it
 * was made lean; its keys are the lean rows.
 */
const headlines = new WeakMap<object, string | null>();

/** Whether this is a lean row, which a read projection must never serve as the record. */
export function isLean(record: TaskRecord): boolean {
  return headlines.has(record);
}

/** The board's rows as a read projection may hold them: the whole ones (`isLean`). */
export function wholeRows(rows: HeldRecords): HeldRecords {
  return {
    get: (id) => {
      const row = rows.get(id);
      return row && !isLean(row) ? row : undefined;
    },
  };
}

/**
 * The row as the board keeps it: a closed row lean, any other row as it is.
 * `read` answers the saved record by id; it is asked only when a reader
 * reads a word the lean row left out.
 */
export function boardRecordOf(
  record: TaskRecord,
  read: (id: string) => TaskRecord | undefined,
): TaskRecord {
  // TaskService.isClosed, read here as its status words: TaskService reads
  // this module, which must not read it back.
  if (record.status === "open" || record.status === "active") return record;
  const { id } = record;
  // Read through the id alone, never the whole record: a closure over it
  // would keep every word this row leaves out.
  const whole = (): TaskRecord | undefined => {
    const saved = read(id);
    return saved && !headlines.has(saved) ? saved : undefined;
  };
  const lean = { ...record } as Record<string, unknown>;
  for (const field of RECORD_FIELDS) {
    delete lean[field];
    Object.defineProperty(lean, field, {
      enumerable: true,
      get: () => whole()?.[field] ?? (field === "prompt" ? "" : null),
    });
  }
  if (record.delivery) lean.delivery = leanDelivery(record.delivery, () => whole()?.delivery);
  headlines.set(lean, outcomeHeadline(record));
  return Object.freeze(lean) as TaskRecord;
}

function leanDelivery(
  delivery: TaskDelivery,
  whole: () => TaskDelivery | null | undefined,
): TaskDelivery {
  const lean = { ...delivery } as Record<string, unknown>;
  for (const field of DELIVERY_WORDS) {
    if (!(field in delivery)) continue;
    delete lean[field];
    Object.defineProperty(lean, field, { enumerable: true, get: () => whole()?.[field] });
  }
  return Object.freeze(lean) as TaskDelivery;
}

/**
 * The headline a row's view shows for its final report: the stored summary,
 * or the report's own summary when the stored one predates reports without
 * an Intent section (the popup audit, A2). A lean row answers the one its
 * whole record gave.
 */
export function outcomeHeadline(record: TaskRecord): string | null {
  if (headlines.has(record)) return headlines.get(record) ?? null;
  return record.outcome
    ? reportHeadline(record.outcome, record.outcomeSummary)
    : record.outcomeSummary;
}
