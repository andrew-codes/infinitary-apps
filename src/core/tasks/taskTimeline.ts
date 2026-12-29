import { shownLineText } from "@shared/attachments";
import { DECLINE_ACTION_ID } from "@shared/cardLeave";
import type { CardMessage, CardObservation, CardObservationKind } from "@shared/cards";
import { cardWords } from "@shared/cardWords";
import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import {
  cardTextSaid,
  englishOf,
  type ReaderLine,
  type Said,
  type SaidPart,
  said,
  saidLine,
  saidPart,
  saidPartSchema,
  verbatim,
} from "@shared/i18n/said";
import { pastEndingSaid } from "@shared/pastCard";
import {
  TIMELINE_SCHEMA_VERSION,
  type TimelineContentKind,
  type TimelineEntry,
  type TimelineLink,
  type TimelineReading,
  type TimelineSource,
} from "@shared/timeline";
import {
  TIMELINE_BRIEF_REVISED,
  TIMELINE_BRIEF_REVISED_SAID,
  timelineActorWords,
  timelineConversationSaid,
  timelineSummaryLine,
} from "@shared/timelineWords";
import { withoutReaderMarks, withoutReaderMarksIn } from "../orchestrator/readerData";
import { type ReplyUnder, replyUnder, type TypedUnder } from "../orchestrator/readerReplies";
import type { CardStore } from "../storage/cardStore";
import {
  type ConcernedTaskEvent,
  type TaskEvent,
  type TaskEventKind,
  timelineEventIdentity,
} from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskSessionObservationRecord } from "../storage/taskSessionStore";
import type { SavedSpecification } from "../storage/taskSpecificationStore";
import { atOnce, type Parts } from "../turnParts";
import type { SourcedAction } from "./crewActions";
import {
  activityPlaceOf,
  type ConcernedEventView,
  condenseActivity,
  reportHeadline,
} from "./recordActivity";
import { type ReportEntry, reportEntryOf } from "./reportEntry";
import { savedSaid } from "./taskFeed";
import type { TaskService } from "./taskService";
import { threadLineSummary } from "./threadLineSummary";

/**
 * The one reader of a task's durable entries (INF-1296 piece 1,
 * docs/task-record.md "The unified timeline"). It normalizes, read-only,
 * what the owners keep - the task's events and the events of other tasks
 * that concern it, its cards' evidence and thread lines, and the actions in
 * its crewmate's kept sessions - into `TimelineEntry` rows. It copies
 * nothing, writes nothing, wakes nothing and grants nothing: an entry is a
 * reference, and `expand` reads the exact record it names from its owner.
 *
 * Order: entries with a recorded time by that time; at a tie, by source
 * (task events, card evidence, thread lines, actions), then each source's
 * own order. A tie across sources is presentation order, never a claimed
 * cause. An entry whose source holds no time stays undated, ahead of the
 * dated ones in its source's order. One occurrence recorded by two owners
 * folds into one entry only where an owner named the other's record
 * (`aliases`); matching words or nearby times never fold anything.
 */

/** Every task event kind's content kind; a new event kind fails the build until it has one. */
export const EVENT_CONTENT: Record<TaskEventKind, TimelineContentKind> = {
  created: "filing",
  ask: "ask",
  answered: "answer",
  briefed: "brief",
  dispatched: "dispatch",
  steered: "steer",
  progress: "progress",
  report: "report",
  failed: "failure",
  card_raised: "card-raised",
  card_resolved: "card-choice",
  status: "status",
  linked: "link",
  unlinked: "link",
  moved: "move",
  pr_opened: "change",
  ci: "check",
  landed: "merge",
  merged: "merge",
  triaged: "triage",
  note: "note",
  compacted: "compacted",
  interrupted: "interruption",
  decided: "decision",
  escalated: "escalation",
  review: "review",
  cap_reset: "cap-reset",
  replied: "reply",
};

/** Every card observation kind's content kind; a thread line's reference folds into its line. */
export const OBSERVATION_CONTENT: Record<CardObservationKind, TimelineContentKind> = {
  offer: "card-offer",
  availability: "card-availability",
  action: "card-choice",
  message_ref: "card-message",
  exit: "card-exit",
  effect_receipt: "effect-result",
  seen: "card-seen",
};

/** Observations a view may fold: where a card stood on the stage, and that it was seen. */
const QUIET_OBSERVATIONS: ReadonlySet<CardObservationKind> = new Set(["availability", "seen"]);

/** How many tasks' card words the reader keeps at once, the least recently read let go first. */
const WORDS_TASKS_MAX = 16;

/**
 * What a paged read stands on: the newest record of each source it saw on
 * its first page. Later pages read up to the same cut, so work that
 * arrives meanwhile never shifts or repeats a page.
 */
export type TimelineCut = {
  event: number;
  observation: number;
  message: number;
  /** Each kept session file read, by name, and how many actions it held. */
  actions: Record<string, number>;
  sessions?: number;
};

export type TimelinePage = {
  entries: TimelineEntry[];
  /** Where the next page starts, or null when this page reached the cut's end. */
  cursor: string | null;
};

