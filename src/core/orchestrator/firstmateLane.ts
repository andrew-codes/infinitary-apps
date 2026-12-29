import { frameServedInput, type ServedSegmentInput } from "@shared/servedFrame";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import { classifyInboxBatch } from "../knowledge/origin";
import type { SelfSourceFacts } from "../selfSource/resolve";
import type { ModelSession } from "../session/session";
import { FIRSTMATE_RECIPIENT, type InboxRow, WAKE_COALESCE_MS } from "../storage/inboxStore";
import type { AnswerDeliveryCheck } from "./answerDeliveryCheck";
import type { ServedInput } from "./decisionCapture";
import type { FirstmateAgentOptions } from "./firstmateAgentOptions";
import type { FirstmateContext } from "./firstmateContext";
import type { FirstmatePictures } from "./firstmatePictures";
import type { FirstmateSeat } from "./firstmateSeat";
import type { FirstmateTurn } from "./firstmateTurn";
import {
  laneDue,
  mayWait,
  REPORT_HOLD,
  type ReportHold,
  type RowStanding,
  turnRows,
} from "./routineWakes";
import {
  FIRSTMATE_CAPTAIN_THINKING_LEVEL,
  FIRSTMATE_OPERATIONAL_THINKING_LEVEL,
  type FirstmateThinkingLevel,
} from "./seat";
import type { TakeBacks } from "./takeBack";
import { turnOriginOf } from "./turnOrigins";
import { type HeldRead, heldReadOf, tellsLastStop } from "./turnSources";
import { aboutCardIdFromRef, drainWakes, leadingFirst } from "./wakes";

/**
 * One served turn in the frame (R2): the context block, then each inbox
 * row as a wake - or, for a parked captain turn, as the captain's words -
 * then the live captain words when there are any. Each segment carries its
 * row's stamped origin and remembers the row it came from. A row with no
 * origin is served as a wake of origin `agent`, the least trusted. Here,
 * and only here on this lane, a row's envelope becomes prose: the one
 * drain (`drainWakes`), which a crewmate's lane serves through too.
 */
export function servedTurn(
  context: string,
  rows: InboxRow[],
  user?: ServedSegmentInput,
): ServedInput {
  const segments: ServedSegmentInput[] = [{ kind: "context", body: context }];
  const sources: ServedInput["rows"] = [undefined];
  for (const wake of drainWakes(leadingFirst(rows))) {
    const origin = wake.origin ?? "agent";
    const body = wake.body;
    segments.push(
      origin === "captain" ? { kind: "user", body, origin } : { kind: "wake", body, origin },
    );
    sources.push({ id: wake.id, ref: wake.ref });
  }
  if (user) {
    segments.push(user);
    sources.push(undefined);
  }
  return { framed: frameServedInput(segments), rows: sources };
}

/** What the lane borrows from the agent, which runs every turn it serves. */
export type FirstmateLaneHost = {
  options: FirstmateAgentOptions;
  now(): number;
  disposed(): boolean;
  running(): boolean;
  turn: FirstmateTurn;
  seat: FirstmateSeat;
  context: FirstmateContext;
  delivery: AnswerDeliveryCheck;
  takeBacks: TakeBacks;
  pictures: FirstmatePictures;
  announceLimitCut(): void;
  /** The captain stopped the conversation opening for these rows: its messages wait for Try again. */
  openingStopped(rows: readonly number[]): void;
  runTurn(
    session: ModelSession,
    input: ServedInput,
    thinkingLevel: FirstmateThinkingLevel,
    images?: Array<{ mimeType: string; data: string }>,
    inboxRows?: { id: number; attempts: number }[],
  ): Promise<void>;
  /** The coalescing re-poke drains through the agent's own `drainInbox`, as every other drain does. */
  drain(): Promise<void>;
  /**
   * The app's own source facts (`./sourceFactsRead`): for a drain holding
   * the captain's rows, the newest read's while its stamp holds, as a
   * live captain message takes; otherwise a walk under the current stamp.
   */
  sourceFacts(forCaptain: boolean): Promise<SelfSourceFacts | undefined>;
};

/**
 * The first mate's inbox lane (docs/inbox.md): when its queued wakes drain,
 * which of them one turn takes, and how that batch is framed for the model.
 * It never runs a turn: the agent does, and lends it what it needs
 * (`FirstmateLaneHost`).
 */
