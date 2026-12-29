import { changeSpan } from "@shared/changeSpan";
import {
  checkSnapshotSchema,
  checkSnapshotSummary,
  checkSnapshotTally,
} from "@shared/checkSnapshot";
import { reportSummary } from "@shared/feed";
import { formatNumber } from "@shared/i18n/format";
import {
  englishOf,
  type ReaderLine,
  retainedLine,
  type Said,
  type SaidPart,
  said,
  saidLine,
  saidPart,
  saidPartSchema,
  verbatim,
} from "@shared/i18n/said";
import {
  CREWMATE_TAB_VIA,
  type ReviewHandoffData,
  type RoundLines,
  reviewHandoffDataSchema,
} from "@shared/provenance";
import { DROP_BEFORE_START, DROPPED_BEFORE_START_SAID } from "@shared/recordDrop";
import { withoutIntentLead } from "@shared/rigor";
import {
  speaksAsFirstMatesComputer,
  type TaskActionLine,
  type TaskActivityLine,
  type TaskActivityRow,
  type TaskEventKind,
  type TaskEventView,
} from "@shared/tasks";
import { type MarkedThrough, markedThroughOf, THROUGH_THE_VOICE } from "@shared/through";
import { commitSchema } from "@shared/workIdentity";
import { INFINITARY_COMMAND } from "../integrations/commandWords";
import type { TaskConcernRelation } from "../storage/taskEventStore";
import { keptLoadRunInEvent } from "./keptLoadRuns";
import { savedSaid } from "./taskFeed";

/**
 * Where an event reads in a record's Activity (docs/task-record.md, "What
 * Activity holds"): a `row` of its own, `folded` under the row it led to,
 * or `evidence` omitted only from the compatible condensed projection;
 * the unified timeline exposes it in Activity.
 */
export type ActivityPlace = "row" | "folded" | "evidence";

/**
 * Every event kind's place, the code copy of the table in
 * docs/task-record.md, "What Activity holds". A new kind fails the build
 * until it has one. A row kind folds when its own typed facts say it is
 * minor, and a folded kind is a row when they say it matters - each case is
 * the table's, and `condenseActivity` reads them below.
 */
export const ACTIVITY_PLACES: Record<TaskEventKind, ActivityPlace> = {
  created: "row",
  ask: "row",
  answered: "row",
  briefed: "evidence",
  dispatched: "row",
  steered: "row",
  progress: "row",
  report: "row",
  failed: "row",
  card_raised: "row",
  card_resolved: "row",
  status: "folded",
  linked: "row",
  unlinked: "row",
  moved: "row",
  pr_opened: "row",
  ci: "row",
  landed: "row",
  merged: "row",
  triaged: "row",
  note: "row",
  compacted: "row",
  interrupted: "row",
  decided: "evidence",
  escalated: "row",
  review: "row",
  cap_reset: "row",
  replied: "row",
};

/**
 * One event's place: its kind's, except that a heavy run kept on its task
 * (`keptLoadRuns.ts`), a note, and the moment a start was asked for
 * (`TaskStarts.queueForStart`), a status, are evidence the Timeline tab reads.
 */
export function activityPlaceOf(
  event: Pick<TaskEventView, "kind" | "data" | "ref">,
): ActivityPlace {
  if (keptLoadRunInEvent(event)) return "evidence";
  if (event.kind === "status" && event.data?.startAsked === true) return "evidence";
  return ACTIVITY_PLACES[event.kind];
}

/**
 * An event another task wrote that concerns this one (docs/task-record.md,
 * "Whom an event concerns"), as the record reads it: the task that wrote it,
 * how that task stands to this one, and the task a replacement carried it
 * through. Its kind keeps its place in `ACTIVITY_PLACES`.
 */
export type ConcernedEventView = TaskEventView & {
  /**
   * The task that wrote it, and its change's label (`#N`) when it has one,
   * with the change's page where the host has one.
   */
  from: { id: string; key: string; change?: string; changeUrl?: string };
  relation: TaskConcernRelation;
  /** The key of the task it replaced, through which the event reached this one. */
  via?: string;
};

