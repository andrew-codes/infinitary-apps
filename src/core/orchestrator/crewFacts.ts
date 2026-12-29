import type { TurnImage } from "@shared/cards";
import { isRepairAssessment } from "@shared/checkRepair";
import { CONNECTION_MAX_FRAME_BYTES } from "@shared/connection";
import type { ResponseRequest } from "@shared/crewResponses";
import { HERE } from "@shared/deviceNames";
import type { CrewCounts } from "@shared/events";
import { forgePlace } from "@shared/forge";
import { holdNames, overrideSpan, standingOverride } from "@shared/holds";
import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import type { LocalYesRefusalShape } from "@shared/localYes";
import type { SpentHold } from "@shared/modelSwitch";
import { isHostAssessment, isPlanCritique } from "@shared/planCritique";
import type { RoundLines } from "@shared/provenance";
import { formatDurationShort } from "@shared/quotaSignals";
import {
  autonomyForRecord,
  deliveryForRecord,
  opensPullRequest,
  type RepoDelivery,
  RUNS_ON_THIS_MAC,
} from "@shared/repos";
import { isReviewAdvice } from "@shared/reviewAdvice";
import { SESSION_ORDER_ROOM } from "@shared/sessionOrders";
import { cutText } from "@shared/textCut";
import { roundLinesWords } from "@shared/vocabulary";
import { AttachmentUnavailableError, loadImages } from "../attachments";
import { crewStatusReport } from "../crewReportFiles";
import type { CrewStatusEntry } from "../pi/crewTools";
import { LOCAL_MACHINE_ID } from "../session/session";
import { INBOX_ATTEMPT_MAX, INBOX_PENDING_LIMIT, type InboxRow } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import { alreadyAllowed } from "../tasks/alreadyAllowed";
import { crewFilingStateOf, hasStartQueueWait, queueWaitOf } from "../tasks/queueWait";
import { servedHoldWords } from "../tasks/servedHold";
import { liveGate } from "../tasks/taskHolds";
import { TaskService } from "../tasks/taskService";
import { crewTally } from "../tasks/workPresentation";
import { carefulReviewStatus } from "./carefulReview";
import { ciFactOf } from "./ciFact";
import { moveHoldsLane } from "./computerMoveEligibility";
import { costCardId } from "./costLimits";
import type { CrewCore } from "./crewCore";
import type { LaneHold } from "./crewRuntime";
import type { CrewmateRestart } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { premiumRetryPossible } from "./holds";
import type { AccountServeability } from "./idleLadder";
import { blockedText, gateText } from "./intake";
import type { PersonalBriefFacts } from "./intentBrief";
import { crewJob } from "./jobWakes";
import { coveringApproval, keptMergeRestsNow } from "./mergeAuthorization";
import { foldPriorityNotices, isPriorityNotice, withoutOlderNotices } from "./priorityNotice";
import { candidateFrameBytes, overFrame, type Remark } from "./promptContext";
import { type LaneRest, longChecksWake, quietRow, restingNotedLine } from "./restingBuilder";
import { reviewCoversHead, reviewPassesUnpushed } from "./reviewCarry";
import { grownFromRecord } from "./reviewHistory";
import { describeStatus } from "./settleService";
import {
  type GuidanceUnfit,
  guidanceMarkOf,
  guidanceOf,
  innerKindOf,
  laneTurnText,
  oneRequestOfRows,
  rowAttachments,
  type WakeFacts,
} from "./wakes";
import { deliverableOf } from "./workShape";

/**
 * A policy, override, allowance, kept-copy, left-computer, quiet hand-over or Review carefully notice: guidance a turn
 * carries, never a reason to start or resume one, nor the task moving.
 */
export function isStandingNotice(row: InboxRow): boolean {
  return (
    row.facts?.kind === "task-policies-changed" ||
    row.facts?.kind === "away-copy-kept" ||
    row.facts?.kind === "left-computer-leftovers" ||
    (row.facts?.kind === "work-handed-over" && !row.facts.running) ||
    row.facts?.kind === "task-override-changed" ||
    row.facts?.kind === "task-allowed-changed" ||
    row.facts?.kind === "review-from-card"
  );
}

/**
 * A restart kept on its lane before its new conversation opens, so the lane's
 * sweep can open and serve it (`CrewSessions.waitingRestart`). Each replaces a
 * conversation that could not go on, or opens a repair.
 */
export function waitsForItsOpen({ changed }: Pick<CrewmateRestart, "changed">): boolean {
  return (
    changed === "context" || changed === "refused" || changed === "crashed" || changed === "repair"
  );
}

type CarryingFacts = Extract<
  NonNullable<InboxRow["facts"]>,
  { kind: "conversation-restart" | "task-priority-changed" }
>;

/** A row that can bring a cut crewmate back with nothing else to say its work goes on (`carriesWorkOn`). */
export function mayCarryWorkOn(row: InboxRow): row is InboxRow & { facts: CarryingFacts } {
  return row.facts?.kind === "conversation-restart" || row.facts?.kind === "task-priority-changed";
}

/**
 * Whether the turn that reads this row may go on with work an earlier one was
 * cut in, so its closing words must be heard. Saved on the row, since a retry,
 * a relaunch or the lane's sweep may deliver it after whoever knew is gone.
 */
export function carriesWorkOn(row: InboxRow): boolean {
  return mayCarryWorkOn(row) && row.facts.carriesOn === true;
}

/**
 * The one owner of which rows move nothing by being read, so a turn of only
 * these ends nothing its task waits for: a standing notice, the priority
 * notice and the quiet look, which start turns of their own, and a new
 * conversation's reason, which says how the crewmate reads on, never that its
 * task moved. None does on a row that carries work on.
 */
export function leavesTaskAsItWas(row: InboxRow): boolean {
  if (carriesWorkOn(row)) return false;
  return (
    isStandingNotice(row) ||
    isPriorityNotice(row) ||
    row.facts?.kind === "quiet-look" ||
    row.facts?.kind === "conversation-restart"
  );
}

/** Whether a lane row is due as `InboxStore.pending` selects one, its limit aside. */
/**
 * A review's version and the change's lines there, for a crew line (#411's
 * plan, part size-each-round): empty while either is unread, never a zero.
 */
function sizeAt(head: string | undefined, lines: RoundLines | undefined): string {
  // i18n-exempt: crew status served to the first mate, stays English
  return head && lines ? ` at ${head.slice(0, 7)}, a change of ${roundLinesWords(lines)}` : "";
}

/**
 * What the first mate reads on a build that grew since its first reviewed
 * round (#411's plan, part outgrow-guidance, served only once a change has
 * grown: the captain's choice). Empty while it has not grown or either
 * reading is missing.
 */
export function outgrownSteerWords(first: RoundLines | undefined): string {
  // i18n-exempt: crew status served to the first mate, stays English
  return first
    ? `; grown from ${roundLinesWords(first)} at its first review - before steering another repair or review of it, weigh its lines and what it builds against the plan it was built from, any size estimate and the captain's choices since, and once it has clearly outgrown them steer no more of that growth: an open review's reviewer asks the captain, and with none open steer the builder to ask on one decision card offering a smaller usable step, a simpler design keeping every guarantee, or going on as built; when the captain picks the simpler design, one builder owns it`
    : "";
}

function dueNow(row: InboxRow, now: number): boolean {
  return (
    row.deliveredAt === null &&
    row.escalatedAt === null &&
    row.stuckAt === null &&
    (row.nextAttemptAt === null || row.nextAttemptAt <= now) &&
    row.attempts < INBOX_ATTEMPT_MAX
  );
}

