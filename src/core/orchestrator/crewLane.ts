import { englishOf, said } from "@shared/i18n/said";
import type { InboxRow } from "../storage/inboxStore";
import type { CrewCore } from "./crewCore";
import { carriesWorkOn, mayCarryWorkOn } from "./crewFacts";
import { CONTEXT_CONTINUE_TEXT, type CrewRenewals } from "./crewRenewals";
import type { TaskRuntime } from "./crewRuntime";
import { isPriorityNotice } from "./priorityNotice";
import { BACKLOG_STEER_LINE } from "./promptContext";
import { laneTurnText } from "./wakes";

/** Lane rows that are the crewmate's own work, sent by nobody: they draw no spark (INF-759). */
const OWN_LANE_KINDS: ReadonlySet<string> = new Set([
  "job-exit",
  "conversation-restart",
  "turn-resumed",
  "repair-returned",
]);

/**
 * The feed line for guidance that waited for a turn to end and goes out as
 * the next one (WI-5), and the fold that keeps one such line per task in
 * the feed (`feedOnce`, `recentFeed`; INF-1137).
 */
const QUEUED_GUIDANCE_SAID = said("recordNoteCrewQueuedGuidanceDelivered");
export const QUEUED_GUIDANCE_LINE = englishOf(QUEUED_GUIDANCE_SAID);

const QUEUED_GUIDANCE_FOLD = "queued-guidance";

/**
 * What waits on a crewmate's lane, delivered (docs/inbox.md): the due rows as
 * its next turn, what a reopened crewmate carries on with, the note of kept
 * guidance that reached its session, and the spark of a sent row going out.
 * The turn itself runs through `CrewTurns`; shares the crew's state through
 * `CrewCore`.
 */
export class CrewLane {
  constructor(
    private readonly core: CrewCore,
    private readonly renewals: Pick<CrewRenewals, "recoverContext">,
  ) {}

  /** A reopened crewmate takes what waits on its lane, or else a turn that carries on its work. */
  carryOn(task: TaskRuntime): void {
    this.markCarriedOn(task.id);
    if (this.core.facts.deliverableRows(task.id, this.core.now()).length > 0)
      this.deliverPendingToTask(task);
    else if (!task.turn.busy && !task.turn.closing)
      void this.core.turns.runTurn(task, CONTEXT_CONTINUE_TEXT);
  }

  /** `carryOn` after a switch: a held lane takes no new turn, so the first one after the hold carries the work on. */
  carryOnUnlessHeld(task: TaskRuntime): void {
    if (this.core.facts.laneHeld(task.id)) this.markCarriedOn(task.id);
    else this.carryOn(task);
  }

  /**
   * An ordinary turn ends every wait as it begins, so with none standing the
   * work it was cut in may go on in the next one: a notice that turn reads
   * never makes it quiet, which would drop its closing words.
   */
  private markCarriedOn(taskId: string): void {
    const { inbox, tasks } = this.core.options;
    if (tasks.turns.waitStands(taskId)) return;
    for (const row of inbox.allFor(taskId))
      if (mayCarryWorkOn(row) && !carriesWorkOn(row))
        inbox.revise(row.id, { facts: { ...row.facts, carriesOn: true } });
  }