/** What the record reads besides its own timeline. */
export type ActivityContext = {
  /** A card's title by its id, for a reply under it. */
  cardTitle?: (cardId: string) => string | undefined;
  /** The events of other tasks that concern this one, in timeline order. */
  concerned?: readonly ConcernedEventView[];
  /** Another task's key by its id, for the replacement a drop names. */
  keyOf?: (taskId: string) => string | undefined;
  /** What the task's crewmate did, oldest first (`CrewActions`). */
  actions?: readonly TaskActionLine[];
};

type ProducedLine = TaskActivityLine & ReaderLine;
type ProducedRow = Omit<TaskActivityRow, "folded"> & ProducedLine & { folded?: ProducedLine[] };

/**
 * The record's Activity: every event of the timeline but the evidence, in
 * time order, read in plain words from typed fields only, never from the
 * words (the task popup audit, A8; FI3-1189's rule 2, "fold instead of
 * hiding"). Nothing else is left out: a minor event folds under the next
 * row of the task's own, the one it led to, and what no row followed yet
 * folds under the newest one. `TaskDetail.events` keeps the timeline whole.
 *
 * - a host note is news or bookkeeping as its writer declared
 *   (`data.news`); bookkeeping folds, and so does a host note written
 *   before writers declared;
 * - a line its writer saved as a fact (`data.said`), such as a note, a
 *   status, a close, a link, an interrupt or a failure, carries the fact
 *   (`said`), so the window words it in its own language, and so does each
 *   line this reading words itself from typed facts: the task's creation,
 *   its start, a move to another model, the captain's reply or a reply under
 *   a card, a pull request opened or merged, a close before start, the
 *   checks, a reading's tally included (`checkSnapshotTally`), and another
 *   task's event. Its `text` stays the English agents read; a line its
 *   writer saved as words alone carries no fact;
 * - a status line that does not close the task folds, with any fact it saved;
 * - a `ci` reading with the same result as the last one shown, or with no
 *   change to read, folds;
 * - a report folds the progress line of the task's own just before it,
 *   which it restates, and reads as its one-line summary (on the record,
 *   that line opens to the whole report);
 * - `ci`, `pr_opened` and `dispatched` read in plain words, the model by
 *   the name the captain knows it by, and so does a move to another model
 *   (the host's `note` naming `servedModel`);
 * - a reply the captain typed under a card reads as the captain's words
 *   and the card's title (`cardTitle`), not the whole message its
 *   crewmate was sent, and a reply its crewmate or Firstmate wrote there
 *   reads as its first sentence under the card's title;
 * - a move a panel made on the captain's click says which panel
 *   (`data.panel`, docs/ui-plugins.md "A panel's cards"), and a change the
 *   captain made through `infinitary-axi` says so (`data.through`,
 *   docs/axi-commands.md, "Infinitary from your terminal"), as does one a
 *   call's voice made on the card in front (docs/live-voice.md);
 * - another task's event that concerns this one (FI3-1189's rule 1) is a
 *   row naming that task (`from`), in its time: what happened to it, by how
 *   it stands to this one (`concernedWords`). It takes no fold, and the
 *   far end of a filing folds under it, since the filing's own note says it.
 *
 * What the crewmate did (`context.actions`, oldest first, read from its
 * kept session by `CrewActions`; FI3-1189's rule 3) folds the same way, as
 * a row's `actions`: under the first of the task's own rows recorded at or
 * after it, and what no row followed yet under the newest of them.
 */
