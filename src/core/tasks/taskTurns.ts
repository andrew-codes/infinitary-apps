import { createHash } from "node:crypto";
import type { CrewResponse } from "@shared/crewResponses";
import type { CrewStopOwner } from "@shared/crewStopOwners";
import { reportSummary } from "@shared/feed";
import { englishOf, type Said, type SaidPart, said, saidLine, saidPart } from "@shared/i18n/said";
import type { KeptValidationInput } from "@shared/liveValidation";
import { providerOutageFold, type TypedFailure, typedFailureOf } from "@shared/plainProblem";
import type { DecisionRecord, InterruptEventData, SteerEventData } from "@shared/provenance";
import type { IntelligenceBucket } from "@shared/quota";
import { type KeptRecoveryWay, recoveryWay, type WorkWait } from "@shared/recovery";
import type { HandoverFile } from "@shared/work";
import { redactObserveText } from "../observe/redact";
import type { ConversationLane } from "../orchestrator/repairLane";
import { capWithOverflow, MESSAGE_EXCERPT_LIMIT } from "../overflow";
import { formatServedLocalTime } from "../prompts/timeZone";
import { conversationOf } from "../session/tokenFile";
import { withoutOutsideWords } from "../storage/outsideDataScrub";
import type { TaskEvent, TaskEventActor, TurnEnd } from "../storage/taskEventStore";
import type { AppUpdateWait, TaskActivity, TaskRecord } from "../storage/taskRecords";
import type { TaskSession } from "../storage/taskSessionStore";
import { promptDigest } from "./crewTranscript";
import { RECOVERY_DETAILS } from "./hiddenSecrets";
import { eventStartWait, gateAfterEventWait, waitingStep } from "./queueWait";
import { declaredWorkWait, type WholeAsks } from "./reportEntry";
import { liveGate, liveGates, matchesTimedHold } from "./taskHolds";
import type { RelayedWords } from "./taskOrigin";
import type { TaskService } from "./taskService";
import type { TaskWriter } from "./taskWriter";
import {
  afterReportHeard,
  type HeldCall,
  type UnheardReports,
  unheardReports,
  withReportCall,
} from "./unheardReports";

const HOLD_LIFTED_SAID = said("recordStatusHoldLifted");

/** The slot an escalation names, by the word its English line has always used. */
const ESCALATED_TIER: Record<IntelligenceBucket, SaidPart> = {
  premium: saidPart("recordEscalatedTierPremium"),
  high: saidPart("recordEscalatedTierHigh"),
  medium: saidPart("recordEscalatedTierMedium"),
  low: saidPart("recordEscalatedTierLow"),
};

/** The events that are a real step by themselves (docs/automation.md, "The standstill clock"). */
const STEP_KINDS = ["dispatched", "pr_opened", "review", "landed", "merged"] as const;

/** A report saved at its call that no counted report followed (`TaskTurns.keptReport`). */
export type KeptReport = {
  eventId: number;
  at: number;
  text: string;
  /** Its one-line headline: the crewmate's own summary, else its first sentence. */
  summary: string;
};

/**
 * What a crewmate's report declared about whose turn follows it (FI3-435):
 * a wait on the captain, with its reason and the card he is to read, or its
 * work finished - at most one; the report tool refuses both. Beside either,
 * a request that the Firstmate act on this report, with its reason
 * (FI3-710): kept on that report's event, and on the record's delivery
 * facts until the next turn starts, like the others, so the idle ladder
 * can raise it again while the Firstmate leaves it unanswered (FI3-714).
 */
/**
 * The captain's words a report passes on, where and when they were typed
 * (INF-3202), with their line's number when they were a reply under a card.
 */
export type RelayedCaptainWords = { from: string } & RelayedWords;

export type ReportDeclaration = {
  /** Explicit individually correlated answers, saved immediately by the inbox owner. */
  responses?: CrewResponse[];
  workWait?: WorkWait;
  recoveryWays?: KeptRecoveryWay[];
  validation?: KeptValidationInput;
  wait?: { reason: string; cardId?: string };
  finished?: boolean;
  needsFirstmate?: string;
  /** The whole words of each ask whose delivered copy here was cut, kept on the report's event. */
  whole?: WholeAsks;
  /**
   * Where the captain typed the words this report passes on (INF-3202,
   * `captain_words_from`): a card of its own task by id, or `crewmate-tab`.
   */
  captainWordsFrom?: string;
  /**
   * Those words as the host read them there, with when he typed them: kept
   * on the report's event, and offered to work filed from the report as
   * its origin (docs/card-authoring.md "The You asked line").
   */
  captainWords?: RelayedCaptainWords;
  /**
   * The report's typed result (INF-799 piece 1), already checked against
   * the task's `result_schema` when it has one: kept on the report's event,
   * the one record of it (`latestResult` reads the newest, INF-1296).
   */
  result?: Record<string, unknown>;
  /**
   * Files the report hands on (INF-992), as kept and verified: kept name,
   * size and sha256, never content. The first mate's steer delivers them.
   */
  files?: HandoverFile[];
  /**
   * When its crewmate looks again at a job still running, in minutes from
   * the report, and what it waits for (INF-1244, `check_back`): the task's
   * `at-time` gate until then, whose end steers it with the job's facts.
   */
  checkBack?: { minutes: number; waitingFor: string };
  /**
   * The tasks its crewmate says its task waits on (INF-1428, `waits_on`),
   * already resolved to live tasks: each is recorded as a `blocks` link
   * from it, a recorded wait that holds its start and merge (`TaskService.graph.linkWaits`).
   */
  waitsOn?: string[];
  /**
   * A stop its crewmate declares (INF-10347's plan, part crew-stop): the
   * project's instructions, a check asking for a person or the captain's
   * words said to pause or ask, named in `why`, with what it waits until.
   * The task - for a review, the change it reads - goes to the backlog
   * until a recorded start (`HostOps.crewStop`). `owner` says who ends the
   * wait; a task owner is named in `waitsOn`.
   */
  stop?: { why: string; until: string; owner?: CrewStopOwner };
};

