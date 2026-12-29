import { regionalLocale } from "@shared/i18n/current";
import { dateTimeFormat, formatList } from "@shared/i18n/format";
import type { MessageName } from "@shared/i18n/messages.generated";
import * as m from "@shared/i18n/messages.generated";
import { type SaidPart, saidPart, wordSaid } from "@shared/i18n/said";
import { providerLabel, type Slot } from "@shared/modelSlots";
import { assignedToFirstmate } from "@shared/routingPolicy";
import type { TaskView } from "@shared/tasks";
import type { TaskRecord } from "../storage/taskRecords";
import { firstmateReadsFiling } from "./filingPriority";
import { failedStartOf, type SavedStartNotice } from "./roomRetry";
import type { ProjectShares } from "./tagProjects";
import { blockerCleared, gateFacts, liveGate, liveGates } from "./taskHolds";
import { type CrewFilingState, crewFilingWaitWords, gateLevel, waitedTaskWords } from "./taskWaits";

/**
 * What an unstarted part's start waits for when it waits for an outside
 * event (docs/task-graph.md, "A part that waits for an outside event"): an
 * `at-time` gate with no time, whose reason names the event. Every other
 * `at-time` gate of an unstarted row has its time.
 */
export function eventStartWait(record: Pick<TaskRecord, "status" | "gate">): string | undefined {
  const gate = record.status === "open" ? liveGates(record).continuation : null;
  return gate && gate.until === undefined && gate.reason ? gate.reason : undefined;
}

/** A step for the captain whose card still waits: shown, put off or waiting on work. */
export function waitingStep(
  record: Pick<TaskRecord, "status" | "kind" | "delivery"> | undefined,
): boolean {
  const state = record?.delivery?.captainAction?.state;
  return (
    record?.status === "open" &&
    record.kind === "operation" &&
    (state === "blocked" || state === "ready" || state === "deferred")
  );
}

/**
 * The gate an outside event's wait leaves behind once it lifts: a step for
 * the captain goes back to waiting on its own card (docs/required-actions.md,
 * "A step's waits"), and any other task to no gate.
 */
export function gateAfterEventWait(
  record: Pick<TaskRecord, "kind" | "delivery"> | undefined,
): TaskRecord["gate"] {
  const action = record?.kind === "operation" ? record.delivery?.captainAction : undefined;
  return action ? { kind: "captain", ref: action.cardId } : null;
}

/**
 * A crew filing's state: open, unstarted work on request that a crewmate
 * filed (`TaskService.crewFilingOrigin`), which the
 * captain did not stop, the first mate was not assigned and no merge waits
 * on as a side-effect task. Any other row has none and keeps its own wait.
 * `stoppedByCaptain` reads the timeline, so it runs only once the record's
 * own fields qualify.
 */
export function crewFilingStateOf(
  record: Pick<TaskRecord, "status" | "kind" | "startPolicy" | "shape" | "verdict" | "priority">,
  origin: Pick<TaskRecord, "shape"> | undefined,
  stoppedByCaptain: () => boolean,
): CrewFilingState | undefined {
  if (!origin || record.status !== "open" || record.kind !== "work") return undefined;
  if (record.startPolicy !== "on-request" || assignedToFirstmate(record)) return undefined;
  if (record.shape?.side_effect || stoppedByCaptain()) return undefined;
  if (record.verdict?.trim()) return "yours";
  return firstmateReadsFiling(record.priority, origin) ? "unread" : "yours";
}

/** Only unstarted work reads a start wait; callers can avoid fetching its unused inputs. */
export function hasStartQueueWait(
  record: Pick<TaskRecord, "status" | "kind" | "activity">,
): boolean {
  return record.status === "open" && record.kind === "work" && record.activity !== "starting";
}

/**
 * The clock words of a wait's start, in this computer's language and time
 * zone. `toLocaleString` with options builds a new formatter on every call,
 * about half a millisecond each, and a board build reads one for every
 * unstarted row (INF-3453), so the formatter is kept for the zone and
 * language it was built in and built again once either moves.
 */