export class FirstmateLane {
  private directionsBlocked = false;
  /**
   * The re-poke timer (WI-13): armed while every pending wake still waits,
   * for `WAKE_COALESCE_MS` or as a routine report, so a lone wake drains
   * without waiting for the next tick. Unref'd so it never keeps the process
   * alive; the clock, not this timer, decides drainability, so a replay
   * coalesces from its own clock alone.
   */
  private coalesceTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly coalesceMs: number;
  private readonly reportHold: ReportHold | null;
  /** When this process last ended a turn; undefined before its first, so nothing waits then. */
  private lastTurnEnd: number | undefined;
  /** Rows older than this process waited through a restart and go at once. */
  private readonly startedAt: number;
  /**
   * The source each served row is once read, by inbox row, with the origin
   * a task filed from it keeps (INF-2326).
   */
  servedSources = new Map<number, HeldRead>();

  constructor(private readonly host: FirstmateLaneHost) {
    this.coalesceMs = host.options.coalesceMs ?? WAKE_COALESCE_MS;
    this.reportHold = host.options.reportHold === undefined ? REPORT_HOLD : host.options.reportHold;
    this.startedAt = host.now();
  }

  /** A turn of any kind ended: routine reports wait from here (`./routineWakes`). */
  turnEnded(): void {
    this.lastTurnEnd = this.host.now();
  }

  /**
   * How a pending row stands. A captain's words never wait out the window,
   * nor does the one retry for a message nothing took effect after, an
   * answer a message of his waits on, how his setup click or the add his
   * click began came out, an Update panel or Look for space to free press,
   * or a Start held for this turn. A queued task's directions can still batch.
   */
  private standing(row: InboxRow): RowStanding {
    if (
      row.origin === "captain" ||
      row.facts?.kind === "answer-missing" ||
      this.host.delivery.waitingOn(row).length > 0 ||
      row.facts?.kind === "project-setup" ||
      row.facts?.kind === "device-add" ||
      row.facts?.kind === "terminal-step" ||
      row.facts?.kind === "panel-update-asked" ||
      row.facts?.kind === "move-space-asked" ||
      (row.facts?.kind === "captain-start" && row.facts.move === "start") ||
      (row.facts?.kind === "firstmate-task-handed" && row.facts.by === "captain")
    )
      return "now";
    // A row a turn already took and gave back has had its wait.
    const taken = row.attempts > 0 || row.failures > 0 || row.cuts > 0;
    return !taken && row.createdAt >= this.startedAt && mayWait(row.facts) ? "waits" : "at-once";
  }

  /**
   * The due rows one turn takes; a captain's live message carries the same
   * ones. Why the last turn stopped is the newest row and goes first, so the
   * turn's limit never leaves it for a later turn, when "your last turn" is
   * another one.
   */
  rowsForTurn(): InboxRow[] {
    // SQLite reads a negative limit as none: a row behind any number of waiting ones is found.
    const rows = this.host.options.inbox.pending(FIRSTMATE_RECIPIENT, this.host.now(), {
      limit: -1,
    });
    const first = [...rows.filter(tellsLastStop), ...rows.filter((row) => !tellsLastStop(row))];
    return turnRows(first, (row) => this.standing(row) === "waits", this.reportHold?.count);
  }

