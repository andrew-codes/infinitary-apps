import { setImmediate as nextTurn } from "node:timers/promises";
import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import type { LiveValidation } from "@shared/liveValidation";
import type { PlanPart } from "@shared/planParts";
import { type CaptainAction, stepWayBackWords } from "@shared/requiredActions";
import { foldForSearch } from "@shared/searchText";
import { tagExpressionRefusal } from "@shared/tagExpression";
import { taskChangeOf } from "@shared/taskFacts";
import type { TaskListRowKey } from "@shared/taskListRow";
import type { EffectiveTaskPolicies } from "@shared/taskPolicies";
import type { TaskTime, TaskTimeSpan } from "@shared/taskTime";
import { attachmentPath } from "../attachments";
import { readerSavedAnswer, servedTaskTitle } from "../orchestrator/readerData";
import type { CardResolution } from "../storage/cardStore";
import { currentReceipt } from "../storage/changeProjection";
import type { TaskEvent, TaskEventActor } from "../storage/taskEventStore";
import type { MarkerMatch } from "../storage/taskMarkerStore";
import type { TaskDelivery, TaskGate, TaskRecord, TaskStatus } from "../storage/taskRecords";
import type { TaskMatch } from "../storage/taskSearch";
import type { TaskSelection, TaskSelectionInput } from "../storage/taskSelection";
import type { WindowUsage, WindowUsageInput } from "../storage/windowUsage";
import { atOneMoment, inTurns, type TurnOptions } from "../turnParts";
import type { TagReader } from "../workspace/tagReader";
import { type AgentTimelineReader, agentTimeline, agentTimelineParts } from "./agentTimeline";
import { alreadyAllowed } from "./alreadyAllowed";
import { crewFilingStateOf, queueWaitOf } from "./queueWait";
import { askHoldsReaderWords } from "./readerAskLines";
import type { ReportEntry } from "./reportEntry";
import { servedHoldWords } from "./servedHold";
import { stepWayBack } from "./stepWaits";
import { askingDecision, gateFacts, liveGate } from "./taskHolds";
import { TaskService } from "./taskService";
import type { TimelineSourceRead } from "./taskTimeline";
import {
  servedDecision,
  type TaskWindowFields,
  type TaskWindowSummary,
  windowDecisions,
  windowRuleOf,
  windowSummary,
  windowUsageByTask,
} from "./taskWindow";

/**
 * The `tasks` query (task-system P2, design section 7): the full query
 * side of the record for the Firstmate and the supervision session - the
 * context block's index is bounded, this is not. Compact rows, keys for
 * every reference, and the derived flags (blocked, held, ready) computed
 * at read time, never stored (design principle 4).
 */

/** One status, or `live` (open, active) or `closed` (done, dropped). */
export type TaskStatusFilter = TaskStatus | "live" | "closed";

export type TaskQueryInput = {
  /** A project key or id; omit for every project. */
  project?: string;
  status?: TaskStatusFilter;
  /** One task by key or id: full reports, decisions, pinned brief and closing resolution. */
  key?: string;
  /** The explicitly requested field; only timeline reads load its retained source bodies. */
  field?: string;
  /**
   * Today's case-insensitive substring over title and goal first, then the
   * tasks the record's word index finds across every part of their record,
   * each list row with its `match`.
   */
  text?: string;
  /** Children of this task (key or id). */
  parent?: string;
  /**
   * true: only side-effect tasks, such as the ones waiting to send an
   * outside action when work ends; false: none of them. Typed, so a reader
   * finds every waiting task without a text search over long goals (INF-9156).
   */
  side_effect?: boolean;
  /**
   * Only tasks a whole marker finds (docs/task-record.md, "A task's
   * markers"): tasks carrying it, and tasks a closed task carrying it was
   * replaced by, through chains. Each row names the markers that found it.
   */
  marker?: string;
  /** As `marker`, for every marker that starts with this prefix. */
  marker_prefix?: string;
  limit?: number;
  /** Row pagination for a crewmate collecting a complete task list. */
  skip?: number;
  /**
   * A list that stops short also answers `order`: every matching task id in
   * this read's order, one cut taken in the same read, so later pages read
   * that cut by `ids`.
   */
  snapshot?: boolean;
  /** These tasks' rows, in this order: a later page of a kept `order`. */
  ids?: string[];
  /**
   * Every project instead of tasks: its key, name and folder on the
   * computer where the first mate lives (INF-1217), so a crewmate names a
   * project's folder instead of searching the disk for it.
   */
  projects?: boolean;
  /**
   * With `key`: a regular expression `first_tag` counts only matching tag
   * names under, such as one product's tags in a project tagging several.
   */
  tag?: string;
  /**
   * A review window (docs/axi-commands.md, "Reading a review window"): only
   * tasks updated from `since` to `until`, newest first (with `text`, a
   * typed key first, then title and goal finds newest first, then word finds
   * by rank), each row carrying its decisions, rule and token use inside the
   * window (`taskWindow.ts`), and a list's first page the window's summary.
   * Milliseconds.
   */
  since?: number;
  until?: number;
};

/** One repository of a project of several, with its folder where it has one. */
export type TaskQueryRepository = { name: string; folder?: string };
export type TaskQueryProject = {
  key: string;
  name: string;
  /** The first repository's folder. */
  folder?: string;
  /** Present when the project holds several repositories, first first (INF-4220). */
  repositories?: TaskQueryRepository[];
};

/**
 * Where a task's crewmate ran, as a by-key read names it (INF-1217): the
 * computer, and its evidence folder there, so a file on another computer
 * is a gap to report rather than a search.
 */
export type TaskQueryPlace = { computer: string; evidence_folder?: string };

/** What a key read has read off the main thread before it builds its row (`TaskQueryReach.ahead`). */
export type TaskReadAhead = {
  /** The crewmate's turns, from its kept sessions. */
  turns: readonly TaskTimeSpan[];
};

/** What a key read already holds when it asks where its task's time went. */
export type TaskTimeRead = { events: readonly TaskEvent[] } & Partial<TaskReadAhead>;

