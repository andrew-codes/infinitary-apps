import { saidPart } from "@shared/i18n/said";
import type { InterruptEventData } from "@shared/provenance";
import { capWithOverflow } from "../overflow";
import { mergingClose } from "../storage/changeProjection";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { InterruptSource, TaskRuntime } from "./crewRuntime";
import { questionsLostBy } from "./lostQuestions";
import { describeStatus } from "./settleService";

type SessionCalls = {
  releaseSession(runtime: TaskRuntime, ended?: boolean): void;
};

/**
 * How a crewmate stops (docs/architecture.md section 2): the first mate's and
 * the captain's stop and cancel with the record each leaves, the end of a task
 * cancelled or failed, and the stops an account or a computer that goes
 * brings. `CrewSessions` builds it and keeps its public doors.
 */
export class CrewStops {
  constructor(
    private readonly core: CrewCore,
    private readonly calls: SessionCalls,
  ) {}

  /**
   * The lifecycle control plane (interrupt_crewmate, the Firstmate's tool;
   * the shell's abort is a cancel). An interrupt's receipt is a feed line:
   * the tool that asked for it already said it happened. `approvalEnded`
   * says this stop is what revoked the kept merge approval.
   */
  async interruptCrewmate(
    taskId: string,
    mode: "interrupt" | "cancel",
    source: InterruptSource = { actor: "firstmate", via: "tool", decision: null },
    closingSentence?: string,
  ): Promise<{ approvalEnded?: true }> {
    const ended = (revoked: boolean) => (revoked ? { approvalEnded: true as const } : {});
    if (mode !== "cancel" || !closingSentence)
      return ended(await this.interruptOnce(taskId, mode, source));
    // The first mate's cancel carries its sentence to the close it brings
    // about, now or when the stopped turn ends (INF-547), keyed by the
    // record the close names.
    const id = this.core.options.tasks.resolve(taskId)?.id ?? taskId;
    this.core.settling.closing.expectClosingSentence(id, closingSentence);
    let revoked: boolean;
    try {
      revoked = await this.interruptOnce(taskId, mode, source);
    } catch (caught) {
      this.core.settling.closing.forgetClosingSentence(id);
      throw caught;
    }
    // With no turn left to end, no later close will take it.
    if (!this.core.tasks.has(id)) this.core.settling.closing.forgetClosingSentence(id);
    return ended(revoked);
  }

  /** True when this stop or cancel is what revoked the task's kept merge approval. */
  private async interruptOnce(
    taskId: string,
    mode: "interrupt" | "cancel",
    source: InterruptSource,
  ): Promise<boolean> {
    let revoked = false;
    const note = (effect: InterruptEventData["effect"], error?: string) => {
      if (this.recordInterrupt(taskId, mode, source, effect, error)) revoked = true;
    };
    await this.stopOrCancel(taskId, mode, source, note);
    return revoked;
  }