export function condenseActivity(
  events: readonly TaskEventView[],
  modelLabel: (model: string) => string,
  context: ActivityContext = {},
): ProducedRow[] {
  const {
    cardTitle = () => undefined,
    concerned = [],
    keyOf = () => undefined,
    actions = [],
  } = context;
  const rows: ProducedRow[] = [];
  /** Folded lines waiting for the row they led to. */
  let pending: ProducedLine[] = [];
  /** What the crewmate did, waiting for the row it led to. */
  let done: TaskActionLine[] = [];
  let next = 0;
  let lastCi: string | undefined;
  /** The task's own change by its label, and its page, once it opened one. */
  let change: string | undefined;
  let changeUrl: string | undefined;
  const waiting = waitingSteers(events);
  for (const event of inTimeOrder(events, concerned)) {
    // What the crewmate did by the time of this event led to it.
    for (let action = actions[next]; action && action.at <= event.at; action = actions[++next]) {
      done.push(action);
    }
    if (activityPlaceOf(event) === "evidence") continue;
    const data = event.data ?? {};
    if ("from" in event) {
      const source = concernedLine(event, keyOf);
      // The pull request the other task opened, or its own change when it merged.
      const named =
        event.kind === "pr_opened"
          ? { label: changeLabelOf(data), url: changeUrlOf(data) }
          : { label: event.from.change, url: event.from.changeUrl };
      const span = changeSpan(source.text, named.label, named.url);
      const line: ProducedLine = {
        id: event.id,
        at: event.at,
        kind: event.kind,
        ...source,
        from: { id: event.from.id, key: event.from.key },
        ...(span ? { change: span } : {}),
        ...saidHere(event),
      };
      if (event.kind === "linked" && event.relation === "origin") pending.push(line);
      else rows.push(line);
      continue;
    }
    const line = (source: ReaderLine): ProducedLine => {
      const panel = typeof data.panel === "string" ? data.panel : undefined;
      const through = panel ? undefined : markedThroughOf(data.through);
      const shown = panel || through ? fromLine(source, panel, through) : source;
      const span = changeSpan(shown.text, change, changeUrl);
      return {
        id: event.id,
        at: event.at,
        kind: event.kind,
        ...shown,
        ...(span ? { change: span } : {}),
        ...saidHere(event),
      };
    };
    const show = (source: ReaderLine) => {
      rows.push({
        ...line(source),
        ...(pending.length > 0 ? { folded: pending } : {}),
        ...(done.length > 0 ? { actions: done } : {}),
      });
      pending = [];
      done = [];
    };
    const fold = (source: ReaderLine) => {
      pending.push(line(source));
    };
    const showSaid = (fact: Said) => show(saidLine(fact));
    switch (event.kind) {
      case "note": {
        const moved = modelMoveOf(data);
        if (moved) {
          showSaid(
            modelMoveSaid({
              from: moved.from ? modelLabel(moved.from) : undefined,
              to: modelLabel(moved.to),
              fallback: moved.fallback,
            }),
          );
        } else {
          // A note its writer saved as a fact (`data.said`) is worded where it is shown.
          const fact = savedSaid(data.said);
          if (isNews(event)) show(retainedLine(event.text, fact));
          else fold(retainedLine(event.text, fact));
        }
        break;
      }
      case "status":
        if (data.status === "done" || data.status === "dropped") {
          const before = droppedBeforeStart(event);
          if (before) showSaid(before);
          else show(retainedLine(event.text, savedSaid(data.said)));
        } else fold(retainedLine(event.text, savedSaid(data.said)));
        break;
      case "ci": {
        const parsed = checkSnapshotSchema.safeParse(data.checks);
        const snapshot = parsed.success ? checkSnapshotSummary(parsed.data) : undefined;
        const result = snapshot?.overall ?? (typeof data.ci === "string" ? data.ci : undefined);
        // The line agents read is the fact's English whatever the home speaks,
        // so a reading's words in another language never reach them.
        const fact = parsed.success
          ? checksReadSaid(checkSnapshotTally(parsed.data), change)
          : result
            ? checksSaid(result, change, data.ciRounds)
            : undefined;
        const source = fact ? saidLine(fact) : verbatim(event.text);
        const identity = snapshot ? JSON.stringify([snapshot.words]) : result;
        if (!result || result === "no-pr" || identity === lastCi) {
          fold(source);
          break;
        }
        lastCi = identity;
        show(source);
        break;
      }
      case "pr_opened": {
        const label = changeLabelOf(data);
        if (label) {
          change = label;
          changeUrl = changeUrlOf(data);
        }
        if (!label) show(verbatim(event.text));
        else if (typeof data.prNumber === "number")
          showSaid(said("recordOpenedPullRequest", { change: label }));
        else showSaid(said("recordPushedBranch", { change: label }));
        break;
      }
      case "merged": {
        // The host's receipt names the pull request and prints its address;
        // the record names it as the pull request, linked to that address.
        if (!change) {
          change = changeLabelOf(data);
          changeUrl = changeUrlOf(data);
        }
        if (change?.startsWith("#")) showSaid(said("recordMergedPullRequest", { change }));
        else show(retainedLine(event.text, savedSaid(data.said)));
        break;
      }
      case "dispatched": {
        // The assignee is the name the app gave the crewmate, shown as given.
        const who = typeof data.assignee === "string" ? data.assignee : undefined;
        const model =
          typeof data.model === "string" && data.model ? modelLabel(data.model) : undefined;
        showSaid(
          who === undefined
            ? model
              ? said("recordStartedCrewmateOn", { model })
              : said("recordStartedCrewmate")
            : model
              ? said("recordStartedOn", { who, model })
              : said("recordStarted", { who }),
        );
        break;
      }
      case "steered": {
        const handoff = handoffSaid(data.handoff, data.outcome === "recorded-held");
        const words = handoff ?? replyWords(event, cardTitle) ?? event.text;
        if (waiting.has(event.id)) {
          // A sized handoff already fills a blank with a message, and a fill holds only one level.
          const part =
            typeof words === "string" || saidPartSchema.safeParse(words).success
              ? (words as string | SaidPart)
              : englishOf(words);
          showSaid(said("recordWaitingDelivery", { words: part }));
        } else if (typeof words === "string") show(verbatim(words));
        else showSaid(words);
        break;
      }
      case "replied": {
        const title = typeof data.cardId === "string" ? cardTitle(data.cardId) : undefined;
        const named = title ?? (typeof data.title === "string" ? data.title : undefined);
        const words = reportSummary(event.text) || event.text;
        const firstmate = event.actor === "firstmate";
        showSaid(
          named
            ? said(firstmate ? "recordFirstmateReplied" : "recordCrewmateReplied", {
                title: named,
                words,
              })
            : said(firstmate ? "recordFirstmateRepliedUntitled" : "recordCrewmateRepliedUntitled", {
                words,
              }),
        );
        break;
      }
      case "report": {
        const restated = rows.findLastIndex((row) => !row.from);
        const before = rows[restated];
        if (before?.kind === "progress") {
          rows.splice(restated, 1);
          const { folded = [], actions: led = [], ...progress } = before;
          pending = [...folded, progress, ...pending];
          done = [...led, ...done];
        }
        show(verbatim(reportHeadline(event.text, data.summary)));
        break;
      }
      case "created":
        show(retainedLine(event.text, createdSaid(event.text)));
        break;
      default:
        if (ACTIVITY_PLACES[event.kind] === "folded")
          fold(retainedLine(event.text, savedSaid(data.said)));
        else show(retainedLine(event.text, savedSaid(data.said)));
    }
  }
  // Nothing is dropped: what no row followed yet folds under the newest of
  // the task's own rows, and with none the folded events stand as rows.
  done.push(...actions.slice(next));
  if (pending.length > 0 && !rows.some((row) => !row.from)) {
    rows.push(...pending);
    rows.sort((a, b) => a.at - b.at || a.id - b.id);
    pending = [];
  }
  const newest = rows.findLastIndex((row) => !row.from);
  const row = rows[newest];
  if (row && (pending.length > 0 || done.length > 0)) {
    rows[newest] = {
      ...row,
      ...(pending.length > 0 ? { folded: [...(row.folded ?? []), ...pending] } : {}),
      ...(done.length > 0 ? { actions: [...(row.actions ?? []), ...done] } : {}),
    };
  }
  return rows;
}