/** What the core's composition supplies beyond the record; each absent says nothing. */
export type TaskQueryReach = {
  select?: (input: TaskSelectionInput) => Promise<TaskSelection>;
  /** Where a later page of a kept text search's rows matched, read off the main thread. */
  matches?: (input: { ids: string[]; text: string }) => Promise<Record<string, TaskMatch>>;
  pendingResponses?: (taskId: string) => import("@shared/crewResponses").ResponseRequest[];
  timeline?: AgentTimelineReader;
  /** A project's folder on the computer where the first mate lives. */
  projectFolder?: (repoId: string) => string | undefined;
  /** The tag waits' reader of the project's tags, which a merged task's `first_tag` shares. */
  tags?: Pick<TagReader, "firstTag">;
  /** Where the task's crewmate ran, once one did. */
  placeOf?: (record: TaskRecord) => TaskQueryPlace | undefined;
  /** This computer's retained files, including copies from another computer. */
  sessionFolderOf?: (record: TaskRecord) => { dir: string; computer: string };
  /** The words of a task's newest card, served as its body is (`servedNewestWords`). */
  cardWords?: (taskId: string) => string | undefined;
  /** Where a task's time went, as its record's Timeline tab reads it (`taskTimeFrom`). */
  time?: (record: TaskRecord, read?: TaskTimeRead) => TaskTime;
  /**
   * Reads off the main thread what a key read awaits before it builds its
   * row: a long session parsed inside the row, or rows it waits for the disk
   * for, would hold that thread for as long as they take.
   */
  ahead?: (record: TaskRecord) => Promise<TaskReadAhead>;
  /**
   * Runs each synchronous part of the read on the main thread as a step of
   * the freeze recorder: the start, and the rows built once the record's
   * thread answers a list's page or reads a task ahead, a review window's
   * one row a step (docs/freeze-recorder.md, "Work outside the pass").
   */
  step?: <T>(run: () => T) => T;
  /** A review window's token use from the usage ledger (`windowUsage.ts`). */
  windowUsage?: (input: WindowUsageInput) => Promise<WindowUsage>;
};

/** Closing metadata keeps distinct bodies; a body equal to the newest card is not repeated. */
type ClosingBody<T extends { body: string }> = Omit<T, "body"> & { body?: string };
/**
 * The served resolution goes without its row's typed `ending`: every
 * resolution served here is the captain's own, and its card's actions say
 * whether its `action` is a choice of one.
 */
export type TaskQueryResolution = Omit<CardResolution, "card" | "offer" | "ending"> & {
  card: ClosingBody<CardResolution["card"]>;
  offer?: ClosingBody<NonNullable<CardResolution["offer"]>>;
};

/** The body of a closing card or offer, including one shown only in the newest card. */
export function taskResolutionBody(row: TaskQueryRow, part: "card" | "offer"): string | undefined {
  const closing = row.resolution?.[part];
  return closing ? (closing.body ?? row.card) : undefined;
}

function queryResolution(resolved: CardResolution, newestBody?: string): TaskQueryResolution {
  const withoutRepeatedBody = <T extends { body: string }>(value: T): ClosingBody<T> => {
    if (value.body !== newestBody) return value;
    const { body: _body, ...rest } = value;
    return rest;
  };
  const { ending: _ending, ...served } = resolved;
  return {
    ...served,
    card: withoutRepeatedBody(resolved.card),
    ...(resolved.offer ? { offer: withoutRepeatedBody(resolved.offer) } : {}),
  };
}

