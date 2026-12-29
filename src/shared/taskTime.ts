import { z } from "zod";

/**
 * Where a task's time went (docs/task-record.md, "Where a task's time
 * went"; the plan for outside request #457, part time-on-record): its whole
 * from created to closed, or to now, split into lanes worked out at each
 * read from records the app already keeps. The read stores nothing and
 * guesses nothing: a moment no record covers reads Nothing recorded. Only a
 * task's close keeps its totals (docs/task-record.md, "A finished task's
 * time, kept").
 */

/** The lanes, in the order the Timeline tab draws them. */
export const TASK_TIME_LANES = [
  "working",
  "checks",
  "review",
  "waiting-on-you",
  "waiting-on-work",
  "waiting-for-start",
  "waiting-in-line",
  "merging",
  "nothing-recorded",
] as const;
export type TaskTimeLane = (typeof TASK_TIME_LANES)[number];

/** The lanes only the split clock has: views from before it refuse a clock that names one. */
type SplitLane = "waiting-on-work" | "waiting-for-start";

/**
 * The lanes of the clock from before its time ahead of a start was split,
 * where all of it reads Waiting in line. A task's detail still carries that
 * clock beside the split one (`TaskDetail.time`, `TaskDetail.splitTime`).
 */
export const UNSPLIT_TIME_LANES = [
  "working",
  "checks",
  "review",
  "waiting-on-you",
  "waiting-in-line",
  "merging",
  "nothing-recorded",
] as const satisfies readonly Exclude<TaskTimeLane, SplitLane>[];
export type UnsplitTimeLane = (typeof UNSPLIT_TIME_LANES)[number];

/** Every lane a record can fill; Nothing recorded is only what none of them covers. */
export type RecordedLane = Exclude<TaskTimeLane, "nothing-recorded">;

/** Each kind of record the read takes a span from, named by its typed source. */
export const TASK_TIME_RECORDS = [
  /** A crewmate's turn in its kept session, from the prompt to its last line. */
  "crew-turn",
  /** A pull request's checks, from a pending reading to the next that is not. */
  "change-checks",
  /** A declared heavy run, from its admission while it runs and, once kept, to its end. */
  "heavy-run",
  /** A review task under the task, while it is open. */
  "review-task",
  /** A card with choices, from when it went up to the choice. */
  "card-choice",
  /** Before the first crewmate start, with nothing else on record holding it. */
  "waiting-to-start",
  /** Before the first crewmate start, while other work, a tag of it or its own open parts hold it. */
  "held-by-work",
  /** Before the first crewmate start, on request and not yet asked for. */
  "start-on-request",
  /** A step only the person can do, from its card's first showing, a put-off included. */
  "step-card",
  /** A turn stopped by a plan's limit, until its reset. */
  "plan-limit",
  /** A declared heavy run waiting in its computer's line for room, live or kept once it ended. */
  "heavy-run-wait",
  /** From the captain's merge approval until the change merged. */
  "merge-approval",
] as const;
export type TaskTimeRecord = (typeof TASK_TIME_RECORDS)[number];

/**
 * The fixed table: each kind of record fills exactly one lane, read from its
 * kind alone, never from words. A new kind fails the build until it has one.
 */
export const RECORD_LANE: Readonly<Record<TaskTimeRecord, RecordedLane>> = {
  "crew-turn": "working",
  "change-checks": "checks",
  "heavy-run": "checks",
  "review-task": "review",
  "card-choice": "waiting-on-you",
  "waiting-to-start": "waiting-in-line",
  "held-by-work": "waiting-on-work",
  "start-on-request": "waiting-for-start",
  "step-card": "waiting-on-you",
  "plan-limit": "waiting-in-line",
  "heavy-run-wait": "waiting-in-line",
  "merge-approval": "merging",
};

/** One record's span, in epoch milliseconds; `to` is null while it still runs. */
export type TimeRecordSpan = { record: TaskTimeRecord; from: number; to: number | null };