function markOf(row: InboxRow): number {
  return guidanceMarkOf(row.facts) ?? 0;
}

/** The first mate's message rows that wait behind `rows`, the ones they put back (`resendStranded`). */
function ledBy(rows: readonly InboxRow[]): Set<number> {
  return new Set(rows.flatMap((row) => guidanceOf(row.facts)?.leads ?? []));
}

/**
 * `rows` with each one a row there `leads` moved to just after its last such leader, the rest in
 * their order: the first mate's message never goes ahead of a row it put back, in a delivery or in
 * any prefix one takes.
 */
function afterLeaders(rows: readonly InboxRow[]): InboxRow[] {
  const leaders = new Map<number, Set<number>>();
  for (const row of rows) {
    for (const id of guidanceOf(row.facts)?.leads ?? []) {
      leaders.set(id, (leaders.get(id) ?? new Set()).add(row.id));
    }
  }
  const out: InboxRow[] = [];
  const sent = new Set<number>();
  let waiting: InboxRow[] = [];
  const ready = (row: InboxRow) => [...(leaders.get(row.id) ?? [])].every((id) => sent.has(id));
  const send = (row: InboxRow) => {
    out.push(row);
    sent.add(row.id);
    const now = waiting.filter(ready);
    waiting = waiting.filter((other) => !now.includes(other));
    for (const next of now) send(next);
  };
  for (const row of rows) {
    if (ready(row)) send(row);
    else waiting.push(row);
  }
  return [...out, ...waiting];
}

/** Room each picture's fields take around its base64 data in a work order. */
const PICTURE_FIELDS_BYTES = 64;

/**
 * What a lane row adds to the work order of the prompt or steer that carries it: its words as the
 * order's JSON text writes them, with the blank line that joins them to the row before, and each
 * picture's base64 data and fields.
 */
function orderBytes(row: InboxRow, refs: readonly { bytes: number }[]): number {
  let bytes = Buffer.byteLength(JSON.stringify(laneTurnText([row])), "utf8") + 4;
  for (const ref of refs) bytes += Math.ceil(ref.bytes / 3) * 4 + PICTURE_FIELDS_BYTES;
  return bytes;
}

/**
 * How long a lane row still witnesses a crewmate moving after it was
 * created, last tried or fell due: the sweep serves a due row within a
 * tick, so one left unserved this long is a leftover nothing is serving.
 */
export const SERVABLE_BOUND_MS = 15 * 60_000;

const LINE_ANCHOR_SLACK_MS = 60_000;

/**
 * The crew's facts (docs/report-sort.md, docs/inbox.md): each task's crew
 * status for the first mate, the crew counts the window shows, and the
 * lane facts the sweeps read - due rows, pictures, the backlog, holds and
 * where a task runs. Shares the crew's state through `CrewCore`.
 */
export class CrewFacts {
  private readonly ciFact = Symbol("crew check summary");
  /**
   * The tasks whose computer refused a turn's words for want of its
   * person's yes (docs/managed-policy.md, "A yes on this computer"), by the
   * refusal they last heard: `held` holds the lane until the next sweep
   * tries the words again, so a refusal is not asked again at once; after
   * Not now, only a Start tries them again (`startedAfterYesWait`).
   * `started` marks words a Start sent after Not now and the person there
   * has not been asked about yet; `said` that the wait for that was said.
   */
  private readonly yesWaits = new Map<
    string,
    {
      computer: string;
      state: LocalYesRefusalShape["state"];
      held: boolean;
      started: boolean;
      said: boolean;
    }
  >();
  /** The lane rows whose pictures were already said to be unavailable. */
  private blockedPictureRows = new Set<number>();
  /**
   * When each task's waiting run joined its line, on this computer's clock: kept
   * while each new estimate lands within LINE_ANCHOR_SLACK_MS of it, so the context
   * row does not move with the jitter of each reading (INF-1712).
   */
  private readonly lineSince = new Map<string, { hold: string; since: number }>();
  private readonly sendBounds = new Map<string, number>();

  constructor(private readonly core: CrewCore) {}

  deliverableRows(taskId: string, now: number, through = Number.POSITIVE_INFINITY): InboxRow[] {
    // Beside the backlog's hold: a resting builder's notices go to its timeline, never to a turn.
    this.keepRestingQuiet(taskId);
    const priority = this.core.options.tasks.get(taskId)?.priority;
    if (priority !== undefined) foldPriorityNotices(this.core.options.inbox, taskId, priority);
    // A row past the newest a send let through (`admit`) is not due to this delivery. A change its
    // crew stopped hears no review handoff until a recorded start, whatever a send let through (#357).
    const stopped = this.crewStopped(taskId);
    const stopHeld = (row: InboxRow) => stopped && reviewHandoff(row.facts);
    const pending = this.core.options.inbox
      .pending(taskId, now, { maxAttempts: INBOX_ATTEMPT_MAX })
      .filter((row) => row.id <= through && !stopHeld(row));
    // A captain's guidance mark is read in the order of its marks, which a declaration clears
    // through: marked rows wait behind a lower mark the conversation has not taken, so the
    // crewmate never declares a newer mark first and leaves an older one unread. A row the first
    // mate's message put back leads that message, which waits while the row does not go - set
    // aside again included - and arrives behind it; other rows go their own way. The marked rows
    // go out in mark order in the places marked rows hold, and each message the first mate sent
    // after the rows it put back (`afterLeaders`), since a newer mark can sort one of those rows
    // behind it. A due marked row past the pending selection's limit joins it, or higher marks
    // filling the selection would hold it forever.
    // One delivery takes what one prompt or steer carries - the selection's limit of rows, the
    // pictures one model request takes, and for a computer that runs work the bytes one frame of
    // its link takes - as a prefix of that order, so what is left stays due behind what it follows.
    const marked = this.unreadMarks(taskId);
    const listed = new Set(pending.map((row) => row.id));
    // A marked row the stop holds stays in `marked`, so the marks after it wait behind it.
    const rows = [
      ...pending,
      ...marked.filter(
        (row) => !listed.has(row.id) && row.id <= through && dueNow(row, now) && !stopHeld(row),
      ),
    ];
    const due = new Set(rows.map((row) => row.id));
    const setAside = this.strandedRows(taskId);
    const stillLed = ledBy(setAside);
    const holding = marked.find((row) => !due.has(row.id) || stillLed.has(row.id));
    const held = holding ? markOf(holding) : Number.POSITIVE_INFINITY;
    const goes = new Set(
      rows.filter((row) => (guidanceMarkOf(row.facts) ?? held) < held).map((row) => row.id),
    );
    const led = ledBy([...setAside, ...marked.filter((row) => !goes.has(row.id))]);
    const chosen = rows.filter(
      (row) => !led.has(row.id) && (guidanceMarkOf(row.facts) === undefined || goes.has(row.id)),
    );
    const inOrder = chosen
      .filter((row) => guidanceMarkOf(row.facts) !== undefined)
      .sort((a, b) => markOf(a) - markOf(b));
    const served = this.served(
      taskId,
      afterLeaders(
        chosen.map((row) =>
          guidanceMarkOf(row.facts) === undefined ? row : (inOrder.shift() as InboxRow),
        ),
      ),
    );
    const placed = this.machineOf(taskId) !== LOCAL_MACHINE_ID;
    let bytes = 0;
    const fits = served.findIndex((row, at) => {
      if (at >= INBOX_PENDING_LIMIT) return true;
      if (!placed) return false;
      bytes += orderBytes(row, rowAttachments([row]));
      return at > 0 && bytes > CONNECTION_MAX_FRAME_BYTES - SESSION_ORDER_ROOM;
    });
    // As many of those as one model request's pictures allow (`oneRequestOfRows`).
    return oneRequestOfRows(fits < 0 ? served : served.slice(0, fits));
  }