/**
 * F4/F5 of INF-1554: one durable boundary for recovery facts. Scalar excerpts
 * use the existing 300-character declaration band; the list uses the shared
 * message band. Full details spill through the existing overflow owner.
 * A long fact keeps its content digest, so a changed tail is never mistaken
 * for the same observation after clipping, and identical facts stay equal.
 */
export function boundedRecoveryOf(declared: ReportDeclaration | undefined): {
  workWait?: WorkWait;
  recoveryWays?: KeptRecoveryWay[];
  overflowed: boolean;
} {
  let overflow = false;
  const short = (text: string) => {
    if (text.length <= 300) return text;
    overflow = true;
    const digest = ` [sha256:${createHash("sha256").update(text).digest("hex")}]`;
    return text.slice(0, 300 - digest.length) + digest;
  };
  const wait = declared?.workWait;
  const workWait = wait
    ? {
        ...(wait.owner ? { owner: short(wait.owner) } : {}),
        ...(wait.end ? { end: short(wait.end) } : {}),
        observation: short(wait.observation),
        cheapestWay: short(wait.cheapestWay),
        ...(wait.outside ? { outside: true } : {}),
      }
    : undefined;
  const ways: KeptRecoveryWay[] = [];
  let size = 2; // The array's brackets, then each serialized item and its comma.
  for (const way of declared?.recoveryWays ?? []) {
    const bounded = {
      action: short(way.action),
      ...(way.approach ? { approach: short(way.approach) } : {}),
      hold: short(way.hold),
      evidence: short(way.evidence),
      nextFact: short(way.nextFact),
    };
    const next = JSON.stringify(recoveryWay(bounded)).length + (ways.length ? 1 : 0);
    if (size + next > MESSAGE_EXCERPT_LIMIT) {
      overflow = true;
      break;
    }
    ways.push(bounded);
    size += next;
  }
  return {
    ...(workWait ? { workWait } : {}),
    ...(ways.length ? { recoveryWays: ways } : {}),
    overflowed: overflow,
  };
}

/**
 * The bounded facts the report's event keeps, and their full text through
 * the overflow owner when they ran past their band.
 */
function reportRecoveryOf(declared: ReportDeclaration | undefined) {
  const { overflowed, ...bounded } = boundedRecoveryOf(declared);
  return {
    ...bounded,
    ...(overflowed
      ? {
          overflow: capWithOverflow(
            JSON.stringify({ workWait: declared?.workWait, recoveryWays: declared?.recoveryWays }),
            "report-recovery",
            { limit: 0, force: true },
          ),
        }
      : {}),
  };
}

/** The report a saved call holds, or undefined for any other event or one that is gone. */
function heldCallOf(event: TaskEvent | undefined): HeldCall | undefined {
  const kept = event?.data?.heldReport as { text?: unknown; summary?: unknown } | undefined;
  if (!event || typeof kept?.text !== "string") return undefined;
  return {
    at: event.at,
    text: kept.text,
    summary: typeof kept.summary === "string" ? kept.summary : reportSummary(kept.text),
  };
}

function hasDeclaration(record: TaskRecord): boolean {
  return (
    Boolean(record.delivery?.captainWait) ||
    record.delivery?.finishedAt !== undefined ||
    Boolean(record.delivery?.needsFirstmate) ||
    Boolean(record.delivery?.checkBack)
  );
}

/** The waits any turn but a quiet one ends: a started task's timed gate, and what its last report declared. */
function waitsOf(record: TaskRecord) {
  return {
    continuation: record.status === "active" ? liveGates(record).continuation : null,
    declared: hasDeclaration(record),
  };
}

/**
 * A crewmate's turns: its activity and idle clock, its session file, the
 * reports and declarations it makes, and the steers, interrupts, replies and
 * escalations around them. Reached as `tasks.turns`.
 */
export class TaskTurns {
  constructor(
    private readonly writer: TaskWriter,
    private readonly tasks: TaskService,
  ) {}

  /** When the newest report was given and the work wait it declared, without its words. */
  newestReportWait(id: string): { at: number; workWait?: WorkWait } | undefined {
    const row = this.writer.events.newestReportWait(id);
    if (!row) return undefined;
    const workWait = row.workWait === null ? undefined : declaredWorkWait(JSON.parse(row.workWait));
    return { at: row.at, ...(workWait ? { workWait } : {}) };
  }

  /** When the task last started, opened or landed a change, or had a review event, by kind. */
  latestSteps(id: string): Map<string, number> {
    return this.writer.events.latestAtOfKinds(id, STEP_KINDS);
  }

  /** The ends of its turns after a moment, newest first, and the one before them. */
  turnEndsSince(id: string, since: number): TurnEnd[] {
    return this.writer.events.turnEndsSince(id, since);
  }

  /** When the turn a report ended began; undefined for a report kept before it said so. */
  reportBeganAt(eventId: number): number | undefined {
    return this.writer.events.reportBeganAt(eventId);
  }

  /** The captain's newest answer to one of its cards. */
  latestCardAnswer(id: string): { at: number; text: string } | undefined {
    return this.writer.events.latestCardAnswer(id);
  }