/** The exact record an entry names, as its owner holds it. */
export type TimelineRecord =
  | {
      source: "task-event";
      event: TaskEvent;
      report?: ReportEntry;
      /** A brief receipt, read back whole as it was served. */
      brief?: string;
      specification?: SavedSpecification;
    }
  | { source: "card-observation"; observation: CardObservation }
  | { source: "card-message"; message: CardMessage }
  | { source: "session-action"; action: SourcedAction }
  | { source: "session-observation"; observation: TaskSessionObservationRecord };

/**
 * An entry opened: the record it names, or why it cannot be read - `gone`
 * when its owner no longer holds it (an erased card, a compacted event, a
 * session file no longer kept), `unknown` for an id that is not one of
 * this task's entries. Never a later revision in its place.
 */
export type TimelineExpansion =
  | { id: string; status: "available"; record: TimelineRecord }
  | { id: string; status: "unavailable"; reason: "gone" | "unknown" };

/** A task's own events and those of other tasks concerning it, as one read of the record took them. */
export type TaskEventsRead = {
  own: readonly TaskEvent[];
  concerning: readonly ConcernedTaskEvent[];
};

export type TaskTimelineOptions = {
  tasks: TaskService;
  modelLabel?: (model: string) => string | undefined;
  /** The card evidence and threads; without it the timeline holds the task's events and actions. */
  cards?: Pick<
    CardStore,
    | "observationsForTaskParts"
    | "observationsMark"
    | "observationById"
    | "messagesForTask"
    | "messageById"
    | "get"
  >;
  /** What the task's crewmate did, from its kept sessions (`CrewActions.sourced`). */
  actions?: (task: TaskRecord) => readonly SourcedAction[];
  /** Reads those sessions as far as they go, a piece per part, so `actions` finds little left (`CrewActions.ahead`). */
  actionsAhead?: (task: TaskRecord) => Parts<void>;
};

/** An entry with the exact record it names; null when its owner no longer holds it. */
export type TimelineSourceRead = { entry: TimelineEntry; record: TimelineRecord | null };

type SortKey = { dated: boolean; at: number; rank: number; order: (number | string)[] };
/** A producer chooses a fact or explicit verbatim words even where older homes omit the fact. */
type ProducedReading = Omit<TimelineReading, "actorLabel"> & {
  summarySaid: Said | undefined;
  textParts: (string | Said)[] | undefined;
};

type ModelLine = { english: string };
function modelLine(fact: Said): ModelLine {
  return { english: englishOf(fact) };
}

type Placed = { entry: TimelineEntry; key: SortKey };

const SOURCE_RANK: Record<TimelineSource, number> = {
  "task-event": 0,
  "card-observation": 1,
  "card-message": 2,
  "session-action": 3,
  "session-observation": 4,
};

export class TaskTimeline {
  /**
   * Each recently read task's card words, by offer observation id. An
   * observation never changes once written, so its words are read from its
   * body once; the window reads a task's history again on every push while
   * its record is open, and a body can run to megabytes (INF-3909).
   */
  private readonly words = new Map<string, Map<string, string>>();

  constructor(private readonly options: TaskTimelineOptions) {}

  /** The task's whole timeline, in order. */
  entries(taskId: string): TimelineEntry[] {
    return atOnce(this.collect(taskId)).placed.map((item) => item.entry);
  }

  /**
   * Plain readings and exact retained details shared with Activity; no current-row substitution.
   * `evidence` is the task's card observations, and `events` its own events
   * and those concerning it, when the caller already read them.
   */
  history(
    taskId: string,
    evidence?: readonly CardObservation[],
    events?: TaskEventsRead,
  ): TimelineReading[] {
    return atOnce(this.historyParts(taskId, evidence, events));
  }