/**
 * The steers kept on the lane for the turn after a running one, by event,
 * that no turn has delivered yet: the record says their lane rows reached
 * the session (`CrewTurns.noteKeptGuidance`, kept on a fold's `compacted`
 * row), and a later report or the task's
 * close ends the wait too, since nothing still waits on a turn after either.
 */
function waitingSteers(events: readonly TaskEventView[]): Set<number> {
  const delivered = new Set<number>();
  let settled = Number.NEGATIVE_INFINITY;
  for (const event of events) {
    const data = event.data ?? {};
    if ((event.kind === "note" || event.kind === "compacted") && Array.isArray(data.delivered))
      for (const id of data.delivered) if (typeof id === "number") delivered.add(id);
    if (event.kind === "report" || (event.kind === "status" && isClosing(data.status)))
      settled = Math.max(settled, event.id);
  }
  const waiting = new Set<number>();
  for (const event of events) {
    const data = event.data ?? {};
    if (event.kind !== "steered" || data.outcome !== "queued-next-turn") continue;
    if (typeof data.inboxId !== "number" || delivered.has(data.inboxId)) continue;
    if (event.id < settled) continue;
    waiting.add(event.id);
  }
  return waiting;
}

function isClosing(status: unknown): boolean {
  return status === "done" || status === "dropped";
}