export type TaskQueryRow = {
  /** On a text search's list row: where the words matched, its reference and a snippet. */
  match?: ServedTaskMatch;
  /** Retained entries and exact sources, shared with Activity. Explicit timeline field reads only. */
  timeline?: TimelineSourceRead[];
  /** Every conversation on this task; earlier attempts keep their own lists. By-key only. */
  sessions?: ReturnType<TaskService["archive"]["sessions"]>;
  earlier_attempt?: string;
  policies?: EffectiveTaskPolicies;
  required_action?: CaptainAction;
  /**
   * On a by-key read of a plan whose card declared parts, those parts as the
   * card kept them: start_plan's changes name them by these ids.
   */
  plan_parts?: PlanPart[];
  /**
   * On a by-key read, each yes the captain gave that this task's turns are
   * served as already allowed (INF-3170 piece 2): its card, their click's
   * words, what it covers, and the task it was given on when that is another.
   */
  allowed?: { card: string; words: string; covers: string; at: string; from?: string }[];
  key: string;
  task_id: string;
  merge_commit?: string;
  /**
   * A merged or landed task's earliest tag holding its merge commit, read
   * from the project's origin when the record is read, never stored, as a
   * tag wait reads it; null when no tag holds it or the task names no merge
   * commit. Absent when `first_tag_unread` says why the tags could not be read.
   */
  first_tag?: string | null;
  /** Why the project's tags could not be read, so no first tag is known either way. */
  first_tag_unread?: string;
  kind: string;
  status: string;
  title: string;
  /**
   * Its author's short title (docs/task-record.md, "A task's short title"),
   * or null when it has none and labels read its cut title. A reader's
   * follow-up's is marked as its title is (docs/agents-reach.md). By-key only.
   */
  short_title?: string | null;
  project: string;
  /** Its project's tags it carries (docs/task-tags.md), by name. */
  tags?: string[];
  /** Its own markers (docs/task-record.md, "A task's markers"). By-key only. */
  markers?: string[];
  /**
   * On a list by marker or prefix, the markers that found it, each naming
   * the key of the task it came from when a closed task's replaced-by link
   * carried it here.
   */
  matching_markers?: { marker: string; from?: string }[];
  priority: number;
  start_policy?: string;
  parent?: string;
  blocked_by?: string[];
  /**
   * A side-effect task's every wait, closed ones too: `blocked_by` names only
   * what still holds it, so once its waits closed and a tag held their work,
   * this is how a reader finds the work it waited on.
   */
  waits?: string[];
  blocks?: string[];
  children?: string;
  discovered_from?: string[];
  /** Follow-ups discovered from this task: "1 open of 3". */
  follow_ups?: string;
  assignee?: string;
  repo?: string;
  /**
   * The task's change where the project lives (FI3-1307): its label (`#N`,
   * or a pushed branch) and its page where the host has one, so an author
   * that names the pull request on a card links the page it was given.
   */
  change?: { label?: string; url?: string };
  ready?: true;
  /** Where its wait stands: for queued work, the screens' own queue line. */
  waiting?: string;
  /**
   * The time the first mate set, in the captain's time zone, with its reason
   * (#1162; `servedHoldWords`): `waiting` names only when a timed wait began,
   * or "a set time" for a started task's hold.
   */
  hold?: string;
  closed_reason?: string;
  goal?: string;
  /** Explicit task override; absent inherits the selected model’s default. */
  crew_speed?: import("@shared/crewSpeed").CrewSpeed;
  /** The captain's named effort for this task; absent inherits Settings → Models. */
  reasoning?: import("@shared/modelSlots").ReasoningPick;
  /**
   * The row's latest report. Only a fetch BY KEY carries it (Task B): a
   * builder that names an investigation as its basis reads the answer back
   * here, while a list stays the compact index it has always been.
   */
  outcome?: string;
  outcome_summary?: string;
  /** Complete report history, chronological, never treated as inferred approval. By-key only. */
  reports?: {
    event_id: number;
    text: string;
    /** What the report asked the first mate to do, whole even where its delivered copy was cut. */
    needs_firstmate?: string;
    /** What it said the captain still had to read or decide, whole. */
    waiting_on_captain?: string;
    /** What its check-back waited for, whole. */
    check_back?: string;
  }[];
  /** Durable expectations; ordinary reports do not clear them. By-key only. */
  response_requests?: import("@shared/crewResponses").ResponseRequest[];
  /** The exact pinned dispatch content, independent of later reports. By-key only. */
  brief?: string;
  /**
   * Saved closing choices/answers from the timeline, not inferred from prose,
   * each with who ended the card: the captain's choice, or its author's
   * withdrawal, which holds no action the captain chose (INF-2828).
   */
  decisions?: {
    event_id: number;
    /** When it was decided, on a review window's row. */
    at?: string;
    text: string;
    by: TaskEventActor;
    data: Record<string, unknown> | null;
  }[];
  /** Explicitly named source, never guessed from the prose. */
  basis?: string;
  /** On a review window's row: the automation rule its work came from. */
  rule?: TaskWindowFields["rule"];
  /** On a review window's row: its token use inside the window, by model. */
  usage?: TaskWindowFields["usage"];
  /**
   * Every task that names this one as its basis, open or closed, with its
   * status, closing reason, short outcome and change (INF-976): the work
   * already built on an answer, read before filing or starting more on it.
   * By-key only.
   */
  built_on_by?: TaskQueryBuiltOn[];
  /** The task whose last commit its working copy starts at (INF-799). */
  branch_from?: string;
  /** The program parts, in listed order, whose saved work this part brings in (docs/programs.md). */
  merge_from?: string[];
  /**
   * The blocked_by task whose approved merge starts this one, on its approved
   * version (docs/task-graph.md, "A part that starts at approval").
   */
  start_at_approval?: string;
  /**
   * The blocked_by tasks whose merge it needs, not only their code: each
   * waits for its merge on batched pull requests too.
   */
  needs_merge?: string[];
  /** A side-effect task: every wait needs the merge (docs/task-graph.md, "A side-effect task"). */
  side_effect?: true;
  /** A side-effect task's moment, when the first mate set one; merge when absent. */
  moment?: "tag" | "merge";
  /** A tag-moment task's tag name expression, when the first mate set one; any tag when absent. */
  moment_tag?: string;
  /** The final branch name the first mate requested. */
  branch?: string;
  /** The JSON Schema its report's result must fit (INF-799). By-key only. */
  result_schema?: Record<string, unknown>;
  /** Its latest typed result, as the host checked it (INF-799). By-key only. */
  result?: Record<string, unknown>;
  /**
   * The body of the task's newest card, open or resolved - an answer task's
   * card IS its deliverable. By-key only, for the same reason.
   */
  card?: string;
  /**
   * That card's words without its markup (`cardWords`), so a reader that
   * needs what the card says reads less than its whole body. By-key only.
   */
  card_words?: string;
  /** Persisted closing offer/action/answers, not the proposal defaults. By-key only. */
  resolution?: TaskQueryResolution;
  /**
   * The captain's pictures that came with the task's messages, by name and
   * the app's own copy (`TaskService.capture.pictures`). By-key only.
   */
  pictures?: { name: string; path: string }[];
  live_validation?: LiveValidation;
  /**
   * Where the task's time went, from created to closed or to now, as its
   * record's Timeline tab reads it (docs/task-record.md, "Where a task's
   * time went"). By-key only.
   */
  time?: TaskTime;
  validation_assignment?: TaskDelivery["validationAssignment"];
  /** The computer the task's crewmate ran on (INF-1217). By-key only. */
  computer?: string;
  /** Its evidence folder on that computer (INF-1217). By-key only. */
  evidence_folder?: string;
  updated_at: string;
};

/** One task built on the read task, as a by-key read names it (INF-976). */
export type TaskQueryBuiltOn = {
  key: string;
  task_id: string;
  title: string;
  status: string;
  closed_reason?: string;
  outcome_summary?: string;
  change?: { label?: string; url?: string };
};

/** The work built on a task, open or closed, as the by-key read and the wakes name it. */
export function builtOnRows(tasks: TaskService, id: string): TaskQueryBuiltOn[] {
  return tasks.graph.builtOn(id).map((record) => {
    const change = record.delivery ? taskChangeOf(record.delivery) : null;
    return {
      key: record.key || record.id,
      task_id: record.id,
      title: record.title,
      status: statusText(record),
      ...(record.closedReason ? { closed_reason: record.closedReason } : {}),
      ...(record.outcomeSummary ? { outcome_summary: record.outcomeSummary } : {}),
      ...(change && (change.label || change.url)
        ? {
            change: {
              ...(change.label ? { label: change.label } : {}),
              ...(change.url ? { url: change.url } : {}),
            },
          }
        : {}),
    };
  });
}

/**
 * A row of the `tasks` tool's list answer: who it is, where it stands and
 * why it closed. A full row with its goal and policies runs to kilobytes,
 * and a runtime that cuts long tool answers kept the start and end of a
 * 15-row list and dropped the middle rows, so a search for every waiting
 * task missed most of them (INF-9156). Everything else is one by-key read away.
 */
export type TaskListRow = Pick<TaskQueryRow, TaskListRowKey>;

