import { randomUUID } from "node:crypto";
import { fileSizeWords } from "@shared/attachments";
import type { CutOff } from "@shared/authFailure";
import type { TurnImage } from "@shared/cards";
import { reportSummary } from "@shared/feed";
import { englishOf, said, saidLine } from "@shared/i18n/said";
import {
  isConnectionFailure,
  isProviderRefusal,
  isSpentAllowance,
  refusalWords,
  type TypedFailure,
  turnRefusalWords,
} from "@shared/plainProblem";
import type { HandoverFile } from "@shared/work";
import { seatTool } from "../axi/appToolWords";
import { computerBehind } from "../connection/contractChanges";
import { OrderTooLongError } from "../connection/orderFrame";
import { capWithOverflow } from "../overflow";
import { crewmateHandoverDir } from "../paths";
import { NotOpenThere, UseOnRefusal } from "../placed/crewMachines";
import { localYesRefusalOf } from "../policy/localYes";
import { ClientStartShortage, LOCAL_MACHINE_ID, StoppedBeforeStartError } from "../session/session";
import type { InboxRow } from "../storage/inboxStore";
import { verifyHandoverFiles } from "../tasks/handoverFiles";
import { TaskService } from "../tasks/taskService";
import type { ReportDeclaration } from "../tasks/taskTurns";
import { installSaid } from "../workspace/installText";
import { syncTaskClone } from "../workspace/taskClone";
import type { DependencyInstall } from "../workspace/workspaceService";
import { AccountRefusals } from "./accountRefusals";
import { takeAppReport } from "./appTakenReports";
import { computerOfTask, openTasksOn, tellConnectionBack } from "./crewConnection";
import type { CrewCore } from "./crewCore";
import { servesDirections } from "./crewDirections";
import { leavesTaskAsItWas } from "./crewFacts";
import { handedFold } from "./crewFolds";
import { CrewLane } from "./crewLane";
import { CrewRenewals } from "./crewRenewals";
import { isQuietTurn, SUPERVISOR_STEER, type TaskRuntime } from "./crewRuntime";
import { handServedFacts } from "./crewServedFacts";
import { CrewServing } from "./crewServing";
import { isSignInFailure } from "./crewTurnSignIn";
import { updatePauseLine } from "./crewUpdates";
import { HeldWords } from "./heldWords";
import { type BriefPart, briefText } from "./intentBrief";
import { checkBackAskOnce } from "./jobWakes";
import { outageFailedWake, type SameComputer } from "./outageWakes";
import { commitLiveTurn } from "./personalCommit";
import { dropOlderNotices, isPriorityNotice } from "./priorityNotice";
import {
  composePrompt,
  computersNoteFor,
  directionsFor,
  foldersNoteFor,
  timeBudgetNoteFor,
  timeZoneNoteFor,
} from "./promptContext";
import { closingWords } from "./readerData";
import { refusalsToStop } from "./refusalsToStop";
import { implausibleReport } from "./reportPlausibility";
import type { ReportSortResult } from "./reportSort";
import { filedFacts, ReportSorting } from "./reportSorting";
import { refusedUnread, type ToldPrompt, tellAgain } from "./unreadPrompt";
import { approvalLeftOut, boundLeftOut, endTurnLeftOut, releaseLeftOut } from "./useOnHold";
import {
  batchWakeKind,
  keptReportNote,
  laneTurnText,
  PROVIDER_FAILED_RETRY_LINE,
  type TypedWake,
} from "./wakes";

/**
 * The task timeline's line for a turn whose end never arrived, ended once
 * the live session that ran it said it no longer works (INF-2332).
 */
const UNHEARD_END_SAID = said("recordNoteCrewTurnEndUnheard");
export const UNHEARD_END_NOTE = englishOf(UNHEARD_END_SAID);

export { QUEUED_GUIDANCE_LINE } from "./crewLane";
export { BACKLOG_STEER_LINE } from "./promptContext";

/**
 * A report's handed files in the words the first mate reads (INF-992):
 * kept names and sizes, never content, and the task its steer names.
 */
function handedFilesLine(
  task: { id: string; key: string },
  files: readonly HandoverFile[],
): string {
  const named = files.map((file) => `${file.file} (${fileSizeWords(file.size)})`).join(", ");
  return `Files handed on, kept for ${seatTool("steer_crewmate")} files_from ${task.key || task.id}: ${named}.`;
}

/**
 * A crewmate's turn from its first prompt to its end (docs/report-sort.md,
 * docs/inbox.md): running and confirming it, reading its report, sorting
 * whose turn it is next and committing a live turn (`commitLiveTurn`). What
 * waits on its lane is delivered by `CrewLane`, a relay's wake is
 * `ReportSorting`'s, a conversation renewed when it is stuck or full is
 * `CrewRenewals`', and the model, account and usage it was served on
 * `CrewServing`'s. Shares the crew's state through `CrewCore`.
 */
export class CrewTurns {
  /** Who waits for a task's running turn to end here, by task (`untilTurnOver`). */
  private readonly turnWaiters = new Map<string, Set<() => void>>();
  /** One wake per account for the same provider refusal. */
  private readonly accountRefusals = new AccountRefusals();
  /** Lane rows a conversation already holds from a turn its provider failed. */
  readonly held = new HeldWords();

  private readonly sorting: ReportSorting;
  private readonly renewals: CrewRenewals;
  private readonly serving: CrewServing;
  private readonly lane: CrewLane;

  constructor(private readonly core: CrewCore) {
    this.sorting = new ReportSorting(core);
    this.renewals = new CrewRenewals(core);
    this.serving = new CrewServing(core);
    this.lane = new CrewLane(core, this.renewals);
  }

  /**
   * A commissioned worktree can build before the crewmate's first turn
   * (interaction P0, WI-7): dependencies install from the shared pnpm store,
   * recorded on the task's timeline. It runs behind commission's return so
   * spawn_crewmate still answers at once; a steer that arrives meanwhile is
   * recorded on the lane like any mid-start steer. A failed install is a
   * timeline fact, never a failed task - the crewmate can still run it.
   */
  async prepareFirstTurn(
    task: TaskRuntime,
    brief: readonly BriefPart[],
    inboxIds: number[],
    images?: TurnImage[],
  ): Promise<void> {
    task.turn.prepare(inboxIds);
    const cwd = task.workspace?.cwd;
    const machine = this.core.facts.machineOf(task.id);
    const installing =
      machine !== LOCAL_MACHINE_ID
        ? this.core.options.machines?.install(machine, task.id)
        : cwd
          ? this.core.options.workspace.installDependencies(cwd)
          : undefined;
    if (installing) {
      const install = await installing.catch(
        (caught): DependencyInstall => ({
          outcome: "failed",
          ms: 0,
          error: caught instanceof Error ? caught.message : String(caught),
        }),
      );
      if (install.outcome !== "skipped" && this.core.options.tasks.get(task.id)) {
        // A failed install is news: the crewmate's first turn runs without it.
        this.core.options.tasks.note(task.id, installSaid(install), {
          news: install.outcome === "failed",
          data: {
            install: install.outcome,
            ms: install.ms,
            ...(install.outcome === "failed" ? { error: install.error } : {}),
          },
        });
      }
    }
    // Settled while installing: the close already retired the runtime and
    // the brief row. Cancelled while installing: no turn is running to end,
    // so the cancel finishes here.
    if (this.core.tasks.get(task.id) !== task) return;
    if (task.turn.closing) {
      this.core.sessions.finish(task, "cancelled");
      return;
    }
    this.core.options.tasks.recordBrief(task.id, brief, inboxIds[0]);
    if (task.turn.takeStop()) {
      this.core.options.inbox.reparkUndelivered(task.turn.takeRows());
      task.turn.rest("stopped");
      this.core.options.tasks.turns.setActivity(task.id, "idle");
      this.turnEnded(task.id);
      this.core.facts.broadcastCrewCounts();
      this.turnOver(task.id);
      this.afterTurn(task);
      return;
    }
    await this.runTurn(task, briefText(brief), inboxIds, images);
  }

  /**
   * The note a turn opens with when the last turn called report and then
   * stopped before it ended clean (INF-3165, docs/inbox.md "A report a
   * failed turn kept"): once per kept report in this runtime, so a restart
   * names it again, as does the turn after a prompt that named it and was
   * never read (`tellAgain`).
   */
  private keptReportToTell(task: TaskRuntime): string | undefined {
    const kept = this.core.options.tasks.turns.keptReport(task.id);
    if (!kept || task.keptReportTold === kept.eventId) return undefined;
    task.keptReportTold = kept.eventId;
    return keptReportNote(kept.summary);
  }

