import { z } from "zod";
import { dateTimeFormat } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated";
import { type TaskStatusInput, type TaskStatusReading, waitChainWords } from "./taskPresentation";

/** Read-only standing facts; absent on older homes, empty when nothing stands. */
export const taskWaitSchema = z.object({
  id: z.string(),
  kind: z.enum(["dependency", "checks", "run", "job", "allowance", "start", "decision", "backlog"]),
  label: z.string(),
  taskKeys: z.array(z.string()).optional(),
  since: z.number().optional(),
  next: z
    .object({
      kind: z.enum(["next-read", "check-back", "reset", "start"]),
      at: z.number(),
    })
    .optional(),
});
export type TaskWait = z.infer<typeof taskWaitSchema>;

/** The sandboxed record and the board use exactly the same local-clock formatter. */
function waitClock(at: number, now: number, zone?: string): string {
  const day = (value: number) =>
    dateTimeFormat({
      timeZone: zone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).format(value);
  // Always include the zone: the repeated daylight-saving hour must identify an instant.
  return dateTimeFormat({
    timeZone: zone,
    ...(day(at) !== day(now) ? { month: "short" as const, day: "numeric" as const } : {}),
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(at));
}

export function taskWaitText(
  wait: TaskWait,
  now: number,
  detail = true,
  zone?: string,
  line?: NonNullable<TaskStatusInput["waitChain"]>,
): string {
  const clock = (at: number) => waitClock(at, now, zone);
  // A wait with no next event says nothing of time (INF-6805's plan, item 3), and no
  // line estimates an end. The one exception is below: background work says when it
  // began, a fact that already happened.
  const event = wait.next ? waitEventWords(wait.next.kind, wait.next.at, now, clock) : null;
  const recorded = detail && wait.since !== undefined ? clock(wait.since) : null;
  // A lone task wait whose line goes further, or ends in a hold, says where
  // it stops in place of its label, as the tile does (INF-5578).
  if (line) {
    const words = waitChainWords(line, now);
    return recorded ? m.taskWaitLabelRecorded({ label: words, time: recorded }) : words;
  }
  if (!detail) return event ?? "";
  // A task wait's label is the key it waits on, with its mark (`waitedTaskWords`).
  const label = wait.kind === "dependency" ? m.taskWaitOn({ on: wait.label }) : wait.label;
  // A known start, never a future event: background work has no end to name, so a job
  // wait without a next event says when it began. The whole line is one message so no
  // language is left with the English label.
  if (wait.kind === "job" && !event && wait.since !== undefined)
    return m.taskWaitBackgroundRunningSince({ time: clock(wait.since) });
  if (event && recorded) return m.taskWaitLineRecorded({ label, event, time: recorded });
  if (event) return m.taskWaitLine({ label, event });
  if (recorded) return m.taskWaitLabelRecorded({ label, time: recorded });
  return label;
}

type WaitEventKind = NonNullable<TaskWait["next"]>["kind"] | "events";

const WAIT_EVENT_WORDS: Record<WaitEventKind, (time: string) => string> = {
  "next-read": (time) => m.taskWaitNextRead({ time }),
  "check-back": (time) => m.taskWaitNextCheckBack({ time }),
  reset: (time) => m.taskWaitNextReset({ time }),
  start: (time) => m.taskWaitNextStart({ time }),
  events: (time) => m.taskWaitNextEvents({ time }),
};

const WAIT_DUE_WORDS: Record<WaitEventKind, (time: string) => string> = {
  "next-read": (time) => m.taskWaitDueRead({ time }),
  "check-back": (time) => m.taskWaitDueCheckBack({ time }),
  reset: (time) => m.taskWaitDueReset({ time }),
  start: (time) => m.taskWaitDueStart({ time }),
  events: (time) => m.taskWaitDueEvents({ time }),
};

/** A wait's next event at the local clock; `events` names several kinds due at once. */
function waitEventWords(
  kind: WaitEventKind,
  at: number,
  now: number,
  clock: (at: number) => string,
): string {
  return (at <= now ? WAIT_DUE_WORDS : WAIT_EVENT_WORDS)[kind](clock(at));
}

/**
 * Group only names, never facts; a standing overdue event stays before a
 * later event. `event` is null when no wait has a next event.
 */
export function taskWaitSummary(
  waits: readonly TaskWait[],
  now: number,
): { names: string; event: string | null } | null {
  if (!waits.length) return null;
  const groups = new Map<TaskWait["kind"], TaskWait[]>();
  for (const wait of waits) groups.set(wait.kind, [...(groups.get(wait.kind) ?? []), wait]);
  const plurals: Partial<Record<TaskWait["kind"], string>> = {
    dependency: "tasks",
    checks: "check watches",
    run: "watched runs",
    job: "jobs",
  };
  const names = [...groups]
    .map(([kind, entries]) =>
      entries.length === 1 ? entries[0]?.label : `${entries.length} ${plurals[kind] ?? "waits"}`,
    )
    .join(" + ");
  const events = waits
    .flatMap((wait) => (wait.next ? [{ wait, next: wait.next }] : []))
    .sort((a, b) => a.next.at - b.next.at);
  const first = events[0];
  if (!first) return { names, event: null };
  const tied = events.filter((wait) => wait.next.at === first.next.at);
  const kinds = new Set(tied.map((wait) => wait.next.kind));
  const event = waitEventWords(
    kinds.size === 1 ? first.next.kind : "events",
    first.next.at,
    now,
    (at) => waitClock(at, now),
  );
  return { names, event };
}

export const checksWait = (wait: TaskWait): boolean =>
  wait.kind === "checks" || wait.kind === "run";

/**
 * Where a lone task wait's line stops (`TaskView.waitChain`), only when that
 * says more than the task waited on: a further task, a time or an app
 * update (INF-5578). The board tile and the task card both name it.
 */
export function waitStopsOf(task: {
  waits?: readonly TaskWait[];
  waitChain?: TaskStatusInput["waitChain"];
}): { wait: TaskWait; line: NonNullable<TaskStatusInput["waitChain"]> } | undefined {
  const wait = task.waits?.length === 1 ? task.waits[0] : undefined;
  const line = task.waitChain;
  return wait?.kind === "dependency" &&
    line &&
    // The label may carry a mark after the key (`waitedTaskWords`); an older
    // home sends no keys, and its label is the bare key.
    (wait.taskKeys?.[0] ?? wait.label) === line.on &&
    (line.end !== undefined || line.until !== undefined || line.update)
    ? { wait, line }
    : undefined;
}

/**
 * A failed start's Could not start notice says what the task waits for, and
 * that it may start again by itself, so its Waiting for Start wait would
 * contradict it; the board's tile hides it the same way (`showsKanbanWait`).
 */
function noticeOwns(wait: TaskWait, task: { startNotice?: unknown }): boolean {
  return wait.kind === "backlog" && Boolean(task.startNotice);
}

/**
 * The record's existing attention box owns everything except checks, a lone
 * job check-back and a failed start's Waiting for Start, which its notice owns.
 */
export function recordAttentionWaits(task: {
  waits?: readonly TaskWait[];
  blockedBy?: readonly string[];
  hold?: unknown;
  queueWait?: unknown;
  activity?: string | null;
  waitingCardId?: string | null;
  startNotice?: unknown;
}): TaskWait[] {
  const waits =
    task.waits?.filter(
      (wait) =>
        wait.kind !== "checks" &&
        wait.kind !== "run" &&
        !noticeOwns(wait, task) &&
        (wait.kind !== "decision" || !task.waitingCardId),
    ) ?? [];
  const box = Boolean(
    task.hold ||
      task.queueWait ||
      task.blockedBy?.length ||
      task.activity === "interrupted" ||
      waits.some((wait) => wait.kind !== "job"),
  );
  return box ? waits : [];
}

/**
 * Only the task card calls this; the shared list status, and the hover
 * preview's, keep their short reason (INF-2528), except that a lone wait
 * names where its line stops and that task's hold (INF-5578, `taskStatusOf`).
 */
export function taskWaitStatus(
  task: TaskStatusInput & { waits?: readonly TaskWait[]; hold?: unknown },
  reading: TaskStatusReading,
  now: number,
): TaskStatusReading {
  if (!task.waits?.length || reading.mark === "done" || reading.mark === "dropped") return reading;
  const owned = new Set(recordAttentionWaits(task).map((wait) => wait.id));
  const remaining = task.waits.filter(
    (wait) => !checksWait(wait) && !owned.has(wait.id) && !noticeOwns(wait, task),
  );
  const reason = remaining
    .map((wait) =>
      taskWaitText(
        wait.kind === "decision" && reading.mark === "waiting" && reading.reason
          ? { ...wait, label: reading.reason }
          : wait,
        now,
      ),
    )
    .join("; ");
  if (reading.mark === "waiting" && remaining.some((wait) => wait.kind === "decision"))
    return { ...reading, reason };
  // Do not discard a distinct typed warning merely because another wait exists.
  const represented =
    !reading.reason ||
    task.workPosture?.reason === "checks" ||
    task.workPosture?.reason === "job" ||
    task.workPosture?.reason === "dependency" ||
    (task.workPosture?.reason === "captain" &&
      task.waits.some((wait) => owned.has(wait.id) && wait.kind === "decision")) ||
    task.workPosture?.reason === "timed-wait" ||
    (task.workPosture?.reason === "access" && task.workPosture.hold?.class === "no_headroom") ||
    task.status === "open";
  const warning =
    reading.outOfReach ||
    reading.mark === "starting" ||
    reading.mark === "interrupted" ||
    reading.mark === "waiting" ||
    task.startNotice;
  if (!warning && represented) return { ...reading, reason };
  return reason
    ? {
        ...reading,
        reason: [reading.reason, reason].filter(Boolean).join(" · "),
      }
    : reading;
}