  private async stopOrCancel(
    taskId: string,
    mode: "interrupt" | "cancel",
    source: InterruptSource,
    note: (effect: InterruptEventData["effect"], error?: string) => void,
  ): Promise<void> {
    // A start that runs behind the first mate's answer (INF-3060) has no
    // crewmate to stop until it has run: the stop or cancel waits for it,
    // then reaches the crewmate it started, or the record it left.
    const id = this.core.options.tasks.resolve(taskId)?.id ?? taskId;
    // What an earlier send let through waits for Start or the next send (`CrewFacts.admit`).
    this.core.facts.revokeSends(id);
    const behind = this.core.starts.startingBehind(id);
    if (behind && !this.core.tasks.get(taskId)) await behind.catch(() => undefined);
    // The close door: a cancel asked while a move holds the task's stay waits
    // for the move to land or stay, then reaches the crewmate where it runs.
    if (mode === "cancel" && this.core.options.tasks.stays.door(id, "close").kind === "wait")
      await this.core.options.tasks.stays.enter(id, "close");
    const task = this.core.tasks.get(taskId);
    // A stop or a cancel reaches the crewmate: its spark flies first.
    this.core.steer.announceReach(taskId);
    if (!task) {
      const record = this.core.options.tasks.get(taskId);
      if (!record) throw new Error(`Unknown task "${taskId}".`);
      // Already-closed work must not be relabelled cancelled (a second
      // cancel on a done row, including after a merge).
      if (record.status === "done") {
        note("already-done");
        return;
      }
      if (TaskService.isResumable(record)) {
        if (mode === "cancel") {
          note("cancelled-record");
          // A crewmate never cancels: its one interrupt is a review's stop.
          const actor = source.actor === "crewmate" ? "host" : source.actor;
          const closed = () => {
            this.core.options.broadcastEvent({
              type: "task_finished",
              taskId,
              status: "cancelled",
              title: record.title,
            });
            this.core.facts.broadcastCrewCounts();
            // As `finish` does: the record may be what a queued row, or an
            // active task's wait (FI3-250), is waiting on.
            void this.core.watch.sweepGates(this.core.now());
          };
          this.core.settling.closing.closeRecord(
            record.id,
            "cancelled",
            undefined,
            actor,
            undefined,
            closed,
          );
        } else {
          note("no-turn");
        }
        return;
      }
      throw new Error(`Task ${taskId} is already ${describeStatus(record)}.`);
    }
    if (mode === "cancel") {
      if (!task.turn.busy) {
        note("cancelled-idle");
        this.finish(task, "cancelled");
      } else if (!task.session) {
        task.turn.request("cancel");
        note("no-turn");
      } else {
        note("requested");
        const undo = task.turn.request("cancel");
        try {
          await task.session.abort();
          note("aborted-turn");
        } catch (caught) {
          undo();
          const error = caught instanceof Error ? caught.message : String(caught);
          note("abort-failed", error);
          throw caught;
        }
        // An abort asks the turn to stop; it never promises the turn ends.
        // A Claude client answers the steers it still holds in a turn of its
        // own, and a turn on another computer may never report its end, so
        // waiting for that end left a cancelled task running. The cancel
        // ends the task here, as a settle's stop does; the turn's own end,
        // whenever it comes, finds it gone (`finish`).
        this.finish(task, "cancelled");
      }
      return;
    }
    if (task.turn.busy && !task.turn.running) {
      task.turn.request("stop");
      note("requested");
      return;
    }
    if (task.turn.busy) {
      if (!task.session) {
        note("no-turn");
        return;
      }
      note("requested");
      const undo = task.turn.request("stop");
      // Read before the abort: the turn it ends may hand its next one in at once.
      const quiet = task.quietLevel > 0;
      try {
        await task.session.abort();
        note("aborted-turn");
        // A turn stopped after its quiet check counts toward the next quiet
        // wake's account, until the crewmate is at work again (`CrewToolHooks`).
        if (quiet) task.quietStops = (task.quietStops ?? 0) + 1;
        // A stop that found nothing running leaves no end to wait for: the
        // live session is asked at once (INF-2332).
        this.core.turns.confirmTurn(task);
      } catch (caught) {
        undo();
        const error = caught instanceof Error ? caught.message : String(caught);
        note("abort-failed", error);
        throw caught;
      }
      return;
    }
    note("no-turn");
  }

  /** The interrupt request or outcome's timeline event (R2 forward capture). */
  recordInterrupt(
    taskId: string,
    mode: "interrupt" | "cancel",
    source: InterruptSource,
    effect: InterruptEventData["effect"],
    error?: string,
  ): boolean {
    // An interruption withdraws the captain's kept merge approval (FI3-304), save a move
    // back to the backlog (INF-2114: a merge needs no turn) and Switch now, whose work carries on.
    const revoked =
      !source.backlog &&
      !source.switching &&
      this.core.settling.approvals.revokeMergeAuthorization(
        taskId,
        source.actor === "captain"
          ? saidPart("recordNoteMergeWhyCaptainInterrupted")
          : saidPart("recordNoteMergeWhyFirstMateInterrupted"),
      );
    try {
      this.core.options.tasks.turns.recordInterrupt(taskId, {
        actor: source.actor,
        mode,
        effect,
        via: source.via,
        decision: source.decision,
        error,
        ...(source.panel ? { panel: source.panel } : {}),
        ...(source.backlog ? { backlog: true as const } : {}),
      });
    } catch (caught) {
      console.warn("[crew] interrupt capture failed:", caught);
    }
    return revoked;
  }

