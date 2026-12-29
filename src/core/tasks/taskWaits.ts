import * as m from "@shared/i18n/messages.generated";
import { levelWord } from "@shared/levelWords";
import { providerLabel, type Slot, slotSchema } from "@shared/modelSlots";
import type { LevelWaitCause } from "@shared/taskHold";
import type { CrewStop } from "@shared/tasks";
import type { TaskWait } from "@shared/taskWaits";
import type { AccountHold, WorkPosture } from "@shared/workPosture";
import type { TaskRecord } from "../storage/taskRecords";
import { checksFollowed } from "./checksFollowed";
import { askingDecision, liveGates } from "./taskHolds";

/** The posture owner supplies these from the same snapshot, including simultaneous jobs and holds. */
export type TaskWaitFacts = {
  job: boolean;
  timerOwned: boolean;
  hold?: AccountHold;
  /**
   * When its oldest running job started: the host's own, or the client's reported work.
   * A time that already happened, so it is the wait's `since`, never a `next` event;
   * background work has no scheduled end.
   */
  jobSince?: number;
};

/**
 * A task another one waits on, by key, marked when it cannot end by itself:
 * dropped, or open with nothing running yet (INF-8950 finding 7), so a
 * reader of the wait sees it will not close until someone starts it.
 */
export function waitedTaskWords(
  task: Pick<TaskRecord, "key" | "id" | "status" | "activity">,
): string {
  const key = task.key || task.id;
  if (task.status === "dropped") return m.taskWaitDropped({ task: key });
  if (task.status === "open" && task.activity !== "starting")
    return m.taskWaitNotStarted({ task: key });
  return key;
}

/**
 * The level a level gate waits for, read from its ref (`bucket:high`), so
 * its wait names the level in the captain's words, never the saved value.
 * A bucket ref no level reads, which intake refuses, names none.
 */
export function gateLevel(ref: string | undefined): Slot | undefined {
  if (!ref?.startsWith("bucket:")) return undefined;
  const level = slotSchema.safeParse(ref.slice("bucket:".length));
  return level.success ? level.data : undefined;
}

/** A level gate's wait, in the reader's language, its level named by the level's own label. */
function allowanceLevelWords(level: Slot, cause: LevelWaitCause | undefined): string {
  const words = { level: levelWord(level) };
  if (cause === "pictures") return m.taskWaitLevelModelPictures(words);
  if (cause === "empty") return m.taskWaitLevelModel(words);
  return m.taskWaitAllowanceLevel(words);
}

/**
 * Where a crew filing stands (docs/task-graph.md, "The quiet ledger"):
 * `unread` while the first mate owes it a reading (`firstmateReadsFiling`)
 * and has left no verdict on it, `yours` once it has or when it owes none,
 * as for a normal filing: the captain's Start moves it. Derived at every
 * read from the record and never stored, so a verdict or a priority written
 * or cleared moves it at once.
 */
export type CrewFilingState = "unread" | "yours";

/** The words of a crew filing's wait, in the reader's language. */
export function crewFilingWaitWords(state: CrewFilingState): string {
  return state === "unread" ? m.taskQueueWaitFilingUnread() : m.taskQueueWaitFilingYours();
}