export function taskListRow(row: TaskQueryRow): TaskListRow {
  return {
    key: row.key,
    status: row.status,
    title: row.title,
    ...(row.waiting ? { waiting: row.waiting } : {}),
    ...(row.hold ? { hold: row.hold } : {}),
    ...(row.closed_reason ? { closed_reason: row.closed_reason } : {}),
    ...(row.matching_markers ? { matching_markers: row.matching_markers } : {}),
    ...(row.match ? { match: row.match } : {}),
  };
}

/** A list row's match as an agent reads it (`TaskMatch`). */
export type ServedTaskMatch = Omit<TaskMatch, "marked">;

/**
 * A match as the list serves it: a snippet of an unsafe data reader's words
 * keeps their fence, marked the same on every read, as the by-key read marks
 * them (docs/agents-reach.md, "An unsafe data reader"). A reader task's words
 * are its own except the captain's messages attached to it: one is marked by
 * the timeline's rule on whichever task it reached (`askHoldsReaderWords`).
 */
function servedMatch(
  tasks: TaskService,
  record: TaskRecord,
  match: TaskMatch | undefined,
  timeline: TaskQueryReach["timeline"],
): ServedTaskMatch | undefined {
  if (!match) return undefined;
  const { marked, snippet, ...rest } = match;
  if (snippet === undefined) return rest;
  const reader =
    marked === true ||
    (match.in === "captain's message"
      ? match.ref !== undefined && askHoldsReaderWords(match.ref, tasks, timeline)
      : record.shape?.unsafe_data_reader === true);
  return {
    ...rest,
    snippet: reader
      ? readerSavedAnswer(`search:${record.id}:${match.in}:${match.ref ?? ""}`, snippet)
      : snippet,
  };
}

/** The marker find a list asks for, when it asks for one. */
function markerMatchOf(input: TaskQueryInput): MarkerMatch | undefined {
  if (input.marker !== undefined) return { marker: input.marker };
  if (input.marker_prefix !== undefined) return { prefix: input.marker_prefix };
  return undefined;
}

/** A list's rows with the markers that found each, when the list is a marker find. */
function withMatchingMarkers(
  tasks: TaskService,
  input: TaskQueryInput,
  rows: TaskQueryRow[],
): TaskQueryRow[] {
  const match = markerMatchOf(input);
  if (!match || input.key) return rows;
  const found = tasks.markersFinding(
    rows.map((row) => row.task_id),
    match,
  );
  return rows.map((row) => {
    const matching = found.get(row.task_id);
    return matching ? { ...row, matching_markers: matching } : row;
  });
}

export const TASK_QUERY_DEFAULT_LIMIT = 30;
export const TASK_QUERY_MAX_LIMIT = 100;

function statusText(record: TaskRecord): string {
  if (record.status === "active") return record.activity ?? "active";
  return record.status;
}

function matchesStatus(record: TaskRecord, status: TaskQueryInput["status"]): boolean {
  if (!status) return true;
  if (status === "live") return !TaskService.isClosed(record);
  if (status === "closed") return record.status === "done" || record.status === "dropped";
  return record.status === status;
}

/** Production search: resolve small identities here, select the matching page off-thread. */
export async function queryTasksAsync(
  ...args: Parameters<typeof queryTasks>
): Promise<ReturnType<typeof queryTasks>> {
  const [tasks, input, repoName, , , reach] = args;
  const window = windowOf(input);
  if (window) return windowPage(tasks, input, window, repoName, reach);
  const result = await (reach?.step
    ? reach.step(() => selectAndQuery(...args))
    : selectAndQuery(...args));
  // Only a key read shows first_tag: a list row is compact, so a list's git reads would be thrown away.
  const row = input.key ? result.rows[0] : undefined;
  if (!row || !reach?.projectFolder || !reach.tags) return result;
  return {
    ...result,
    rows: [await withFirstTag(tasks, row, reach.projectFolder, reach.tags, input.tag)],
  };
}

function windowOf(input: TaskQueryInput): { since: number; until: number } | undefined {
  return input.since !== undefined && !input.key && !input.projects
    ? { since: input.since, until: input.until ?? Number.MAX_SAFE_INTEGER }
    : undefined;
}

/**
 * A review window's page (docs/axi-commands.md, "Reading a review window"):
 * its rows with their token use there, and a list's first page with the
 * window's summary. Each row is built in a turn of its own, since a row
 * reads its task's graph and history and a page of 100 in one turn held the
 * main thread for 461 ms on a long record; whatever grows with the window,
 * its selection and its token use, is the record process's to read.
 */
async function windowPage(
  tasks: TaskService,
  input: TaskQueryInput,
  window: { since: number; until: number },
  repoName: ((repoId: string) => string | undefined) | undefined,
  reach: TaskQueryReach = {},
): Promise<TaskQueryResult> {
  const step = reach.step ?? (<T>(run: () => T) => run());
  const asked = input.ids ? undefined : step(() => listSelection(tasks, input));
  if (!input.ids && !asked) return { rows: [], total: 0 };
  const selected = asked
    ? await step(() => (reach.select ? reach.select(asked) : tasks.select(asked)))
    : undefined;
  const ids = selected?.ids ?? input.ids?.slice(0, TASK_QUERY_MAX_LIMIT) ?? [];
  const text = input.text?.trim();
  const matches =
    selected || !text
      ? (selected?.matches ?? {})
      : await step(() => (reach.matches ?? tasks.matches.bind(tasks))({ ids, text }));
  const [usage, rows] = await Promise.all([
    reach.windowUsage?.({ ...window, taskIds: ids, totals: selected !== undefined }),
    windowRows(tasks, input, ids, matches, repoName ?? (() => undefined), reach, step),
  ]);
  const total = selected?.total ?? rows.length;
  const byTask = usage && windowUsageByTask(usage.rows);
  return {
    rows: rows.map((row) => {
      const own = byTask?.get(row.task_id);
      return own ? { ...row, usage: own } : row;
    }),
    total,
    ...(selected?.order ? { order: selected.order } : {}),
    ...(usage?.totals ? { summary: windowSummary(window, total, usage.totals) } : {}),
  };
}