  /** The same history, resting between its readings: an offer's words are read from a whole card body. */
  *historyParts(
    taskId: string,
    evidence?: readonly CardObservation[],
    events?: TaskEventsRead,
  ): Parts<TimelineReading[]> {
    const { placed, records, activityGroups, offers, conversationSaid, lineSaid } =
      yield* this.collect(taskId, undefined, true, shownEvent, evidence, events);
    yield;
    const wordsOf = this.offerWords(taskId);
    const readingOf = (entry: TimelineEntry): ProducedReading => {
      const record = records.get(entry.id);
      if (!record) return { entry, text: null, summarySaid: undefined, textParts: undefined };
      switch (record.source) {
        case "task-event": {
          const saved = savedSaid(record.event.data?.said);
          const fact = lineSaid.get(record.event.id);
          const receipt = record.brief ?? this.options.tasks.capture.eventReceipt(record.event);
          return {
            entry,
            ...(record.specification
              ? {
                  summarySaid: TIMELINE_BRIEF_REVISED_SAID,
                  text: TIMELINE_BRIEF_REVISED,
                  textSaid: TIMELINE_BRIEF_REVISED_SAID,
                  textParts: [TIMELINE_BRIEF_REVISED_SAID],
                  details: `${record.event.text}\n\n${JSON.stringify(record.specification, null, 2)}`,
                }
              : {
                  summarySaid: fact,
                  textParts: saved && record.event.kind === "note" ? [saved] : undefined,
                  ...(readsWhole(record.event) && fact ? { wholeSummary: true as const } : {}),
                  ...(saved && record.event.kind === "note" ? { textSaid: saved } : {}),
                  text: receipt,
                }),
          };
        }
        case "card-message": {
          const said = record.message.said;
          return {
            entry,
            summarySaid: said,
            textParts: said ? [said] : undefined,
            ...(said ? { textSaid: said } : {}),
            text: shownLineText(record.message),
          };
        }
        case "session-action":
          return {
            entry,
            text: record.action.text,
            summarySaid: undefined,
            textParts: undefined,
          };
        case "session-observation": {
          const observed = record.observation;
          const fact = conversationSaid.get(entry.id);
          return {
            entry,
            summarySaid: fact,
            textSaid: fact,
            textParts: fact ? [fact] : undefined,
            text: entry.summary,
            details: [
              `Conversation: ${observed.conversation}`,
              `Model: ${observed.model ?? "Unknown"}`,
              `Computer: ${observed.computer ?? "Unknown"}`,
              `Recorded reason: ${observed.began}`,
            ].join("\n"),
          };
        }
        case "card-observation": {
          const observation = record.observation;
          const offer = observation.offerId ? offers.get(observation.offerId) : undefined;
          const summary = observationSummarySaid(observation, offer, asSaid);
          const said = observationSaid(observation, summary);
          const choices = observation.kind === "offer" ? offerChoices(observation) : [];
          const parts = observationParts(observation, summary, wordsOf, said, choices);
          return {
            entry,
            summarySaid: summary,
            text:
              parts?.map((part) => (typeof part === "string" ? part : englishOf(part))).join("") ??
              null,
            textParts: parts && (said || choices.some((choice) => choice.said)) ? parts : undefined,
            ...(said ? { textSaid: said } : {}),
            ...(choices.some((choice) => choice.said)
              ? { choicesSaid: choices.map((choice) => choice.said ?? null) }
              : {}),
            ...(observation.kind === "action" && observation.payload.frameValue !== undefined
              ? { details: observation.payload.frameValue }
              : {}),
          };
        }
      }
      return record satisfies never;
    };
    const readings: TimelineReading[] = [];
    for (const { entry } of placed) {
      readings.push({
        ...readingOf(entry),
        actorLabel: inLanguage(SOURCE_LANGUAGE, () => timelineActorWords(entry.actor)),
        ...(activityGroups.has(entry.id) ? { activityRowId: activityGroups.get(entry.id) } : {}),
      });
      yield;
    }
    return readings;
  }

  /**
   * The words of a task's offers, each body read once: what this read does
   * not ask for is let go with it, so an erased card's words go too.
   */
  private offerWords(taskId: string): (observation: OfferObservation) => string {
    const held = this.words.get(taskId);
    const kept = new Map<string, string>();
    this.words.delete(taskId);
    this.words.set(taskId, kept);
    if (this.words.size > WORDS_TASKS_MAX) {
      const oldest = this.words.keys().next().value;
      if (oldest !== undefined) this.words.delete(oldest);
    }
    return (observation) => {
      const words = held?.get(observation.id) ?? cardWords(observation.payload.body);
      kept.set(observation.id, words);
      return words;
    };
  }

  /** Each normalized entry with its owner's exact typed payload, for agent history reads. */
  sources(taskId: string): TimelineSourceRead[] {
    return atOnce(this.sourceParts(taskId));
  }

  /** The same sources, resting between their parts; read them as of one `moment`. */
  *sourceParts(taskId: string): Parts<TimelineSourceRead[]> {
    const { placed, records } = yield* this.collect(taskId, undefined, true);
    return placed.map(({ entry }) => ({ entry, record: records.get(entry.id) ?? null }));
  }

  /** Reads the crewmate's kept sessions ahead of a timeline, whose longest part they are. */
  *ahead(taskId: string): Parts<void> {
    const task = this.options.tasks.get(taskId);
    if (task && this.options.actionsAhead) yield* this.options.actionsAhead(task);
  }

  /**
   * A mark that moves with every change to what a task's timeline is read
   * from, for a read that rests between its parts (`atOneMoment`). A kept
   * session has none here: a read takes what it holds in one part.
   */
  moment(taskId: string): string {
    const { tasks, cards } = this.options;
    return `${tasks.boardSeq()}/${cards?.observationsMark(taskId) ?? ""}`;
  }

  /**
   * The card a captain's reply was typed under and the reply's line in its
   * thread (`AskRecord.typedUnder`), each as the record keeps it; either is
   * absent when this timeline holds no cards or the record no longer does.
   */
  replyUnder(typed: TypedUnder): ReplyUnder {
    const cards = this.options.cards;
    return cards ? replyUnder(cards, typed) : {};
  }

