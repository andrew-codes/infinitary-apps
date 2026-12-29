import type { CardObservation } from "@shared/cards";
import { joinSpans, type TaskTimeSpan, type TimeRecordSpan, uncovered } from "@shared/taskTime";
import { START_GO_REF, type TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskStartPolicy } from "../storage/taskRecordTypes";
import { TaskGraph } from "./taskGraph";
import { TaskService } from "./taskService";

/**
 * Why a task waited before its first start (docs/task-record.md, "Where a
 * task's time went"): other work held it, it waited to be asked for, or
 * neither and it stood in line. Each stretch comes from a kept record; where
 * none says when a wait began or ended, no wait is claimed and the time
 * stays Waiting in line.
 */

/** A stretch something held a start, in epoch milliseconds; `to` is null while it still does. */
type Hold = { from: number; to: number | null };

type WaitEvent = Pick<TaskEvent, "at" | "kind" | "data" | "ref">;
type WaitRecord = Pick<
  TaskRecord,
  "kind" | "status" | "createdAt" | "startedAt" | "closedAt" | "startPolicy" | "shape" | "delivery"
>;

/** What held the start that the task's own row and timeline do not say. */
export type StartHolds = {
  /** Each wait on another task, a tag of its work included. */
  work: readonly Hold[];
  /** Each part under the task that does its work, while it was open under it. */
  parts: readonly Hold[];
};

/**
 * Each wait on other work, from its link to when it stopped holding the
 * start: the work's done close, the approval that sufficed or the link's
 * removal, whichever came first. Dropped work goes on holding, since only a
 * done close clears a wait. A wait on merged work goes on until a tag holds
 * that work where the task's moment is a tag.
 */
function workHolds(
  tasks: TaskService,
  record: TaskRecord,
  events: readonly WaitEvent[],
  end: number,
): Hold[] {
  const { graph } = tasks;
  const doneAt = (task: TaskRecord) => (task.status === "done" ? task.closedAt : null);
  // A long record links closed work by the hundred: one linked after `end`
  // held no start, so its task is never read.
  const links = graph
    .linksTo(record.id)
    .filter((link) => link.type === "blocks" && link.createdAt < end);
  const answered = links.length > 0 ? graph.approvalAnsweredAt(record) : new Map<string, number>();
  const holds: Hold[] = [];
  for (const link of links) {
    const task = tasks.get(link.fromId);
    if (!task) continue;
    const done = doneAt(task);
    const cleared = done === null ? null : tagHeldAt(graph, record, events, task, done);
    const ends = [cleared, answered.get(task.id) ?? null].filter((at) => at !== null);
    holds.push({ from: link.createdAt, to: ends.length > 0 ? Math.min(...ends) : null });
  }
  const opened = new Map<string, number>();
  for (const event of events) {
    if (!event.ref || event.data?.type !== "blocks") continue;
    if (event.kind === "linked") opened.set(event.ref, event.at);
    const from = event.kind === "unlinked" ? opened.get(event.ref) : undefined;
    if (from === undefined) continue;
    opened.delete(event.ref);
    const task = tasks.get(event.ref);
    const done = task ? doneAt(task) : null;
    holds.push({ from, to: done === null ? event.at : Math.min(done, event.at) });
  }
  return holds;
}

/**
 * When a wait on work done at `done` cleared: then, unless the task waits
 * for a tag of that work as merged. The record keeps no time for a tag's
 * finding, so a started task's wait ends at the go that followed the merge,
 * or at its start.
 */
function tagHeldAt(
  graph: TaskGraph,
  record: TaskRecord,
  events: readonly WaitEvent[],
  task: TaskRecord,
  done: number,
): number | null {
  if (!TaskGraph.tagMoment(record) || graph.mergedWork(task).length === 0) return done;
  if (record.status === "open") return graph.awaitingTag(record).length > 0 ? null : done;
  if (record.startedAt === null) return done;
  const go = events.find((event) => event.ref === START_GO_REF && event.at >= done);
  return go?.at ?? record.startedAt;
}