  /**
   * The task's pending answer requests a prompt carrying rows `ids` lists beside them: none of
   * those rows' own, served in the prompt itself, and none whose own row the conversation has not
   * taken - one still on the lane or set aside, whatever approval it held, or one waiting behind
   * guidance the conversation has not taken (`markedBehind`): its row carries it once it goes.
   */
  pendingRequestsBeside(taskId: string, ids: readonly number[]): ResponseRequest[] {
    const unread = (id: number) => this.core.options.inbox.get(id)?.deliveredAt === null;
    return this.core.options.inbox
      .pendingResponses(taskId)
      .filter(
        (request) =>
          !ids.includes(request.inboxId) &&
          !unread(request.inboxId) &&
          !this.markedBehind(taskId, request.inboxId),
      );
  }

  /**
   * Why lane row `id` cannot go to its task's session now, or undefined when it can: a framed
   * link refused it (`refused`), a session on this Mac has no frame, and the order that would
   * carry it now - a native steer into a running turn, or else the next prompt - under `remark`
   * when it goes back under a new mark, still cannot pass it (`candidateFrameBytes`, `overFrame`).
   * `bare` when its line alone could not even in the shortest envelope any link gives, and
   * `context` when only what its order carries beside it does.
   */
  guidanceUnfit(taskId: string, id: number, remark?: Remark): GuidanceUnfit | undefined {
    const refused = guidanceOf(this.core.options.inbox.get(id)?.facts)?.refused;
    if (!refused || this.machineOf(taskId) === LOCAL_MACHINE_ID) return undefined;
    if (!overFrame(candidateFrameBytes(this.core, taskId, id, { remark }))) return undefined;
    return overFrame(candidateFrameBytes(this.core, taskId, id, { remark, bare: true }))
      ? "bare"
      : "context";
  }

  /**
   * Whether lane row `id` waits behind guidance the conversation has not taken: a marked row
   * behind a lower mark, or the first mate's message behind a row it put back that is still unread
   * (`deliverableRows`).
   */
  markedBehind(taskId: string, id: number): boolean {
    const marked = this.unreadMarks(taskId);
    if (ledBy([...this.strandedRows(taskId), ...marked]).has(id)) return true;
    const own = marked.find((row) => row.id === id);
    return own !== undefined && marked.some((other) => markOf(other) < markOf(own));
  }

  /**
   * The lane rows set aside whose marks still hold the kept merge, waiting for the first mate's
   * next message to put them back (`KeptApproval.strandGuidance`).
   */
  private strandedRows(taskId: string): InboxRow[] {
    const stranded =
      this.core.options.tasks.get(taskId)?.delivery?.mergeAuthorization?.guidance?.stranded ?? [];
    if (stranded.length === 0) return [];
    return this.core.options.inbox
      .allFor(taskId)
      .filter((row) => row.escalatedAt !== null && stranded.some((entry) => entry.row === row.id));
  }

  /**
   * The lane's marked rows the conversation has not taken, lowest mark first: due, waiting out a
   * retry, spent or stuck at its provider, or carried by a steer the session has not read yet -
   * still being sent, or one a computer that runs work answered undelivered, whose rows go back
   * only at the turn's end (`CrewTurn.carriesUnread`). A row set aside holds its kept approval until the first mate's next message puts it
   * back on the lane instead (`KeptApproval.strandGuidance`).
   */
  private unreadMarks(taskId: string): InboxRow[] {
    return this.unheardRows(taskId)
      .filter((row) => guidanceMarkOf(row.facts) !== undefined)
      .sort((a, b) => markOf(a) - markOf(b));
  }

  /**
   * The lane's rows the conversation has still to take: those waiting, and those in flight on a
   * steer the session has not read yet. A row set aside went to the first mate instead.
   */
  unheardRows(taskId: string): InboxRow[] {
    const inbox = this.core.options.inbox;
    return [
      ...inbox.allFor(taskId).filter((row) => row.escalatedAt === null),
      ...inbox
        .inFlight(taskId)
        .filter(
          (row) =>
            this.core.steer.steering(row.id) ||
            this.core.tasks.get(taskId)?.turn.carriesUnread(row.id) === true,
        ),
    ];
  }

  /** The task's last turn was stopped, before its model took it or while it ran, and no model request came since. */
  stopped(taskId: string): boolean {
    if (this.core.tasks.get(taskId)?.turn.stage === "stopped") return true;
    // A turn stopped while it ran rests as idle, so only its timeline tells the stop from an
    // ordinary end.
    const { cacheReadings, tasks } = this.core.options;
    const last = cacheReadings?.(taskId, 1)[0];
    // A row saved before the app kept request starts, or whose start it did not hear, holds none.
    const since = last ? (last.requestStartedAt ?? last.at) : 0;
    return tasks
      .eventsOfKindBetween(taskId, "interrupted", since, this.core.now())
      .some((event) => event.data?.effect === "aborted-turn");
  }

  /**
   * A send recorded its row on the task's lane: the task's next turns take it and every row before
   * it, in the backlog or stopped too, and no row after it, until a stop or a move to the backlog
   * (`revokeSends`). Kept by task, so a hand-over's wait or a reopened conversation keeps the bound
   * the send set, never a newer one.
   */
  admit(taskId: string, rowId: number): void {
    this.sendBounds.set(taskId, Math.max(rowId, this.sendBounds.get(taskId) ?? rowId));
  }

  revokeSends(taskId: string): void {
    this.sendBounds.delete(taskId);
  }

  /** The newest row a send let through (`admit`), while a row up to it is still due. */
  admitted(taskId: string): number | undefined {
    const through = this.sendBounds.get(taskId);
    if (through === undefined) return undefined;
    const due = this.dueRows(taskId, this.core.now());
    return due.some((row) => row.id <= through) ? through : undefined;
  }

  private dueRows(taskId: string, now: number): InboxRow[] {
    const rows = this.core.options.inbox.pending(taskId, now, { maxAttempts: INBOX_ATTEMPT_MAX });
    return this.served(taskId, rows);
  }

  /**
   * Whether the lane holds guidance a turn will serve, due now or waiting
   * out its grace or backoff: the idle ladder's "moving" witness
   * (docs/report-sort.md). A row due or last tried longer ago than
   * `SERVABLE_BOUND_MS` is not one: the sweep serves a due row within a
   * tick, so one left that long is a leftover nothing is serving, and
   * counting it would hide idle work for as long as it stays (INF-7116).
   */
  servesTurn(taskId: string, now: number): boolean {
    const fresh = this.core.options.inbox.deliverable(
      taskId,
      INBOX_ATTEMPT_MAX,
      now - SERVABLE_BOUND_MS,
    );
    return this.served(taskId, fresh).length > 0;
  }