  /**
   * One page of the task's timeline: the first `limit` entries, or those
   * after `cursor` up to the cut the first page took. Without `limit` the
   * page runs to the cut's end.
   */
  read(taskId: string, options: { limit?: number; cursor?: string } = {}): TimelinePage {
    const from = options.cursor ? parseCursor(options.cursor) : undefined;
    const { placed, cut } = atOnce(this.collect(taskId, from?.cut));
    const after = from?.after;
    const rest = after ? placed.filter((item) => compareKeys(item.key, after) > 0) : placed;
    const limit = options.limit ?? rest.length;
    const page = rest.slice(0, Math.max(0, limit));
    const last = page.at(-1);
    return {
      entries: page.map((item) => item.entry),
      cursor: last && rest.length > page.length ? cursorOf(cut, last.key) : null,
    };
  }

  /** The exact record one of the task's entries names, read from its owner now. */
  expand(taskId: string, id: string): TimelineExpansion {
    const unknown = { id, status: "unavailable" as const, reason: "unknown" as const };
    const gone = { id, status: "unavailable" as const, reason: "gone" as const };
    const [source, ...rest] = id.split(":");
    const tail = rest.join(":");
    const { tasks, cards } = this.options;
    switch (source) {
      case "task-event": {
        const local = Number(tail);
        const event =
          tasks.eventByIdentity(id) ?? (Number.isInteger(local) ? tasks.event(local) : undefined);
        if (!event) return gone;
        if (event.taskId !== taskId && !tasks.concerning(taskId).some((e) => e.id === event.id))
          return unknown;
        const record = eventRecord(tasks, event);
        return { id, status: "available", record };
      }
      case "card-observation": {
        if (!cards) return gone;
        const observation = cards.observationById(tail);
        if (!observation) return gone;
        if (observation.taskId !== taskId) return unknown;
        return { id, status: "available", record: { source: "card-observation", observation } };
      }
      case "card-message": {
        const messageId = Number(tail);
        if (!Number.isInteger(messageId)) return unknown;
        if (!cards) return gone;
        const message = cards.messageById(messageId);
        if (!message) return gone;
        if (!cards.messagesForTask(taskId, messageId).some((m) => m.id === messageId))
          return unknown;
        return { id, status: "available", record: { source: "card-message", message } };
      }
      case "session-observation": {
        const observed = tasks.archive.sessionObservation(tail);
        if (!observed) return gone;
        if (observed.taskId !== taskId) return unknown;
        return {
          id,
          status: "available",
          record: { source: "session-observation", observation: observed },
        };
      }
      case "session-action": {
        const at = tail.lastIndexOf(":");
        const file = tail.slice(0, at);
        const index = Number(tail.slice(at + 1));
        if (at < 0 || !Number.isInteger(index)) return unknown;
        const task = tasks.get(taskId);
        const action = task
          ? this.options.actions?.(task).find((a) => a.file === file && a.index === index)
          : undefined;
        return action
          ? { id, status: "available", record: { source: "session-action", action } }
          : gone;
      }
      default:
        return unknown;
    }
  }