  finish(task: TaskRuntime, status: "cancelled" | "failed", error?: string): void {
    // The turn a settle stopped ends before or after that settle's close,
    // as its backend goes. Either way the close keeps its own reason and
    // hands on what it carries - the captain's choice on an answer reaches
    // the first mate - so this end neither closes the record cancelled nor
    // purges what is queued about it (INF-721: a choice outranks a cancel).
    // The settle releases the runtime once the abort returns.
    if (task.turn.end === "settle") return;
    // A runtime no longer in the crew has ended already: a cancel ended it
    // when its abort returned, before the turn it stopped came to an end.
    // Ending it again would announce a second finish, and could close or
    // purge what a runtime now holding its place carries.
    if (this.core.tasks.get(task.id) !== task) return;
    // A finished task's background jobs die with it, quietly (R2).
    this.core.options.killJobs?.(task.id);
    // This is a terminal close, not an idle boundary: closeRecord retires
    // its cards without presenting work the captain can no longer answer.
    // Rows the final turn consumed reached the transcript; they are not
    // "never delivered" even when that turn failed - the failure op above
    // already reports it. What was still waiting on the lane is, and so is
    // a steer the session accepted that no turn took in.
    const unread = task.turn.running
      ? this.core.turns.undeliveredSteerRows(task)
      : [...task.turn.rows];
    if (task.session?.hasUnreadPrompt?.()) unread.push(...task.turn.promptRows());
    const rows = task.turn.takeRows();
    if (rows.length > 0) {
      this.core.options.inbox.ack(rows.filter((id) => !unread.includes(id)));
      this.core.options.inbox.reparkUndelivered(unread);
    }
    const undeliveredRows = this.core.options.inbox.allFor(task.id);
    if (undeliveredRows.length > 0) {
      // The task ended before its recorded guidance could become a turn.
      // Saying so is the whole point of recording it visibly - on the task's
      // own timeline, which keeps the guidance, and as one feed line; never
      // a Firstmate wake about a task that is closing (WI-5).
      this.core.watch.recordUndeliveredGuidance(
        task.id,
        task.title,
        status === "cancelled"
          ? saidPart("recordNoteCrewWhyTaskCancelled")
          : saidPart("recordNoteCrewWhyTaskFailed"),
        undeliveredRows,
      );
    }
    this.calls.releaseSession(task, true);
    this.core.tasks.delete(task.id);
    this.core.settling.locks.turnEnded(task.id);
    this.core.options.personal?.endLiveTask(task.id);
    // A record another close already ended keeps its own reason; the turn's
    // end must not relabel it. Either way nothing queued about the task
    // survives.
    const record = this.core.options.tasks.get(task.id);
    if (record && (record.status === "open" || record.status === "active")) {
      // A typed backend's session failure has no class: it is never read as
      // a sign-in or an allowance from its words (a client exit is a session
      // failure, docs/quota.md "Typed cut-offs").
      const typed = task.session?.controlProfile.failureSignals === "typed" ? {} : undefined;
      this.core.settling.closing.closeRecord(task.id, status, error, "host", typed, () =>
        this.tellFinished(task, status, error),
      );
    } else {
      this.core.options.inbox.purgeTask(task.id);
      this.tellFinished(task, status, error);
    }
  }