/** Each part that does a task's work, never a review of it, from when it came under it to its close. */
function partHolds(tasks: TaskService, record: Pick<TaskRecord, "id">, end: number): Hold[] {
  return tasks.graph
    .children(record.id)
    .filter(
      (part) =>
        part.shape?.kind !== "review" && !TaskService.isDeliveryChild(part) && part.createdAt < end,
    )
    .map((part) => {
      const moved = tasks
        .eventsOfKinds(part.id, ["moved"])
        .filter((event) => event.data?.parentId === record.id)
        .at(-1);
      return { from: moved?.at ?? part.createdAt, to: part.closedAt };
    });
}

const isPolicy = (value: unknown): value is TaskStartPolicy =>
  value === "when-ready" || value === "on-request";

/** The start policy a timeline line set, and the one it replaced where the line shows it. */
function policySet(
  event: WaitEvent,
): { to: TaskStartPolicy; before?: TaskStartPolicy } | undefined {
  const data = event.data;
  if (!data || event.kind === "created") return undefined;
  const changes = data.changes as { startPolicy?: unknown } | undefined;
  const to = data.startPolicy ?? changes?.startPolicy;
  if (!isPolicy(to)) return undefined;
  // An edit names the policy it set even where the task already had it, and
  // only a newer line says that it moved.
  if (data.startPolicy === undefined && data.startPolicyChanged !== true) return { to };
  // The line that ends a stop repeats the policy the task keeps (`TaskStarts.endCaptainHold`).
  if (data.holdEnded !== undefined) return { to, before: to };
  // A failed or returned start is put on request whatever it was before.
  if (event.kind === "status" && to === "on-request") return { to };
  return { to, before: to === "on-request" ? "when-ready" : "on-request" };
}

/** Whether a line says the task's start was asked for or taken: a go, a claim, or who does it instead. */
const asksForStart = (event: WaitEvent): boolean =>
  event.ref === START_GO_REF ||
  event.data?.startAsked === true ||
  event.data?.handedToFirstmate === true ||
  event.data?.programStarted === true;

/** The policy a task was filed with: its created line's, or what its later lines show it was. */
function filedPolicy(
  record: WaitRecord,
  events: readonly WaitEvent[],
): TaskStartPolicy | undefined {
  const saved = events.find((event) => event.kind === "created")?.data?.startPolicy;
  if (isPolicy(saved)) return saved;
  for (const event of events) {
    // The hand-off puts a task on request whatever it was before.
    if (event.data?.handedToFirstmate === true) return undefined;
    const set = policySet(event);
    if (set) return set.before;
  }
  // With no line that moved it, one still on request was filed so; one set to
  // start when ready may have been queued by a write that leaves no line.
  return record.startPolicy === "on-request" ? "on-request" : undefined;
}

/**
 * When a write that kept no line of it queued a task on request since
 * `since`: the row dates it, and a start or a close leaves that date. A stop,
 * a hold's end and a failed start date the row too, each beside its own
 * line. A started task reads on request again (`keepOnRequest`), so
 * only one that never started shows it was not queued.
 */
function queuedUnsaid(
  record: WaitRecord,
  events: readonly WaitEvent[],
  since: number,
): number | null {
  const at = record.shape?.start_wait_since?.policy;
  if (at === undefined || at <= since) return null;
  const unstarted = record.status === "open" || record.startedAt === null;
  if (unstarted && record.startPolicy === "on-request") return null;
  const said = events.some(
    (event) =>
      event.at === at &&
      (event.data?.captainStop === true || policySet(event)?.to === "on-request"),
  );
  return said ? null : at;
}

/**
 * Each stretch the task was on request with its start not asked for. A
 * later line that puts it back on request, such as a failed start's, begins
 * another. A line that moves it back from when-ready while a stretch runs
 * shows that something queued it at a time nobody kept, so that stretch
 * claims nothing. `events` run oldest first.
 */
function requestHolds(record: WaitRecord, events: readonly WaitEvent[]): Hold[] {
  const holds: Hold[] = [];
  let since = filedPolicy(record, events) === "on-request" ? record.createdAt : null;
  const end = (at: number) => {
    if (since === null) return;
    const queued = queuedUnsaid(record, events, since);
    holds.push({ from: since, to: queued === null ? at : Math.min(queued, at) });
    since = null;
  };
  for (const event of events) {
    if (asksForStart(event)) end(event.at);
    else {
      const set = policySet(event);
      if (set?.to === "when-ready") end(event.at);
      else if (set?.to === "on-request")
        since = set.before === "when-ready" ? event.at : (since ?? event.at);
    }
  }
  if (since !== null) holds.push({ from: since, to: queuedUnsaid(record, events, since) });
  return holds;
}