/** Pure projection of owner-held facts. No reads, command parsing or scheduling. */
export function taskWaitsOf(input: {
  record: TaskRecord;
  holding: readonly Pick<TaskRecord, "id" | "key" | "status" | "activity">[];
  since: Readonly<Record<string, number>>;
  posture?: WorkPosture;
  facts?: TaskWaitFacts;
  decision: boolean;
  /** It has parts of its own, which do its work; absent counts as none. */
  parts?: boolean;
  /** It was handed to the first mate, who does it with no Start. */
  handed?: boolean;
  /** Its crew filing state (`crewFilingStateOf`), which names its wait for Start. */
  filing?: CrewFilingState;
  /** The stop its crew declared, which keeps it in the backlog (#357). */
  stop?: CrewStop;
}): TaskWait[] {
  const { record, holding, since, posture, facts, decision, parts, handed, filing, stop } = input;
  if (record.status !== "open" && record.status !== "active") return [];
  const waits: TaskWait[] = holding.map((task) => ({
    id: `dependency:${task.id}`,
    kind: "dependency",
    label: waitedTaskWords(task),
    taskKeys: [task.key || task.id],
    ...(since[task.key || task.id] !== undefined ? { since: since[task.key || task.id] } : {}),
  }));
  const delivery = record.delivery;
  if (record.status === "active") {
    // Neither watch names a next read: its saved `nextAt` is only the soonest
    // one, and the pace of its rounds moves the real one (docs/forge.md, "The
    // pace of the watches").
    const watch = checksFollowed(delivery);
    if (watch && watch.head === delivery?.headSha)
      waits.push({
        id: `checks:${watch.head}`,
        kind: "checks",
        label: "Checks",
        since: watch.since,
      });
    for (const run of delivery?.runWatches ?? [])
      waits.push({
        id: `run:${run.runId}:${run.attempt}`,
        kind: "run",
        label: run.name,
        since: run.since,
      });
  }
  const { continuation: gate, allowance } = liveGates(record);
  const back = delivery?.checkBack;
  const job = facts?.job ?? posture?.reason === "job";
  const ownsBack = Boolean(
    back &&
      record.backlogSince == null &&
      gate !== null &&
      gate.until === back.until &&
      (facts?.timerOwned ?? job),
  );
  if (record.status === "active" && (job || ownsBack))
    waits.push({
      id: "job",
      kind: "job",
      label: ownsBack && back ? back.waitingFor : m.taskWaitBackgroundWork(),
      ...(ownsBack && back
        ? { since: back.at, next: { kind: "check-back" as const, at: back.until } }
        : facts?.jobSince !== undefined
          ? { since: facts.jobSince }
          : {}),
    });
  const hold = facts?.hold ?? posture?.hold;
  if (hold?.class === "no_headroom")
    waits.push({
      id: "allowance",
      kind: "allowance",
      label: m.taskWaitAllowanceProvider({ provider: hold.provider }),
      ...(hold.resetsAt !== undefined
        ? { next: { kind: "reset" as const, at: hold.resetsAt } }
        : {}),
    });
  else if (allowance) {
    const level = gateLevel(allowance.ref);
    waits.push({
      id: "allowance",
      kind: "allowance",
      label: level
        ? allowanceLevelWords(level, allowance.cause)
        : allowance.ref
          ? m.taskWaitAllowanceProvider({ provider: providerLabel(allowance.ref) })
          : m.taskWaitAllowancePlan(),
      ...(record.shape?.start_wait_since?.gate !== undefined
        ? { since: record.shape.start_wait_since.gate }
        : {}),
    });
  }
  if (
    record.backlogSince == null &&
    gate !== null &&
    !(back && back.until === gate.until) &&
    gate.until !== undefined
  )
    waits.push({
      id: "start",
      kind: "start",
      // A started task's hold names what it waits for (INF-5145).
      label:
        record.status === "open"
          ? m.taskWaitScheduledStart()
          : gate.reason?.trim() || m.taskWaitScheduledContinuation(),
      ...(record.shape?.start_wait_since?.gate !== undefined
        ? { since: record.shape.start_wait_since.gate }
        : {}),
      next: { kind: "start", at: gate.until },
    });
  if (
    decision ||
    (record.status === "open" && askingDecision(record) !== null) ||
    (posture?.state === "idle" && posture.reason === "captain")
  )
    waits.push({
      id: "decision",
      kind: "decision",
      label: m.taskWaitDecision(),
      ...(delivery?.captainWait ? { since: delivery.captainWait.at } : {}),
    });
  // A parent's parts do its work and it has no Start, so it never waits for
  // one: its record names what its parts do (INF-6805's plan, item 2). A task
  // handed to the first mate is being done and waits for no Start either, and
  // a step only the person can do has none: its card asks for it.
  if (
    (record.status === "open" &&
      record.startPolicy === "on-request" &&
      !parts &&
      !handed &&
      !delivery?.captainAction) ||
    (record.status === "active" && record.backlogSince != null)
  )
    waits.push({
      id: "backlog",
      kind: "backlog",
      // The board's tile shows this label, so a stop names who stopped it and why.
      label: stop
        ? stop.by === "review"
          ? m.taskStatusStoppedByReview({ review: stop.review ?? "", why: stop.why })
          : m.taskStatusStoppedByCrewmate({ why: stop.why })
        : filing
          ? crewFilingWaitWords(filing)
          : m.taskWaitBacklog(),
      ...(record.backlogSince != null
        ? { since: record.backlogSince }
        : record.shape?.start_wait_since?.policy !== undefined
          ? { since: record.shape.start_wait_since.policy }
          : {}),
    });
  return waits;
}