  /**
   * Deliver queued [fm-op] messages when the session is idle. Streaming
   * turns are never interrupted; agent-end triggers the next drain, and the
   * supervisor's shared tick pokes so retries happen even in a quiet app.
   * Rows are marked in-flight at hand-off and acknowledged only when the
   * consuming turn ends without error (runTurn), so a failed turn or a quit
   * re-presents the batch instead of losing it.
   *
   * The wake diet (WI-13): the first pending wake waits `WAKE_COALESCE_MS`
   * for its siblings, then everything pending drains as ONE turn - so a burst
   * of crew reports or escalations is one interruption, not one each. While
   * the first mate is busy, a routine report starts no turn of its own and
   * rides the next one (`./routineWakes`). Both are read from the rows'
   * `createdAt` and the clock, so a stranded row from a past session (long
   * aged) drains at once and a replay's frozen clock coalesces identically.
   */
  async drainInbox(): Promise<void> {
    if (this.host.disposed() || this.host.running()) return;
    const now = this.host.now();
    const rows = this.host.options.inbox.pending(FIRSTMATE_RECIPIENT, now, { limit: -1 });
    if (rows.length === 0) return;
    // Stuck at its provider, the lane waits for the captain (docs/inbox.md,
    // "Stuck at its provider"): their words that came since answer it, and
    // any other wake joins the rows it keeps rather than asking again.
    const stuck = this.host.options.inbox.stuck(FIRSTMATE_RECIPIENT);
    if (stuck && stuck.crashes === undefined) {
      if (!rows.some((row) => row.origin === "captain")) {
        this.host.options.inbox.holdStuck(FIRSTMATE_RECIPIENT);
        return;
      }
      this.host.options.inbox.unstick(FIRSTMATE_RECIPIENT);
    }
    const due = laneDue(
      rows.map((row) => ({ row, standing: this.standing(row) })),
      {
        now,
        windowMs: this.coalesceMs,
        hold: this.reportHold,
        lastTurnEnd: this.lastTurnEnd,
      },
    );
    if (due === undefined) return;
    if (due > now) {
      this.scheduleDrain(due - now);
      return;
    }
    this.clearCoalesceTimer();
    // Without a source reader the drain goes on in the same tick, as turn order relies on.
    const sourceFacts = this.host.options.selfSourceFactsAsync
      ? await this.host.sourceFacts(rows.some((row) => row.origin === "captain"))
      : undefined;
    if (this.host.disposed() || this.host.running()) return;
    // A quit that lands while the drain waits ends it before it reads the
    // lane again: the rows stay undelivered for the next boot.
    const stops = this.host.seat.openingStops;
    const stopped = () => {
      if (this.host.disposed() || this.host.seat.openingStops === stops) return;
      this.host.openingStopped(rows.map((row) => row.id));
    };
    let session = await this.host.seat.ensureSession();
    // After the attach and before another, as a captain's message reads them (`converse`).
    if (session && this.host.options.mainThreadTurn) {
      await this.host.context.ahead.read(() => this.host.disposed() || this.host.running());
      if (this.host.disposed() || this.host.running()) return;
      session = await this.host.seat.ensureSession();
    }
    if (!session) stopped();
    if (this.host.disposed() || !session || session.isStreaming() || this.host.running()) return;
    // Paused (no account can serve): rows stay queued for a later drain.
    const admitted = await this.host.seat.admitTurn(session);
    if (!admitted) stopped();
    if (this.host.disposed() || !admitted || admitted.isStreaming() || this.host.running()) return;
    this.host.seat.serveInstructionsAt(admitted);
    this.host.announceLimitCut();
    // Admission, the instructions served or a cut turn may have queued a
    // wake of their own: the batch is read after it.
    const served = this.host.pictures.serve(this.rowsForTurn(), admitted);
    const pending = served.rows;
    // Why the last turn stopped opens the very next one, those served alone included.
    const told = pending.filter(tellsLastStop);
    // A card click has its own turn: no operational report can borrow its
    // authority. Ordinary parked captain words retain their prior co-batching.
    const choice = pending.find(
      (row) => row.origin === "captain" && row.facts?.kind === "card-choice",
    );
    // The answer-delivery retry is served alone: a typed wake of its own,
    // never batched with anything and never carried on a captain's turn.
    const retry = choice ? undefined : pending.find((row) => row.facts?.kind === "answer-missing");
    // So is an answer a captain's message waits on: the turn that reads it
    // reads that message alone, so nothing else in it counts toward it
    // (docs/task-capture.md "Waiting for an answer"). Parked captain words
    // go first, with such answers left out, as a live captain turn does.
    const words = pending.some((row) => row.origin === "captain");
    const answer =
      choice || retry || words
        ? undefined
        : pending.find((row) => this.host.delivery.waitingOn(row).length > 0);
    const alone = choice ?? retry ?? answer;
    const batch = alone
      ? [...told, alone]
      : pending.filter((row) => this.host.delivery.waitingOn(row).length === 0);
    if (batch.length === 0) return;
    // A choice's turn carries only that choice's own pictures (`choice-attachments.md`).
    const batchImages = choice ? this.host.pictures.serve([choice]).images : served.images;
    // WI-13: a parked captain turn keeps its judgment budget; operational
    // wakes run at the low default. Only the budget reads the batch as one:
    // each action's authority is its own source's (`./turnSources`).
    const thinkingLevel =
      classifyInboxBatch(batch.filter((row) => !tellsLastStop(row))).origin === "captain-turn" ||
      retry
        ? (this.host.options.captainThinking ?? FIRSTMATE_CAPTAIN_THINKING_LEVEL)
        : FIRSTMATE_OPERATIONAL_THINKING_LEVEL;
    admitted.setThinkingLevel(thinkingLevel);
    const aboutCardId = batch
      .map((row) =>
        row.facts?.kind === "answer-missing"
          ? row.facts.aboutCard?.id
          : aboutCardIdFromRef(row.ref),
      )
      .find(Boolean);
    // The line under that card the batch's message was typed as, from its
    // saved message (INF-6115 piece 3).
    const typedUnder = batch
      .map((row) =>
        row.facts?.kind === "answer-missing" || row.facts?.kind === "captain-turn"
          ? row.facts.askId
            ? this.host.options.tasks.capture.getAsk(row.facts.askId)?.typedUnder
            : undefined
          : undefined,
      )
      .find((typed) => typed !== undefined && typed.cardId === aboutCardId);
    const unavailable = this.host.options.knowledge?.availability();
    if (unavailable?.state === "unavailable") {
      if (!this.directionsBlocked) {
        this.host.options.broadcastEvent({
          type: "firstmate_note",
          text: "Your first mate has paused new work because standing directions could not be read. Your saved work is unchanged.",
        });
        this.directionsBlocked = true;
      }
      return;
    }
    this.directionsBlocked = false;
    const captainPlace = [...batch]
      .reverse()
      .map((row) =>
        row.facts?.kind === "captain-turn"
          ? row.facts.place
          : row.facts?.kind === "card-choice" && row.facts.to === "firstmate"
            ? row.facts.place
            : undefined,
      )
      .find((place): place is CaptainInputPlace => place !== undefined);
    const input = servedTurn(
      this.host.context.forTurn(
        undefined,
        undefined,
        typedUnder ?? (aboutCardId ? { cardId: aboutCardId } : undefined),
        undefined,
        sourceFacts,
        captainPlace,
      ),
      batch,
    );
    this.host.options.inbox.markDelivered(batch.map((row) => row.id));
    this.serveSources(batch);
    this.host.delivery.adopt(batch);
    this.host.takeBacks.serving(batch);
    this.host.turn.aboutCardId = aboutCardId;
    void this.host.runTurn(
      admitted,
      input,
      thinkingLevel,
      batchImages,
      batch.map((row) => ({ id: row.id, attempts: row.attempts })),
    );
  }