const SINCE_FORMAT = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
} as const;
let sinceFormat: { place: string; format: Intl.DateTimeFormat } | undefined;
let resolvedPlace: { locale: string; timeZone: string } | undefined;
function sinceWords(since: number): string {
  if (!resolvedPlace) {
    // Resolving the zone builds a formatter too, about 40 microseconds, and
    // a board build reads every unstarted row in one synchronous stretch,
    // in which the zone cannot move; so once per stretch.
    const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
    resolvedPlace = { locale, timeZone };
    queueMicrotask(() => {
      resolvedPlace = undefined;
    });
  }
  const { locale, timeZone } = resolvedPlace;
  const place = `${regionalLocale() ?? locale} ${timeZone}`;
  if (sinceFormat?.place !== place) sinceFormat = { place, format: dateTimeFormat(SINCE_FORMAT) };
  return sinceFormat.format.format(since);
}

/**
 * Why only the first mate begins open work though nothing it waits on is
 * unfinished (`TaskGraph.awaitsFirstmateGo`): a side-effect task's waits closed
 * with nothing merged, an answered plan's parts have not taken its wait, or its
 * tag-moment waits merged in more than one project, each project's share.
 */
export type FirstmateGo = "nothing-merged" | "plan-parts" | { projects: ProjectShares };

/**
 * A level gate's wait by its level: the model it waits for, that model
 * reading pictures, and that model with allowance left.
 */
const LEVEL_WAITS = {
  premium: [
    "taskQueueWaitLevelPremium",
    "taskQueueWaitLevelPremiumPictures",
    "taskQueueWaitLevelPremiumAllowance",
  ],
  high: [
    "taskQueueWaitLevelHigh",
    "taskQueueWaitLevelHighPictures",
    "taskQueueWaitLevelHighAllowance",
  ],
  medium: [
    "taskQueueWaitLevelMedium",
    "taskQueueWaitLevelMediumPictures",
    "taskQueueWaitLevelMediumAllowance",
  ],
  low: ["taskQueueWaitLevelLow", "taskQueueWaitLevelLowPictures", "taskQueueWaitLevelLowAllowance"],
} as const satisfies Record<Slot, readonly [MessageName, MessageName, MessageName]>;