  /**
   * Every entry up to `cut` (or up to now, which becomes the cut), aliases
   * folded, in order. `shown` rewrites each task event before its summary
   * is cut to one line, so a summary keeps the words a reader's marks and
   * reminders would push past its first line. `evidence` and `events`, the
   * task's whole card evidence and events a caller already read, stand for
   * reading them, so only a read with no cut passes them.
   */
  private *collect(
    taskId: string,
    cut?: TimelineCut,
    includeRecords = false,
    shown: <T extends TaskEvent>(event: T) => T = (event) => event,
    evidence?: readonly CardObservation[],
    events?: TaskEventsRead,
  ): Parts<{
    placed: Placed[];
    cut: TimelineCut;
    records: Map<string, TimelineRecord>;
    activityGroups: Map<string, number>;
    /** The task's offers up to the cut, by observation id. */
    offers: Map<string, OfferObservation>;
    /** Each conversation observation's summary as a fact, by entry id. */
    conversationSaid: Map<string, Said>;
    /** Each Activity line's fact (`condenseActivity`), by its event's id. */
    lineSaid: Map<number, Said>;
  }> {
    const { tasks, cards } = this.options;
    const upTo = (id: number, bound: number | undefined) => bound === undefined || id <= bound;
    const own = (events?.own ?? (yield* tasks.timelineParts(taskId)))
      .filter((event) => upTo(event.id, cut?.event))
      .map(shown);
    const concerned = (events?.concerning ?? tasks.concerning(taskId))
      .filter((event) => upTo(event.id, cut?.event))
      .map(shown);
    yield;
    const observations = cards
      ? (evidence ?? (yield* cards.observationsForTaskParts(taskId, cut?.observation)))
      : [];
    yield;
    const messages = cards?.messagesForTask(taskId, cut?.message) ?? [];
    yield;
    const observedSessions = tasks.archive
      .sessionObservations(taskId)
      .filter((observed) => !cut || observed.seq <= (cut.sessions ?? 0));
    const task = tasks.get(taskId);
    const actions = (task ? (this.options.actions?.(task) ?? []) : []).filter((action) =>
      cut ? action.index < (cut.actions[action.file] ?? 0) : true,
    );
    const taken: TimelineCut = cut ?? {
      event: Math.max(
        newest(own, (e) => e.id),
        newest(concerned, (e) => e.id),
      ),
      observation: newest(observations, (o) => o.seq),
      message: newest(messages, (m) => m.id),
      actions: countByFile(actions),
      sessions: newest(observedSessions, (observed) => observed.seq),
    };

    const named = new Map<string, TaskRecord | undefined>();
    const rowOf = (id: string) => {
      if (!named.has(id)) named.set(id, tasks.get(id));
      return named.get(id);
    };
    const keyOf = (id: string) => {
      const row = rowOf(id);
      return row ? row.key || row.id : undefined;
    };
    const others: ConcernedEventView[] = [];
    for (const event of concerned) {
      // Each may name a task no read has taken yet, whose rows the disk still holds.
      yield;
      const from = rowOf(event.taskId);
      if (!from) continue;
      const change =
        from.delivery?.changeLabel ??
        (from.delivery?.prNumber ? `#${from.delivery.prNumber}` : undefined);
      const { via, ...facts } = event;
      others.push({
        ...facts,
        from: {
          id: from.id,
          key: from.key || from.id,
          ...(change ? { change } : {}),
          ...(from.delivery?.prUrl ? { changeUrl: from.delivery.prUrl } : {}),
        },
        ...(via ? { via: keyOf(via) } : {}),
      });
    }
    // The same typed wording owner as the compatible condensed read. An
    // unreferenced older card title stays unknown, never today's title.
    const summaries = new Map<number, string>();
    const lineSaid = new Map<number, Said>();
    const labels = new Map<string, string>();
    const label = (model: string) => {
      if (!labels.has(model))
        labels.set(model, this.options.modelLabel?.(model) ?? model.slice(model.indexOf("/") + 1));
      return labels.get(model)!;
    };
    yield;
    const activityGroups = new Map<string, number>();
    const actionIds = new Map(actions.map((action) => [action, actionId(action)]));
    for (const row of condenseActivity(
      own.map((event) => ({ ...event, text: tasks.capture.eventReceipt(event) })),
      label,
      {
        concerned: others.map((event) => ({ ...event, text: tasks.capture.eventReceipt(event) })),
        keyOf,
        actions,
      },
    )) {
      for (const action of row.actions ?? []) {
        const id = actionIds.get(action as SourcedAction);
        if (id) activityGroups.set(id, row.id);
      }
      for (const line of [row, ...(row.folded ?? [])]) {
        summaries.set(line.id, line.text);
        if (line.said) lineSaid.set(line.id, line.said);
      }
    }
    yield;
    const placed = new Map<string, Placed>();
    const eventSummary = (event: TaskEvent) =>
      tasks.archive.specificationFor(event) ? TIMELINE_BRIEF_REVISED : summaries.get(event.id);
    for (const event of own)
      placed.set(eventId(event), eventEntry(taskId, event, eventSummary(event)));
    for (const event of concerned) {
      const item = eventEntry(taskId, event, eventSummary(event));
      item.entry.links.push({ rel: "concern", taskId: event.taskId, relation: event.relation });
      placed.set(eventId(event), item);
    }
    yield;
    const offers = new Map<string, OfferObservation>();
    for (const observation of observations) {
      if (observation.kind === "offer") offers.set(observation.id, observation);
    }
    const byInteraction = new Map<string, string>();
    for (const observation of observations) {
      if (observation.kind === "action" && observation.interactionId)
        byInteraction.set(observation.interactionId, observationId(observation.id));
    }
    for (const message of messages)
      placed.set(messageId(message.id), messageEntry(taskId, message));
    for (const observation of observations) {
      const thread =
        observation.kind === "message_ref" && observation.messageId !== null
          ? placed.get(messageId(observation.messageId))
          : undefined;
      if (thread) {
        // The thread line's own reference: its line is the entry.
        thread.entry.aliases.push(observationId(observation.id));
        if (observation.offerId)
          thread.entry.links.push({ rel: "reply", to: observationId(observation.offerId) });
        continue;
      }
      placed.set(
        observationId(observation.id),
        observationEntry(taskId, observation, offers, byInteraction),
      );
    }
    // A task event that names the card evidence's record of the same choice
    // or close folds into that record, the exact receipt.
    for (const event of own) {
      const named = event.kind === "card_resolved" ? event.data?.observation : undefined;
      const receipt = typeof named === "string" ? placed.get(observationId(named)) : undefined;
      if (!receipt) {
        // Import may retain the event but not the card owner's files.
        // Preserve its explicit identity link without inventing that payload.
        if (typeof named === "string")
          placed.get(eventId(event))?.entry.aliases.push(observationId(named));
        continue;
      }
      placed.delete(eventId(event));
      receipt.entry.aliases.push(eventId(event), `task-event:${event.id}`);
    }
    for (const action of actions) {
      const id = actionId(action);
      placed.set(id, actionEntry(taskId, id, action));
    }
    yield;
    const observedConversations = new Set<string>();
    const conversationSaid = new Map<string, Said>();
    for (const observed of observedSessions) {
      const fact = timelineConversationSaid(
        observed.began,
        observedConversations.has(observed.conversation),
      );
      const summary = englishOf(fact);
      observedConversations.add(observed.conversation);
      const id = `session-observation:${observed.id}`;
      conversationSaid.set(id, fact);
      placed.set(id, {
        entry: entry({
          id,
          taskId,
          at: observed.observed_at,
          actor: { kind: "host" },
          summary,
          content: {
            kind: "session-observation",
            version: 1,
            ref: {
              source: "session-observation",
              conversation: observed.conversation,
              observationId: observed.id,
            },
          },
          quiet: true,
        }),
        key: {
          dated: true,
          at: observed.observed_at,
          rank: SOURCE_RANK["session-observation"],
          order: [observed.seq],
        },
      });
    }
    yield;
    const records = new Map<string, TimelineRecord>();
    if (includeRecords)
      for (const event of [...own, ...concerned]) {
        records.set(eventId(event), eventRecord(tasks, event));
        yield;
      }
    if (includeRecords)
      for (const observation of observations)
        records.set(observationId(observation.id), { source: "card-observation", observation });
    if (includeRecords)
      for (const message of messages)
        records.set(messageId(message.id), { source: "card-message", message });
    if (includeRecords)
      for (const action of actions)
        records.set(actionId(action), {
          source: "session-action",
          action,
        });
    if (includeRecords)
      for (const observed of observedSessions)
        records.set(`session-observation:${observed.id}`, {
          source: "session-observation",
          observation: observed,
        });
    yield;
    return {
      placed: [...placed.values()].sort((a, b) => compareKeys(a.key, b.key)),
      cut: taken,
      records,
      activityGroups,
      offers,
      conversationSaid,
      lineSaid,
    };
  }
}