  /**
   * Deliver the task lane's due rows as the crewmate's next turn: the
   * followup-queue fallback (guidance a backend could not take mid-turn),
   * failed steers past their grace, and job results alike. With announce,
   * when the rows carry guidance someone sent, the feed says so rather than
   * letting the guidance arrive as if the crewmate had thought of it - one
   * quiet feed line, never a Firstmate wake (interaction P0, WI-5): the
   * Firstmate queued that guidance itself and has nothing to act on. The
   * line is a row on the task that the feed shows once per task, the
   * newest (`QUEUED_GUIDANCE_FOLD`, INF-1137). Rows are marked in-flight
   * here and acknowledged at the turn's end (runTurn -> turnComplete).
   */
  deliverPendingToTask(task: TaskRuntime, options: { announce?: boolean } = {}): void {
    // A runtime let go as its turn ended takes no more turns.
    if (this.core.tasks.get(task.id) !== task) return;
    if (task.turn.closing || !task.session || task.turn.busy) return;
    if (this.core.facts.laneHeld(task.id)) return;
    // In the backlog or stopped, only rows a send let through go (`CrewFacts.admit`), none after.
    const admitted = this.core.facts.admitted(task.id);
    // A started task in the backlog (INF-2062) takes a turn only for words sent to it, told so.
    const backlog = this.core.facts.inBacklog(task.id);
    const through = backlog || task.turn.stage === "stopped" ? (admitted ?? -1) : undefined;
    const rows = this.core.facts.deliverableRows(task.id, this.core.now(), through);
    if (rows.length === 0) return;
    const pictures = this.core.facts.rowPictures(task.id, rows);
    if (pictures.blocked) return;
    const announce =
      options.announce === true &&
      rows.some((row) => !OWN_LANE_KINDS.has(row.facts?.kind ?? "") && !isPriorityNotice(row));
    // Every turn sent into a conversation over the model's context limit
    // fails the same way: what woke the task opens a new conversation and
    // goes there as its first turn.
    if (task.contextSpent) {
      if (announce) this.noteQueuedGuidance(task.id, true, []);
      void this.renewals.recoverContext(task);
      return;
    }
    const ids = this.deliverRows(task.id, rows);
    const served = this.core.sessions.withStandingNow(task.id, rows);
    const text = laneTurnText(served);
    const lead = backlog ? BACKLOG_STEER_LINE : undefined;
    void this.core.turns.runTurn(task, lead ? `${lead}\n\n${text}` : text, ids, pictures.images, {
      announce,
      rows: served,
      ...(lead ? { lead } : {}),
    });
  }

  /**
   * Kept guidance among lane rows whose words just reached the session:
   * a turn's prompt as it is sent (`runTurn`) or a steer the session took.
   * Every path that hands kept guidance to a session comes through one of
   * those. The record names each row once, so its Activity line stops
   * reading as waiting (`condenseActivity`), and the quiet watch lets it go;
   * rows that went back to the lane before that stay waiting.
   * `announce` says the guidance waited for a turn to end, in the feed too.
   */
  noteKeptGuidance(taskId: string, ids: readonly number[], announce = false): void {
    const delivered = this.core.options.tasks.turns.queuedSteersAmong(taskId, ids);
    const task = this.core.tasks.get(taskId);
    if (task && delivered.length > 0)
      task.queuedSteers = task.queuedSteers.filter((steer) => !delivered.includes(steer.inboxId));
    this.noteQueuedGuidance(taskId, announce, delivered);
  }

  private noteQueuedGuidance(
    taskId: string,
    announce: boolean,
    delivered: readonly number[],
  ): void {
    if (!announce && delivered.length === 0) return;
    this.core.options.tasks.note(taskId, QUEUED_GUIDANCE_SAID, {
      news: false,
      ...(announce ? { feed: true } : {}),
      data: {
        ...(announce ? { feedLine: true, feedOnce: QUEUED_GUIDANCE_FOLD } : {}),
        ...(delivered.length > 0 ? { delivered: [...delivered] } : {}),
      },
    });
  }

  /**
   * Lane rows go out: marked in flight, and when one is a sent row going
   * out for the first time the crewmate's center spark flies now, as it
   * reaches it (INF-759). The crewmate's own rows - a job's result, a
   * renewed conversation's reason - were sent by nobody and draw nothing;
   * a row delivered again already drew its spark. A row other than a
   * put-off card's own choice or reply, one that leaves the task as it was or
   * one carrying on an earlier turn ends a put-off's hold (`PutOffs.noteRowsOut`).
   */
  deliverRows(taskId: string, rows: readonly InboxRow[]): number[] {
    const ids = rows.map((row) => row.id);
    this.core.cards.putOffs.noteRowsOut(taskId, rows);
    const sent = rows.some(
      (row) => row.lastAttemptAt === null && !OWN_LANE_KINDS.has(row.facts?.kind ?? ""),
    );
    this.core.options.inbox.markDelivered(ids);
    if (sent) this.core.steer.announceReach(taskId);
    return ids;
  }
}