  /**
   * The rows a turn serves, each as the source it is once read: a captain
   * turn serves the rows it carries through here too, so a wake riding the
   * captain's words is held as itself, never as the captain's.
   */
  serveSources(rows: readonly InboxRow[]): void {
    this.servedSources = new Map(
      rows.flatMap((row) => {
        const origin = turnOriginOf(
          row,
          (id) => this.host.options.tasks.get(id)?.key || undefined,
          (id) =>
            this.host.options.tasks.get(id)
              ? this.host.options.tasks.capture.automationLead(id)
              : undefined,
        );
        const held = heldReadOf(row, origin);
        return held ? [[row.id, held] as const] : [];
      }),
    );
  }

  /**
   * Arm the re-poke (WI-13) for when the lane is next due. One timer, always
   * moved to the newest reading: a wake that goes at once must not wait
   * behind the time a routine report set. Unref'd so a quiet app can still exit.
   */
  private scheduleDrain(ms: number): void {
    this.clearCoalesceTimer();
    this.coalesceTimer = setTimeout(() => {
      this.coalesceTimer = undefined;
      void this.host.drain();
    }, ms);
    this.coalesceTimer.unref?.();
  }

  /**
   * A turn of the captain's words starts, carrying what the lane holds: its
   * own drain is moot, and the words answer a lane stuck at its provider, so
   * what it kept rides this one try with them.
   */
  takeCaptainTurn(): void {
    this.clearCoalesceTimer();
    this.host.options.inbox.unstick(FIRSTMATE_RECIPIENT);
  }

  clearCoalesceTimer(): void {
    if (!this.coalesceTimer) return;
    clearTimeout(this.coalesceTimer);
    this.coalesceTimer = undefined;
  }
}