function eventId(event: TaskEvent): string {
  return timelineEventIdentity(event);
}

function observationId(id: string): string {
  return `card-observation:${id}`;
}

function messageId(id: number): string {
  return `card-message:${id}`;
}

function entry(
  fields: Omit<TimelineEntry, "schemaVersion" | "links" | "aliases"> & {
    links?: TimelineLink[];
  },
): TimelineEntry {
  return { schemaVersion: TIMELINE_SCHEMA_VERSION, links: [], aliases: [], ...fields };
}

function eventRecord(tasks: TaskService, event: TaskEvent): TimelineRecord {
  const specification = tasks.archive.specificationFor(event);
  return {
    source: "task-event",
    event,
    ...(specification ? { specification } : {}),
    ...(event.kind === "report" ? { report: reportEntryOf(event) } : {}),
    ...(event.kind === "briefed" ? { brief: tasks.servedBrief(event) } : {}),
  };
}

/**
 * A note its writer saved as a fact whose text is one line, however long,
 * so its summary is that whole line. Any other line saved as a fact, such as
 * a note quoting a crewmate's several lines or a failure naming a long error,
 * keeps the one-line summary every reading has, worded from its fact, and its
 * whole text below it, as a note saved as words reads.
 */
function readsWhole(event: TaskEvent): boolean {
  return (
    event.kind === "note" &&
    savedSaid(event.data?.said) !== undefined &&
    !event.text.trim().includes("\n")
  );
}

function eventEntry(taskId: string, event: TaskEvent, words?: string): Placed {
  const summary =
    words ??
    (event.kind === "report" ? reportHeadline(event.text, event.data?.summary) : event.text);
  return {
    entry: entry({
      id: eventId(event),
      taskId,
      at: event.at,
      actor: { kind: event.actor },
      // A one-line note saved as a fact reads whole, so the window can word it in its own language.
      summary: readsWhole(event) ? summary.trim() : timelineSummaryLine(summary),
      content: {
        kind: EVENT_CONTENT[event.kind],
        version: 1,
        ref: { source: "task-event", taskId: event.taskId, eventId: event.id },
      },
      quiet: activityPlaceOf(event) !== "row",
    }),
    key: { dated: true, at: event.at, rank: SOURCE_RANK["task-event"], order: [event.id] },
  };
}