  /**
   * One crewmate turn: prompt to completion, then idle (multi-turn).
   */
  async runTurn(
    task: TaskRuntime,
    text: string,
    inboxIds: number[] = [],
    images?: TurnImage[],
    options: { announce?: boolean; rows?: readonly InboxRow[]; lead?: string } = {},
  ): Promise<void> {
    // Use on (docs/subscriptions-tab.md) now leaves the project out of this account, or the crew's
    // approval mode its backend (`approvalLeftOut`): no turn; its rows go back unspent and the
    // lane's reopen binds an allowed account or model, or waits (`openResumed`).
    if (boundLeftOut(this.core, task.id, task.accountId) || approvalLeftOut(this.core, task)) {
      this.core.options.inbox.reparkUndelivered(inboxIds);
      return releaseLeftOut(this.core, task);
    }
    // A new conversation hears why first, on this turn, even when the row
    // was queued after the message it rides.
    const leading = this.core.sessions.claimConversationRestart(task.id, inboxIds);
    let laneIds = inboxIds;
    let ids = [...leading.map((row) => row.id), ...laneIds];
    this.beginTurn(task, ids);
    // A report the last turn made before it stopped short is named here,
    // after a renewed conversation's reason, so the crewmate checks and
    // reports again instead of redoing the work.
    const kept = this.keptReportToTell(task);
    const told: ToldPrompt = { kept: kept !== undefined };
    // A fold since the last input is told ahead of the words that came after it.
    const fold = this.core.sessions.foldToTell(task);
    // A retry leaves out the words its conversation already holds from the
    // turn its provider failed, and says so (`HeldWords`).
    const held = options.rows ? this.held.of(task.id, task.session?.sessionId) : new Set<number>();
    const laneOf = (rows: readonly InboxRow[]) => {
      const fresh = rows.filter((row) => !held.has(row.id));
      const parts = [
        options.lead,
        fresh.length < rows.length ? PROVIDER_FAILED_RETRY_LINE : undefined,
        fresh.length > 0 ? laneTurnText(fresh) : undefined,
      ];
      return {
        text: parts.filter((part) => part !== undefined).join("\n\n"),
        images: this.core.facts.rowPictures(task.id, fresh).images,
      };
    };
    let laneText = text;
    let laneImages = images;
    if (options.rows?.some((row) => held.has(row.id)))
      ({ text: laneText, images: laneImages } = laneOf(options.rows));
    const foldsHeard = this.core.facts.foldsHeard(task.id);
    // Every Persistent turn says the time now, so it is never a held fact.
    const timeBudget = timeBudgetNoteFor(this.core, task.id, task);
    const compose = (
      directions?: string,
      computers?: string,
      timeZone?: string,
      folders?: string,
      assignment?: string,
    ) =>
      composePrompt(this.core, task.id, {
        label: task.key || task.id,
        ...(leading.length > 0 ? { leading: laneTurnText(leading) } : {}),
        ...(kept !== undefined ? { kept } : {}),
        ...(fold !== undefined ? { fold } : {}),
        lane: laneText,
        laneIds,
        ids,
        directions,
        computers,
        timeZone,
        folders,
        timeBudget,
        assignment,
        holdsPending: (snapshot) =>
          !servesDirections(task.heldPending, task.session?.sessionId, snapshot, foldsHeard),
      });
    try {
      // The one place a crewmate is told its directions: the
      // brief holds none, so a first turn carries them once, and a brief
      // served again to a new conversation carries no stale copy. A later
      // turn carries them only when its conversation does not hold the
      // current set (`crewDirections.ts`).
      const directions = directionsFor(this.core, task.id, task);
      // The captain's computers and time zone and the task's folders ride a turn
      // the same way (`computersNoteFor`, `timeZoneNoteFor`, `foldersNoteFor`).
      const computers = computersNoteFor(this.core, task.id, task);
      const timeZone = timeZoneNoteFor(this.core, task.id, task);
      const folders = foldersNoteFor(this.core, task.id, task);
      // What this very conversation read of its assignment, while it still holds it.
      const heldReview =
        foldsHeard &&
        task.heldReview?.read === true &&
        task.heldReview.conversation === task.session?.sessionId
          ? task.heldReview.review
          : undefined;
      // A turn that leaves the task as it was moves no reviewer to its builder's newest
      // commit, finished or not; only a new conversation, which read no assignment, takes one.
      const keepsAssignment =
        isQuietTurn(task) &&
        !ids.some((id) => this.core.options.inbox.get(id)?.facts?.kind === "conversation-restart");
      const current = keepsAssignment
        ? undefined
        : await this.core.refreshReview(task, ids, heldReview);
      const assignment =
        current?.text &&
        servesDirections(task.heldAssignment, task.session?.sessionId, current.text, foldsHeard)
          ? current.text
          : undefined;
      // A limit saved while the review refreshed counts too: nothing is handed over yet.
      if (boundLeftOut(this.core, task.id, task.accountId)) throw new UseOnRefusal(task.id);
      task.servedAssignment = assignment;
      let { served, lane, pending } = compose(directions, computers, timeZone, folders, assignment);
      // The rows it delivers name the turn, so a conversation on another
      // computer starts it once however often it is asked.
      let order = laneOrder(ids);
      // A computer that runs work takes one frame of its link per order, this turn's context
      // included: the lane's last rows that would pass it leave the prompt, unspent, and go in the
      // next one. The first row always goes; a prompt still too long is refused there.
      const rows = options.rows ? [...options.rows] : [];
      while (
        rows.length > 1 &&
        (task.session?.promptOverflow?.(served, laneImages, order) ?? 0) > 0
      ) {
        const left = rows.pop() as InboxRow;
        this.core.options.inbox.reparkUndelivered([left.id]);
        task.turn.leave([left.id]);
        laneIds = laneIds.filter((id) => id !== left.id);
        ids = ids.filter((id) => id !== left.id);
        ({ text: laneText, images: laneImages } = laneOf(rows));
        ({ served, lane, pending } = compose(directions, computers, timeZone, folders, assignment));
        order = laneOrder(ids);
      }
      // This computer is being updated: the turn never reaches its model,
      // and its rows go again once the update is over (`saveForUpdate`).
      if (this.core.updates.heldForUpdate(task.id)) {
        if (!task.turn.pause) task.turn.hold({});
        throw new StoppedBeforeStartError();
      }
      // Held once the session reads this input (`heardDirections`).
      const conversation = task.session?.sessionId;
      if (conversation)
        handServedFacts(
          task,
          conversation,
          served,
          { directions, computers, timeZone, folders, assignment, pending },
          current?.read
            ? { read: current.read, serves: Boolean(assignment || !current.text) }
            : undefined,
        );
      if (fold && task.fold) told.fold = task.fold = handedFold(task.fold, served);
      told.served = served;
      task.turnedIn = conversation;
      // Kept guidance is noted delivered once the session took it. A session on another computer
      // took it only when its read names this prompt's order (`CrewSteer.readInput`): its answer
      // comes for a turn an update stopped before its model, and can come after the turn ended.
      const taken = () => this.noteKeptGuidance(task.id, ids, options.announce === true);
      const readsLater = task.session?.answersPrompts === true;
      if (!readsLater) taken();
      this.core.steer.handPrompt(
        task,
        ids,
        served,
        served.length - lane,
        order,
        readsLater ? taken : undefined,
      );
      let promptUnread = false;
      if (task.session?.promptOrJoin)
        promptUnread = (await task.session.promptOrJoin(served, laneImages, order)) === "unread";
      else if (laneImages?.length) await task.session?.prompt(served, laneImages, order);
      else if (order) await task.session?.prompt(served, undefined, order);
      else await task.session?.prompt(served);
      this.core.facts.yesWaitEnded(task.id);
      if (this.core.disposed()) return;
      if (promptUnread) tellAgain(this.core, task, told);
      if (task.turn.closing) {
        this.core.sessions.finish(task, "cancelled");
      } else {
        // A session settles the turn an interrupt cut short (Pi and Claude
        // alike); the interrupt the host asked for is what makes it one.
        const interrupted = task.turn.takeStop();
        this.turnComplete(task, { interrupted, promptUnread });
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      if (this.core.disposed()) return;
      if (refusedUnread(caught)) tellAgain(this.core, task, told);
      // Its computer must be updated before it takes this turn: the task
      // waits for that, open, and is never closed failed for it.
      const behind = computerBehind(caught);
      if (behind && !task.turn.pause && !task.turn.closing)
        this.core.updates.waitForUpdateThere(task, behind);
      // Its conversation did not open there again before its model took the
      // turn: its words go back unspent, as for a turn an update stopped first.
      if (caught instanceof NotOpenThere && !task.turn.pause && !task.turn.closing)
        task.turn.hold({ unstarted: true, notOpen: true });
      // Its computer holds for an update no pause of this Mac's follows: its words go back
      // unspent, and go again once that save is let go (docs/helper.md, "Saving its work before
      // an update"), never a failure that closes the task and removes its working copy.
      if (caught instanceof StoppedBeforeStartError && !task.turn.pause && !task.turn.closing)
        this.core.updates.letGoHeld(task);
      // Use on leaves its project out, as read here or there: no model took its words.
      if (caught instanceof UseOnRefusal && !task.turn.pause && !task.turn.closing)
        endTurnLeftOut(this.core, task);
      // Its computer waits for its person's yes, or they said Not now
      // (docs/managed-policy.md, "A yes on this computer"): no model took
      // the words, which wait unspent on the lane for its next sweep. After
      // Not now the task moves to the backlog, where its words wait for the
      // captain's Start, so the person there is not asked again on its own.
      const yes = localYesRefusalOf(caught);
      if (yes && !task.turn.pause && !task.turn.closing) {
        task.turn.hold({ unstarted: true, notOpen: true });
        const wait = this.core.facts.waitForYes(task.id, yes.refusal);
        if (wait.notNow) {
          const moved = this.core.options.tasks.starts.setQueued(task.id, "unqueue-task", {
            actor: "host",
            line: saidLine(said("localYesHeldOn", { computer: yes.refusal.computer })),
          });
          if (moved.ok && moved.changed) {
            this.core.facts.revokeSends(task.id);
            this.core.ladder.withdrawStallCard(task.id);
            this.core.facts.broadcastCrewCounts();
            this.core.intake.graphChanged();
          }
        } else if (wait.fresh) {
          const fact = said("localYesWaitingOn", { computer: yes.refusal.computer });
          this.core.options.tasks.note(task.id, englishOf(fact), {
            news: true,
            data: { said: fact },
          });
        }
      }
      if (!task.turn.pause) this.core.restarts.recordRestartOutcome(task.id, "stopped", message);
      if (task.turn.closing) {
        this.core.sessions.finish(task, "cancelled");
      } else if (task.turn.takeStop()) {
        this.turnComplete(task, { interrupted: true });
      } else if (task.turn.pause) {
        // The update the app stopped it for ended it there: a pause. One
        // its model never took sends its words again.
        if (caught instanceof StoppedBeforeStartError)
          task.turn.hold({ ...task.turn.pause, unstarted: true });
        task.lastTurnError ??= message;
        this.turnComplete(task);
      } else if (caught instanceof OrderTooLongError) {
        // Its computer's link refused the prompt as longer than one frame before it was sent: no
        // model took it. The same words are refused the same way however long a retry waits, so
        // its rows spend an attempt each time, as a refusal does, and are set aside after the
        // last one; the task stays open.
        task.lastTurnError ??= message;
        task.lastTurnTooLong = caught;
        this.turnComplete(task);
      } else if (caught instanceof ClientStartShortage) {
        // The system had no room to start its client for now: no model read
        // its words, so they take the honest retry, no attempt spent and a
        // growing pause, and the task stays open.
        task.lastTurnError ??= message;
        task.lastTurnStartShortage = true;
        this.turnComplete(task);
      } else if (
        task.turn.disconnecting ||
        isSignInFailure(task.session?.controlProfile, message)
      ) {
        // A refused sign-in or a disconnect during attach has the same recovery
        // as one reported mid-turn. Neither closes the task or its working copy.
        task.lastTurnError ??= message;
        this.turnComplete(task);
      } else {
        this.core.sessions.finish(task, "failed", message);
      }
    }
  }

  /** Reset every per-turn buffer before either host- or provider-initiated work. */
  private beginTurn(task: TaskRuntime, inboxIds: number[] = [], continuation = false): void {
    task.turn.begin(inboxIds, continuation);
    task.currentTurnText = "";
    task.turnReport = undefined;
    task.explicitReport = undefined;
    task.explicitSummary = undefined;
    task.explicitDeclared = undefined;
    task.relayWoken = undefined;
    task.lastTurnError = undefined;
    task.lastTurnCutOff = undefined;
    task.lastTurnContextOverflow = undefined;
    task.lastTurnTooLong = undefined;
    task.lastTurnStartShortage = undefined;
    task.lastTurnRefused = undefined;
    task.lastTurnServerReason = undefined;
    task.lastTurnReplyRefused = undefined;
    task.retryFoldSteered = undefined;
    task.heardRows = undefined;
    task.lastEventAt = this.core.now();
    task.clientLetGo = undefined;
    task.turnStartedAt = this.core.now();
    task.wokenBy = batchWakeKind(this.core.options.inbox, inboxIds, (id) =>
      this.core.options.tasks.turns.steerSender(task.id, id),
    );
    task.quietLevel = 0;
    task.wallClockEscalated = false;
    this.clearWait(task);
    // A quiet look (docs/report-sort.md, "The quiet look") leaves the task as
    // it was: its idle episode, its check-back and the gate that times it,
    // and whatever its last report declared all stand, until a report or
    // a row that moves the task makes it an ordinary turn (`endQuietTurn`). A
    // priority notice's turn leaves it so too (`priorityNotice.ts`).
    const quiet = !continuation && this.movesNothing(inboxIds);
    const reads = (is: (row: InboxRow) => boolean) =>
      quiet
        ? inboxIds.find((id) => {
            const row = this.core.options.inbox.get(id);
            return row !== undefined && is(row);
          })
        : undefined;
    task.quietLook = reads((row) => row.facts?.kind === "quiet-look");
    task.priorityTurn = reads(isPriorityNotice) !== undefined ? true : undefined;
    if (!isQuietTurn(task)) this.moveOn(task, inboxIds);
    this.core.facts.broadcastCrewCounts();
    this.core.options.tasks.turns.setActivity(task.id, "running");
    // A build the host started for its page is left alone while the turn runs.
    this.core.options.browsers?.turn?.(task.id, true);
  }

  /**
   * The rows of the steers the session accepted that no turn took in: the
   * window is the turn's own tail (the run made its last check of the
   * queue, or ended, before the steer landed), or a conversation on another
   * computer whose turn had not started there yet. Each is found by its
   * words, never assumed the newest (`CrewTurn.takeUnheard`). Taken at every
   * turn end, whatever becomes of the rows, so a steer left over from one
   * turn is never counted against the next one's.
   */
  undeliveredSteerRows(task: TaskRuntime): number[] {
    // A fold line no request took stays untold, so the next turn tells it.
    const unheard = (task.session?.takeUndeliveredSteers() ?? []).filter(
      (text) => text !== task.foldSteer,
    );
    return task.turn.takeUnheard(unheard);
  }

  /** What a turn that moves the task ends: its idle episode, and what its last report declared. */
  private moveOn(task: TaskRuntime, inboxIds: number[]): void {
    // The task moving on its own ends its idle episode (docs/report-sort.md):
    // the clock, the rungs and the host's stall card all go. The one turn
    // that does not is the ladder's own nudge - that turn is the ladder
    // acting, and its episode goes on until something else moves the task.
    if (!this.isLadderTurn(task.id, inboxIds)) {
      this.core.options.tasks.turns.endIdle(task.id);
      this.core.ladder.withdrawStallCard(task.id);
    }
    // Whatever the last report declared about whose turn followed it no
    // longer stands once a turn runs: a delivered input started this one,
    // and its own report says it again if it still holds.
    if (this.core.options.tasks.turns.clearDeclaration(task.id)) {
      this.core.ladder.syncCaptainGate(task.id, this.core.now());
    }
  }

  private movesNothing(inboxIds: readonly number[]): boolean {
    return inboxIds.every((id) => {
      const row = this.core.options.inbox.get(id);
      return row !== undefined && leavesTaskAsItWas(row);
    });
  }

  /**
   * The quiet turn did more than read: the crewmate reported, or a row that
   * moves the task joined its turn. From here it is an ordinary turn, which moves the task
   * as any turn does.
   */
  private endQuietTurn(task: TaskRuntime, inboxIds: number[]): void {
    if (!isQuietTurn(task)) return;
    task.quietLook = undefined;
    task.priorityTurn = undefined;
    this.moveOn(task, inboxIds);
  }

  private isLadderTurn(taskId: string, inboxIds: number[]): boolean {
    const record = this.core.options.tasks.get(taskId);
    if (!record || record.recoveryAt == null) return false;
    // A notice the ladder's nudge carries along is not the task moving: it
    // moves nothing by being read (`leavesTaskAsItWas`), so the episode and
    // its rungs go on (INF-7116, the stall steps climb behind a notice).
    const moving = inboxIds.filter((id) => {
      const row = this.core.options.inbox.get(id);
      return row === undefined || !leavesTaskAsItWas(row);
    });
    return this.core.options.tasks.turns.onlyLadderSteers(taskId, moving);
  }

  /**
   * A report can come with no turn running. From Claude's client it can reach
   * the host before the SDK exposes the message that reveals the turn the client
   * began by itself: that turn opens here, so the prior turn's buffers cannot
   * consume or later erase the report, and the client's `continuation_ended`
   * ends it. No other backend begins a turn by itself: there the report's
   * command outlived the turn that ran it, so no event would ever end the turn
   * opened here, the report would never count and the lane would wait behind it.
   * That turn is the report alone, and ends once the report is recorded or refused.
   */
  recordReportFromSession(
    task: TaskRuntime,
    text: string,
    summary?: string,
    declared?: ReportDeclaration,
  ): string | Promise<string> {
    if (task.turn.busy) return this.recordReportInTurn(task, text, summary, declared);
    this.startAutonomousTurn(task);
    const endLate = () => {
      const { session } = task;
      if (session && session.resume()?.backend !== "claude" && !session.isStreaming())
        this.endAutonomousTurn(task);
    };
    let receipt: string | Promise<string>;
    try {
      receipt = this.recordReportInTurn(task, text, summary, declared);
    } catch (refused) {
      endLate();
      throw refused;
    }
    if (typeof receipt !== "string") return receipt.finally(endLate);
    endLate();
    return receipt;
  }

  private recordReportInTurn(
    task: TaskRuntime,
    text: string,
    summary?: string,
    declared?: ReportDeclaration,
  ): string | Promise<string> {
    this.endQuietTurn(task, [...task.turn.rows]);
    // Handed files are checked whole here before the report counts, and
    // named in it by kept name and size only, never content (INF-992).
    if (declared?.files && declared.files.length > 0) {
      const { files } = declared;
      const dir = crewmateHandoverDir(this.core.options.paths, task.id);
      return (
        verifyHandoverFiles(dir, files)
          // A rule's notes file among them replaces the rule's notes, or the report is refused.
          .then(() => this.core.ruleNotes()?.takeBack(task.id, dir, files))
          .then(() =>
            this.recordReportBody(
              task,
              `${text}\n\n${handedFilesLine(task, files)}`,
              summary,
              // The files stay declared so a validation record beside them
              // is still the turn's report, which names them (`declaresBesideValidation`).
              declared,
              text,
            ),
          )
      );
    }
    return this.recordReportBody(task, text, summary, declared);
  }

  /**
   * A report a command's effect records (`reportFromStory`). A command that
   * became a background job can finish between turns, where no model run
   * follows to end the turn the report opens: that turn ends here, for a
   * refused report too, so the job's own end reaches the crewmate.
   */
  async recordReportFromCommand(
    task: TaskRuntime,
    text: string,
    summary?: string,
    declared?: ReportDeclaration,
  ): Promise<string> {
    const betweenTurns = !task.turn.busy;
    try {
      return await this.recordReportFromSession(task, text, summary, declared);
    } finally {
      if (betweenTurns && task.session && !task.session.isStreaming()) this.endAutonomousTurn(task);
    }
  }

  /**
   * Marks the turn still to come for the end of a command that made a story
   * the report. A client's own background work ends with no row, so which job
   * a turn heard cannot be read afterwards: only a command that is the task's
   * one job, with no other job's end still to be told, marks it.
   */
  storyReportedByCommand(task: TaskRuntime): void {
    if (task.turn.busy) return;
    const { inbox, runningJobCount } = this.core.options;
    const running = (runningJobCount?.(task.id) ?? 0) + (task.clientJobs ?? 0);
    if (running === 1 && !inbox.allFor(task.id).some(({ facts }) => facts?.kind === "job-exit"))
      task.storyReported = true;
  }

  /**
   * Whether the turn heard nothing but that command's end. Any other row it
   * read may ask for an answer, so its closing words stay a report.
   */
  private heardStoryReported(task: TaskRuntime, read: number[]): boolean {
    const due = task.storyReported === true;
    task.storyReported = undefined;
    return due && read.every((id) => this.core.options.inbox.get(id)?.facts?.kind === "job-exit");
  }

  /** A report whose handed files, if any, are already checked. */
  private recordReportBody(
    task: TaskRuntime,
    text: string,
    summary?: string,
    declared?: ReportDeclaration,
    responseText = text,
  ): string | Promise<string> {
    // The committed version is read once the report counts, so a refused
    // report reads nothing and a validation record's own reads come first.
    const counted = (receipt: string): string | Promise<string> =>
      this.core.reportIntake.noteCommittedVersion(task)?.then(() => receipt) ?? receipt;
    const receipt = this.recordReportCounted(task, text, summary, declared, responseText);
    return typeof receipt === "string" ? counted(receipt) : receipt.then(counted);
  }

  private recordReportCounted(
    task: TaskRuntime,
    text: string,
    summary: string | undefined,
    declared: ReportDeclaration | undefined,
    responseText: string,
  ): string | Promise<string> {
    if (declared?.validation)
      return this.core.reportIntake
        .recordValidationReport(task, text, summary, declared, responseText)
        .then((receipt) => {
          this.core.cards.closeOut({ kind: "crewmate", taskId: task.id }, "report");
          this.sorting.noteWorkRuns(task, task.explicitDeclared, false);
          this.sorting.relayNow(task);
          return receipt;
        });
    const receipt = this.core.reportIntake.recordExplicitReport(
      task,
      text,
      summary,
      declared,
      responseText,
    );
    // The report is the crewmate's close-out for its new cards: they reach
    // the stage now. A card the captain already had waits for the turn's
    // end, so it comes back once, with the crewmate's last word (INF-926).
    this.core.cards.closeOut({ kind: "crewmate", taskId: task.id }, "report");
    // Before the relay, whose wake the first mate may read beside the crew status.
    this.sorting.noteWorkRuns(task, task.explicitDeclared, false);
    this.sorting.relayNow(task);
    return receipt;
  }

  waitSorted(task: TaskRuntime): ReportSortResult | "own" {
    return this.sorting.waitSorted(task);
  }

  relayWakesNow(task: TaskRuntime): boolean {
    return this.sorting.relayWakesNow(task);
  }

  replayProgramPart(partId: string): Promise<void> {
    return this.sorting.replayProgramPart(partId);
  }

  /**
   * Claude can continue after prompt() settled when background work
   * completes; a conversation on another computer runs a turn this Mac did
   * not start here - one a restart here left running there - with the lane
   * rows it delivers, which its end acknowledges.
   */
  startAutonomousTurn(task: TaskRuntime, inboxIds: number[] = []): void {
    if (this.core.tasks.get(task.id) !== task || task.turn.closing) return;
    if (task.turn.busy) {
      task.turn.adoptPrompt(inboxIds);
      return;
    }
    this.beginTurn(task, inboxIds, true);
    // Its computer is being updated: the turn it began there stops too.
    this.core.updates.turnBegan(task);
  }

  /**
   * Complete an autonomous boundary exactly once, using the normal report
   * path; an interrupt the host asked for ends it the way it ends a prompt.
   * One whose end never arrived (`unheard`), because the live session that
   * ran it says it no longer works, ends as interrupted too, so the idle
   * ladder takes the task from there (INF-2332).
   */
  endAutonomousTurn(
    task: TaskRuntime,
    error?: string,
    cutOff?: CutOff,
    unheard?: boolean,
    promptUnread?: boolean,
    leftOut?: boolean,
    cut?: { unexpected: boolean },
  ): void {
    if (task.turn.stage !== "continuation" || this.core.tasks.get(task.id) !== task) return;
    // A stop or crash of the computer that ran it cut it, as the home's own
    // quit cuts one (`continuation-cut.md`): no provider failed it. One
    // with no lane row to deliver again is carried on by a turn-resumed
    // wake, as the quit's (`CrewSupervisor.disposeAll`); rows go again
    // with the cut.
    if (cut && !task.turn.closing) {
      task.lastTurnCut = true;
      task.lastTurnUnexpected = cut.unexpected ? true : undefined;
      if (task.turn.rows.length === 0 && task.turn.pause?.row === undefined)
        this.core.options.inbox.enqueue(task.id, {
          facts: { kind: "turn-resumed", stopped: "quit" },
        });
    }
    // A prompt its computer refused for Use on, after this home lost its answer (`UseOnRefusal`).
    if (leftOut && !task.turn.closing) endTurnLeftOut(this.core, task);
    if (error && !task.lastTurnError) {
      task.lastTurnError = error;
      task.lastTurnCutOff = cutOff;
    }
    if (unheard) this.core.options.tasks.note(task.id, UNHEARD_END_SAID, { news: true });
    const interrupted = task.turn.takeStop() || unheard === true;
    this.turnComplete(task, { interrupted, promptUnread });
  }

  /**
   * Asks the live session whether a turn the supervisor holds as working
   * still works (INF-2332). A crewmate here is read from its own session:
   * a turn it carried on by itself, which that session no longer runs, ends
   * as interrupted, while a prompt's turn ends with its own prompt. One on
   * another computer is asked of that computer, which ends such a turn once
   * every event it counted is in. Nothing that still runs is stopped.
   */
  confirmTurn(task: TaskRuntime, answered?: (ended: boolean) => void): void {
    if (!task.turn.busy) return;
    if (this.core.facts.machineOf(task.id) === LOCAL_MACHINE_ID) {
      if (task.turn.stage === "continuation" && task.session && !task.session.isStreaming())
        this.endAutonomousTurn(task, undefined, undefined, true);
      return;
    }
    const asked = this.core.options.machines?.confirm?.(task.id) ?? Promise.resolve(false);
    void asked
      .catch((caught: unknown) => {
        const error = caught instanceof Error ? caught.message : String(caught);
        console.warn(`[crew] could not ask whether ${task.id}'s turn still works: ${error}`);
        return false;
      })
      .then((ended) => answered?.(ended));
  }

  /**
   * A turn ended: the task stays steerable, and the Firstmate hears about it
   * only when the crewmate actually reported (interaction P0, WI-1). The
   * report is the explicit report call, else the turn's final message when
   * that message has text - never an earlier turn's text re-sent. A turn
   * that ends silently (a job result it only noted, a card click, a provider
   * hiccup) wakes nobody - even when it filed follow-ups: the rows stand on
   * the record and the task index shows them (P0, WI-4); the quiet watchdog
   * still covers a stuck turn. A report that is not plausible prose is a
   * failed turn, never an outcome.
   */
  private turnComplete(
    task: TaskRuntime,
    options: { interrupted?: boolean; promptUnread?: boolean } = {},
  ): void {
    const step = this.core.options.step;
    if (step) step("turn-end", () => this.endTurn(task, options));
    else this.endTurn(task, options);
  }

  private endTurn(
    task: TaskRuntime,
    options: { interrupted?: boolean; promptUnread?: boolean },
  ): void {
    this.clearWait(task);
    const placement = this.core.options.tasks.get(task.id)?.placement;
    if (placement)
      this.core.options.tasks.placement.releasePlacement(
        task.id,
        placement.snapshot.orderId,
        "ended",
      );
    // A turn the app stopped for its computer's update ends as a pause
    // (`pauseForUpdate`): whatever cut it there is the update, never the
    // provider, so it fails nothing and wakes nobody.
    const paused = task.turn.takePause();
    // Another computer's update cut the turn there, or this one's own
    // stopped it before its model took it: its words go again. A turn this
    // computer's own update stopped safely kept what it read.
    const cutByUpdate =
      paused !== undefined &&
      (paused.computer !== undefined
        ? task.lastTurnError !== undefined
        : paused.unstarted === true);
    // A stop or crash of the computer that ran the turn cut it, as the
    // home's own quit does: no provider failed it, and it reported nothing.
    const cut = !paused && task.lastTurnCut === true;
    const unexpected = cut && task.lastTurnUnexpected === true;
    task.lastTurnCut = undefined;
    task.lastTurnUnexpected = undefined;
    // A turn that ended with the app still up breaks a run of unexpected
    // ends under the lane's turns (docs/inbox.md, "A turn the app stops under twice").
    if (!cut && !cutByUpdate) this.core.options.inbox.answered(task.id);
    let crashHeld = false;
    const providerError = paused || cut ? undefined : task.lastTurnError;
    // Disconnect is a host decision, not a loss of credentials. Keep the
    // failed turn and its rows for the switch, but never hold the old login.
    const disconnecting = task.turn.disconnecting;
    let cutOff = paused || disconnecting ? undefined : task.lastTurnCutOff;
    // A turn the model's context limit failed is no outage: the same
    // conversation fails the same way however long the retry waits, and
    // every retry appends its rows to it again. The first one continues in
    // one fresh conversation, as the first mate's does; a second one, in
    // that fresh conversation, is the first mate's to act on, and whatever
    // wakes the task next opens another fresh conversation rather than
    // failing in this one again (`contextSpent`).
    const overflowed = providerError !== undefined && task.lastTurnContextOverflow === true;
    const tooLong = providerError !== undefined ? task.lastTurnTooLong : undefined;
    // The words the stuck count compares a refusal by: the backend's typed
    // refusal of the conversation, whose words name a fresh message each
    // time, else a request refused as malformed, read from its words.
    const modelRefused = providerError !== undefined ? task.lastTurnRefused : undefined;
    const bypassWithheld = providerError !== undefined ? task.lastTurnBypassWithheld : undefined;
    const serverReason = providerError !== undefined ? task.lastTurnServerReason : undefined;
    const startShortage = providerError !== undefined ? task.lastTurnStartShortage : undefined;
    const replyRefused = providerError !== undefined ? task.lastTurnReplyRefused : undefined;
    const refusal =
      providerError === undefined || disconnecting || startShortage
        ? undefined
        : turnRefusalWords(providerError, {
            refused: modelRefused,
            bypassWithheld,
            serverReason,
            replyRefused,
          });
    task.lastTurnError = undefined;
    task.lastTurnCutOff = undefined;
    task.lastTurnContextOverflow = undefined;
    task.lastTurnTooLong = undefined;
    task.lastTurnStartShortage = undefined;
    task.lastTurnRefused = undefined;
    task.lastTurnServerReason = undefined;
    task.lastTurnReplyRefused = undefined;
    task.lastTurnBypassWithheld = undefined;
    const recoverContext = overflowed && !task.contextRecovered;
    if (!providerError && !paused && !cut) task.contextRecovered = undefined;
    if (overflowed && !recoverContext) task.contextSpent = true;
    // A cut-off is a fact about the account, not only this turn: it stands
    // there until a fact changes (docs/quota.md "Typed cut-offs"). A turn on
    // another computer met it on that computer's own sign-in, which records
    // it there (docs/helper.md, "Its own sign-ins"): never on this Mac's
    // account, whose Firstmate and crew keep serving.
    if (cutOff && task.accountId && this.core.facts.machineOf(task.id) === LOCAL_MACHINE_ID)
      this.core.options.noteCutOff?.(task.accountId, cutOff);
    // A spent allowance that named no reset (xAI's 402) was held against the
    // sign-in's own reading when it was recorded: the retry waits for that.
    if (cutOff?.class === "no_headroom" && cutOff.resetsAt === undefined && task.accountId) {
      const standing = this.core.facts.serveability()?.cutOff(task.accountId);
      if (standing?.class === "no_headroom" && standing.resetsAt !== undefined) {
        cutOff = { ...cutOff, resetsAt: standing.resetsAt };
      }
    }
    const unread = new Set(this.undeliveredSteerRows(task));
    if (options.promptUnread) for (const id of task.turn.promptRows()) unread.add(id);
    // A quiet turn that read a row which moves the task moved it.
    const lookRow = task.quietLook;
    const read = task.turn.rows.filter((id) => !unread.has(id));
    const onlyRead = this.movesNothing(read);
    if (!onlyRead) this.endQuietTurn(task, read);
    const lookOnly =
      onlyRead && read.some((id) => this.core.options.inbox.get(id)?.facts?.kind === "quiet-look");
    // A turn still quiet leaves nothing: its closing words are no report.
    const quiet = isQuietTurn(task);
    task.quietLook = undefined;
    task.priorityTurn = undefined;
    const { text: closing, headline } = closingWords(this.core.options.tasks.get(task.id), task);
    const finalText = this.heardStoryReported(task, read) ? undefined : closing;
    // A paused turn's last words are where it stopped, never its report.
    const candidate =
      quiet || providerError || cut
        ? undefined
        : paused
          ? task.explicitReport
          : (task.explicitReport ?? finalText);
    // The tool's own headline belongs to the tool's report, never to a
    // final text that stood in for it.
    const candidateSummary = task.explicitReport !== undefined ? task.explicitSummary : headline;
    // A report the provider-failed turn made before it failed is already on
    // the record (`holdReport`): its wake names it (INF-3165).
    const keptReport =
      providerError && task.explicitReport !== undefined
        ? reportSummary(candidateSummary || task.explicitReport)
        : undefined;
    const declared = task.explicitReport !== undefined ? task.explicitDeclared : undefined;
    const closingText = task.explicitReport === undefined;
    const turnReview = task.turnReview;
    task.turnReport = undefined;
    task.explicitReport = undefined;
    task.explicitSummary = undefined;
    task.explicitDeclared = undefined;
    task.turnReview = undefined;
    task.currentTurnText = "";
    const filed = task.filedThisTurn;
    task.filedThisTurn = [];
    const withdrawn = task.withdrawnThisTurn;
    task.withdrawnThisTurn = [];
    const relayed = task.relayWoken;
    task.relayWoken = undefined;
    const implausible =
      candidate && !options.interrupted ? implausibleReport(candidate) : undefined;
    const turnError =
      providerError ??
      (implausible ? `its report was set aside because ${implausible}` : undefined);
    const report = turnError ? undefined : candidate;
    // Ack after handling: the rows this turn consumed are deleted when it
    // ended clean - an interrupt counts, it is a deliberate captain act and
    // the content already reached the transcript, and so does a turn whose
    // report was implausible - and released for a retry only when the
    // provider failed the turn. That release is the honest retry (the
    // captain's Q1, docs/inbox.md): a provider failure spends no attempt
    // and backs off, forever, so the guidance is delivered on the first
    // attempt after the provider answers. A sign-in failure is the
    // captain's to fix, so it spends the ladder as any refusal does. Every
    // other cut-off class keeps the provider-failure path for now.
    const signInFailure =
      !disconnecting &&
      providerError !== undefined &&
      isSignInFailure(task.session?.controlProfile, providerError, cutOff);
    const outage = this.core.options.inbox.outage(task.id);
    const inFlight = task.turn.takeRows();
    // A turn the client began by itself, such as after a background
    // command's notice, carries no lane row, so the honest retry below would
    // have nothing to release and the crewmate would wait for news. A
    // provider failure there leaves one host carry-on row that rides the
    // retry; a carry-on row already waiting from an earlier such failure
    // carries it instead of a second one.
    if (
      providerError !== undefined &&
      !signInFailure &&
      !tooLong &&
      !overflowed &&
      !quiet &&
      inFlight.length === 0
    ) {
      const waiting = this.core.options.inbox
        .allFor(task.id)
        .find(
          (row) =>
            row.facts?.kind === "turn-resumed" &&
            row.facts.stopped === "provider" &&
            row.escalatedAt === null,
        );
      inFlight.push(
        waiting?.id ??
          this.core.options.inbox.enqueue(task.id, {
            facts: { kind: "turn-resumed", stopped: "provider" },
          }),
      );
    }
    if (quiet && (paused || (lookRow !== undefined && (providerError || cut)))) {
      // Nothing waits on a look that failed or was cut: its row goes rather
      // than going again past the cache's hour, and the task rests as it was.
      // What rode beside it goes back unspent: a new conversation's reason
      // holds its brief, which the next turn there still has to read.
      // A priority notice is news, so a paused one goes again in a quiet turn
      // of its own, and a failed or cut one takes the honest retry below.
      this.held.release(task.id, inFlight);
      this.core.options.inbox.ack(inFlight.filter((id) => id === lookRow));
      this.core.options.inbox.reparkUndelivered(inFlight.filter((id) => id !== lookRow));
      // A pause's carry-on row would run the look again as an ordinary turn.
      if (paused?.row !== undefined) this.core.options.inbox.withdraw([paused.row]);
      task.turn.rest();
      this.turnOver(task.id);
      this.core.options.tasks.turns.setActivity(task.id, "idle");
      this.turnEnded(task.id);
      this.core.facts.broadcastCrewCounts();
      this.afterTurn(task);
      return;
    }
    const consumed = inFlight.filter((id) => !unread.has(id));
    // The same provider refusal three times in a row makes the lane stuck
    // at its provider (docs/inbox.md, "Stuck at its provider"): only a plain
    // provider failure counts, never a sign-in, a cut-off or a full
    // conversation, each of which has its own way back.
    let released: { failures: number; refusals: number } | undefined;
    // Only the honest retry below keeps a row held; every other end lets it go.
    if (recoverContext || overflowed || !providerError || signInFailure || tooLong)
      this.held.release(task.id, inFlight);
    if (inFlight.length > 0) {
      if (recoverContext) {
        // Its words never reached a conversation that goes on: they go
        // again, due now, as the fresh conversation's first turn - all but
        // the brief, which the restart's own words already serve whole.
        const brief = this.renewals.servedBrief(task.id);
        const told = inFlight.filter((id) => {
          const row = this.core.options.inbox.get(id);
          return brief !== undefined && row?.facts === undefined && row?.text === brief;
        });
        this.core.options.inbox.ack(told);
        this.core.options.inbox.reparkUndelivered(inFlight.filter((id) => !told.includes(id)));
      } else if (overflowed) {
        // They are in the conversation that overflowed, and sending them
        // into it again only fails again: the first mate hears below.
        dropOlderNotices(this.core.options.inbox, task.id, inFlight);
        this.core.options.inbox.ack(inFlight);
      } else if (providerError && !signInFailure && !tooLong) {
        this.held.afterFailure(
          task.id,
          task.session?.sessionId,
          inFlight,
          task.heardRows ?? new Set(),
        );
        // A spent allowance is not asked again before its reset.
        released = this.core.options.inbox.releaseAfterProviderFailure(
          inFlight,
          cutOff?.class === "no_headroom" && cutOff.resetsAt !== undefined
            ? { notBefore: cutOff.resetsAt }
            : cutOff
              ? {}
              : refusal !== undefined
                ? { refusal }
                : {},
        );
      } else if (tooLong) {
        this.core.watch.releaseTooLong(inFlight, tooLong);
      } else if (providerError) {
        this.core.options.inbox.release(inFlight);
      } else if (cut) {
        // As the home's own quit: each goes again, its attempt given back
        // and the cut said (`resetInFlight`).
        // The second unexpected end in a row there holds the lane instead.
        crashHeld = this.core.options.inbox.releaseCut(inFlight, { unexpected }).held;
      } else if (cutByUpdate) {
        // Cut before it ended there: its words go again, due once its
        // computer is back, with no attempt spent.
        this.core.options.inbox.reparkUndelivered(inFlight);
      } else {
        // A steer no turn took in never reached the transcript: its rows
        // go back on the lane, due now, and the delivery below serves them
        // as the next turn - the Firstmate's own rule for its steers
        // (`redeliverUndeliveredSteers`).
        // Acknowledge below, together with any missing-response obligation,
        // after the turn's report has its durable reference.
        this.core.options.inbox.reparkUndelivered(inFlight.filter((id) => unread.has(id)));
      }
    }
    if (crashHeld) void this.renewals.tellCrashHeld(task.id);
    // The first provider failure of an outage wakes the Firstmate; the rest
    // are the retry's, and each is still its own line on the task's
    // timeline. A failed turn that carried no guidance has its carry-on row
    // by now, unless the retry does not take its failure.
    const retrying =
      providerError !== undefined &&
      !signInFailure &&
      !tooLong &&
      !overflowed &&
      inFlight.length > 0;
    const firstFailure = !retrying || outage.failures === 0;
    const stuckAt = refusalsToStop({ bypassWithheld, replyRefused });
    const stuck = retrying && !cutOff && released !== undefined && released.refusals >= stuckAt;
    if (stuck) this.core.options.inbox.holdStuck(task.id);
    // The outage as it stands after this failure, for the feed line.
    const retry =
      retrying && released && !cutOff
        ? {
            failures: released.failures,
            since: this.core.options.inbox.outage(task.id).since ?? this.core.now(),
            ...(stuck ? { stuck: true as const } : {}),
          }
        : undefined;
    // A lost connection is told once per computer (docs/inbox.md, "A
    // computer that cannot reach the provider"), and so is its end: the
    // first turn there that goes through.
    const machine = computerOfTask(this.core, task.id);
    const outages = this.core.ladder.computerOutages;
    const answeredThere = !providerError && !paused && !cut;
    const connectionBack = answeredThere ? outages.answered(machine, task.id) : undefined;
    // Only a lane the host retries joins the computer's outage: its back
    // wake sends every failed crewmate's guidance again.
    const computerOutage =
      retrying && !cutOff && !recoverContext && isConnectionFailure(providerError)
        ? outages.failed(machine, task.id)
        : undefined;
    const computer = this.core.moves.computerName(machine);
    const sameComputer: SameComputer | undefined = computerOutage?.first
      ? {
          computer,
          tasks: openTasksOn(this.core, machine).filter((other) => other.id !== task.id),
        }
      : undefined;
    if (answeredThere && outage.failures > 0)
      this.core.ladder.endOutage(
        task,
        outage.failures,
        outage.since,
        connectionBack?.spokenFor === true,
      );
    if (connectionBack?.ended) tellConnectionBack(this.core, task, computer, connectionBack.ended);
    // A refusal is told once per account and words (docs/inbox.md, "The
    // same refusal on one account"); a turn that went through ends that.
    // A model's typed refusal belongs to its conversation, never the
    // account, so only a refusal read from its words counts here.
    const account = this.core.ladder.accountOf(task.id);
    if (account && !providerError && !paused && !cut) this.accountRefusals.answered(account);
    const ran = task.session?.modelRef();
    if (ran) {
      const { refusedModels } = this.core;
      const on = account ?? ran.provider;
      if (
        refusal !== undefined &&
        !modelRefused &&
        !bypassWithheld &&
        !replyRefused?.conversation &&
        !cutOff &&
        !signInFailure &&
        !overflowed
      )
        refusedModels.note(on, ran.id);
      else if (!providerError && !paused && !cut) refusedModels.answered(on, ran.id);
    }
    const accountRefusal =
      account &&
      !disconnecting &&
      providerError !== undefined &&
      !signInFailure &&
      !cutOff &&
      !overflowed &&
      isProviderRefusal(providerError)
        ? this.accountRefusals.tell(account, refusalWords(providerError, serverReason), task.id)
        : undefined;
    const sameAccount =
      account && accountRefusal?.first
        ? this.core.ladder.tasksOnAccount(account).filter((other) => other.id !== task.id)
        : undefined;
    // Another task on the account already woke the first mate in these words.
    const toldForAccount = accountRefusal !== undefined && !accountRefusal.first;
    // A lane stuck in those words is not told either: that task's wake named it.
    const stuckToldElsewhere = toldForAccount && accountRefusal.teller !== task.id;
    // A paused turn that reported needs no carrying on: its report stands.
    // Nor does one its model never took: its own rows carry it.
    if (paused?.row !== undefined && (report || paused.unstarted))
      this.core.options.inbox.withdraw([paused.row]);
    task.turn.rest();
    this.turnOver(task.id);
    if (report) task.lastCompleteText = report;
    const { tasks, inbox } = this.core.options;
    // The record carries the report (task-system P0): crew_status reads the
    // outcome column after a restart, when no runtime remembers it.
    const recordEnd = (): number | undefined => {
      if (turnError) {
        // A typed backend's provider failure keeps its class for the record,
        // so the feed line reads the class, never the words.
        let typed: TypedFailure | undefined;
        // A lost sign-in on Claude access set up for Claude Code says so, so
        // its line asks to renew it there, never to sign in here.
        const access = cutOff?.class === "signed_out" ? this.serving.accessOf(task) : undefined;
        if (
          providerError !== undefined &&
          task.session?.controlProfile.failureSignals === "typed"
        ) {
          typed = cutOff ? { cutOff, ...(access ? { access } : {}) } : {};
        } else if (providerError !== undefined && cutOff) {
          // A prose backend's failure with a typed class (xAI's 402) keeps the
          // class too, so the feed line reads the class and not the words.
          typed = { cutOff };
        }
        // A model's refusal is a typed fact whatever backend reported it, so
        // the feed line names the refusal the stuck count read.
        if (modelRefused) typed = { ...typed, refused: modelRefused };
        if (bypassWithheld) typed = { ...typed, bypassWithheld };
        if (replyRefused) typed = { ...typed, replyRefused };
        // So is the context limit: the line says the crewmate goes on in a new
        // conversation, which a fresh one or the next wake opens, whatever the words.
        if (overflowed) typed = { ...typed, contextOverflow: true };
        // So is a client the system had no room to start, whatever words the client library used.
        if (startShortage) typed = { ...typed, startShortage: true };
        tasks.turns.recordTurnFailure(
          task.id,
          turnError,
          typed,
          retry,
          providerError !== undefined ? serverReason : undefined,
        );
        return undefined;
      }
      if (!report) return undefined;
      const reportEventId = tasks.turns.recordReport(task.id, {
        text: report,
        beganAt: task.turnStartedAt,
        ...(candidateSummary ? { summary: candidateSummary } : {}),
        ...(declared ? { declared } : {}),
        // The relay's ask stands from when it woke the first mate, so an
        // act of the first mate's before this turn ended answers it.
        ...(relayed && declared?.needsFirstmate === relayed.request ? { askedAt: relayed.at } : {}),
      });
      // A declared wait places the captain gate before the sort reads it.
      if (declared?.wait) this.core.ladder.syncCaptainGate(task.id, this.core.now());
      return reportEventId;
    };
    // Ongoing work commits every personal turn without waking the first mate
    // for routine progress. Coordination, completion and a filing they read
    // route normally.
    const personal = this.core.options.personal;
    const ongoing =
      personal &&
      this.core.facts.isPersonalTask(task.id) &&
      tasks.get(task.id)?.shape?.ongoing === true &&
      !declared?.needsFirstmate &&
      !declared?.wait &&
      declared?.finished !== true &&
      !(report && filedFacts(filed).filedToRead)
        ? personal
        : undefined;
    // One commit for all a turn's end writes: each commit runs every listener
    // to a task change, and none may hear a turn that is half over. What
    // announces the end or acts on it comes after.
    let leftJob = false;
    const missing = tasks.together(() => {
      const reportEventId = recordEnd();
      let noted: number[] = [];
      if (!providerError && !cutByUpdate && !cut && consumed.length) {
        // The ordered remote event lane supplies the same completed-turn
        // boundary. An interrupted, paused or failed turn proves no miss.
        if (!turnError && !options.interrupted && !paused && !quiet)
          noted = inbox.noteMissingResponses(task.id, consumed, {
            id: `${task.id}:${task.turnStartedAt}:${consumed.join(",")}`,
            since: task.turnStartedAt,
            session: task.session?.recordPath(),
            reportEventId,
            ...(report ? { report } : {}),
          });
        dropOlderNotices(inbox, task.id, consumed);
        inbox.ack(consumed);
      }
      tasks.turns.setActivity(task.id, "idle");
      tasks.turns.markIdle(task.id, { providerFailed: providerError !== undefined });
      leftJob =
        !turnError &&
        !options.interrupted &&
        !paused &&
        !quiet &&
        !ongoing &&
        this.leavesJobUnsaid(task, declared);
      if (leftJob) tasks.turns.leaveJobRunning(task.id);
      // A backend that mints its conversation id when the first turn starts
      // only becomes resumable here. Re-reading the token every turn
      // is a no-op for backends whose token was known at creation - and a
      // missing token never erases a good one.
      if (task.session)
        this.core.sessions.recordCrewSession(
          task,
          task.session,
          task.conversationBegan ?? "resume",
        );
      return noted;
    });
    if (missing.length) this.core.hooks().pokeInbox?.();
    this.turnEnded(task.id);
    // Going idle is the crewmate's close-out: a card the captain already had
    // comes back or redraws with its last write, and a new card no report
    // released reaches the stage.
    this.core.cards.closeOut({ kind: "crewmate", taskId: task.id }, "idle");
    if (report) {
      const summary = candidateSummary || reportSummary(report);
      this.core.options.broadcastEvent({
        type: "task_report",
        taskId: task.id,
        title: task.title,
        crewmate: task.crewmate,
        ...(summary ? { summary } : {}),
      });
    }
    this.core.facts.broadcastCrewCounts();
    // The personal workspace (Step 4): a report is the turn's commit. The
    // host commits the workspace with the report as the message and, once
    // the commit lands, routes the report like any other (INF-1677): its
    // completion is the ordinary one, which the first mate closes as
    // finished. A commit that fails keeps the task open and tells the
    // Firstmate instead (`commitFailed`), so it never reads as finished.
    if (!turnError && !options.interrupted && !quiet && ongoing) {
      void commitLiveTurn(this.core, task, report || "ongoing work turn", ongoing);
      return;
    }
    // Closing words are written now, after every steer the turn read; the rows it left unread are
    // back on the lane, and no later turn has taken them yet.
    const heard = closingText ? this.core.reviews.verdictHeard(task.id) : task.explicitHeard;
    const acts = {
      filed,
      withdrawn,
      relayed,
      closingText,
      heard,
      ...(closingText || task.explicitCall === undefined ? {} : { call: task.explicitCall }),
    };
    const saved =
      report &&
      !turnError &&
      !options.interrupted &&
      personal &&
      this.core.facts.isPersonalTask(task.id)
        ? commitLiveTurn(this.core, task, report, personal)
        : undefined;
    if (turnError && disconnecting) {
      // The account-wide disconnect wake covers every task on this login.
    } else if (turnError) {
      // A provider-failed turn: the session lives and stays steerable, but
      // the failure is never reported as an empty report. The feed line
      // already rode the turn_failed broadcast. Auth is captain territory
      // by definition (deterministic classification, sign-in card) and
      // stays on the firstmate lane; other failures are triageable.
      const error = capWithOverflow(turnError, "turn-error");
      // A cut-off standing on the account is the account's to tell: the
      // Firstmate hears it once for all the crewmates it pauses, never once
      // per failed turn (the cut-off contract).
      if (cutOff) this.core.ladder.checkCutOffs();
      const accountTells =
        cutOff !== undefined &&
        this.core.ladder.cutOffHolds({
          id: task.id,
          accountId: task.accountId ?? null,
          deviceId: this.core.options.tasks.get(task.id)?.deviceId ?? null,
        });
      // The failure as recorded, which the ladder's still-down wake reads too.
      const recorded = retrying ? this.core.options.tasks.turns.lastFailure(task.id) : undefined;
      const failedOp: TypedWake = retrying
        ? outageFailedWake(task, error, keptReport, sameAccount, serverReason, {
            spentAllowance:
              recorded !== undefined && isSpentAllowance(recorded.error, recorded.typed),
            ...(sameComputer ? { sameComputer } : {}),
          })
        : {
            facts: {
              kind: "turn-failed",
              task: { id: task.id, title: task.title },
              crewmate: task.crewmate,
              error,
              ...(serverReason ? { serverReason } : {}),
              ...(keptReport ? { keptReport } : {}),
              ...(sameAccount ? { sameAccount } : {}),
              ...(task.contextSpent
                ? { conversationFull: this.core.options.tasks.get(task.id)?.key || task.id }
                : {}),
            },
          };
      if (signInFailure) {
        if (!accountTells) this.core.hooks().notifyOp(failedOp, "agent", task.id);
        // Auth-required is never silent (docs/architecture.md section 6): a
        // decision card offers the way back to a signed-in provider. Its
        // head reads the task's key and title, never the crewmate counter a
        // restart renumbers.
        // Its default moves the task to the app's pick when another
        // provider serves (INF-849); Open settings stays beside it.
        void this.serving.presentSignInCard(task);
      } else if (recoverContext) {
        // The fresh conversation carries the task on: a feed line, no wake.
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Task ${task.title} reached its conversation limit and continues with its brief in a new conversation.`,
          taskId: task.id,
        });
      } else if (stuck && !accountTells && !stuckToldElsewhere) {
        // Stuck at its provider: the first mate is told once, with the ways
        // that can work, instead of the outage's own wakes.
        void this.renewals.tellStuck(
          task,
          error,
          retry?.since ?? this.core.now(),
          released?.refusals ?? 0,
          { serverReason, replyRefused },
        );
      } else if (
        (computerOutage ? computerOutage.first : firstFailure) &&
        !accountTells &&
        !toldForAccount
      ) {
        this.core.routeCrewEvent(task.id, failedOp, "agent");
      }
    } else if (options.interrupted) {
      // The Firstmate asked for this interrupt (interrupt_crewmate is its
      // tool) and the tool already said it happened: the receipt is a feed
      // line, never a wake (Q4a).
      this.core.options.broadcastEvent({
        type: "firstmate_note",
        text: `Task ${task.title} interrupted: it can still be told what to do`,
      });
    } else if (paused?.cost && !report) {
      // Its cost limit stopped it: the hold's card already asks the
      // captain, and the lane carries it on once they answer.
    } else if (paused?.notOpen && !report) {
      // Its conversation did not open there again, or its computer waits for
      // its person's yes: the let-go, the wait for a model or the task's
      // Waiting for a yes line says why, and no update is announced for it.
    } else if (paused && !report) {
      // Nobody has anything to act on: the lane carries it on once the
      // computer is back, and the feed says so once.
      this.core.options.broadcastEvent({
        type: "firstmate_note",
        text: updatePauseLine(task.title, paused.computer, paused.behind, paused.restart),
      });
    } else if (
      report &&
      takeAppReport(this.core, this.sorting, task, report, {
        result: declared?.result,
        review: turnReview,
        filed,
        answersLook: lookOnly && !declared?.needsFirstmate,
      })
    ) {
      // Its own owner acts on it, with no sort.
    } else if (report && saved) {
      void saved.then((committed) => {
        const record = this.core.options.tasks.get(task.id);
        if (committed && record && !TaskService.isClosed(record))
          this.sorting.sortReport(task, report, acts, declared);
      });
    } else if (report) {
      this.sorting.sortReport(task, report, acts, declared);
    }
    // After the sort: a put-off still holds the report of the turn that heard it.
    if (leftJob) this.core.cards.putOffs.noteOwnMove(task.id);
    this.afterTurn(task, recoverContext);
  }

  /**
   * The turn is over, wherever it goes idle: a build whose browser stopped
   * during it stops now (docs/task-browser.md, "Starting a page again"),
   * and a waiting client counts from here (`letGoIdleClients`).
   */
  private turnEnded(taskId: string): void {
    const task = this.core.tasks.get(taskId);
    if (task) task.turnEndedAt = this.core.now();
    this.core.options.browsers?.turn?.(taskId, false);
    // A clone's commits are read in the project's repository once its crewmate rests.
    void syncTaskClone(this.core.options.tasks.get(taskId)?.worktreeDir ?? "")
      .then((apart) => {
        if (task && apart && task.branchApartAt !== apart.tip) {
          this.core.options.tasks.note(
            taskId,
            said("crewmateCloneBranchApart", { branch: apart.branch }),
            { news: true },
          );
        }
        if (task) task.branchApartAt = apart?.tip;
      })
      .catch((caught) =>
        console.warn(`[crew] the commits of ${taskId}'s clone did not come home:`, caught),
      );
  }

  /** Every idle boundary hands off its deferred work through this one exit. */
  private afterTurn(task: TaskRuntime, recoverContext = false): void {
    // A captured settle owns this idle boundary: the one waiting goes on now,
    // and no other queued guidance turn starts before its close/CI gates run.
    const settleWaited = this.core.settling.locks.turnEnded(task.id);
    const deliver = () => this.deliverPendingToTask(task, { announce: true });
    if (settleWaited || this.core.options.tasks.get(task.id)?.pendingSettle) {
      // The settle's own outcome speaks for this boundary.
    } else if (recoverContext) {
      void this.renewals.recoverContext(task);
    } else if (this.core.options.tasks.get(task.id)?.shape?.model_switch) {
      // A switch to another model asked for mid-turn waits on the record and
      // runs at this boundary, ahead of a move to another computer, and
      // delivers what waits once the task reopens on its new model (INF-849).
      void this.core.moves.runWaitingSwitch(task.id);
    } else if (this.core.moves.runQueuedAccountSwitch(task, deliver)) {
      // Queued mid-turn account switch owns this idle boundary.
    } else if (this.core.options.tasks.get(task.id)?.shape?.computer_move?.phase === "waiting") {
      // The safe pause a move to another computer waited for. The move
      // looks first, so no waiting message beats it to this boundary; one
      // that cannot go yet, such as one waiting for the review its builder
      // is answering, leaves the next turn to start here (INF-7437).
      // Delivery waits for the look's answer, so a look that awaits
      // anything before it claims the pause never loses that race.
      void this.core.moves.runComputerMove(task.id, deliver);
    } else if (this.core.options.tasks.get(task.id)?.shape?.effort_switch) {
      // A change of effort asked mid-turn reopens the same conversation at
      // the new effort here, after any reopen above that would carry it,
      // and delivers what waits once reopened (docs/task-record.md).
      void this.core.moves.efforts.run(task.id, deliver);
    } else {
      deliver();
    }
    // What a move continues from if that computer goes out of reach later
    // (docs/helper.md, "Moving a task off a computer that is out of reach").
    if (this.core.facts.machineOf(task.id) !== LOCAL_MACHINE_ID)
      void Promise.resolve()
        .then(() => this.core.options.machines?.bringBranchHome(task.id))
        .catch(() => undefined);
    // Every idle boundary runs the one reconciler the tick runs.
    this.core.ladder.reconcileIdleTask(task.id, this.core.now());
    // The captain's kept merge approval runs once the crewmate's turn is
    // over; a no-op when none stands (FI3-304).
    void this.core.settling.kept.runMergeAuthorization(task.id).catch((caught: unknown) => {
      console.warn("[crew] kept merge could not run:", caught);
    });
  }

  /** The crash holds the boot found, each told to the first mate once (`CrewRenewals.tellCrashHolds`). */
  tellCrashHolds(): void {
    this.renewals.tellCrashHolds();
  }

  /** What a spent allowance's wake says of one task it pauses (`CrewRenewals.spentMove`). */
  spentMove(taskId: string): ReturnType<CrewRenewals["spentMove"]> {
    return this.renewals.spentMove(taskId);
  }

  unstick(
    taskId: string,
    how: "restart" | "move",
    refusal?: string,
  ): Promise<{ ok: boolean; text: string }> {
    return this.renewals.unstick(taskId, how, refusal);
  }

  /** A crew hold's Resume (`CrewRenewals.resumeRefused`). */
  resumeRefused(accountKey: string): Promise<void> {
    return this.renewals.resumeRefused(accountKey);
  }

  /**
   * Whether the turn ends with a background job running and nothing said of when its crewmate
   * looks again (INF-1244): the ladder asks about it later (`TimedWaits.askAboutJob`), once per
   * job. A turn that hands the task to the captain or ends it leaves nothing to ask.
   */
  private leavesJobUnsaid(task: TaskRuntime, declared: ReportDeclaration | undefined): boolean {
    if (declared?.checkBack || declared?.wait || declared?.finished) return false;
    if (this.core.bypassesSupervision(task.id)) return false;
    const running =
      this.core.options.hasRunningJobs?.(task.id) === true ||
      this.core.starts.clientJobStart(task.id) !== undefined;
    const job = running ? this.core.starts.oldestJob(task.id) : undefined;
    return job !== undefined && !this.core.options.inbox.woken(task.id, checkBackAskOnce(job));
  }

  recordSort(...args: Parameters<ReportSorting["recordSort"]>): void {
    this.sorting.recordSort(...args);
  }

  /** A reopened crewmate goes on (`CrewLane.carryOn`). */
  carryOn(task: TaskRuntime): void {
    this.lane.carryOn(task);
  }

  /** A crewmate reopened by a switch goes on once nothing holds its lane (`CrewLane.carryOnUnlessHeld`). */
  carryOnUnlessHeld(task: TaskRuntime): void {
    this.lane.carryOnUnlessHeld(task);
  }

  deliverPendingToTask(task: TaskRuntime, options: { announce?: boolean } = {}): void {
    this.lane.deliverPendingToTask(task, options);
  }

  noteKeptGuidance(taskId: string, ids: readonly number[], announce = false): void {
    this.lane.noteKeptGuidance(taskId, ids, announce);
  }

  deliverRows(taskId: string, rows: readonly InboxRow[]): number[] {
    return this.lane.deliverRows(taskId, rows);
  }

  modelName(model: { provider: string; id: string }): string {
    return this.serving.modelName(model);
  }

  recordServedModel(...args: Parameters<CrewServing["recordServedModel"]>): void {
    this.serving.recordServedModel(...args);
  }

  recordUsage(...args: Parameters<CrewServing["recordUsage"]>): void {
    this.serving.recordUsage(...args);
  }

  /** A turn began or ended: nothing it had open, or was handed, waits any more. */
  private clearWait(task: TaskRuntime): void {
    task.openCalls.clear();
    task.unreadSteers = [];
    task.steersAtCheck = undefined;
    task.waitNamed = undefined;
    task.readsAnsweredAt = undefined;
    task.requestSince = undefined;
  }

  /**
   * Runs `then` as the task's running turn here ends, before anything
   * waiting starts the next one (`turnOver`); at once when none runs.
   */
  atTurnOver(task: TaskRuntime, then: () => void): void {
    if (this.core.tasks.get(task.id) !== task || !task.turn.busy) {
      then();
      return;
    }
    const waiters = this.turnWaiters.get(task.id) ?? new Set<() => void>();
    waiters.add(then);
    this.turnWaiters.set(task.id, waiters);
  }

  untilTurnOver(task: TaskRuntime): Promise<void> {
    if (this.core.tasks.get(task.id) !== task || !task.turn.busy) return Promise.resolve();
    return new Promise((resolve) => {
      const waiters = this.turnWaiters.get(task.id) ?? new Set<() => void>();
      waiters.add(resolve);
      this.turnWaiters.set(task.id, waiters);
    });
  }

  /** The task's running turn ended here, or its session was let go. */
  turnOver(taskId: string): void {
    const waiters = this.turnWaiters.get(taskId);
    if (!waiters) return;
    this.turnWaiters.delete(taskId);
    for (const resolve of waiters) resolve();
  }
}

/**
 * The order one delivery of lane rows is, for a conversation on another
 * computer (src/shared/work.ts): its rows, and this delivery among their
 * attempts. Asked again after a drop it is the same order, which that
 * computer answers without acting again; a later delivery of the same rows,
 * after a turn there was lost, is a new one.
 */
export function laneOrder(ids: readonly number[]): string | undefined {
  return ids.length > 0 ? `rows:${ids.join(",")}:${randomUUID().slice(0, 8)}` : undefined;
}