/** A start wait reads typed sources only. No scheduler decision or cached readiness. */
export function queueWaitOf(
  record: TaskRecord,
  blockers: readonly Pick<TaskRecord, "id" | "key" | "status" | "activity" | "closedAt">[],
  links: readonly { fromId: string; toId: string; type: string; createdAt: number }[],
  parts: readonly Pick<TaskRecord, "createdAt" | "status" | "closedAt">[] = [],
  /** The ready sweep leaves it for a start of the first mate's own (`FirstmateGo`). */
  awaitsGo: boolean | FirstmateGo = false,
  /**
   * The merged work a tag-moment side-effect task still waits on a tag to
   * hold (`TaskGraph.awaitingTag`).
   */
  untagged: readonly TaskRecord[] = [],
  /** Its crew filing state (`crewFilingStateOf`), which words an on-request wait. */
  filing?: CrewFilingState,
): TaskView["queueWait"] {
  if (!hasStartQueueWait(record)) return undefined;
  // A failed start leads whatever else the task waits on: those waits
  // clearing starts nothing, so a line naming only them reads as work that
  // starts by itself (INF-16076). Dated from the failure, the newer event.
  const failed = failedStartOf(record);
  // Saved with its fact, so the phone words it in its own language (`PhoneTask.QueueWait`).
  const failedLine = (
    notice: SavedStartNotice,
    at: number | undefined,
    wait?: string,
  ): NonNullable<TaskView["queueWait"]> => {
    const said =
      wait === undefined
        ? notice.room
          ? saidPart("taskQueueWaitCouldNotStartRetries", { reason: notice.reason })
          : saidPart("cardRecordCouldNotStart", { reason: notice.reason })
        : notice.room
          ? saidPart("taskQueueWaitCouldNotStartRetriesAlso", { reason: notice.reason, wait })
          : saidPart("taskQueueWaitCouldNotStartAlso", { reason: notice.reason, wait });
    const words =
      wait === undefined
        ? notice.room
          ? m.taskQueueWaitCouldNotStartRetries({ reason: notice.reason })
          : m.cardRecordCouldNotStart({ reason: notice.reason })
        : notice.room
          ? m.taskQueueWaitCouldNotStartRetriesAlso({ reason: notice.reason, wait })
          : m.taskQueueWaitCouldNotStartAlso({ reason: notice.reason, wait });
    return {
      line:
        at === undefined
          ? m.taskQueueWaitSinceUnrecorded({ wait: words })
          : m.taskQueueWaitSince({ wait: words, since: sinceWords(at) }),
      said,
      ...(at === undefined ? {} : { since: at }),
    };
  };
  // A wait given as its fact is saved with it, so the phone words it in its
  // own language (`PhoneTask.QueueWait`); words given as they are stay so.
  const dated = (wait: string | SaidPart, since?: number): NonNullable<TaskView["queueWait"]> => {
    const reason = typeof wait === "string" ? wait : (wordSaid(wait) ?? wait.m);
    if (failed) return failedLine(failed, failed.at ?? since, reason);
    return {
      line:
        since === undefined
          ? m.taskQueueWaitSinceUnrecorded({ wait: reason })
          : m.taskQueueWaitSince({ wait: reason, since: sinceWords(since) }),
      ...(typeof wait === "string" ? {} : { said: wait }),
      ...(since === undefined ? {} : { since }),
    };
  };
  const sinceByBlocker = new Map<string, number>();
  for (const link of links) {
    if (link.type === "blocks" && link.toId === record.id && !sinceByBlocker.has(link.fromId))
      sinceByBlocker.set(link.fromId, link.createdAt);
  }
  // A dropped prerequisite still holds START; name it rather than inventing
  // readiness, and mark one nobody started, which this wait alone never starts.
  const holding = blockers.filter((task) => !blockerCleared(task));
  if (holding.length) {
    const dates = holding.map((task) => sinceByBlocker.get(task.id));
    const words = holding.map(waitedTaskWords);
    const tasks = words.join(", ");
    // A mark beside a key (not started, dropped) is worded here, in this
    // computer's language, so only a list of bare keys is saved as a fact.
    const bare = holding.every((task, at) => words[at] === (task.key || task.id));
    return dated(
      bare ? saidPart("taskQueueWaitTasks", { tasks }) : m.taskQueueWaitTasks({ tasks }),
      dates.every((at) => at !== undefined) ? Math.min(...(dates as number[])) : undefined,
    );
  }
  // Its plan was answered, and no part that does the work it waits for has
  // taken its wait: none filed yet, or none that could. Each wait counts from
  // the later of its close and its own link, so a wait added after the
  // answer never reads as older than itself.
  if (awaitsGo === "plan-parts") {
    const answered = blockers.map((task) =>
      task.closedAt == null ? undefined : Math.max(task.closedAt, sinceByBlocker.get(task.id) ?? 0),
    );
    return dated(
      saidPart("taskQueueWaitPlanParts"),
      answered.every((at) => at !== undefined)
        ? Math.max(record.createdAt, ...(answered as number[]))
        : undefined,
    );
  }
  // Only once nothing else it waits on is unfinished: a tag-moment task's
  // merged waits or parts that no tag holds yet (docs/task-graph.md, "A side-effect task").
  if (untagged.length) {
    const merged = untagged.map((task) => task.closedAt);
    const keys = (tasks: readonly TaskRecord[]) => formatList(tasks.map((t) => t.key || t.id));
    const [rest, ...apart] = typeof awaitsGo === "object" ? awaitsGo.projects : [];
    return dated(
      rest
        ? m.taskQueueWaitTagApart({
            apart: formatList(
              apart.map((share) =>
                m.taskQueueWaitTagApartIn({ tasks: keys(share.merged), project: share.project }),
              ),
            ),
            project: rest.project,
          })
        : saidPart("taskQueueWaitTag", { tasks: keys(untagged) }),
      merged.every((at) => at != null) ? Math.max(...(merged as number[])) : undefined,
    );
  }
  const holdingParts = parts.filter((part) => part.status === "open" || part.status === "active");
  if (holdingParts.length) {
    return dated(
      saidPart("taskQueueWaitParts"),
      Math.min(...holdingParts.map((part) => part.createdAt)),
    );
  }
  const gate = liveGate(record);
  const stamps = record.shape?.start_wait_since;
  const event = eventStartWait(record);
  if (event) return dated(saidPart("taskQueueWaitEvent", { event }), stamps?.gate);
  if (gate) {
    const startsAt = gateFacts(gate).continuation === null ? undefined : gate.until;
    if (gateFacts(gate).decision === null && startsAt !== undefined && !failed)
      // Its fact is a typed time, not `said`: a reader words a `said` wait with
      // when it began, which this line leaves out.
      return {
        line: m.taskQueueWaitStarts({ time: sinceWords(startsAt) }),
        starts: startsAt,
        ...(stamps?.gate === undefined ? {} : { since: stamps.gate }),
      };
    const level = gateLevel(gate.ref);
    const reason =
      gateFacts(gate).decision !== null
        ? saidPart("taskQueueWaitDecision")
        : gateFacts(gate).continuation !== null
          ? saidPart("taskQueueWaitStartTime")
          : level
            ? saidPart(
                LEVEL_WAITS[level][gate.cause === "pictures" ? 1 : gate.cause === "empty" ? 0 : 2],
              )
            : gate.ref
              ? saidPart("taskQueueWaitProviderAllowance", { provider: providerLabel(gate.ref) })
              : saidPart("taskQueueWaitPlanAllowance");
    return dated(reason, stamps?.gate);
  }
  const since = Math.max(
    record.createdAt,
    stamps?.policy ?? 0,
    stamps?.gate ?? 0,
    stamps?.dependencies ?? 0,
    ...blockers.map((task) => task.closedAt ?? record.createdAt),
    ...parts.map((part) => part.closedAt ?? record.createdAt),
  );
  // A start that failed says why, and whether it starts again by itself,
  // in place of the go it waits for (docs/task-graph.md, "A start that found no room").
  if (failed) return failedLine(failed, failed.at ?? since);
  if (filing) {
    // Saved with its fact, so the phone words it in its own language (`PhoneTask.QueueWait`).
    return {
      line: m.taskQueueWaitSince({ wait: crewFilingWaitWords(filing), since: sinceWords(since) }),
      said: { m: filing === "unread" ? "taskQueueWaitFilingUnread" : "taskQueueWaitFilingYours" },
      since,
    };
  }
  if (record.startPolicy === "on-request" || awaitsGo)
    return dated(saidPart("taskQueueWaitFirstmateGo"), since);
  const placement = record.shape?.placement_wait;
  if (placement) {
    const at = placement.since === undefined ? undefined : Math.max(since, placement.since);
    const wait = placement.said && wordSaid(placement.said);
    if (!placement.said || !wait) return dated(placement.words, at);
    // A wait saved with its fact is worded whole in each display's language:
    // the phone words `said` and `since` itself (`PhoneTask.QueueWait`).
    return {
      line:
        at === undefined
          ? m.taskQueueWaitSinceUnrecorded({ wait })
          : m.taskQueueWaitSince({ wait, since: sinceWords(at) }),
      said: placement.said,
      ...(at === undefined ? {} : { since: at }),
    };
  }
  return dated(saidPart("taskQueueWaitComputer"), since);
}