async function windowRows(
  tasks: TaskService,
  input: TaskQueryInput,
  ids: readonly string[],
  matches: Record<string, TaskMatch>,
  repoName: (repoId: string) => string | undefined,
  reach: TaskQueryReach,
  step: <T>(run: () => T) => T,
): Promise<TaskQueryRow[]> {
  const projectKeys = step(
    () => new Map(tasks.projects.list().map((entry) => [entry.id, entry.key])),
  );
  const rows: TaskQueryRow[] = [];
  for (const id of ids) {
    await nextTurn();
    const row = step(() => {
      const record = tasks.get(id);
      if (!record) return undefined;
      return tasks.readProjection(() => {
        const match = servedMatch(tasks, record, matches[id], reach.timeline);
        const row = windowRow(tasks, record, toRow(tasks, record, projectKeys, repoName), input);
        return { ...row, ...(match ? { match } : {}) };
      }, [record]);
    });
    if (row) rows.push(row);
  }
  return step(() => withMatchingMarkers(tasks, input, rows));
}

async function withFirstTag(
  tasks: TaskService,
  row: TaskQueryRow,
  projectFolder: (repoId: string) => string | undefined,
  tags: Pick<TagReader, "firstTag">,
  tag: string | undefined,
): Promise<TaskQueryRow> {
  const record = tasks.get(row.task_id);
  if (!record || !isMergedOrLanded(record)) return row;
  const refusal = tagExpressionRefusal(tag);
  if (refusal) throw new Error(refusal);
  const folder = record.repoId ? projectFolder(record.repoId) : undefined;
  if (!folder || !row.merge_commit) return { ...row, first_tag: null };
  const answer = await tags.firstTag(folder, row.merge_commit, tag?.trim() ?? "");
  return "unread" in answer
    ? { ...row, first_tag_unread: answer.unread }
    : { ...row, first_tag: answer.tag };
}

function isMergedOrLanded(record: TaskRecord): boolean {
  return record.closedReason === "merged" || record.closedReason === "landed";
}

/** What a list asks the record for; nothing where its project or parent names none. */
function listSelection(tasks: TaskService, input: TaskQueryInput): TaskSelectionInput | undefined {
  const project = input.project?.trim()
    ? (tasks.projects.byKey(input.project) ?? tasks.projects.get(input.project))
    : undefined;
  const parent = input.parent?.trim() ? tasks.resolve(input.parent) : undefined;
  if ((input.project?.trim() && !project) || (input.parent?.trim() && !parent)) return undefined;
  return {
    ...(project ? { projectId: project.id } : {}),
    ...(parent ? { parentId: parent.id } : {}),
    status: input.status,
    text: input.text,
    ...(input.side_effect !== undefined ? { side_effect: input.side_effect } : {}),
    ...windowSelection(input),
    ...(input.marker !== undefined ? { marker: input.marker } : {}),
    ...(input.marker_prefix !== undefined ? { marker_prefix: input.marker_prefix } : {}),
    snapshot: input.snapshot,
    limit: Math.max(1, Math.min(input.limit ?? TASK_QUERY_DEFAULT_LIMIT, TASK_QUERY_MAX_LIMIT)),
    skip: Math.max(0, Math.floor(input.skip ?? 0)),
  };
}

async function selectAndQuery(
  ...args: Parameters<typeof queryTasks>
): Promise<ReturnType<typeof queryTasks>> {
  const [tasks, input, , , , reach] = args;
  const one = input.key?.trim() && !input.projects ? tasks.resolve(input.key) : undefined;
  if (one && input.field === "timeline" && reach?.timeline)
    return timelineRead(args, one.id, reach, reach.timeline);
  if (one && reach?.ahead) {
    const ahead = await reach.ahead(one);
    const build = () =>
      queryTasks(tasks, input, args[2], args[3], args[4], reach, undefined, ahead);
    return reach.step ? reach.step(build) : build();
  }
  const text = input.text?.trim();
  if (input.ids && text && reach?.matches && !input.key && !input.projects) {
    const ids = input.ids.slice(0, TASK_QUERY_MAX_LIMIT);
    const matches = await reach.matches({ ids, text });
    const build = () =>
      queryTasks(tasks, input, args[2], args[3], args[4], reach, {
        ids,
        total: ids.length,
        matches,
      });
    return reach.step ? reach.step(build) : build();
  }
  if (!reach?.select || input.key || input.ids || input.projects) return queryTasks(...args);
  const asked = listSelection(tasks, input);
  if (!asked) return { rows: [], total: 0 };
  const selection = await reach.select(asked);
  const build = () => queryTasks(tasks, input, args[2], args[3], args[4], reach, selection);
  return reach.step ? reach.step(build) : build();
}

/**
 * A key read of the `timeline` field, over the main thread's turns: a task
 * weeks old has thousands of entries, and reading them in one go held that
 * thread for as long as all of them took. What the read waits longest for,
 * the crewmate's sessions, is read first, once; then the timeline and its
 * row, as of one moment.
 */
async function timelineRead(
  args: Parameters<typeof queryTasks>,
  id: string,
  reach: TaskQueryReach,
  timeline: AgentTimelineReader,
): Promise<TaskQueryResult> {
  const [tasks, input, repoName, cardBody, resolution] = args;
  const { step = (run) => run() } = reach;
  // One projection a turn: the tasks a turn's lines name are each read once.
  const turns: TurnOptions = { turn: (run) => step(() => tasks.readProjection(run)) };
  const record = tasks.get(id);
  // Only the rows `reach.ahead` leaves in memory matter here: its turns are for the time, which this row leaves out.
  await Promise.all([record && reach.ahead?.(record), inTurns(timeline.ahead(id), turns)]);
  function* row() {
    const read = tasks.get(id);
    const entries = read ? yield* agentTimelineParts(tasks, read, timeline) : undefined;
    yield;
    return queryTasks(tasks, input, repoName, cardBody, resolution, reach, undefined, {
      ...(entries ? { timeline: entries } : {}),
    });
  }
  return atOneMoment(row, () => timeline.moment(id), turns);
}