/**
 * A line in the first mate's computer's own words says so (`saidHere`), for
 * a computer that controls it to name that computer where the line says
 * this computer (docs/view.md, "The first mate's own words").
 */
function saidHere(event: TaskEventView): { saidHere?: true } {
  return speaksAsFirstMatesComputer(event.actor) ? { saidHere: true } : {};
}

function inTimeOrder(
  own: readonly TaskEventView[],
  concerned: readonly ConcernedEventView[],
): (TaskEventView | ConcernedEventView)[] {
  if (concerned.length === 0) return [...own];
  return [...own, ...concerned].sort((a, b) => a.at - b.at || a.id - b.id);
}

/**
 * Another task's event as this task's Activity reads it (FI3-1189's rule 1):
 * that task by its key and how it stands to this one, then what happened
 * to it, read from typed fields only - a milestone (filed, started, a pull
 * request opened, merged, closed and why, failed), a link at its far end,
 * or a merge refused while it waits on this task. The English of
 * `concernedSaid`, or the other task's own line after its key.
 */
export function concernedWords(
  event: ConcernedEventView,
  keyOf: (taskId: string) => string | undefined = () => undefined,
): string {
  return concernedLine(event, keyOf).text;
}

/**
 * `concernedWords` with the fact the window words it from in its own
 * language, which an event the words do not know has none of.
 */
function concernedLine(
  event: ConcernedEventView,
  keyOf: (taskId: string) => string | undefined,
): ReaderLine {
  const fact = concernedSaid(event, keyOf);
  return fact ? saidLine(fact) : verbatim(`${event.from.key}: ${event.text}`);
}

function concernedSaid(
  event: ConcernedEventView,
  keyOf: (taskId: string) => string | undefined,
): Said | undefined {
  const key = event.from.key;
  if (event.kind === "linked" || event.kind === "unlinked") {
    const no = event.kind === "unlinked";
    switch (event.relation) {
      case "waiter":
        return said(no ? "recordAboutNoLongerWaits" : "recordAboutWaits", { key });
      case "origin":
        return said(no ? "recordAboutNoLongerFiledFrom" : "recordAboutFiledFrom", { key });
      case "replacement":
        return said(no ? "recordAboutNoLongerReplaces" : "recordAboutReplaces", { key });
      default:
        return said(no ? "recordAboutNoLongerRelated" : "recordAboutRelated", { key });
    }
  }
  const happened = milestoneSaid(event, keyOf);
  if (!happened) return undefined;
  const subject = event.via
    ? saidPart("recordAboutVia", { key, via: event.via })
    : RELATION_SAID[event.relation](key);
  return said("recordAbout", { subject, happened });
}

/** The other task as the subject of its row, by how it stands to this one. */
const RELATION_SAID: Record<TaskConcernRelation, (key: string) => SaidPart> = {
  part: (key) => saidPart("recordAboutPart", { key }),
  parent: (key) => saidPart("recordAboutParent", { key }),
  "follow-up": (key) => saidPart("recordAboutFollowUp", { key }),
  origin: (key) => saidPart("recordAboutOrigin", { key }),
  blocker: (key) => saidPart("recordAboutBlocker", { key }),
  waiter: (key) => saidPart("recordAboutWaiter", { key }),
  replacement: (key) => saidPart("recordAboutReplacement", { key }),
  replaced: (key) => saidPart("recordAboutReplaced", { key }),
  "built-on": (key) => saidPart("recordAboutBuiltOn", { key }),
  related: (key) => saidPart("recordAboutRelatedTask", { key }),
};