  /** The rows of `rows` a turn would serve, or none when none may start or join one. */
  private served(taskId: string, rows: InboxRow[]): InboxRow[] {
    const task = this.core.tasks.get(taskId);
    const running = task !== undefined && task.turn.busy;
    // A renewed conversation's reason rides the next full turn (`runTurn`),
    // never a turn of its own and never a mid-turn steer; why the app
    // stopped a turn part way is a turn of its own, never a mid-turn steer.
    // A context or refusal restart that waited for a model, with no crewmate
    // here, is the turn of its own that opens its new conversation, its
    // brief and guidance served (`CrewSessions.waitingRestart`).
    const sessionFile = task ? undefined : this.core.options.tasks.get(taskId)?.sessionFile;
    const waited = (row: InboxRow) =>
      row.facts?.kind === "conversation-restart" &&
      waitsForItsOpen(row.facts.restart) &&
      sessionFile !== undefined &&
      row.facts.restart.from === sessionFile;
    const rest = withoutOlderNotices(this.core.options.inbox, taskId, rows).filter(
      (row) =>
        (row.facts?.kind !== "conversation-restart" || waited(row)) &&
        !(running && row.facts?.kind === "turn-resumed") &&
        // A steer cannot be taken back, so a priority notice waits for the
        // turn's end, where every change before it is read still folds in.
        !(running && isPriorityNotice(row)),
    );
    // A policy, override or kept-copy notice alone is guidance, not permission to resume or start.
    if (!this.core.tasks.get(taskId)?.turn.running && rest.every(isStandingNotice)) return [];
    return rest;
  }