export const taskTimeSpanSchema = z.strictObject({
  from: z.number(),
  to: z.number(),
});
export type TaskTimeSpan = z.infer<typeof taskTimeSpanSchema>;

const laneShape = {
  /** Its spans, oldest first, each overlap within the lane joined into one. */
  spans: z.array(taskTimeSpanSchema),
  /** The sum of its spans, in milliseconds. */
  totalMs: z.number().nonnegative(),
};

const wholeShape = {
  /** When the task was created. */
  from: z.number(),
  /** When it closed, or when the read was taken while it is open. */
  to: z.number(),
  /** Whether `to` is now: the task is still open. */
  open: z.boolean(),
};

export const taskTimeLaneSchema = z.strictObject({
  lane: z.enum(TASK_TIME_LANES),
  ...laneShape,
});
export type TaskTimeLaneRead = z.infer<typeof taskTimeLaneSchema>;

export const taskTimeSchema = z.strictObject({
  ...wholeShape,
  /** Every lane, in `TASK_TIME_LANES` order, empty ones included. */
  lanes: z.array(taskTimeLaneSchema),
});
export type TaskTime = z.infer<typeof taskTimeSchema>;

export const unsplitTimeSchema = z.strictObject({
  ...wholeShape,
  /** Every lane, in `UNSPLIT_TIME_LANES` order, empty ones included. */
  lanes: z.array(z.strictObject({ lane: z.enum(UNSPLIT_TIME_LANES), ...laneShape })),
});
export type UnsplitTime = z.infer<typeof unsplitTimeSchema>;

/** Spans joined where they overlap or touch, oldest first, empty ones dropped. */
export function joinSpans(spans: readonly TaskTimeSpan[]): TaskTimeSpan[] {
  const sorted = spans.filter((span) => span.to > span.from).sort((a, b) => a.from - b.from);
  const joined: TaskTimeSpan[] = [];
  for (const span of sorted) {
    const last = joined.at(-1);
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else joined.push({ ...span });
  }
  return joined;
}

const totalOf = (spans: readonly TaskTimeSpan[]) =>
  spans.reduce((sum, span) => sum + (span.to - span.from), 0);

/** The stretches of `[from, to)` that none of `spans` covers, oldest first. */
export function uncovered(
  from: number,
  to: number,
  spans: readonly TaskTimeSpan[],
): TaskTimeSpan[] {
  const left: TaskTimeSpan[] = [];
  let at = from;
  for (const span of joinSpans(spans)) {
    if (span.from >= to) break;
    if (span.from > at) left.push({ from: at, to: span.from });
    at = Math.max(at, span.to);
  }
  if (to > at) left.push({ from: at, to });
  return left;
}

/**
 * A task's time from its records: each record's span cut to the whole and
 * put in its lane by `RECORD_LANE`, lanes free to overlap, and Nothing
 * recorded the stretches of the whole no lane covers. A record still
 * running ends at the whole's end.
 */
export function taskTimeOf(input: {
  from: number;
  to: number;
  open: boolean;
  records: readonly TimeRecordSpan[];
}): TaskTime {
  const { from } = input;
  const to = Math.max(input.from, input.to);
  const byLane = new Map<TaskTimeLane, TaskTimeSpan[]>();
  for (const record of input.records) {
    const start = Math.max(from, record.from);
    const end = Math.min(to, record.to ?? to);
    if (!(end > start)) continue;
    const lane = RECORD_LANE[record.record];
    const spans = byLane.get(lane) ?? [];
    spans.push({ from: start, to: end });
    byLane.set(lane, spans);
  }
  byLane.set("nothing-recorded", uncovered(from, to, [...byLane.values()].flat()));
  return {
    from,
    to,
    open: input.open,
    lanes: TASK_TIME_LANES.map((lane) => {
      const spans = joinSpans(byLane.get(lane) ?? []);
      return { lane, spans, totalMs: totalOf(spans) };
    }),
  };
}