/** What happened to the other task, or undefined when the event is not one the words know. */
function milestoneSaid(
  event: ConcernedEventView,
  keyOf: (taskId: string) => string | undefined,
): SaidPart | undefined {
  const data = event.data ?? {};
  switch (event.kind) {
    case "created":
      return saidPart("recordAboutFiled");
    case "dispatched":
      return saidPart("recordAboutStarted");
    case "pr_opened": {
      const change = changeLabelOf(data);
      if (!change) return saidPart("recordAboutOpenedPull");
      return typeof data.prNumber === "number"
        ? saidPart("recordAboutOpenedPullRequest", { change })
        : saidPart("recordAboutPushedBranch", { change });
    }
    case "merged": {
      const change = event.from.change;
      if (!change) return saidPart("recordAboutMerged");
      return change.startsWith("#")
        ? saidPart("recordAboutMergedPullRequest", { change })
        : saidPart("recordAboutMergedBranch", { change });
    }
    case "landed":
      return saidPart("recordAboutMerged");
    case "failed":
      return saidPart("recordAboutFailed");
    case "status":
      return closedSaid(event, keyOf);
    case "note":
      return typeof data.refused === "string" ? saidPart("recordAboutCouldNotMerge") : undefined;
    default:
      return undefined;
  }
}

/** How another task closed, and why: the replacement a drop names, or the words it was dropped with. */
function closedSaid(
  event: ConcernedEventView,
  keyOf: (taskId: string) => string | undefined,
): SaidPart | undefined {
  const data = event.data ?? {};
  if (data.status === "dropped") {
    const replacement = typeof data.replacedBy === "string" ? keyOf(data.replacedBy) : undefined;
    if (replacement) return saidPart("recordAboutDroppedFor", { key: replacement });
    if (data.reason === "discarded") return saidPart("recordAboutDiscarded");
    const why = event.text.startsWith("dropped - ") ? event.text.slice(10).trim() : "";
    return why
      ? saidPart("recordAboutDroppedWhy", { why: why.replace(/\.$/, "") })
      : saidPart("recordAboutDropped");
  }
  if (data.status !== "done") return undefined;
  const carrier = typeof data.replacedBy === "string" ? keyOf(data.replacedBy) : undefined;
  if (data.reason === "superseded" && carrier)
    return saidPart("recordAboutCarriedOn", { key: carrier });
  switch (data.reason) {
    case "answered":
      return saidPart("recordAboutAnswered");
    case "finished":
      return saidPart("recordAboutFinished");
    case "released":
      return saidPart("recordAboutReleased");
    default:
      return saidPart("recordAboutClosed");
  }
}

/**
 * A note's place as its writer declared it (`TaskService.note`'s `news`):
 * one written before writers declared is news unless the host wrote it.
 */
function isNews(event: TaskEventView): boolean {
  const news = event.data?.news;
  return typeof news === "boolean" ? news : event.actor !== "host";
}

/**
 * A reply the captain typed under a card, as the captain's words in the
 * steer's text (`SteerEventData.words`) and the card's title, or a line he
 * typed in the task card's Crewmate tab, as his words; undefined for any
 * other steer, or one recorded before the span was.
 */
function replyWords(
  event: TaskEventView,
  cardTitle: (cardId: string) => string | undefined,
): SaidPart | undefined {
  const span = event.data?.words;
  if (!span || typeof span !== "object") return undefined;
  const { from, to } = span as { from?: unknown; to?: unknown };
  if (typeof from !== "number" || typeof to !== "number" || from > to || to > event.text.length) {
    return undefined;
  }
  const words = event.text.slice(from, to).trim();
  if (event.data?.via === CREWMATE_TAB_VIA) {
    return words
      ? saidPart("recordToldCrewmate", { words })
      : saidPart("recordToldCrewmateSomething");
  }
  const cardId = event.data?.cardId;
  const title = typeof cardId === "string" ? cardTitle(cardId) : undefined;
  if (title)
    return words
      ? saidPart("recordReplied", { title, words })
      : saidPart("recordRepliedNoWords", { title });
  return words
    ? saidPart("recordRepliedUntitled", { words })
    : saidPart("recordRepliedNoWordsUntitled");
}

/**
 * The receipt `TaskService.create` writes, `created "<title>"`, as a fact
 * filled with the title it names; undefined for any other words.
 */
function createdSaid(text: string): SaidPart | undefined {
  const title = /^created "(.*)"$/s.exec(text)?.[1];
  return title === undefined ? undefined : saidPart("recordCreated", { title });
}