  /** The captain's newest answer to a card of `askerId` that named the task (`captainAnswers.ts`). */
  latestAnswerNaming(
    askerId: string,
    id: string,
    kind: "status" | "card_resolved",
  ): { at: number; text: string } | undefined {
    return this.writer.events.latestAnswerNaming(askerId, id, kind);
  }

  /** The first mate's newest steer of the task at or after a moment. */
  latestFirstmateSteer(id: string, since: number): { at: number; text: string } | undefined {
    return this.writer.events.latestFirstmateSteer(id, since);
  }

  /**
   * When the task's turn first ended at or after a moment, such as a
   * follow-up it filed: its report, or the failure a provider-failed turn
   * records instead.
   */
  firstTurnEndAtSince(id: string, since: number): number | undefined {
    return this.writer.events.firstAtSince(id, ["report", "failed"], since);
  }

  setActivity(id: string, activity: TaskActivity): void {
    const run = this.writer.write(() =>
      this.writer.patch(id, { activity, updatedAt: this.writer.now() }),
    );
    run();
  }

  /**
   * An idle boundary (docs/report-sort.md, "The idle ladder"): the idle
   * clock starts, unless it is already running - the turn the ladder's own
   * nudge started continues its episode instead of opening a new one, and
   * a resume finds the clock its record kept across the restart. A turn
   * the provider failed opens its episode past the nudge: the retry owns
   * that turn's guidance. Machinery, so no timeline event.
   */
  markIdle(id: string, options: { providerFailed?: boolean; at?: number } = {}): void {
    const at = options.at ?? this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record || record.idleSince != null) return;
      this.writer.patch(id, {
        idleSince: at,
        recoveryRung: options.providerFailed ? 1 : 0,
        recoveryCount: 0,
        recoveryAt: null,
      });
    });
    run();
  }

  /** A turn ended with a job running and no word of when its crewmate looks again (`jobLeftAt`). */
  leaveJobRunning(id: string): void {
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(record, { jobLeftAt: this.writer.now() }),
      });
    });
    run();
  }

  /** A turn began that the ladder did not start: the idle episode ends with its rungs. */
  endIdle(id: string): void {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record) return;
      if (record.idleSince == null && !record.recoveryRung && record.recoveryAt == null) return;
      this.writer.patch(id, {
        idleSince: null,
        recoveryRung: 0,
        recoveryCount: 0,
        recoveryAt: null,
      });
    });
    run();
  }

  /**
   * One rung of the idle ladder acted (or a record older than the clock got
   * one): the durable rung, wake count, and when. `idleSince` starts a
   * clock the record never had.
   */
  recordRecovery(
    id: string,
    input: { rung: number; count: number; at: number | null; idleSince?: number },
  ): void {
    const run = this.writer.write(() => {
      if (!this.writer.store.get(id)) return;
      this.writer.patch(id, {
        recoveryRung: input.rung,
        recoveryCount: input.count,
        recoveryAt: input.at,
        ...(input.idleSince !== undefined ? { idleSince: input.idleSince } : {}),
      });
    });
    run();
  }

  /**
   * Whether every one of these inbox rows was the idle ladder's own nudge
   * (a `steered` event by the supervisor naming the row): the turn that
   * delivers only those continues the idle episode it belongs to.
   */
  onlyLadderSteers(id: string, inboxIds: readonly number[]): boolean {
    if (inboxIds.length === 0) return false;
    const nudged = new Set(this.writer.events.ladderSteerRows(id));
    return inboxIds.every((row) => nudged.has(row));
  }

  /** Who sent the steer that rode this inbox row, if a steer did (`wakeKindOf`). */
  steerSender(id: string, inboxId: number): string | undefined {
    return this.writer.events.steerSender(id, inboxId);
  }

  /** Which of these inbox rows carry steers the lane kept for the task's next turn, not yet named delivered. */
  queuedSteersAmong(id: string, inboxIds: readonly number[]): number[] {
    if (inboxIds.length === 0) return [];
    const queued = new Set(this.writer.events.queuedSteerRows(id));
    return inboxIds.filter((row) => queued.has(row));
  }

  /** The task's builder and repair conversations once its approved builder rested (`repairLane.ts`). */
  conversations(id: string): ConversationLane | undefined {
    const store = this.writer.store.execution;
    return (store.exists() ? store.get(id).conversations : null) ?? undefined;
  }

  /** Writes the task's conversations (`repairLane.ts`); null forgets them. */
  setConversations(id: string, lane: ConversationLane | null): void {
    const run = this.writer.write(() => {
      this.writer.mustGet(id);
      this.writer.store.execution.update(id, { conversations: lane });
    });
    run();
  }

  /** The resume pointer and its conversation association commit together. */
  setSessionFile(
    id: string,
    sessionFile: string | null,
    facts?: Omit<TaskSession, "conversation" | "resume_token" | "opened_at" | "last_at">,
  ): void {
    const run = this.writer.write(() => {
      const now = this.writer.now();
      this.writer.mustGet(id);
      if (sessionFile && facts) {
        this.writer.conversations.record(id, {
          ...facts,
          conversation: conversationOf(sessionFile),
          resume_token: sessionFile,
          opened_at: now,
          last_at: now,
        });
      }
      this.writer.patch(id, { sessionFile, updatedAt: now });
      if (sessionFile && facts)
        this.writer.conversations.observe(id, {
          ...facts,
          conversation: conversationOf(sessionFile),
          observed_at: now,
        });
    });
    run();
  }

  /**
   * A turn ended with a report: the outcome columns and a `report` event.
   * The headline is the report's own one-line summary when the crewmate gave
   * one, else its first sentence past any Intent section (`reportSummary`).
   */
  recordReport(
    id: string,
    input: {
      text: string;
      summary?: string;
      actor?: TaskEventActor;
      usage?: Record<string, unknown>;
      /** What the report declared about whose turn follows it (FI3-435). */
      declared?: ReportDeclaration;
      /** When its relay woke the first mate, if before the turn ended (INF-3926's finding 2). */
      askedAt?: number;
      /** When the turn it ends began: a client may record its requests only as the turn ends. */
      beganAt?: number;
    },
  ): number {
    const at = this.writer.now();
    const words = redactObserveText(input.text);
    const summary = redactObserveText(input.summary?.trim() ?? "") || reportSummary(words) || null;
    const recovery = reportRecoveryOf(input.declared);
    const text = recovery.overflow ? `${words}${RECOVERY_DETAILS}${recovery.overflow}` : words;
    const wait = input.declared?.wait;
    const finished = input.declared?.finished === true;
    const request = input.declared?.needsFirstmate;
    const result = input.declared?.result;
    const declaredBack = input.declared?.checkBack;
    const checkBack = declaredBack
      ? { at, until: at + declaredBack.minutes * 60_000, waitingFor: declaredBack.waitingFor }
      : undefined;
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const declaring = Boolean(wait) || finished || Boolean(request) || Boolean(checkBack);
      // The result rides the report's event alone (INF-1296 piece 1): the
      // latest one stands until a later report carries another.
      const delivery =
        declaring || hasDeclaration(record)
          ? this.writer.mergeDelivery(record, {
              captainWait: wait ? { at, ...wait } : undefined,
              finishedAt: finished ? at : undefined,
              needsFirstmate: request ? { at: input.askedAt ?? at, request } : undefined,
              checkBack,
            })
          : undefined;
      // A check-back is the task's timed wait (INF-1244): the sweep turns its
      // end into a steer. The gate is one slot, so a captain gate already
      // standing keeps it, and the sweep reads the check-back's time beside
      // it from `delivery.checkBack` (`TimedWaits.endCheckBackUnderCard`).
      const timed =
        checkBack && (!liveGate(record) || liveGates(record).continuation !== null)
          ? {
              gate: {
                kind: "at-time" as const,
                until: checkBack.until,
                reason: checkBack.waitingFor,
              },
            }
          : {};
      this.writer.patch(id, {
        outcome: text,
        outcomeSummary: summary,
        ...(delivery ? { delivery } : {}),
        ...timed,
        updatedAt: at,
      });
      return this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor ?? "crewmate",
        kind: "report",
        text,
        data: {
          ...(summary ? { summary } : {}),
          ...(input.usage ? { usage: input.usage } : {}),
          ...(input.beganAt !== undefined ? { beganAt: input.beganAt } : {}),
          ...(wait ? { waitingOnCaptain: wait } : {}),
          ...(finished ? { finished: true } : {}),
          ...(input.declared?.needsFirstmate
            ? { needsFirstmate: input.declared.needsFirstmate }
            : {}),
          ...(checkBack
            ? { checkBack: { until: checkBack.until, waitingFor: checkBack.waitingFor } }
            : {}),
          ...(input.declared?.whole ? { whole: input.declared.whole } : {}),
          ...(input.declared?.captainWords ? { captainWords: input.declared.captainWords } : {}),
          ...(result ? { result } : {}),
          ...(input.declared?.responses?.length ? { responses: input.declared.responses } : {}),
          ...(recovery.workWait ? { workWait: recovery.workWait } : {}),
          ...(recovery.recoveryWays ? { recoveryWays: recovery.recoveryWays } : {}),
        },
      });
    });
    return run();
  }

  /** Whether a wait an ordinary turn would end still stands (`clearDeclaration`), so none has run since it began. */
  waitStands(id: string): boolean {
    const record = this.writer.store.get(id);
    if (!record) return false;
    const { continuation, declared } = waitsOf(record);
    return continuation !== null || declared;
  }

  /**
   * A new turn started on the task: whatever its last report declared about
   * whose turn followed it no longer stands (FI3-435). Returns whether there
   * was a declaration to clear, so the caller re-reads the captain gate.
   * A hold the first mate set is kept as ended until they hear of it (#2004).
   */
  clearDeclaration(id: string): boolean {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record) return false;
      // A timed wait on started work - a check-back's or the first mate's
      // hold - ends with any turn but a quiet look or a priority notice's,
      // which never call here (`CrewTurns.beginTurn`): the task is moving again, so the
      // wait no longer stands and the idle reminders count from this turn (INF-5145).
      const { continuation, declared } = waitsOf(record);
      const jobLeft = record.delivery?.jobLeftAt !== undefined;
      if (!declared && continuation === null && !jobLeft) return false;
      const endedHold =
        continuation?.until !== undefined && this.holdSetAt(record) !== undefined
          ? {
              at: this.writer.now(),
              reason: continuation.reason ?? "",
              until: continuation.until,
            }
          : undefined;
      this.writer.patch(id, {
        ...(declared || endedHold || jobLeft
          ? {
              delivery: this.writer.mergeDelivery(record, {
                captainWait: undefined,
                finishedAt: undefined,
                needsFirstmate: undefined,
                checkBack: undefined,
                jobLeftAt: undefined,
                ...(endedHold ? { endedHold } : {}),
              }),
            }
          : {}),
        ...(continuation !== null ? { gate: null } : {}),
        updatedAt: this.writer.now(),
      });
      return true;
    });
    return run();
  }

  /**
   * The first mate holds a started, idle task until a time (INF-5145): the
   * task's `at-time` gate, the timed wait a check-back writes, so the idle
   * ladder reads it as moving until then and the sweep ends it with one
   * steer. `null` lifts it. Refused, with nothing written, for a task that
   * is not started, sits in the backlog, has a turn running, or waits on
   * the captain or an allowance, and for a time already past. `ref` names
   * the Automation rule that ends it sooner on an event (`HoldRules`), and
   * `update` the app update that ends it sooner (`HoldRules.appRan`).
   */
  hold(
    id: string,
    hold: { until: number; reason: string; ref?: string; update?: AppUpdateWait } | null,
  ): { ok: true; text: string } | { ok: false; text: string } {
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const name = record.key || record.id;
      const at = this.writer.now();
      if (hold === null) {
        // An unstarted part's wait for its outside event lifts the same way; its rule goes with it.
        const event = eventStartWait(record);
        if (event) {
          const gate = gateAfterEventWait(record);
          this.writer.patch(id, { gate, updatedAt: at });
          const line = said(gate ? "recordStatusCardWaitLifted" : "recordStatusStartWaitLifted", {
            event,
          });
          this.writer.addEvent({
            taskId: id,
            at,
            actor: "firstmate",
            kind: "status",
            text: englishOf(line),
            data: { gate, said: line },
            feed: false,
          });
          return {
            ok: true as const,
            // i18n-exempt: a tool answer served to the first mate, not shown to a person
            text: `Lifted ${name}'s wait for ${event}; ${gate ? "its card shows" : "it starts"} once its other waits clear.`,
          };
        }
        if (record.status !== "active" || !liveGates(record).continuation)
          return { ok: false as const, text: `${name} is not held; nothing changed.` };
        this.writer.patch(id, { gate: null, updatedAt: at });
        this.writer.addEvent({
          taskId: id,
          at,
          actor: "firstmate",
          kind: "status",
          text: englishOf(HOLD_LIFTED_SAID),
          data: { gate: null, said: HOLD_LIFTED_SAID },
          feed: false,
        });
        return { ok: true as const, text: `Lifted the hold on ${name}.` };
      }
      const refusal = holdRefusal(record, hold, at);
      if (refusal) return { ok: false as const, text: refusal };
      const reason = hold.reason.trim();
      const gate = {
        kind: "at-time" as const,
        until: hold.until,
        reason,
        ...(hold.ref ? { ref: hold.ref } : {}),
        ...(hold.update ? { update: hold.update } : {}),
      };
      this.writer.patch(id, {
        gate,
        // The hold owns the task's next move, as a park does: an earlier
        // check-back no longer stands (its time would read as this gate's,
        // the crewmate's own check-back), and the ladder's rungs start over.
        // Nor does the news that an earlier hold ended: the first mate acted.
        ...(record.delivery?.checkBack || record.delivery?.endedHold
          ? {
              delivery: this.writer.mergeDelivery(record, {
                checkBack: undefined,
                endedHold: undefined,
              }),
            }
          : {}),
        recoveryRung: 0,
        recoveryCount: 0,
        recoveryAt: null,
        updatedAt: at,
      });
      const line = said("recordStatusHeld", { reason });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "firstmate",
        kind: "status",
        text: englishOf(line),
        data: { gate, said: line },
        feed: false,
      });
      return {
        ok: true as const,
        text: `Held ${name} until ${formatServedLocalTime(hold.until)}: ${reason}. Any turn of it ends the hold; if it is still held at that time, it hears once that its time came. A captain reply it has not answered still brings reminders.`,
      };
    });
    return run();
  }

  /**
   * When the first mate set the task's current hold: the newest status line
   * that wrote a gate, when it is the first mate's `at-time` hold with the
   * gate's time. Undefined for a task not held that way, such as one whose
   * timed wait is its crewmate's check-back.
   */
  holdSetAt(record: TaskRecord): number | undefined {
    const gate = liveGates(record).continuation;
    if (!gate || gate.until === undefined) return undefined;
    const line = this.writer.events.latestWithObject(record.id, "status", "gate");
    const written = line?.data?.gate as { kind?: unknown; until?: unknown } | undefined;
    return line?.actor === "firstmate" && matchesTimedHold(written, gate.until)
      ? line.at
      : undefined;
  }

  /** Why a hold of the task would be refused now, or undefined when it would be written. */
  holdRefusal(id: string, hold: { until: number; reason: string }): string | undefined {
    const record = this.writer.store.get(id);
    return record ? holdRefusal(record, hold, this.writer.now()) : `${id} is not a task.`;
  }

  /**
   * A provider-failed turn on a task that stays alive and steerable. A
   * failure a typed backend reported keeps its class beside the words
   * (`typedFailureOf` reads it back), so nothing downstream reads the words
   * for it (docs/quota.md "Typed cut-offs"). A failure the honest retry
   * takes carries its outage (`retry`): how many tries failed, since when,
   * and whether the lane is now stuck at its provider. The outage's lines
   * fold into one on the feed, by when it began (docs/inbox.md); the
   * timeline keeps each.
   */
  recordTurnFailure(
    id: string,
    error: string,
    typed?: TypedFailure,
    retry?: { failures: number; since: number; stuck?: true },
    /** The server's own reason beside `error`, as `turn_failed` carried it. */
    serverReason?: string,
  ): void {
    const at = this.writer.now();
    const problem = said("recordHitProblem", { error });
    const run = this.writer.write(() => {
      this.writer.patch(id, { updatedAt: at });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "failed",
        text: englishOf(problem),
        data: {
          error,
          fatal: false,
          said: problem,
          ...(typed ? { failureSignals: "typed" } : {}),
          ...(typed?.cutOff ? { cutOff: typed.cutOff } : {}),
          ...(typed?.access ? { access: typed.access } : {}),
          ...(typed?.refused ? { refused: typed.refused } : {}),
          ...(typed?.bypassWithheld ? { bypassWithheld: true } : {}),
          ...(typed?.contextOverflow ? { contextOverflow: true } : {}),
          ...(typed?.startShortage ? { startShortage: true } : {}),
          ...(typed?.replyRefused ? { replyRefused: typed.replyRefused } : {}),
          ...(serverReason ? { serverReason } : {}),
          ...(retry ? { retry, feedOnce: providerOutageFold(retry.since) } : {}),
        },
      });
    });
    run();
  }

  /**
   * The words of the task's newest failed turn and the class a typed
   * backend gave them (`recordTurnFailure`), read back as its feed line
   * reads them.
   */
  lastFailure(id: string): { error: string; typed?: TypedFailure } | undefined {
    const failed = this.writer.events.latestOfKind(id, "failed");
    if (!failed) return undefined;
    const typed = typedFailureOf(failed.data);
    return {
      error: typeof failed.data?.error === "string" ? failed.data.error : failed.text,
      ...(typed ? { typed } : {}),
    };
  }

  /**
   * A crewmate's report, saved on the record the moment it calls the report
   * tool (INF-3165, docs/inbox.md "A report a failed turn kept"): it counts
   * as the turn's result only when the turn ends clean (`recordReport`), but
   * a turn the provider fails, or a quit or crash cuts, after the call no
   * longer loses its words. A `note` with no feed line, so nothing routes
   * on it; `keptReport` reads it back. The same write counts the call as one
   * the first mate has not heard, which only a report wake they take clears
   * (`reportHeard`), so none is lost to a quiet sort, a stop or a restart.
   */
  holdReport(id: string, input: { text: string; summary?: string }): number {
    const at = this.writer.now();
    const text = redactObserveText(input.text);
    const summary = reportSummary(redactObserveText(input.summary?.trim() ?? "") || text);
    const line = saidLine(said("recordNoteTaskReportHeld", { summary }));
    const run = this.writer.write(() => {
      const eventId = this.writer.addEvent({
        taskId: id,
        at,
        actor: "crewmate",
        kind: "note",
        text: line.text,
        data: {
          heldReport: { text, ...(summary ? { summary } : {}) },
          news: false,
          said: line.said,
        },
        feed: false,
      });
      const record = this.writer.mustGet(id);
      this.writer.patch(id, {
        delivery: this.writer.mergeDelivery(record, {
          reportCalls: withReportCall(record.delivery?.reportCalls, eventId),
        }),
        updatedAt: at,
      });
      return eventId;
    });
    return run();
  }

  /** The number of the task's newest report call (`ReportCalls`), 0 before its first. */
  reportCallsMade(id: string): number {
    return this.writer.store.get(id)?.delivery?.reportCalls?.made ?? 0;
  }

  /** The report calls a wake carrying call number `call` and its `words` names beside them. */
  unheardReports(id: string, call: number | undefined, words: string): UnheardReports | undefined {
    return unheardReports(this.writer.store.get(id)?.delivery?.reportCalls, call, words, (event) =>
      heldCallOf(this.writer.events.get(event)),
    );
  }

  /** The first mate took a report wake: what it told no longer waits to be told. */
  reportHeard(id: string, told: { call: number; holdEndedAt?: number }): void {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      const cleared = record && afterReportHeard(record.delivery, told);
      if (record && cleared)
        this.writer.patch(id, { delivery: this.writer.mergeDelivery(record, cleared) });
    });
    run();
  }

  /**
   * The newest report saved at its call (`holdReport`) that no report the
   * record counted came after: the words a provider-failed, quit or crashed
   * turn reported before it stopped. Undefined once a later turn reported.
   */
  keptReport(id: string): KeptReport | undefined {
    const held = this.writer.events.latestWithObject(id, "note", "heldReport");
    if (!held) return undefined;
    const counted = this.writer.events.lastReports(id).at(-1);
    if (counted && counted.id > held.id) return undefined;
    const kept = heldCallOf(held);
    return kept && { eventId: held.id, ...kept };
  }

  /**
   * A prompt that serves the brief - one whose rows include the brief's own lane row: how long what
   * its turn added after the lane's messages is - directions, pending requests, a review
   * assignment - and the lane rows it carried, kept on the receipt under that prompt's digest, so
   * the Crewmate transcript reads that context with the brief, never as a message, matches only
   * those rows' steers in it, and an attempt the session refused before it
   * held it never speaks for the prompt it does hold. A receipt that names no row, kept before
   * receipts named it, takes no length: its transcript reads the first prompt file-safe instead.
   */
  notePromptContext(id: string, rows: readonly number[], prompt: string, length: number): void {
    const run = this.writer.write(() => {
      const receipt = this.writer.events.latestOfKind(id, "briefed");
      const row = receipt?.data?.row;
      if (receipt && typeof row === "number" && rows.includes(row))
        this.writer.events.setBriefContext(receipt.id, promptDigest(prompt), length, rows);
    });
    run();
  }

  /**
   * A fold of the crewmate's conversation that no input has told it yet
   * (docs/orchestrator-contract.md, "A crewmate's fold sends it back to its
   * record"), kept on the record so a conversation reopened after a quit,
   * an update or a move still tells it. `conversation` is the resume token
   * the record names, which a renewal replaces. A `note` with no feed line;
   * `untoldFold` reads it back.
   */
  holdFold(id: string, conversation: string): void {
    this.foldNote(id, said("recordNoteTaskConversationFolded"), { fold: { conversation } });
  }

  /** The crewmate read an input telling it that fold: nothing is left to tell. */
  foldTold(id: string, conversation: string): void {
    this.foldNote(id, said("recordNoteTaskFoldTold"), { foldTold: { conversation } });
  }

  /** The conversation whose newest fold no input has told yet, by its resume token. */
  untoldFold(id: string): string | undefined {
    const held = this.writer.events.latestWithObject(id, "note", "fold");
    if (!held) return undefined;
    const told = this.writer.events.latestWithObject(id, "note", "foldTold");
    if (told && told.id > held.id) return undefined;
    const conversation = (held.data?.fold as { conversation?: unknown } | undefined)?.conversation;
    return typeof conversation === "string" ? conversation : undefined;
  }

  private foldNote(id: string, fact: Said, data: Record<string, unknown>): void {
    const at = this.writer.now();
    const line = saidLine(fact);
    const run = this.writer.write(() => {
      if (!this.writer.store.get(id)) return;
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "note",
        text: line.text,
        data: { ...data, news: false, said: line.said },
        feed: false,
      });
    });
    run();
  }

  /**
   * The steers of lane rows `rows` were carried by an input their session read, noted as `note`
   * (`TaskEventStore.notePromptRows`): how many steered events took the note.
   */
  notePromptRows(id: string, rows: readonly number[], note: string): number {
    const run = this.writer.write(() => this.writer.events.notePromptRows(id, rows, note));
    return run();
  }

  /**
   * A steer the crew control plane accepted - delivered into the turn,
   * queued for the next one, recorded for retry, or queued behind a
   * supervision claim (R2 forward capture: this is how a direct steer
   * becomes observable). The message is redacted at capture, and words
   * from outside it carries - a hold's event, fenced - stay only in the
   * steer the crewmate's conversation holds, which the outside-data pass
   * visits; the timeline keeps a note in their place (docs/automation.md,
   * "A rule that ends a hold"). Returns the
   * event id, which the issuing decision lists in its `controls`.
   */
  recordSteer(
    id: string,
    input: { text: string; actor: TaskEventActor; captainText?: string } & SteerEventData,
  ): number | undefined {
    const at = this.writer.now();
    const run = this.writer.write((): number | undefined => {
      if (!this.writer.store.get(id)) return undefined;
      this.writer.patch(id, { updatedAt: at });
      const redact = (part: string) => redactObserveText(withoutOutsideWords(part, at));
      // Each side of the left-out files block is redacted alone, so where it stood holds in the
      // text kept, which the transcript matches against the prompt around it.
      const head =
        input.filesAt === undefined ? undefined : redact(input.text.slice(0, input.filesAt));
      const text =
        head === undefined ? redact(input.text) : head + redact(input.text.slice(input.filesAt));
      const data: SteerEventData = {
        outcome: input.outcome,
        via: input.via,
        decision: input.decision,
        cardId: input.cardId,
        inboxId: input.inboxId,
        ...(input.panel ? { panel: input.panel } : {}),
        ...(input.words ? spanIn(text, input.text, input.words) : {}),
        ...(input.actor === "captain" && input.pictures?.length
          ? { pictures: input.pictures }
          : {}),
        ...(head !== undefined ? { filesAt: head.length } : {}),
        ...(input.handoff ? { handoff: input.handoff } : {}),
        ...(typeof input.inboxId === "number" ? { prompts: [] } : {}),
        ...(input.actor === "captain" && input.files?.length
          ? {
              files: input.files,
              // Scrubbed and redacted as the steer's text is, so it keeps nothing that text drops.
              typed: redactObserveText(
                withoutOutsideWords(
                  input.words ? input.text.slice(input.words.from, input.words.to).trim() : "",
                  at,
                ),
              ),
            }
          : {}),
      };
      return this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor,
        kind: "steered",
        text,
        data,
        ...(input.actor === "captain" && input.captainText !== undefined
          ? { captainText: input.captainText }
          : {}),
        ...(input.decision ? { ref: input.decision } : {}),
        feed: false,
      });
    });
    return run();
  }

  /**
   * An interrupt or cancel request, with what it did at that moment (R2
   * forward capture). Written before any close it causes, so the timeline
   * reads request then effect.
   */
  recordInterrupt(
    id: string,
    input: { actor: TaskEventActor } & Omit<InterruptEventData, "error"> & {
        error?: string | null;
      },
  ): number | undefined {
    const at = this.writer.now();
    const run = this.writer.write((): number | undefined => {
      if (!this.writer.store.get(id)) return undefined;
      this.writer.patch(id, { updatedAt: at });
      const data: InterruptEventData = {
        mode: input.mode,
        effect: input.effect,
        error: input.error ? redactObserveText(input.error) : null,
        via: input.via,
        decision: input.decision,
        ...(input.panel ? { panel: input.panel } : {}),
        ...(input.backlog ? { backlog: true as const } : {}),
      };
      const requested = said(
        input.mode === "cancel" ? "recordCancelRequested" : "recordInterruptRequested",
      );
      return this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor,
        kind: "interrupted",
        text: englishOf(requested),
        data: { ...data, said: requested },
        ...(input.decision ? { ref: input.decision } : {}),
        feed: false,
      });
    });
    return run();
  }

  /**
   * A policy-step decision ended (R2 prospective provenance): one `decided`
   * event on every task it was about, all carrying the same record with the
   * decision id as `ref`. Machinery, never a task change - no `updated_at`,
   * never on the feed or the record pane. A decision about no task writes
   * nothing here; its served input is still self-describing in the session.
   * Structured capture for taskless operational wakes is deferred to the
   * supervision-coverage board outcome rather than inventing an anchor.
   */
  recordDecision(record: DecisionRecord): number[] {
    const run = this.writer.write((): number[] => {
      const ids: number[] = [];
      for (const taskId of record.disposition.tasks) {
        if (!this.writer.store.get(taskId)) continue;
        ids.push(
          this.writer.addEvent({
            taskId,
            at: record.endedAt,
            actor: record.producer.actor,
            kind: "decided",
            text: `decision ${record.decision}: ${record.disposition.outcome}`,
            data: record as unknown as Record<string, unknown>,
            ref: record.decision,
            feed: false,
          }),
        );
      }
      return ids;
    });
    return run();
  }

  /**
   * A reply in the thread of one of the task's cards, by its crewmate or by
   * Firstmate (docs/card-threads.md): a row on the task's Activity, as the
   * captain's own reply is through its steer. The words are the author's;
   * the captain's are never copied here.
   */
  recordReply(
    id: string,
    input: {
      cardId: string;
      title: string;
      text: string;
      actor: "crewmate" | "firstmate";
      /** Who wrote it when not the card's author (docs/card-threads.md, "Shared cards"). */
      contributor?: { taskId?: string; label: string };
    },
  ): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      if (!this.writer.store.get(id)) return;
      this.writer.patch(id, { updatedAt: at });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor,
        kind: "replied",
        text: redactObserveText(input.text),
        data: {
          cardId: input.cardId,
          title: input.title,
          ...(input.contributor ? { contributor: input.contributor } : {}),
        },
        ref: input.cardId,
        feed: false,
      });
    });
    run();
  }

  /**
   * The escalation pair (intelligence-bucket routing S4, report section 4
   * step 6). One act, two timeline rows written together: the rejected
   * attempt records that it was escalated and names its successor - the
   * ONE feed line the whole move gets - and the fresh attempt opens with
   * where it came from. Neither row is a card and nothing else surfaces:
   * the now panel simply shows the new row underway and the old one gone.
   */
  recordEscalation(input: {
    from: { id: string; key: string };
    to: { id: string; key: string };
    attempt: number;
    tier: IntelligenceBucket;
  }): void {
    const at = this.writer.now();
    const tier = ESCALATED_TIER[input.tier];
    const left = saidLine(said("recordEscalatedTo", { tier, key: input.to.key }));
    const opened = saidLine(
      said("recordEscalatedFrom", { attempt: String(input.attempt), tier, key: input.from.key }),
    );
    const run = this.writer.write(() => {
      this.writer.mustGet(input.from.id);
      this.writer.mustGet(input.to.id);
      this.writer.addEvent({
        taskId: input.from.id,
        at,
        actor: "captain",
        kind: "escalated",
        text: left.text,
        data: {
          escalated_to: input.to.key,
          attempt: input.attempt,
          tier: input.tier,
          said: left.said,
        },
        ref: input.to.id,
        feed: true,
      });
      this.writer.addEvent({
        taskId: input.to.id,
        at,
        actor: "captain",
        kind: "escalated",
        text: opened.text,
        data: {
          escalated_from: input.from.key,
          attempt: input.attempt,
          tier: input.tier,
          said: opened.said,
        },
        ref: input.from.id,
        feed: false,
      });
    });
    run();
  }
}