/**
 * A step only the person can do never starts: it waits on other work until
 * its card first shows, and on them from there, a put-off included. A card
 * taken down onto a wait, or work linked after a put-off, sends it back to
 * waiting on work until the card shows again. One whose card's showing was
 * never kept claims nothing.
 */
export function stepRecords(
  record: WaitRecord,
  observations: readonly CardObservation[],
  work: readonly Hold[],
): TimeRecordSpan[] {
  const action = record.delivery?.captainAction;
  if (!action) return [];
  const card = observations
    .filter((each) => each.cardId === action.cardId)
    .sort((a, b) => a.recordedAt - b.recordedAt || a.seq - b.seq);
  if (action.presentedGeneration > 0 && !card.some((each) => each.kind === "offer")) return [];
  const spans: TimeRecordSpan[] = [];
  let kind: "held-by-work" | "step-card" = "held-by-work";
  let since = record.createdAt;
  let putOff: number | null = null;
  const turn = (next: typeof kind, at: number) => {
    if (next === kind) return;
    spans.push({ record: kind, from: since, to: at });
    kind = next;
    since = at;
  };
  /** Work linked while the card was put off holds the step again before `until`. */
  const heldAgain = (until: number) => {
    if (putOff === null) return;
    const from = putOff;
    const again = work
      .filter(
        (hold) =>
          hold.from > from && hold.from < until && (hold.to === null || hold.to > hold.from),
      )
      .map((hold) => hold.from);
    if (again.length > 0) turn("held-by-work", Math.min(...again));
    putOff = null;
  };
  for (const each of card) {
    if (each.kind === "offer") {
      heldAgain(each.recordedAt);
      turn("step-card", each.recordedAt);
      putOff = null;
    } else if (each.kind === "action" && each.payload.closes) putOff = each.recordedAt;
    else if (
      each.kind === "exit" &&
      (each.payload.reason === "host-withdrawal" || each.payload.reason === "author-withdrawal")
    )
      turn("held-by-work", each.recordedAt);
  }
  heldAgain(record.closedAt ?? Number.POSITIVE_INFINITY);
  spans.push({ record: kind, from: since, to: null });
  return spans;
}

/** What held a task's first start before `end`, read from the task record. */
export const startHoldsOf =
  (tasks: TaskService, record: TaskRecord, events: readonly WaitEvent[]) =>
  (end: number): StartHolds => ({
    work: workHolds(tasks, record, events, end),
    parts: partHolds(tasks, record, end),
  });

/** What held a task before its first start, up to `end`, and Waiting in line for what is left. */
export function unstartedRecords(
  record: WaitRecord,
  events: readonly WaitEvent[],
  holds: StartHolds,
  end: number,
): TimeRecordSpan[] {
  const cut = (list: readonly Hold[]): TaskTimeSpan[] =>
    joinSpans(
      list.map((hold) => ({
        from: Math.max(record.createdAt, hold.from),
        to: Math.min(end, hold.to ?? end),
      })),
    );
  const work = cut([...holds.work, ...holds.parts]);
  // Only work a crewmate does has a Start, and none from its first part on, whose parts do its work.
  const parted = Math.min(end, ...holds.parts.map((part) => part.from));
  const asked =
    record.kind === "work"
      ? cut(
          requestHolds(record, events).map(({ from, to }) => ({
            from,
            to: Math.min(to ?? parted, parted),
          })),
        )
      : [];
  return [
    ...work.map((span): TimeRecordSpan => ({ record: "held-by-work", ...span })),
    ...asked.map((span): TimeRecordSpan => ({ record: "start-on-request", ...span })),
    ...uncovered(record.createdAt, end, [...work, ...asked]).map(
      (span): TimeRecordSpan => ({ record: "waiting-to-start", ...span }),
    ),
  ];
}