export function queryTasks(
  tasks: TaskService,
  input: TaskQueryInput,
  repoName: (repoId: string) => string | undefined = () => undefined,
  /**
   * The body of a task's newest card, when the caller can read one (Task
   * B). Supplied by the core's composition; a caller with no card store
   * simply returns no body and the row carries none.
   */
  cardBody: (taskId: string) => string | undefined = () => undefined,
  resolution: (taskId: string) => CardResolution | undefined = () => undefined,
  reach: TaskQueryReach = {},
  selection?: TaskSelection,
  /** What was read of the key's task before this (`TaskQueryReach.ahead`, `timelineRead`). */
  { timeline, ...ahead }: Partial<TaskReadAhead> & Pick<TaskQueryRow, "timeline"> = {},
): TaskQueryResult {
  if (input.projects) return { rows: [], total: 0, projects: projectRows(tasks, reach) };
  if (input.ids) {
    const projectKeys = new Map(tasks.projects.list().map((entry) => [entry.id, entry.key]));
    const wanted = input.ids.slice(0, TASK_QUERY_MAX_LIMIT);
    const found = new Map(tasks.getMany(wanted).map((record) => [record.id, record]));
    const text = input.text?.trim();
    const matches = text ? (selection?.matches ?? tasks.matches({ ids: wanted, text })) : {};
    const rows = wanted.flatMap((id) => {
      const record = found.get(id);
      if (!record) return [];
      const match = servedMatch(tasks, record, matches[id], reach.timeline);
      const row = windowRow(tasks, record, toRow(tasks, record, projectKeys, repoName), input);
      return [{ ...row, ...(match ? { match } : {}) }];
    });
    return { rows: withMatchingMarkers(tasks, input, rows), total: rows.length };
  }
  const limit = Math.max(
    1,
    Math.min(input.limit ?? TASK_QUERY_DEFAULT_LIMIT, TASK_QUERY_MAX_LIMIT),
  );
  const project = input.project?.trim()
    ? (tasks.projects.byKey(input.project) ?? tasks.projects.get(input.project))
    : undefined;
  if (input.project?.trim() && !project) return { rows: [], total: 0 };
  const parent = input.parent?.trim() ? tasks.resolve(input.parent) : undefined;
  if (input.parent?.trim() && !parent) return { rows: [], total: 0 };
  const one = input.key?.trim() ? tasks.resolve(input.key) : undefined;
  if (input.key?.trim() && !one) return { rows: [], total: 0 };
  const typed = input.text?.trim();
  const needle = typed ? foldForSearch(typed) : undefined;
  const selected = one
    ? undefined
    : (selection ??
      tasks.select({
        ...(project ? { projectId: project.id } : {}),
        ...(parent ? { parentId: parent.id } : {}),
        status: input.status,
        text: input.text,
        ...(input.side_effect !== undefined ? { side_effect: input.side_effect } : {}),
        ...windowSelection(input),
        ...(input.marker !== undefined ? { marker: input.marker } : {}),
        ...(input.marker_prefix !== undefined ? { marker_prefix: input.marker_prefix } : {}),
        snapshot: input.snapshot,
        limit,
        skip: Math.max(0, Math.floor(input.skip ?? 0)),
      }));
  const matched = one
    ? [one]
        .filter((record) => !project || record.projectId === project.id)
        .filter((record) => matchesStatus(record, input.status))
        .filter(
          (record) =>
            input.side_effect === undefined ||
            (record.shape?.side_effect === true) === input.side_effect,
        )
        .filter(
          (record) =>
            !needle ||
            foldForSearch(record.title).includes(needle) ||
            foldForSearch(record.goal ?? "").includes(needle),
        )
    : (() => {
        const records = new Map(
          tasks.getMany(selected?.ids ?? []).map((record) => [record.id, record]),
        );
        return (selected?.ids ?? []).flatMap((id) => {
          const record = records.get(id);
          return record ? [record] : [];
        });
      })();
  const projectKeys = new Map(tasks.projects.list().map((entry) => [entry.id, entry.key]));
  // A timeline read serves that field alone, and the card's words and the time
  // take tens of milliseconds of one turn to work out on a long record.
  const timelineOnly = one && input.field === "timeline" ? reach.timeline : undefined;
  // One projection composes each task once for the whole page: a row and
  // the parents, blockers and follow-ups its neighbours share (INF-3412).
  const rows = tasks.readProjection(
    () =>
      matched
        // A by-key fetch is one row and reads the whole answer; a list is the
        // compact index and never carries bodies in bulk.
        .map((record) => {
          const resolved = one ? resolution(record.id) : undefined;
          // A long history takes tens of milliseconds to decode, so the
          // whole row reads it once.
          const events = one ? tasks.timeline(record.id) : [];
          const row = windowRow(
            tasks,
            record,
            toRow(tasks, record, projectKeys, repoName, one ? { cardBody, events } : undefined),
            input,
          );
          return {
            ...row,
            ...(one
              ? {
                  ...(timelineOnly
                    ? { timeline: timeline ?? agentTimeline(tasks, record, timelineOnly) }
                    : {}),
                  ...(reach.pendingResponses
                    ? { response_requests: reach.pendingResponses(record.id) }
                    : {}),
                  ...(timelineOnly ? {} : cardWordsOf(row.card, reach.cardWords?.(record.id))),
                  ...(reach.time && !timelineOnly
                    ? { time: reach.time(record, { events, ...ahead }) }
                    : {}),
                  sessions: tasks.archive.sessions(record.id, reach.sessionFolderOf?.(record)),
                  ...(record.shape?.escalate_from
                    ? {
                        earlier_attempt:
                          tasks.resolve(record.shape.escalate_from)?.key ??
                          record.shape.escalate_from,
                      }
                    : {}),
                }
              : {}),
            ...(resolved ? { resolution: queryResolution(resolved, row.card) } : {}),
            ...(one && record.delivery?.liveValidation
              ? {
                  live_validation: {
                    ...record.delivery.liveValidation,
                    runs: record.delivery.liveValidation.runs.map((run) => ({
                      ...run,
                      evidence: run.evidence.map(({ text: _text, ...item }) => item),
                    })),
                  },
                }
              : {}),
            ...(one && record.delivery?.validationAssignment
              ? { validation_assignment: record.delivery.validationAssignment }
              : {}),
            ...(one ? (reach.placeOf?.(record) ?? {}) : {}),
            ...(() => {
              const match = one
                ? undefined
                : servedMatch(tasks, record, selected?.matches?.[record.id], reach.timeline);
              return match ? { match } : {};
            })(),
          };
        }),
    matched,
  );
  return {
    rows: withMatchingMarkers(tasks, input, rows),
    total: selected?.total ?? matched.length,
    ...(selected?.order ? { order: selected.order } : {}),
  };
}

/** What `tasks` answers: rows, the matching total, and what the input asked beyond them. */
export type TaskQueryResult = {
  rows: TaskQueryRow[];
  total: number;
  projects?: TaskQueryProject[];
  order?: string[];
  /** A review window's first page (`TaskQueryInput.since`). */
  summary?: TaskWindowSummary;
};