/** Why a hold of the task is refused (`TaskTurns.hold`), or undefined when it is written. */
function holdRefusal(
  record: TaskRecord,
  hold: { until: number; reason: string },
  at: number,
): string | undefined {
  const name = record.key || record.id;
  if (waitingStep(record))
    // i18n-exempt: a tool answer served to the first mate, not shown to a person
    return `${name} is a step for the captain, which no time holds: its card waits for an outside event with hold.on_event, or for a tag with side_effect and moment tag.`;
  return record.kind !== "work" || record.status !== "active"
    ? `${name} has not started; only a started task is held. A queued task waits on its start instead.`
    : record.backlogSince != null
      ? `${name} is in the backlog, where nothing reaches it until it starts again; a hold there would never end. Start it first, or leave it parked.`
      : record.activity === "running" || record.activity === "starting"
        ? `${name} has a turn running; hold it once that turn ends.`
        : liveGates(record).decision
          ? `${name} already waits on the captain; that wait stands, so nothing changed.`
          : !Number.isFinite(hold.until) || hold.until <= at
            ? "That time has already passed; give a time still to come."
            : !hold.reason.trim()
              ? "Give the hold's reason: what the task waits for."
              : undefined;
}

/**
 * The captain's words' span in the text the timeline keeps. It stands on
 * the text it was measured on; when redaction changed that text, such as a
 * secret in a pasted log, it is measured again on the redacted words, so
 * their line still shows their words and the file's row, never the
 * preview. Without a place that fits, the steer keeps no span.
 */
function spanIn(
  kept: string,
  original: string,
  span: { from: number; to: number },
): { words?: { from: number; to: number } } {
  if (kept === original) return { words: span };
  const before = redactObserveText(original.slice(0, span.from));
  const words = redactObserveText(original.slice(span.from, span.to));
  const to = before.length + words.length;
  return kept.startsWith(before) && kept.slice(before.length, to) === words
    ? { words: { from: before.length, to } }
    : {};
}