/** A nested fact cannot fill another blank; keep the fully qualified English in that case. */
function fromLine(
  source: ReaderLine,
  panel: string | undefined,
  through: MarkedThrough | undefined,
): ReaderLine {
  const part = saidPartSchema.safeParse(source.said);
  const words = part.success && englishOf(part.data) ? part.data : source.text;
  const stopped = /[.!?]$/.test(source.text);
  const qualified = panel
    ? said("recordFromPanel", { words, panel })
    : through === THROUGH_THE_VOICE
      ? said(stopped ? "recordFromVoice" : "recordFromVoiceStop", {
          words,
          spoken: saidPart("uiCallSpoken"),
        })
      : said(stopped ? "recordFromCommand" : "recordFromCommandStop", {
          words,
          command: INFINITARY_COMMAND,
        });
  return typeof words === "string" ? verbatim(englishOf(qualified)) : saidLine(qualified);
}

/**
 * A review handoff the host sent, as one sentence from its typed facts
 * (`SteerEventData.handoff`; docs/delivery-rigor.md, "A review handoff on
 * the record"), never the words the crewmate was sent, which the Crewmate
 * tab keeps. Undefined for any other steer, or one recorded before handoffs
 * kept their facts.
 */
function handoffSaid(value: unknown, held: boolean): Said | undefined {
  const parsed = reviewHandoffDataSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const { head, lines } = parsed.data;
  const version = commitSchema.safeParse(head).success ? head.slice(0, 7) : head;
  // A steer kept on the lane (a crew stop, a parked task, an out-of-reach
  // computer) reached no one yet, so its line never says the app sent it.
  if (held) return saidPart("recordHandoffHeld", { head: version });
  const handoff = handoffStepSaid(parsed.data, version);
  // The change's lines at that version (#411's plan, part size-each-round);
  // an unread change names no count, never a zero.
  return lines && handoff.m !== "recordHandoffDecision" && handoff.m !== "recordHandoffDecided"
    ? said("recordHandoffSized", { handoff, head: version, lines: linesSaid(lines) })
    : handoff;
}

/** A change's lines in a handoff's sentence, the generated files' named apart. */
function linesSaid(lines: RoundLines): SaidPart {
  const added = formatNumber(lines.added);
  const deleted = formatNumber(lines.deleted);
  return lines.generated
    ? saidPart("recordHandoffLinesGenerated", {
        added,
        deleted,
        generatedAdded: formatNumber(lines.generated.added),
        generatedDeleted: formatNumber(lines.generated.deleted),
      })
    : saidPart("recordHandoffLines", { added, deleted });
}

function handoffStepSaid(
  data: { stage: ReviewHandoffData["stage"]; from: string; findings?: number; round?: number },
  version: string,
): SaidPart {
  const { stage, from, findings = 0, round } = data;
  const count = String(round ?? 1);
  switch (stage) {
    case "fix":
      return saidPart("recordHandoffFix", { round: count, head: version, count: findings });
    case "proof":
      return saidPart("recordHandoffProof", { round: count, head: version });
    case "ship":
      return saidPart("recordHandoffShip", { round: count, head: version });
    case "reread":
      return saidPart("recordHandoffReread", { round: count, head: version, change: from });
    case "card":
      return saidPart("recordHandoffCard", { round: count, head: version, count: findings });
    case "decision":
      return saidPart("recordHandoffDecision");
    case "decided":
      return saidPart("recordHandoffDecided");
  }
}

/**
 * A move to another model, as the timeline and the feed say it
 * (`CrewServing.recordServedModel`), each model by the name the captain
 * knows it by: the backend's own fallback names the model whose safeguards
 * stopped a reply.
 */
export function modelMoveWords(move: { from?: string; to: string; fallback: boolean }): string {
  if (!move.from) return `Moved to ${move.to}`;
  return move.fallback
    ? `Moved from ${move.from} to ${move.to} after ${move.from}'s safeguards stopped a reply`
    : `Moved from ${move.from} to ${move.to}`;
}

/** A move to another model as its Activity line, a sentence `modelMoveWords` says. */
function modelMoveSaid(move: { from?: string; to: string; fallback: boolean }): SaidPart {
  if (!move.from) return saidPart("recordMovedTo", { to: move.to });
  return move.fallback
    ? saidPart("recordMovedAfterSafeguards", { from: move.from, to: move.to })
    : saidPart("recordMovedFromTo", { from: move.from, to: move.to });
}