  /**
   * The pictures the rows' messages keep copies of, read back for the turn
   * or steer that serves them. A copy that is missing or changed blocks the
   * rows: they stay on the lane, and the feed says so once - never a
   * delivery without the picture the captain attached.
   */
  rowPictures(taskId: string, rows: readonly InboxRow[]): { images?: TurnImage[]; blocked?: true } {
    const refs = rowAttachments(rows);
    if (refs.length === 0) return {};
    try {
      return { images: loadImages(refs) };
    } catch (caught) {
      const first = rows[0]?.id;
      if (first !== undefined && !this.blockedPictureRows.has(first)) {
        this.blockedPictureRows.add(first);
        const why =
          caught instanceof AttachmentUnavailableError
            ? caught.message
            : "its picture could not be read";
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `A message to ${this.core.tasks.get(taskId)?.crewmate ?? "the crewmate"} is waiting: ${why} Send it again with the picture.`,
          taskId,
        });
      }
      return { blocked: true };
    }
  }

  /**
   * Where the task's lane stands for the resting gate (INF-10951; `quietRow`):
   * whether its kept merge rests at its current version, and whether a
   * conversation is open or crossing to another computer. Undefined for a task
   * that is not open work.
   */
  laneRest(taskId: string): { record: TaskRecord; rest: LaneRest } | undefined {
    const record = this.core.options.tasks.get(taskId);
    if (!record || record.kind !== "work" || TaskService.isClosed(record)) return undefined;
    const open = this.core.tasks.has(taskId) || this.core.moves.isMoving(taskId);
    // A conversation open takes every row as before, so the rest is read only when none is.
    return {
      record,
      rest: { open, rests: !open && keptMergeRestsNow(record, this.core.options.tasks.graph) },
    };
  }

  /**
   * While the task's builder rests with no conversation open, each due row
   * whose kind asks nothing of it (`quietRow`) gets one line on the task's
   * timeline and leaves the lane, so no turn starts for it; every other row
   * stays for its delivery.
   */
  keepRestingQuiet(taskId: string): void {
    const lane = this.laneRest(taskId);
    if (!lane?.rest.rests) return;
    const inbox = this.core.options.inbox;
    const quiet = inbox
      .allFor(taskId)
      .filter(
        (row) =>
          row.deliveredAt === null &&
          row.escalatedAt === null &&
          quietRow(row, lane.record, lane.rest),
      );
    if (quiet.length === 0) return;
    // Each line is written before its row leaves, so a stop between them repeats a line, never loses one.
    for (const row of quiet) {
      const line = restingNotedLine(row);
      this.core.options.tasks.note(taskId, line.text, {
        news: false,
        data: { said: line.said, restingKept: row.facts?.kind },
      });
      const long = longChecksWake(
        lane.record,
        row.facts,
        row.facts?.kind === "checks-settled"
          ? coveringApproval(lane.record, row.facts.head)?.issuer
          : undefined,
      );
      if (long) this.core.hooks().notifyOp(long, "agent", taskId);
    }
    inbox.ack(quiet.map((row) => row.id));
  }

  /**
   * Whether these rows ask for a crewmate by themselves: the task's brief, which is prose, words
   * the captain or the first mate sent, or why a conversation started over. The host's own typed
   * notices do not.
   */
  asksForCrewmate(taskId: string, rows: readonly Pick<InboxRow, "id" | "facts">[]): boolean {
    return rows.some((row) => {
      if (!row.facts || row.facts.kind === "conversation-restart") return true;
      const sender = this.core.options.tasks.turns.steerSender(taskId, row.id);
      return sender === "captain" || sender === "firstmate";
    });
  }

  /** Whether lane row `id` went to the timeline instead of a turn (`keepRestingQuiet`). */
  keptToTimeline(taskId: string, id: number): boolean {
    this.keepRestingQuiet(taskId);
    return this.core.options.inbox.get(id) === undefined;
  }

  /**
   * A started task went back to the backlog (INF-2062; `TaskRecord.backlogSince`):
   * the host's own rows wait on its lane until a Start, and nothing the
   * idle ladder or a report's sort reads wakes it. Words the captain or the
   * first mate send still reach it (`deliverPendingToTask`'s `sent`).
   */
  inBacklog(taskId: string): boolean {
    const record = this.core.options.tasks.get(taskId);
    return record?.status === "active" && record.backlogSince != null;
  }

  /** Whether a crew stop holds this message on the task's lane until a recorded start (#357). */
  stopHolds(taskId: string, facts: WakeFacts | undefined): boolean {
    return reviewHandoff(facts) && this.crewStopped(taskId);
  }

  private crewStopped(taskId: string): boolean {
    const record = this.core.options.tasks.get(taskId);
    return Boolean(
      record?.status === "active" &&
        record.backlogSince != null &&
        this.core.options.tasks.starts.crewStopOf(record),
    );
  }

  /**
   * A turn's words were refused for want of the yes at its computer: the
   * lane holds them until its next sweep. `fresh` says whether this wait is
   * new to the task, so its timeline says so once, not at each try. `notNow`
   * says the person there said Not now to these words, so the task waits
   * for a Start. Words a Start sent meet the same Not now while it still
   * stands there (`LOCAL_NOT_NOW_MS`), which asks nothing: they keep trying
   * at each sweep until it ends and the person is asked; a Not now said
   * after that ask holds them again.
   */
  waitForYes(taskId: string, refusal: LocalYesRefusalShape): { fresh: boolean; notNow: boolean } {
    const before = this.yesWaits.get(taskId);
    const started = before?.started === true && refusal.state === "refused";
    this.yesWaits.set(taskId, {
      computer: refusal.computer,
      state: refusal.state,
      held: true,
      started,
      said: started,
    });
    return {
      fresh:
        before?.computer !== refusal.computer ||
        before.state !== refusal.state ||
        (started && !before.said),
      notNow: refusal.state === "refused" && !started,
    };
  }

  /**
   * The lane's sweep tries words that wait for a yes again (`waitForYes`).
   * Words refused by Not now stay held whatever sweeps, wakes or steers
   * them, so nothing asks that person again on its own.
   */
  sweptYesWait(taskId: string): void {
    const yes = this.yesWaits.get(taskId);
    if (yes && (yes.state === "waiting" || yes.started)) yes.held = false;
  }

  /** A Start of the task tries its refused words again, which asks the person there again. */
  startedAfterYesWait(taskId: string): void {
    const yes = this.yesWaits.get(taskId);
    if (!yes) return;
    yes.held = false;
    if (yes.state === "refused") Object.assign(yes, { started: true, said: false });
  }

  /** Its computer took the turn's words: a later refusal is said again. */
  yesWaitEnded(taskId: string): void {
    this.yesWaits.delete(taskId);
  }

  /**
   * A task lane is held while a typed cut-off stands on its account (the
   * cut-off contract, docs/inbox.md; `IdleLadder.cutOffHolds`, the one
   * predicate the wakes read too): its rows are not attempted at all - no
   * attempt spent, no backoff advanced, no session resumed - until the
   * cut-off ends. A resumed task keeps its account even so
   * (`reselectForResume`), so the record's account is read too. The idle
   * ladder reads the hold as the task moving. A lane whose computer that
   * runs work is out of reach, or back and not yet caught up, is held the
   * same way (`outOfReach`), and so is a review's until that computer caught
   * up with its builder too (`ReviewReads.awaitsBuilder`).
   */
  laneHeld(taskId: string): boolean {
    return this.laneHold(taskId) !== undefined;
  }

  /**
   * What holds the lane (`laneHeld`), or undefined when nothing does, so
   * steer_crewmate answers a kept message with its real hold. A cost limit
   * comes first: only the captain's answer on its card ends it.
   */
  laneHold(taskId: string): LaneHold | undefined {
    const record = this.core.options.tasks.get(taskId);
    // The task, or a task above it, passed its cost limit: nothing starts
    // until the captain answers its card (docs/usage.md, "The cost limit").
    const cost = this.core.costLimits.heldBy(taskId);
    if (cost)
      return {
        kind: "cost-limit",
        holder: cost.taskId,
        holderKey: this.core.options.tasks.get(cost.taskId)?.key || cost.taskId,
        limitUsd: cost.limitUsd,
        cardId: costCardId(cost.taskId),
      };
    // Its turn's words wait for the person at its computer to say yes (`waitForYes`).
    const yes = this.yesWaits.get(taskId);
    if (yes?.held) return { kind: "local-yes", computer: yes.computer };
    // A move holds the stay: what waits on the lane stays there until the
    // stay it lands or stays in is open (the `lane-turn` door, docs/helper/stay-holder.md).
    const door = this.core.options.tasks.stays.door(taskId, "lane-turn");
    const taken = door.kind === "wait" && door.hold.taker === "move";
    if (moveHoldsLane(record?.shape?.computer_move, taken)) return { kind: "move" };
    // A cancelled move holds it until the computer it stays on confirmed the
    // cancel, so a heavy run the crewmate starts on hearing it is not refused.
    if (record?.shape?.move_cancel) return { kind: "move-cancel" };
    // Paused for its computer's own work hours: nothing starts a turn until a
    // computer may take it (docs/helper/computer-work-hours.md).
    const paused = record?.shape?.hours_watch?.paused;
    if (paused && !record?.shape?.computer_move)
      return {
        kind: "hours",
        computer: this.core.moves.computerName(paused.on ?? RUNS_ON_THIS_MAC),
      };
    // A hand-over of files still crossing: what is behind it waits for it (INF-3060).
    if (this.core.steer.handingOver(taskId)) return { kind: "hand-over" };
    // Its model left every level and no other can take it yet (docs/routing.md).
    const cause = this.core.moves.modelWaitCause(taskId);
    if (cause) return { kind: "model", cause };
    const held = this.accountHeld(taskId);
    if (held)
      return held.cutOff.model
        ? {
            kind: "account",
            model: held.cutOff.model,
            ...(held.cutOff.limit !== undefined ? { limit: held.cutOff.limit } : {}),
          }
        : { kind: "account" };
    // This computer's update, or the update of the computer the task runs on.
    if (this.core.updates.heldForUpdate(taskId)) return { kind: "update" };
    if (this.core.updates.waitsForUpdateThere(taskId)) return { kind: "update" };
    if (this.outOfReach(taskId))
      return this.core.updates.isUpdating(this.machineOf(taskId)) ||
        this.core.updates.lettingGoThere(this.machineOf(taskId))
        ? { kind: "update" }
        : { kind: "out-of-reach" };
    if (this.core.reviewAwaitsBuilder(record)) return { kind: "out-of-reach" };
    return undefined;
  }

  /** The cut-off standing on the account the task's lane runs on (`IdleLadder.heldBy`). */
  private accountHeld(taskId: string) {
    const record = this.core.options.tasks.get(taskId);
    const accountId = this.core.tasks.get(taskId)?.accountId ?? record?.accountId;
    return this.core.ladder.heldBy({
      id: taskId,
      accountId: accountId ?? null,
      deviceId: record?.deviceId ?? null,
    });
  }

  /**
   * The spent allowance holding the task's lane, on its whole account or on
   * its one model there, as its cut-off reads it; undefined while none does.
   */
  spentHold(taskId: string): SpentHold | undefined {
    const held = this.accountHeld(taskId);
    if (held?.cutOff.class !== "no_headroom") return undefined;
    const { resetsAt, model, limit } = held.cutOff;
    return {
      provider: this.serveability()?.providerName(held.account) ?? held.account,
      ...(resetsAt !== undefined ? { resetsAt } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(limit !== undefined ? { limit } : {}),
    };
  }

  /**
   * Whether each account serves, as the cut-off contract reads it: this
   * Mac's own (`serveability`), and a computer's own for a task that runs
   * there (`CrewMachines.cutOffOf`), keyed apart (docs/helper.md, "Its own
   * sign-ins"). A wake names a computer's account with where it is, "Claude
   * on Mac mini". Absent when neither is given.
   */
  serveability(): AccountServeability | undefined {
    return serveabilityOf(this.core.options);
  }

  machineOf(taskId: string): string {
    return this.core.options.tasks.get(taskId)?.deviceId ?? LOCAL_MACHINE_ID;
  }

  /** Whether the computer holding the task's conversation tells the app each time it folds (`CrewMachines.reportsFolds`). */
  foldsHeard(taskId: string): boolean {
    const machine = this.machineOf(taskId);
    return (
      machine === LOCAL_MACHINE_ID || this.core.options.machines?.reportsFolds?.(machine) === true
    );
  }

  /**
   * The task runs on a computer that runs work, which is out of reach or
   * back and not yet caught up (docs/helper.md, "Holding a conversation"):
   * its turn goes on there, so nothing here calls it stuck, nudges it or
   * hands it work, and it never runs here instead.
   */
  outOfReach(taskId: string): boolean {
    const machine = this.machineOf(taskId);
    if (machine === LOCAL_MACHINE_ID) return false;
    // Being updated, it stops for a moment: nothing is handed to it meanwhile.
    if (this.core.updates.isUpdating(machine)) return true;
    // It refused a turn for a save no update of this Mac's follows: nothing goes until it is let go.
    if (this.core.updates.lettingGoThere(machine)) return true;
    return this.core.options.machines?.ready(machine, taskId) !== true;
  }

  /**
   * Where a task stands with its independent review, for crew_status and
   * the context block: the reviewer's own row names the builder; a builder
   * has a review open, a verdict short of a pass, or a pass. Careful work
   * committed with no review open and no pass covering it waits for the
   * review only the first mate starts (INF-7116 fix 3), unless its newest
   * report said its work still runs (INF-11989); beyond that, what each
   * care asks is the care runbook's.
   */
  private reviewState(record: TaskRecord): string | undefined {
    const shape = record.shape;
    if (shape?.kind === "review" && record.parentId) {
      const builder = this.core.options.tasks.get(record.parentId);
      // i18n-exempt: served to the first mate in the crew facts, like the lines beside it
      if (isPlanCritique(shape)) return `critiques ${builder?.key || record.parentId}'s plan card`;
      // i18n-exempt: served to the first mate in the crew facts, like the lines beside it
      if (isReviewAdvice(shape))
        return `advises on the findings of ${builder?.key || record.parentId}`;
      return isRepairAssessment(shape)
        ? `assesses ${builder?.key || record.parentId}'s repair`
        : `reviews ${builder?.key || record.parentId}${sizeAt(record.delivery?.headSha, record.delivery?.reviewLines)}`;
    }
    const {
      carefulUnreviewed: owed,
      unstartedReview: unstarted,
      reviewHeld,
    } = this.core.ladder.reviewHolds(record, this.core.now());
    if (owed) {
      return carefulReviewStatus(owed, unstarted, reviewHeld);
    }
    // A review happens at any care (INF-1875).
    const verdict = record.delivery?.reviewVerdict;
    // A pass names the version it read, and says when it does not cover
    // the version on offer (INF-3141).
    if (verdict === "pass") {
      const read = record.delivery?.reviewSha;
      const offered = record.delivery?.headSha;
      if (!read) return "review passed";
      if (!offered || reviewCoversHead(record.delivery, offered))
        return `review passed at ${read.slice(0, 7)}`;
      // i18n-exempt: crew status served to the first mate, stays English
      return reviewPassesUnpushed(record.delivery, offered)
        ? `review passed at ${read.slice(0, 7)} only, a newer version than ${offered.slice(0, 7)} on offer that is not pushed`
        : `review passed at ${read.slice(0, 7)} only, an earlier version than ${offered.slice(0, 7)} on offer`;
    }
    const open = this.core.openReviewOf(record.id);
    if (open)
      return `review open (${open.key || open.id})${sizeAt(open.delivery?.headSha, open.delivery?.reviewLines)}${this.outgrown(record.id, open.delivery?.reviewLines)}`;
    if (!verdict) return undefined;
    // A verdict short of a pass names the version it read too, and a newer
    // version that has none: the one its newest review was handed and ended
    // without reading, such as repairs whose review was cancelled. The
    // builder's headSha is only the head its last checks read, and misses
    // repairs committed and never pushed.
    const read = record.delivery?.reviewSha;
    const newer = this.lastReviewedHead(record.id) ?? record.delivery?.headSha;
    const size = sizeAt(read, record.delivery?.reviewLines);
    const grown = this.outgrown(record.id, record.delivery?.reviewLines);
    return read && newer && read !== newer
      ? `review: ${verdict}${size || ` at ${read.slice(0, 7)}`}; ${newer.slice(0, 7)} has no verdict${grown}`
      : `review: ${verdict}${size}${grown}`;
  }

  /** The scope words for a build whose lines grew since its first reviewed round. */
  private outgrown(builderId: string, now: RoundLines | undefined): string {
    return outgrownSteerWords(grownFromRecord(this.core.options.tasks, builderId, now));
  }

  /** The version the builder's newest review was handed to read. */
  private lastReviewedHead(builderId: string): string | undefined {
    return this.core.options.tasks.graph
      .children(builderId)
      .filter((child) => child.shape?.kind === "review" && !isHostAssessment(child.shape))
      .sort((a, b) => a.createdAt - b.createdAt)
      .at(-1)?.delivery?.headSha;
  }

  personalFacts(ongoing?: boolean): PersonalBriefFacts | undefined {
    const personal = this.core.options.personal;
    if (!personal) return undefined;
    return { workspaceDir: personal.workspaceDir, surfaces: personal.surfaces(), ongoing };
  }

  /**
   * A task on the personal workspace: no worktree, the host commits, a
   * report closes it. The workspace's KIND says so since Task A of the
   * posture rationalization - it was a third delivery posture before, which
   * made `delivery` answer two questions at once.
   */
  isPersonalTask(taskId: string): boolean {
    const repoId = this.core.options.tasks.get(taskId)?.repoId;
    if (!repoId) return false;
    return this.core.options.repos.get(repoId)?.kind === "personal";
  }

  /**
   * A task the host filed to work in place in its project's folder (INF-549,
   * `WorkShape.in_place`): no working copy, no delivery, no merge, and no
   * completion decision; the host closes it when the folder is up to date.
   */
  worksInPlace(taskId: string): boolean {
    return this.core.options.tasks.get(taskId)?.shape?.in_place !== undefined;
  }

  /**
   * Whether this task's green work may be merged without the captain: its
   * own ask, else the repository's standing flag (`autonomyFor`). The one
   * reader for the settle refusal, `crew_status` and the fact strip, so
   * none of the three can disagree with another.
   */
  taskAutonomy(taskId: string): boolean {
    const record = this.core.options.tasks.get(taskId);
    if (!record) return false;
    return this.core.options.tasks.policiesOf(record)?.autonomy.value ?? false;
  }

  premiumCanServe(): boolean {
    return this.core.hooks().premiumCanServe?.() !== false;
  }

  /**
   * The live crew registry: open rows waiting to start and active rows -
   * a runtime's live state when one exists, else the durable record's own
   * (an idle or interrupted crewmate a previous process left is still
   * steerable, and its last report rides the record across the restart).
   * Closed rows (done, dropped) are history, not crew. Only one task's read
   * carries its `lastReport`: the crew's lines show none, and a long report's
   * pointer needs a file (`crewStatusReport`).
   */
  crewStatus(taskId?: string): CrewStatusEntry[] {
    const tasks = this.core.options.tasks;
    return tasks.readProjection(() => {
      const record = taskId ? tasks.get(taskId) : undefined;
      return this.readCrewStatus(
        taskId ? (record ? [record] : []) : tasks.listLive(),
        taskId !== undefined,
      );
    });
  }

  /**
   * These started tasks' lines for the first mate's context, which shows no
   * report, so `lastReport` is left out, as from the crew's lines above.
   */
  startedCrew(records: readonly TaskRecord[]): CrewStatusEntry[] {
    return this.core.options.tasks.readProjection(() =>
      this.readCrewStatus(
        records.filter((record) => record.status === "active"),
        false,
      ),
    );
  }

  private readCrewStatus(records: readonly TaskRecord[], reports: boolean): CrewStatusEntry[] {
    // A decision row or a host card's row is its card, not crew work.
    const crew = records
      .filter((record) => record.kind !== "decision" && record.kind !== "operation")
      .filter(
        (record) =>
          this.core.tasks.has(record.id) || record.status === "open" || record.status === "active",
      );
    const threads = this.core.cards.threadFacts(crew.map((record) => record.id));
    // A started task's line reads its report, restart, review and handover
    // facts one task at a time; read them for every started row at once.
    this.core.options.tasks.readAheadTaskFacts(
      crew.filter((record) => record.status === "active").map((record) => record.id),
    );
    return crew.map((record) => {
      const runtime = this.core.tasks.get(record.id);
      const repo = record.repoId ? this.core.options.repos.get(record.repoId) : undefined;
      const reportText = reports ? runtime?.lastCompleteText || record.outcome || "" : "";
      const lastReport = reportText ? crewStatusReport(reportText) : undefined;
      const starting = this.core.options.tasks.starts.startAttemptOf(record.id);
      const start =
        !starting && (record.status === "open" || record.backlogSince != null)
          ? this.core.options.tasks.graph.requestedStartHolds(record, "tool")
          : undefined;
      const queueWait =
        starting || !hasStartQueueWait(record)
          ? undefined
          : inLanguage(SOURCE_LANGUAGE, () =>
              queueWaitOf(
                record,
                start?.queueWaits ?? [],
                this.core.options.tasks.graph.linksTo(record.id),
                this.core.options.tasks.graph.children(record.id),
                this.core.options.tasks.graph.awaitsFirstmateGo(record),
                this.core.options.tasks.graph.awaitingTag(record),
                crewFilingStateOf(record, this.core.options.tasks.crewFilingOrigin(record.id), () =>
                  this.core.options.tasks.starts.stoppedByCaptain(record),
                ),
              ),
            );
      // A stop its crew declared (#357) names who, why and until, and what a start rests on.
      const stop = this.core.options.tasks.starts.crewStopOf(record);
      const dependency = start?.blockers.length ? blockedText(start.blockers) : undefined;
      // crew_status says how long; the first mate's context says since when (`times.gate`).
      const backlogWords = (how: string) =>
        stop
          ? // i18n-exempt: crew_status, served only to the first mate's model
            `stopped by ${stop.by === "review" ? `its review ${stop.review ?? ""}` : "its crewmate"}, in the backlog ${how}: ${stop.why}; until ${stop.until}${dependency ? `; ${dependency}` : ""}`
          : // i18n-exempt: crew_status, served only to the first mate's model
            `started, in the backlog ${how}${dependency ? `; ${dependency}` : ""}`;
      const backlogSince =
        record.status === "active" && record.backlogSince != null ? record.backlogSince : undefined;
      const backlog =
        backlogSince === undefined
          ? undefined
          : backlogWords(formatDurationShort(Math.max(0, this.core.now() - backlogSince)));
      const queuedGate = liveGate(record);
      const gate = starting
        ? undefined
        : (backlog ??
          queueWait?.line ??
          (record.status === "open"
            ? queuedGate
              ? gateText(queuedGate)
              : (dependency ??
                (record.startPolicy === "on-request" ? "starts on request" : undefined))
            : undefined));
      const hold = starting ? undefined : servedHoldWords(record);
      const computer = this.taskComputer(record);
      const away = record.status === "active" ? this.core.moves.awayFact(record) : undefined;
      const rigor = this.core.options.tasks.policiesOf(record)?.rigor.value;
      const review = this.reviewState(record);
      const thread = threads.get(record.id);
      const restart = this.core.restarts.restartFact(record.id);
      const now = this.core.now();
      const stalledSince = this.core.ladder.stalledSince(record, now);
      const stalled = stalledSince
        ? this.core.ladder.stalledFact(record, now, stalledSince)
        : undefined;
      const timing = this.timingFacts(record);
      const line = this.lineWait(record, computer ?? HERE.this, now);
      const refused = record.delivery?.cardRefusal;
      const ci = this.core.options.tasks.projectedFact(record, this.ciFact, () =>
        ciFactOf(record.delivery, this.core.now()),
      );
      const override = standingOverride(record.delivery, record.delivery?.headSha);
      const allowed = alreadyAllowed(this.core.options.tasks, record).allowances;
      // A personal task carries no delivery: it builds in place, and
      // saying "local-only" here would be a posture the Firstmate could
      // act on. The brief omits the line for the same reason.
      const delivery =
        repo?.kind === "personal" ? undefined : deliveryForRecord(record, repo?.delivery, repo);
      // Where its proposed change goes, in the person's word for the host
      // (git integration PR 1.3) - only where one goes somewhere.
      const goesIn =
        opensPullRequest(delivery) && repo?.host
          ? forgePlace({ kind: repo.host.kind, host: repo.host.name })
          : null;
      return {
        taskId: record.id,
        key: record.key,
        title: record.title,
        status: backlog
          ? "backlog"
          : runtime
            ? !runtime.turn.busy
              ? "idle"
              : "running"
            : record.status === "open"
              ? describeStatus(record)
              : (record.activity ?? "idle"),
        ...(runtime ? { crewmate: runtime.crewmate } : {}),
        repoName: repo?.name ?? "default workspace",
        branch: record.branch,
        ...(gate ? { gate } : {}),
        ...(hold ? { hold } : {}),
        ...(computer ? { computer } : {}),
        ...(away ? { away } : {}),
        ...(lastReport ? { lastReport } : {}),
        ...(restart ? { restart } : {}),
        premiumRetryEligible: premiumRetryPossible(record),
        ...(rigor ? { rigor } : {}),
        ...(review ? { review } : {}),
        ...(thread ? { thread } : {}),
        ...(stalled ? { stalled } : {}),
        ...timing.words,
        ...(line ? { line: line.words } : {}),
        ...(Object.keys(timing.times).length > 0 ||
        stalledSince ||
        line?.times ||
        (backlog && gate === backlog)
          ? {
              times: {
                ...timing.times,
                ...(line?.times ? { line: line.times } : {}),
                ...(backlog && gate === backlog && backlogSince !== undefined
                  ? {
                      // i18n-exempt: crew_status, served only to the first mate's model
                      gate: backlogWords(`since ${new Date(backlogSince).toISOString()}`),
                    }
                  : {}),
                ...(stalledSince
                  ? { stalledSince: stalledSince.since, stalledWakes: stalledSince.wakes }
                  : {}),
              },
            }
          : {}),
        ...(override
          ? {
              override: {
                passes: `${holdNames(override.holds)} ${overrideSpan(override)}`,
                words: override.words,
              },
            }
          : {}),
        ...(allowed.length > 0
          ? { allowed: allowed.map((entry) => ({ card: entry.card, covers: entry.covers })) }
          : {}),
        ...(refused
          ? {
              cardRefused: {
                title: refused.title,
                at: new Date(refused.at).toISOString(),
                reason: refused.reason,
                why: refused.why,
              },
            }
          : {}),
        ...(delivery ? { delivery } : {}),
        ...(goesIn ? { goesIn } : {}),
        ...(ci ? { ci } : {}),
        // Autonomy answers "who merges this", so it is absent wherever
        // there is no merge: the personal workspace, and an answer task,
        // which the deliverable hold refuses to merge whoever asks. The
        // rigor above is absent on the same rows for the same reason.
        ...(repo?.kind === "personal" || deliverableOf(record) !== "change"
          ? {}
          : { autonomy: autonomyForRecord(record, repo?.autonomy) }),
      };
    });
  }

  /**
   * The durations a crew line reads rather than guesses (INF-1244): the
   * oldest job still running and its age, how long ago the crewmate last
   * reported, and the check-back its report named.
   */
  private timingFacts(record: TaskRecord): {
    words: Pick<CrewStatusEntry, "job" | "waiting" | "reported" | "checkBack">;
    times: NonNullable<CrewStatusEntry["times"]>;
  } {
    const now = this.core.now();
    const running =
      record.status === "active" &&
      (this.core.options.hasRunningJobs?.(record.id) === true ||
        this.core.starts.clientJobStart(record.id) !== undefined);
    const job = running
      ? crewJob(
          this.core.starts.oldestJob(record.id),
          this.core.options.oldestLineJob?.(record.id, now),
        )
      : undefined;
    const reportedAt =
      record.status === "active" ? this.core.options.tasks.lastReportAt(record.id) : undefined;
    const back = record.delivery?.checkBack;
    const waiting = record.status === "active" ? this.core.watch.namedWait(record.id) : undefined;
    const times: NonNullable<CrewStatusEntry["times"]> = {
      ...(job
        ? {
            jobSince: job.startedAt,
            job: cutText(job.command.replace(/\s+/g, " "), 80),
            ...(job.waiting ? { jobWaiting: true as const } : {}),
          }
        : {}),
      ...(waiting?.calls.length ? { calls: waiting.calls } : {}),
      ...(waiting?.steers
        ? { steersUnread: waiting.steers, steersSince: waiting.steersSince }
        : {}),
      ...(reportedAt !== undefined ? { reportedAt } : {}),
      ...(back ? { checkBackUntil: back.until, checkBackFor: back.waitingFor } : {}),
    };
    const words = {
      ...(job
        ? {
            // A job whose heavy run still waits in its line has not started its program (#516).
            job: `${job.waiting ? "waiting in line" : "running"} ${formatDurationShort(now - job.startedAt)}: ${cutText(job.command.replace(/\s+/g, " "), 80)}`,
          }
        : {}),
      ...(waiting?.words ? { waiting: waiting.words } : {}),
      ...(reportedAt !== undefined
        ? { reported: `${formatDurationShort(now - reportedAt)} ago` }
        : {}),
      ...(back
        ? {
            checkBack:
              back.until > now
                ? `in ${formatDurationShort(back.until - now)}: ${back.waitingFor}`
                : `due ${formatDurationShort(now - back.until)} ago: ${back.waitingFor}`,
          }
        : {}),
    };
    return { words, times };
  }

  /**
   * The task's run waiting in a heavy-run line, from a fresh reading of its
   * computer's line: where, for how long and how many runs wait ahead. The age
   * is the line's own, read on the computer that owns it.
   */
  private lineWait(
    record: TaskRecord,
    computer: string,
    now: number,
  ):
    | { words: string; times?: NonNullable<NonNullable<CrewStatusEntry["times"]>["line"]> }
    | undefined {
    const run = record.status === "active" ? this.core.options.lineRun?.(record.id) : undefined;
    if (!run || run.ageMs === undefined) {
      this.lineSince.delete(record.id);
      return undefined;
    }
    // i18n-exempt: served to the first mate, which reads English
    const words = `waiting ${formatDurationShort(run.ageMs)} in ${computer}'s heavy-run line, ${run.ahead} ahead`;
    const estimate = now - run.ageMs;
    // The age is the owning computer's; this computer's clock only places it in time.
    // A reading lags by up to its freshness window, so the anchor holds still while a
    // new estimate lands within LINE_ANCHOR_SLACK_MS of it; a farther one replaces it.
    const kept = this.lineSince.get(record.id);
    const since =
      kept?.hold === run.id && Math.abs(kept.since - estimate) <= LINE_ANCHOR_SLACK_MS
        ? kept.since
        : estimate;
    this.lineSince.set(record.id, { hold: run.id, since });
    // An age the schema accepts can still place the anchor outside the dates a clock can name.
    if (Number.isNaN(new Date(since).getTime())) return { words };
    return { words, times: { since, computer } };
  }

  /**
   * The computer a task runs on, for the first mate (INF-992): the one its
   * place names, else this computer once it started here. Absent while no
   * computer that runs work is listed, and for an unstarted task whose
   * computer is not chosen yet.
   */
  private taskComputer(record: TaskRecord): string | undefined {
    if (!this.core.options.machines || this.core.options.machines.computers().length === 0)
      return undefined;
    const place = this.core.placement.taskPlace(record);
    if (place) return place.name;
    return record.status === "open" ? undefined : HERE.this;
  }

  /**
   * Non-terminal tasks bound to a repo: the project-removal guard.
   * Queued rows count - their dispatch would land on a missing registration.
   */
  activeTasksOnRepo(
    repoId: string,
  ): { key: string; title: string; status: "planned" | "working" }[] {
    // The live set includes interrupted and idle tasks that can still resume.
    return this.core.options.tasks
      .listLive()
      .filter((record) => record.repoId === repoId)
      .map((record) => ({
        key: record.key,
        title: record.title,
        status: record.status === "open" ? ("planned" as const) : ("working" as const),
      }));
  }

  /** A task's delivery posture: the merge mode a settle resolves to, and the settle-facts strip. */
  taskDelivery(taskId: string): RepoDelivery | undefined {
    const record = this.core.options.tasks.get(taskId);
    if (!record) return undefined;
    const repo = record.repoId ? this.core.options.repos.get(record.repoId) : undefined;
    return deliveryForRecord(record, repo?.delivery, repo);
  }

  /**
   * The crew counts, read as one projection like the presentation pass: each
   * active row's posture shares the rows, settings and sign-ins the others
   * read, rather than reading them again per row (INF-2342).
   */
  crewCounts(): CrewCounts {
    const tasks = this.core.options.tasks;
    const active = tasks.listActive();
    return tasks.readProjection(() => {
      const tally = crewTally();
      for (const record of active) tally.see(record, () => this.core.postures.workPosture(record));
      return tally.counts(tasks);
    }, active);
  }

  /** The crew changed: the presentation's pass announces the counts when the home has one. */
  broadcastCrewCounts(): void {
    const pass = this.core.options.crewCountsPass;
    if (pass) pass();
    else this.core.options.broadcastEvent({ type: "crew_counts", ...this.crewCounts() });
  }

  /**
   * Where a crewmate's background work runs now out of this home's own job
   * list, as its Claude client or the computer running it last counted it:
   * a device id, or null on this computer.
   */
  clientWorkDevices(): (string | null)[] {
    return [...this.core.tasks.values()]
      .filter((task) => task.session && (task.clientJobs ?? 0) > 0)
      .map((task) => this.core.options.tasks.get(task.id)?.deviceId ?? null);
  }

  /** When the crewmate's running turn began; null while none runs (the Crewmate tab's clock). */
  turnStartedAt(taskId: string): number | null {
    const task = this.core.tasks.get(taskId);
    return task && task.turn.busy ? task.turnStartedAt : null;
  }
}

/**
 * Whether each account serves, read from the supervisor's options alone
 * (`CrewFacts.serveability`); the idle ladder is given it before the crew's
 * owners exist.
 */
export function serveabilityOf(options: CrewSupervisorOptions): AccountServeability | undefined {
  const here = options.serveability;
  const machines = options.machines;
  if (!here && !machines) return undefined;
  return {
    cutOff: (account) => machines?.cutOffOf(account) ?? here?.cutOff(account),
    modelHeld: (account, model) =>
      machines?.modelHeldOf?.(account, model) ?? here?.modelHeld?.(account, model),
    providerName: (account) => {
      const place = machines?.accountPlace(account);
      return place
        ? `${place.provider} ${place.where}`
        : (here?.providerName(account) ?? "the provider");
    },
    known: (account) => machines?.knows(account) ?? true,
    movesByItself: (taskId, account) => here?.movesByItself?.(taskId, account) ?? false,
  };
}

function reviewHandoff(facts: WakeFacts | undefined): boolean {
  return innerKindOf(facts) === "review-handoff";
}