  /** What follows a crewmate's cancelled or failed end, once its record is closed (`finish`). */
  private tellFinished(
    task: TaskRuntime,
    status: "cancelled" | "failed",
    error: string | undefined,
  ): void {
    if (status === "failed") {
      // After the purge and straight to the Firstmate: the task is closed,
      // so a triage wake would be set aside unread (WI-2), and a terminal
      // failure is the captain's to hear.
      const merged = mergingClose(this.core.options.tasks.get(task.id)?.closedReason);
      const questions = questionsLostBy(this.core.options.tasks, task.id);
      this.core.hooks().notifyOp(
        {
          facts: {
            kind: "task-failed",
            task: { id: task.id, title: task.title },
            error: capWithOverflow(error ?? "unknown error", "task-failed"),
            ...(merged ? { merged: true as const } : {}),
            ...(questions.length ? { questions } : {}),
          },
        },
        "agent",
        task.id,
      );
    }
    this.core.options.broadcastEvent({
      type: "task_finished",
      taskId: task.id,
      status,
      title: task.title,
      ...(error ? { error } : {}),
    });
    this.core.facts.broadcastCrewCounts();
    // A finished task may be the gate a queued row waits on (R1).
    void this.core.watch.sweepGates(this.core.now());
  }

  stopRuntime(taskId: string): Promise<void> | undefined {
    const runtime = this.core.tasks.get(taskId);
    if (!runtime) return undefined;
    runtime.turn.request("settle");
    return (async () => {
      await runtime.session?.abort().catch(() => {});
      this.calls.releaseSession(runtime, true);
      this.core.tasks.delete(taskId);
    })();
  }

  /** Disconnect preserves task/session history and stops this account's work only. */
  async disconnectAccount(accountId: string): Promise<void> {
    const matching = [...this.core.tasks.values()].filter((task) => task.accountId === accountId);
    for (const task of matching) {
      this.core.options.killJobs?.(task.id);
      await this.interruptCrewmate(task.id, "interrupt", {
        actor: "captain",
        via: "shell",
        decision: null,
      });
    }
  }

  /** The shell's abort: the captain cancelling directly, not through the Firstmate. */
  async abort(taskId: string): Promise<void> {
    await this.interruptCrewmate(taskId, "cancel", {
      actor: "captain",
      via: "shell",
      decision: null,
    }).catch(() => {});
  }

  /**
   * A computer that runs work is being removed (docs/devices.md, "Remove"):
   * each task started there stops, as the captain's Stop stops one, and
   * this resolves once each one's record is closed. One whose computer is
   * out of reach cannot end its turn there, so it stops here at once, and
   * so does one still open after `boundMs`. A task that has not started
   * follows its project instead (`TaskPlacement.projectMoved`), and one the
   * captain said runs there follows its parent's or its project's again.
   */
  async stopTasksOn(deviceId: string, boundMs = 60_000): Promise<void> {
    for (const taskId of this.core.options.tasks.placement.forgetRunsOn(deviceId))
      this.core.placement.runsOnChanged(taskId);
    const source: InterruptSource = { actor: "captain", via: "shell", decision: null };
    const started = this.core.options.tasks
      .listLive()
      .filter(
        (record) =>
          record.deviceId === deviceId &&
          Boolean(
            record.placement ||
              record.branch ||
              record.sessionFile ||
              this.core.tasks.has(record.id),
          ),
      )
      .map((record) => record.id);
    const stopHere = (taskId: string) => {
      const task = this.core.tasks.get(taskId);
      if (!task) {
        const record = this.core.options.tasks.get(taskId);
        if (record?.placement && !TaskService.isClosed(record))
          this.core.settling.closing.closeRecord(taskId, "cancelled", undefined, "captain");
        return;
      }
      this.recordInterrupt(taskId, "cancel", source, "requested");
      this.finish(task, "cancelled");
    };
    for (const taskId of started) {
      if (this.core.tasks.has(taskId) && this.core.facts.outOfReach(taskId)) {
        stopHere(taskId);
        continue;
      }
      await this.interruptCrewmate(taskId, "cancel", source).catch(() => stopHere(taskId));
    }
    const open = () =>
      started.filter((taskId) => {
        const record = this.core.options.tasks.get(taskId);
        return record !== undefined && !TaskService.isClosed(record);
      });
    if (open().length === 0) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        off();
        resolve();
      };
      const off = this.core.options.tasks.onChange(() => {
        if (open().length === 0) done();
      });
      const timer = setTimeout(() => {
        for (const taskId of open()) stopHere(taskId);
        done();
      }, boundMs);
      timer.unref?.();
    });
  }
}