/** The observed restart result shared by the timeline, feed and its readers. */
export const RESTART_RESUMED_WORDS = "Carried on by itself after the app reopened.";

/**
 * The launch's feed line naming the tasks a quit, restart or update paused,
 * which carry on by themselves (`CrewWatch.announceCarryOn`, INF-1272).
 */
export function carryOnWords(tasks: readonly { key: string; title: string }[]): string {
  const named = tasks.map((task) => `${task.key} “${task.title}”`).join(", ");
  return tasks.length === 1
    ? `The app reopened. Automatic recovery is pending for 1 task: ${named}.`
    : `The app reopened. Automatic recovery is pending for ${tasks.length} tasks: ${named}.`;
}

/** The typed facts of a move to another model, as `recordServedModel` writes them. */
function modelMoveOf(
  data: Record<string, unknown>,
): { from?: string; to: string; fallback: boolean } | undefined {
  if (typeof data.servedModel !== "string" || !data.servedModel) return undefined;
  const fallback =
    data.fallback && typeof data.fallback === "object"
      ? (data.fallback as Record<string, unknown>)
      : undefined;
  const from =
    typeof fallback?.from === "string"
      ? fallback.from
      : typeof data.from === "string"
        ? data.from
        : undefined;
  return { to: data.servedModel, ...(from ? { from } : {}), fallback: fallback !== undefined };
}

/**
 * A report's headline: the summary the crewmate gave with it, or its first
 * sentence past any Intent section. A summary stored before reports skipped
 * their Intent section (it still opens with the heading) reads again.
 */
export function reportHeadline(report: string, stored?: unknown): string {
  if (typeof stored === "string" && stored.trim() && withoutIntentLead(stored) === stored) {
    return stored;
  }
  return reportSummary(report) || (typeof stored === "string" && stored) || report;
}

function droppedBeforeStart(event: TaskEventView): Said | null {
  const data = event.data ?? {};
  if (data[DROP_BEFORE_START] === true && event.actor === "captain" && data.status === "dropped") {
    return DROPPED_BEFORE_START_SAID;
  }
  return null;
}

function changeUrlOf(data: Record<string, unknown>): string | undefined {
  return typeof data.prUrl === "string" ? data.prUrl : undefined;
}

function changeLabelOf(data: Record<string, unknown>): string | undefined {
  if (typeof data.changeLabel === "string" && data.changeLabel) return data.changeLabel;
  return typeof data.prNumber === "number" ? `#${data.prNumber}` : undefined;
}

/** A checks event's line in English, as agents read it whatever the home speaks. */
export function checksSentence(
  result: string,
  change: string | undefined,
  rounds: unknown,
): string {
  return englishOf(checksSaid(result, change, rounds));
}

/** A checks event's line as a fact: how the checks on its change read, with the round when they failed. */
function checksSaid(result: string, change: string | undefined, rounds: unknown): Said {
  const pull = change?.startsWith("#");
  if (result === "merged")
    return change
      ? said("recordChecksMergedOutsideNamed", { change })
      : said("recordChecksMergedOutside");
  if (result === "green")
    return !change
      ? said("recordChecksPassed")
      : pull
        ? said("recordChecksPassedOnPullRequest", { change })
        : said("recordChecksPassedOnBranch", { change });
  if (result === "pending")
    return !change
      ? said("recordChecksRunning")
      : pull
        ? said("recordChecksRunningOnPullRequest", { change })
        : said("recordChecksRunningOnBranch", { change });
  if (typeof rounds === "number") {
    const round = String(rounds);
    return !change
      ? said("recordChecksFailedRound", { round })
      : pull
        ? said("recordChecksFailedOnPullRequestRound", { change, round })
        : said("recordChecksFailedOnBranchRound", { change, round });
  }
  return !change
    ? said("recordChecksFailed")
    : pull
      ? said("recordChecksFailedOnPullRequest", { change })
      : said("recordChecksFailedOnBranch", { change });
}

/** A checks reading's line as a fact: its tally (`checkSnapshotTally`) on the task's change. */
function checksReadSaid(tally: SaidPart, change: string | undefined): Said {
  if (!change) return said("recordChecksRead", { tally });
  return change.startsWith("#")
    ? said("recordChecksReadOnPullRequest", { tally, change })
    : said("recordChecksReadOnBranch", { tally, change });
}