function observationEntry(
  taskId: string,
  observation: CardObservation,
  offers: ReadonlyMap<string, OfferObservation>,
  byInteraction: ReadonlyMap<string, string>,
): Placed {
  const links: TimelineLink[] = [];
  const offer = observation.offerId;
  if (offer && offer !== observation.id && observation.kind !== "availability")
    links.push({ rel: "reply", to: observationId(offer) });
  if (observation.kind === "availability" && observation.payload.replaces)
    links.push({ rel: "revision", to: observationId(observation.payload.replaces) });
  if (observation.kind === "effect_receipt") {
    const cause = byInteraction.get(observation.payload.interactionId);
    if (cause) links.push({ rel: "cause", to: cause });
  }
  const said = observationSummarySaid(observation, offer ? offers.get(offer) : undefined, asSaved);
  return {
    entry: entry({
      id: observationId(observation.id),
      taskId,
      at: observation.recordedAt,
      actor: { kind: observation.actor },
      summary: timelineSummaryLine(modelLine(said).english),
      content: {
        kind: OBSERVATION_CONTENT[observation.kind],
        version: 1,
        ref: {
          source: "card-observation",
          cardId: observation.cardId,
          lifecycleId: observation.lifecycleId,
          observationId: observation.id,
          offerId: observation.offerId,
          interactionId: observation.interactionId,
          messageId: observation.messageId,
        },
      },
      links,
      quiet: QUIET_OBSERVATIONS.has(observation.kind),
    }),
    key: {
      dated: true,
      at: observation.recordedAt,
      rank: SOURCE_RANK["card-observation"],
      order: [observation.seq],
    },
  };
}

type OfferObservation = Extract<CardObservation, { kind: "offer" }>;

function exitSaid(observation: Extract<CardObservation, { kind: "exit" }>): Said {
  const { reason, quietMerge } = observation.payload;
  return pastEndingSaid({
    how: reason,
    at: observation.recordedAt,
    ...(quietMerge ? { quietMerge } : {}),
  });
}

/**
 * The fact an observation's plain reading opens with, which a window words in
 * its own language: an offer's title where its body saved it from one, how a
 * card that left the stage ended, as its past card's line says it, and
 * otherwise its summary (`summary`, as the window words it).
 */
function observationSaid(observation: CardObservation, summary: Said): Said | undefined {
  switch (observation.kind) {
    case "offer": {
      const title = cardTextSaid(observation.payload.title, observation.payload.body);
      return title && englishOf(title) ? title : undefined;
    }
    case "exit":
      return exitSaid(observation);
    case "message_ref":
      return undefined;
    case "action":
    case "effect_receipt":
    case "availability":
    case "seen":
      return summary;
  }
}

/** How a card's title or a button's label fills a summary's blank: as saved, or as a fact. */
type CardText = (text: string, offer: OfferObservation | undefined) => string | SaidPart;

/** The words as the card saved them, which agents' timeline reads give. */
const asSaved: CardText = (text) => text;

/**
 * The fact the card's body saved the words from (`cardWordsMark`), so a
 * window words a title or label the app wrote in its own language; the words
 * as saved where the body saved none, or one with blanks of its own.
 */
const asSaid: CardText = (text, offer) => {
  const fact = offer ? cardTextSaid(text, offer.payload.body) : undefined;
  const part = fact && saidPartSchema.safeParse(fact);
  return part?.success && englishOf(part.data) ? part.data : text;
};

/**
 * An offer's choices as its plain reading lists them, last: each label as
 * the card saved it, the default marked recommended, and the fact a window
 * words the line from - the app's own Decline, a label the app wrote
 * (`asSaid`), the mark around either or around the author's label - or verbatim
 * where the line is the author's words alone. Older offers identify the app's Decline by id.
 */
function offerChoices(observation: OfferObservation): ReaderLine[] {
  return observation.payload.actions.map((action) => {
    const label =
      action.labelSaid && englishOf(action.labelSaid)
        ? action.labelSaid
        : action.id === DECLINE_ACTION_ID
          ? saidPart("cardDecline")
          : asSaid(action.label ?? action.id, observation);
    if (action.default) return saidLine(said("timelineCardChoiceRecommended", { label }));
    return typeof label === "string" ? verbatim(label) : saidLine(label);
  });
}

function observationParts(
  observation: CardObservation,
  summary: Said,
  wordsOf: (observation: OfferObservation) => string,
  opening: Said | undefined,
  choices: ReaderLine[],
): (string | Said)[] | null {
  switch (observation.kind) {
    case "offer": {
      const parts: (string | Said)[] = [
        opening ?? observation.payload.title,
        "\n\n",
        wordsOf(observation),
      ];
      for (const [index, choice] of choices.entries())
        parts.push(index ? "\n" : "\n\n", choice.said ?? choice.text);
      return parts;
    }
    case "action": {
      const answers = (observation.payload.answers ?? []).map((answer) => {
        const prompt =
          observation.payload.questions?.find((question) => question.name === answer.name)
            ?.prompt ?? answer.name;
        const values = (answer.labels ?? answer.values).join(", ");
        return `${prompt}: ${values}${answer.written ? `\n${answer.written}` : ""}`;
      });
      return [summary, ...answers.map((answer) => `\n\n${answer}`)];
    }
    case "exit":
    case "effect_receipt":
      return [
        opening ?? summary,
        ...(observation.payload.note ? [`\n\n${observation.payload.note}`] : []),
      ];
    case "message_ref":
      return null;
    case "availability":
    case "seen":
      return [summary];
  }
}

/**
 * An observation's summary as a fact, from its typed payload: the card's
 * title where its offer names one, and each title or label filled as `text`
 * fills it. Its English is the entry's summary.
 */