function windowSelection(input: TaskQueryInput): Pick<TaskSelectionInput, "since" | "until"> {
  if (input.since === undefined || input.key) return {};
  return { since: input.since, ...(input.until !== undefined ? { until: input.until } : {}) };
}

/**
 * A row in a review window: the list row (`taskListRow`), what kind of task
 * it is and where, when it was last updated, how it closed, its change, and
 * its decisions and rule there (`taskWindow.ts`). Its goal, policies and the
 * rest stay one by-key read away, as a list row's do, so a week's pages stay
 * few.
 */
function windowRow(
  tasks: TaskService,
  record: TaskRecord,
  row: TaskQueryRow,
  input: TaskQueryInput,
): TaskQueryRow {
  const window = windowOf(input);
  if (!window) return row;
  const rule = windowRuleOf(tasks, record.id);
  return {
    task_id: row.task_id,
    kind: row.kind,
    project: row.project,
    priority: row.priority,
    updated_at: row.updated_at,
    ...taskListRow(row),
    ...(record.outcomeSummary ? { outcome_summary: record.outcomeSummary } : {}),
    ...(row.change ? { change: row.change } : {}),
    decisions: windowDecisions(tasks, record, window),
    ...(rule ? { rule } : {}),
  };
}

function reportRead(entry: ReportEntry): NonNullable<TaskQueryRow["reports"]>[number] {
  const ask = entry.whole.needsFirstmate ?? entry.declared.needsFirstmate;
  const reason = entry.whole.waitReason ?? entry.declared.waitingOnCaptain?.reason;
  const waitingFor = entry.whole.waitingFor ?? entry.declared.checkBack?.waitingFor;
  return {
    event_id: entry.eventId,
    text: entry.text,
    ...(ask ? { needs_firstmate: ask } : {}),
    ...(reason ? { waiting_on_captain: reason } : {}),
    ...(waitingFor ? { check_back: waitingFor } : {}),
  };
}

/**
 * A live captain gate's words in a task read: what it asks the captain, or,
 * on a step whose card is still held on its waits (`askingDecision`), what
 * brings that card up, since the step asks nothing until then.
 */
function decisionGateWords(tasks: TaskService, record: TaskRecord, gate: TaskGate): string {
  if (askingDecision(record) !== null) return gate.reason ?? "waiting on you";
  return (
    inLanguage(SOURCE_LANGUAGE, () => stepWayBackWords(stepWayBack(tasks.graph, record))) ??
    // i18n-exempt: served to a model reading the task, not shown to a person
    "its card comes up once its waits clear"
  );
}

