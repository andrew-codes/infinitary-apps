import type { TaskRecord } from "../storage/taskRecords";

/** The two levels a crewmate may give its own filing; urgent and low stay with the captain and the first mate. */
export const FILING_PRIORITIES = ["high", "normal"] as const;
export type FilingPriority = (typeof FILING_PRIORITIES)[number];

const URGENT = 0;
const HIGH = 1;
const NORMAL = 2;

type FilingOrigin = Pick<TaskRecord, "priority" | "shape">;

/** An unsafe data reader's words may be a stranger's, so they never set a priority. */
export function readerFiled(origin: Pick<TaskRecord, "shape">): boolean {
  return origin.shape?.unsafe_data_reader === true;
}

/**
 * The priority a filing is saved at (docs/task-graph.md, "A filing's
 * priority"). A filing its origin cannot finish without holds the origin up,
 * so it ranks high whatever was asked, and urgent when the origin is.
 */
export function filedPriority(
  origin: FilingOrigin,
  filing: { asked?: FilingPriority; blocksOrigin?: boolean },
): number {
  if (readerFiled(origin)) return NORMAL;
  if (filing.blocksOrigin) return origin.priority === URGENT ? URGENT : HIGH;
  return filing.asked === "high" ? HIGH : NORMAL;
}

/**
 * Whether the first mate reads a filing without being asked: the report that
 * filed it wakes them, the next-move check brings back one nobody judged, and
 * its wait says they have not looked yet. A reader sets no priority of its
 * own, so the first mate reads each of its filings.
 */
export function firstmateReadsFiling(priority: number, origin: Pick<TaskRecord, "shape">): boolean {
  return priority <= HIGH || readerFiled(origin);
}