function observationSummarySaid(
  observation: CardObservation,
  offer: OfferObservation | undefined,
  text: CardText,
): Said {
  const title = offer?.payload.title ? text(offer.payload.title, offer) : undefined;
  const about = (what: string | SaidPart) =>
    title === undefined
      ? said("timelineCardSaidUntitled", { what })
      : said("timelineCardSaid", { title, what });
  switch (observation.kind) {
    case "offer":
      return said("timelineCardOffer", { title: text(observation.payload.title, observation) });
    case "availability":
      if (observation.payload.state === "available")
        return title === undefined
          ? said("timelineCardOnStageUntitled")
          : said("timelineCardOnStage", { title });
      return title === undefined
        ? said("timelineCardWaitingUntitled")
        : said("timelineCardWaiting", { title });
    case "action":
      return about(
        observation.payload.label === null
          ? observation.payload.actionId
          : observation.payload.labelSaid && englishOf(observation.payload.labelSaid)
            ? observation.payload.labelSaid
            : text(observation.payload.label, offer),
      );
    case "message_ref":
      return title === undefined
        ? said("timelineCardLineUntitled")
        : said("timelineCardLine", { title });
    case "exit": {
      const ending = exitSaid(observation);
      const part = saidPartSchema.safeParse(ending);
      return about(part.success ? part.data : englishOf(ending));
    }
    case "effect_receipt":
      return about(effectSaid(observation.payload.outcome));
    case "seen":
      return title === undefined
        ? said("timelineCardSeenUntitled")
        : said("timelineCardSeen", { title });
  }
}

function effectSaid(
  outcome: Extract<CardObservation, { kind: "effect_receipt" }>["payload"]["outcome"],
): SaidPart {
  switch (outcome) {
    case "completed":
      return saidPart("timelineCardEffectCompleted");
    case "refused":
      return saidPart("timelineCardEffectRefused");
    case "failed":
      return saidPart("timelineCardEffectFailed");
    case "queued":
      return saidPart("timelineCardEffectQueued");
  }
}

function messageEntry(taskId: string, message: CardMessage): Placed {
  return {
    entry: entry({
      id: messageId(message.id),
      taskId,
      at: message.at,
      actor: { kind: message.who },
      summary: threadLineSummary(message),
      content: {
        kind: "card-message",
        version: 1,
        ref: { source: "card-message", cardId: message.cardId, messageId: message.id },
      },
      quiet: false,
    }),
    key: {
      dated: true,
      at: message.at,
      rank: SOURCE_RANK["card-message"],
      order: [message.id],
    },
  };
}

function actionId(action: SourcedAction): string {
  return `session-action:${action.file}:${action.index}`;
}

function actionEntry(taskId: string, id: string, action: SourcedAction): Placed {
  // A session line that names no time, before any line that did, has none.
  const dated = action.at > 0;
  return {
    entry: entry({
      id,
      taskId,
      at: dated ? action.at : null,
      actor: { kind: "crewmate" },
      summary: timelineSummaryLine(action.text),
      content: {
        kind: "session-action",
        version: 1,
        ref: { source: "session-action", file: action.file, index: action.index },
      },
      quiet: true,
    }),
    key: {
      dated,
      at: dated ? action.at : 0,
      rank: SOURCE_RANK["session-action"],
      order: [action.file, action.index],
    },
  };
}

function compareKeys(a: SortKey, b: SortKey): number {
  if (a.dated !== b.dated) return a.dated ? 1 : -1;
  if (a.at !== b.at) return a.at - b.at;
  if (a.rank !== b.rank) return a.rank - b.rank;
  for (let i = 0; i < Math.max(a.order.length, b.order.length); i++) {
    const x = a.order[i];
    const y = b.order[i];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (typeof x === "number" && typeof y === "number") return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

function newest<T>(items: readonly T[], idOf: (item: T) => number): number {
  return items.reduce((top, item) => Math.max(top, idOf(item)), 0);
}

function countByFile(actions: readonly SourcedAction[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const action of actions)
    counts[action.file] = Math.max(counts[action.file] ?? 0, action.index + 1);
  return counts;
}

/**
 * A task event as the person's history shows it: a reader's words without
 * their marks, in its text and in the saved fact its line is worded from,
 * whose English replaces the text (`retainedLine`).
 */
function shownEvent<T extends TaskEvent>(event: T): T {
  const text = withoutReaderMarks(event.text);
  const data = event.data && withoutReaderMarksIn(event.data);
  return text === event.text && data === event.data ? event : { ...event, text, data };
}

function cursorOf(cut: TimelineCut, after: SortKey): string {
  return Buffer.from(JSON.stringify({ v: 1, cut, after })).toString("base64url");
}

function parseCursor(cursor: string): { cut: TimelineCut; after: SortKey } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      v?: unknown;
      cut?: TimelineCut;
      after?: SortKey;
    };
    if (parsed.v === 1 && parsed.cut && parsed.after)
      return { cut: parsed.cut, after: parsed.after };
  } catch {}
  throw new Error("That timeline cursor is not one this reader gave.");
}