function toRow(
  tasks: TaskService,
  record: TaskRecord,
  projectKeys: Map<string, string>,
  repoName: (repoId: string) => string | undefined,
  /** On a by-key read, the newest card's reader and the task's events. */
  whole?: {
    cardBody: (taskId: string) => string | undefined;
    events: readonly TaskEvent[];
  },
): TaskQueryRow {
  const { cardBody, events: history = [] } = whole ?? {};
  const mergeCommit = isMergedOrLanded(record) ? currentReceipt(record)?.sha : undefined;
  const reports = cardBody ? tasks.reportEntries(record.id, history).map(reportRead) : [];
  const result = cardBody ? tasks.latestResult(record.id) : undefined;
  const briefed = history.filter((event) => event.kind === "briefed").at(-1);
  const brief = briefed ? tasks.servedBrief(briefed) : undefined;
  const decisions = history
    .filter((event) => event.kind === "card_resolved")
    .map((event) => servedDecision(record, event));
  const flags = tasks.graph.flagsOf(record);
  const parent = record.parentId ? tasks.get(record.parentId) : undefined;
  // An active row names what holds it now, by the board's own rule
  // (./holdingWaits.ts); an open row also names a dropped blocker, which
  // can never clear, so the reader can act on it.
  const blockedBy = (
    record.status === "active"
      ? tasks.graph.waitsHolding(record.id)
      : tasks.graph.waitingOn(record.id)
  ).map((blocker) => blocker.key || blocker.id);
  const waits = record.shape?.side_effect
    ? tasks.graph.blockers(record.id).map((wait) => wait.key || wait.id)
    : [];
  const blocks = tasks.graph.blocking(record.id).map((blocked) => blocked.key || blocked.id);
  const children = tasks.graph.children(record.id);
  const openChildren = children.filter((child) => !TaskService.isClosed(child));
  const origins = tasks.graph.discoveredOrigins(record.id);
  const followUps = tasks.graph.discoveredFrom(record.id);
  const openFollowUps = followUps.filter((followUp) => !TaskService.isClosed(followUp));
  const repo = record.repoId ? repoName(record.repoId) : undefined;
  const change = record.delivery ? taskChangeOf(record.delivery) : null;
  const gate = liveGate(record);
  const waiting =
    (record.status === "open" && record.kind === "work" && !tasks.starts.startAttemptOf(record.id)
      ? inLanguage(SOURCE_LANGUAGE, () =>
          queueWaitOf(
            record,
            tasks.graph.requestedStartHolds(record, "tool").queueWaits,
            tasks.graph.linksTo(record.id),
            children,
            tasks.graph.awaitsFirstmateGo(record),
            tasks.graph.awaitingTag(record),
            crewFilingStateOf(record, tasks.crewFilingOrigin(record.id), () =>
              tasks.starts.stoppedByCaptain(record),
            ),
          ),
        )?.line
      : undefined) ??
    (gate
      ? gateFacts(gate).decision !== null
        ? decisionGateWords(tasks, record, gate)
        : gateFacts(gate).allowance !== null
          ? `quota (${gate.ref ?? "unknown scope"})`
          : "a set time"
      : flags.blocked && blockedBy.length > 0
        ? `blocked by ${blockedBy.join(", ")}${flags.deadBlocker ? " (dropped - cannot clear)" : ""}`
        : undefined);
  const hold = servedHoldWords(record);
  const policies = tasks.policiesOf(record);
  const pictures = cardBody ? picturesOf(tasks, record.id, history) : [];
  const builtOnBy = cardBody ? builtOnRows(tasks, record.id) : [];
  const allowed = cardBody ? alreadyAllowed(tasks, record).allowances : [];
  const tags = tasks.tagsOf(record.id).map((tag) => tag.name);
  const markers = cardBody ? tasks.markersOf(record.id) : [];
  return {
    key: record.key || record.id,
    task_id: record.id,
    ...(mergeCommit ? { merge_commit: mergeCommit } : {}),
    ...(record.delivery?.captainAction ? { required_action: record.delivery.captainAction } : {}),
    ...(cardBody && record.delivery?.requiredActionOffer?.chain
      ? { plan_parts: record.delivery.requiredActionOffer.chain.parts }
      : {}),
    ...(allowed.length > 0
      ? {
          allowed: allowed.map((entry) => ({
            card: entry.card,
            words: entry.words,
            covers: entry.covers,
            at: new Date(entry.at).toISOString(),
            ...(entry.from ? { from: entry.from.key } : {}),
          })),
        }
      : {}),
    ...(policies ? { policies } : {}),
    kind: record.kind,
    status: statusText(record),
    title: servedTaskTitle(record, tasks.graph, "answer"),
    ...(cardBody
      ? {
          short_title: record.shortTitle
            ? servedTaskTitle({ id: record.id, title: record.shortTitle }, tasks.graph, "answer")
            : null,
        }
      : {}),
    project: projectKeys.get(record.projectId) ?? record.projectId,
    ...(tags.length > 0 ? { tags } : {}),
    ...(markers.length > 0 ? { markers } : {}),
    priority: record.priority,
    ...(record.status === "open" && record.kind === "work"
      ? { start_policy: record.startPolicy }
      : {}),
    ...(parent ? { parent: parent.key || parent.id } : {}),
    ...(blockedBy.length > 0 ? { blocked_by: blockedBy } : {}),
    ...(waits.length > 0 ? { waits } : {}),
    ...(blocks.length > 0 ? { blocks } : {}),
    ...(children.length > 0
      ? { children: `${openChildren.length} open of ${children.length}` }
      : {}),
    ...(origins.length > 0
      ? { discovered_from: origins.map((origin) => origin.key || origin.id) }
      : {}),
    ...(followUps.length > 0
      ? { follow_ups: `${openFollowUps.length} open of ${followUps.length}` }
      : {}),
    ...(record.assignee ? { assignee: record.assignee } : {}),
    ...(repo ? { repo } : {}),
    ...(change
      ? {
          change: {
            ...(change.label ? { label: change.label } : {}),
            ...(change.url ? { url: change.url } : {}),
          },
        }
      : {}),
    ...(flags.ready && record.kind === "work" ? { ready: true as const } : {}),
    ...(waiting ? { waiting } : {}),
    ...(hold ? { hold } : {}),
    ...(record.closedReason ? { closed_reason: record.closedReason } : {}),
    ...(record.goal ? { goal: record.goal } : {}),
    ...(record.shape?.override_speed ? { crew_speed: record.shape.override_speed } : {}),
    ...(record.shape?.override_reasoning
      ? {
          reasoning:
            record.shape.override_persistent && record.shape.override_reasoning === "max"
              ? ("persistent" as const)
              : record.shape.override_reasoning,
        }
      : {}),
    ...(record.shape?.basis ? { basis: record.shape.basis } : {}),
    ...(builtOnBy.length > 0 ? { built_on_by: builtOnBy } : {}),
    ...(record.shape?.branch_from ? { branch_from: record.shape.branch_from } : {}),
    ...(record.shape?.merge_from?.length ? { merge_from: record.shape.merge_from } : {}),
    ...(record.shape?.start_at_approval
      ? { start_at_approval: record.shape.start_at_approval }
      : {}),
    ...(record.shape?.needs_merge?.length ? { needs_merge: record.shape.needs_merge } : {}),
    ...(record.shape?.side_effect ? { side_effect: true as const } : {}),
    ...(record.shape?.side_effect && record.shape.side_effect_moment
      ? { moment: record.shape.side_effect_moment }
      : {}),
    ...(record.shape?.side_effect && record.shape.side_effect_tag
      ? { moment_tag: record.shape.side_effect_tag }
      : {}),
    ...(record.shape?.branch ? { branch: record.shape.branch } : {}),
    ...(record.shape?.into ? { into: record.shape.into } : {}),
    ...(cardBody && record.shape?.result_schema
      ? { result_schema: record.shape.result_schema }
      : {}),
    ...(result ? { result: result.value } : {}),
    ...(cardBody ? { reports, decisions, ...(brief ? { brief } : {}) } : {}),
    ...(cardBody && record.outcome ? { outcome: record.outcome } : {}),
    ...(cardBody && record.outcomeSummary ? { outcome_summary: record.outcomeSummary } : {}),
    ...(cardBody ? (body(cardBody, record.id) ?? {}) : {}),
    ...(pictures.length > 0 ? { pictures } : {}),
    updated_at: new Date(record.updatedAt).toISOString(),
  };
}

/**
 * Every project the record keeps, by key, with its folder where it has one,
 * and each of its repositories when it holds several.
 */
function projectRows(tasks: TaskService, reach: TaskQueryReach): TaskQueryProject[] {
  return tasks.projects
    .list()
    .filter((project) => project.archivedAt === null)
    .map((project) => {
      const repositories = tasks.projects.repositoriesOf(project.id).map((repository) => {
        const folder = reach.projectFolder?.(repository.id);
        return { name: repository.name, ...(folder ? { folder } : {}) };
      });
      const folder = repositories[0]?.folder;
      return {
        key: project.key,
        name: project.name,
        ...(folder ? { folder } : {}),
        ...(repositories.length > 1 ? { repositories } : {}),
      };
    });
}

/** The task's pictures by name and copy; a saved reference that points nowhere is left out. */
function picturesOf(
  tasks: TaskService,
  taskId: string,
  events: readonly TaskEvent[],
): { name: string; path: string }[] {
  return tasks.capture.pictures(taskId, events).flatMap((ref) => {
    try {
      return [{ name: ref.name, path: attachmentPath(ref) }];
    } catch {
      return [];
    }
  });
}

function cardWordsOf(card?: string, words?: string): { card_words: string } | undefined {
  return card && words ? { card_words: words } : undefined;
}

function body(
  cardBody: (taskId: string) => string | undefined,
  taskId: string,
): { card: string } | undefined {
  const card = cardBody(taskId);
  return card ? { card } : undefined;
}
