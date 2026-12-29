import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import type { PlacedHost } from "../placed/crewMachines";
import { onConversationTurn } from "../session/conversationTurns";
import { bindTools } from "../session/tools";
import { carryOnWords } from "../tasks/recordActivity";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { forgetServedFacts } from "./crewServedFacts";
import { premiumWaitServed } from "./premiumHold";

type PlacedSessionCore = Pick<
  CrewCore,
  | "options"
  | "tasks"
  | "moves"
  | "sessions"
  | "restarts"
  | "facts"
  | "turns"
  | "watch"
  | "now"
  | "toolHooks"
  | "openReviewOf"
  | "disposed"
>;

export class CrewSessionPlacement {
  constructor(
    private readonly core: PlacedSessionCore,
    private readonly letGoAfterTurn: (taskId: string, held: TaskRuntime) => void,
  ) {}

  /**
   * A task that runs on a computer that runs work, whose conversation no
   * crewmate here holds - this Mac restarted, and that computer runs its
   * turn or asks about it first - opens here now (src/core/placed/).
   * Never while a move holds the task's stay: that computer let go of the
   * conversation for the move, and what it says now, such as its client's
   * end, is refused at the conversation door (`placed-adoption`,
   * docs/helper/stay-holder.md).
   */
  async adoptPlaced(taskId: string): Promise<void> {
    if (this.core.tasks.get(taskId)?.session) return;
    const record = this.core.options.tasks.get(taskId);
    if (!record?.deviceId || !TaskService.isResumable(record))
      throw new Error(`Task ${taskId} does not run on another computer.`);
    await this.core.sessions.resumeTask(taskId, "placed-adoption");
  }

  /**
   * A task's conversation opened again on the computer that runs it, after
   * that computer restarted (src/core/placed/), in the session this crewmate
   * holds: one that started over there is carried into its new
   * conversation as an open carries it, before its lane goes on.
   */
  placedReopened(taskId: string): void {
    // What it holds there now took words: nothing there is refused any more.
    this.core.moves.openedThere(taskId);
    const task = this.core.tasks.get(taskId);
    if (task?.session) {
      // The conversation there may have started over, or folded while that
      // computer could not say so, under the session held here: its next
      // turn is told its directions again (`crewDirections.ts`).
      forgetServedFacts(task);
      if (task.turn.busy && !this.core.restarts.observing(taskId)) {
        this.core.restarts.observe(taskId);
        this.core.restarts.recordRestartOutcome(
          taskId,
          "waiting",
          "its computer reopened and has not confirmed a new request yet",
        );
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: carryOnWords([{ key: task.key, title: task.title }]),
        });
      }
      this.core.sessions.carryRestart(task, this.core.facts.machineOf(taskId), task.session);
    }
  }

  /**
   * The model a conversation opening again on `machine` - after that
   * computer restarted, or a turn ended that an open found running there -
   * asks for, when the one it had left every level: routed again among
   * that computer's models, with the move recorded only once a
   * conversation opened on it (`TaskMoves.routeAgainIfLeft`), "wait" when
   * none can take it and "stale" when the task is no longer that
   * computer's. Undefined keeps the one it opened with.
   */
  reopenModel(
    taskId: string,
    machine: string,
    attach: boolean,
  ): ReturnType<NonNullable<PlacedHost["reopenModel"]>> {
    // A part's named model now at premium without its program's ask opens no new conversation.
    if (premiumWaitServed(this.core.options, taskId)) return Promise.resolve("wait");
    // Answered at once when nothing can have left, so a reopen that keeps
    // its model sends its open as soon as it would have without routing.
    if (!this.core.moves.mayRouteAgain(taskId)) return undefined;
    return this.core.moves.routeAgainIfLeft(taskId, { machine, attach }).then((routed) => {
      if (!routed || routed === "wait" || routed === "stale") return routed;
      return {
        model: routed.model,
        ...(routed.binding ? { accountId: routed.binding } : {}),
        thinking: { level: routed.thinkingLevel, ...(routed.quick ? { quick: true } : {}) },
        commit: routed.commit,
        passOver: routed.passOver,
      };
    });
  }

  /**
   * A task's conversation did not open again on its computer in the
   * session this crewmate holds (`PlacedHost.letGo`): the crewmate lets it
   * go, so its next turn opens a new one by the ordinary resume, once a
   * turn it was in has ended.
   */
  placedLetGo(taskId: string, held?: TaskRuntime, now?: boolean): void {
    const task = this.core.tasks.get(taskId);
    if (!task || task.turn.closing || (held && task !== held)) return;
    // A turn still out ends first through its own end - taken, failed or
    // given back to the lane - so none of its rows is lost with the session;
    // it goes as that turn ends, before words given back start another on it.
    // Asked to go only now, it stays held instead.
    if (task.turn.busy) {
      if (!now) this.core.turns.atTurnOver(task, () => this.letGoAfterTurn(taskId, task));
      return;
    }
    this.core.sessions.releaseSession(task);
    this.core.tasks.delete(taskId);
    this.core.facts.broadcastCrewCounts();
    // Words its turn gave back unspent go to the conversation the task opens next.
    void this.core.watch.sweepTaskLane(taskId, this.core.now());
  }

  /**
   * A project's folder moved from `from` to `to` and these tasks came along:
   * an open crewmate in a working copy of its own goes on as it is, a running
   * turn included, since that copy stayed where it was. One that works in the
   * folder itself was opened in a folder that is gone, so its conversation is
   * let go, after the turn it is in, and opens again in the new place.
   */
  followFolder(taskIds: readonly string[], from: string, to: string): void {
    for (const id of taskIds) {
      const workspace = this.core.tasks.get(id)?.workspace;
      if (workspace?.repoDir !== from) continue;
      workspace.repoDir = to;
      if (workspace.cwd !== from) continue;
      workspace.cwd = to;
      this.placedLetGo(id);
    }
  }

  /** The review verdict the task's crewmate knew at its newest report (`PlacedHost.reportHeard`). */
  reportHeard(taskId: string): number | undefined {
    return this.core.tasks.get(taskId)?.explicitHeard;
  }

  /** A report kept before this Mac restarted keeps the verdict known as it was made (`PlacedHost.reportReplayed`). */
  reportReplayed(taskId: string, heard: number | undefined): void {
    const task = this.core.tasks.get(taskId);
    if (task) task.explicitHeard = heard;
  }

  /**
   * The tool names this task's crewmate binds now. Read at a reopen, so a
   * computer that restarted on a newer contract is given a version-gated
   * tool the conversation opened without.
   */
  toolsNow(taskId: string): readonly string[] | undefined {
    const task = this.core.tasks.get(taskId);
    if (!task) return undefined;
    const personal = this.core.facts.isPersonalTask(taskId)
      ? this.core.options.personal
      : undefined;
    return bindTools(CREWMATE_TOOLS, this.core.toolHooks.crewmateHooks(task, personal)).map(
      (tool) => tool.name,
    );
  }

  /**
   * A closed task's work came home from the computer that ran it
   * (`PlacedCopies.retire`): the ready sweep starts any task that waited to
   * branch from it (`heldForSourceHome`).
   */
  placedWorkHome(): void {
    void this.core.watch.sweepGates(this.core.now());
  }

  /**
   * These tasks' computer is in reach again and caught up: what waited on
   * their lanes goes now, one lane per turn of the main thread, and a start
   * that waited for it may start. With `ahead`, only the lanes go on
   * (`PlacedHost.caughtUp`).
   */
  placedCaughtUp(taskIds: readonly string[], ahead = false): void {
    // An open settling after the home quit: the task record may be closed already.
    if (this.core.disposed()) return;
    for (const taskId of taskIds) {
      if (this.core.options.tasks.get(taskId)?.status !== "active") continue;
      // Rows a restart here left in flight that no turn there took: the
      // computer never started them, so they go again.
      const holding = new Set(this.core.tasks.get(taskId)?.turn.rows ?? []);
      const stranded = this.core.options.inbox
        .inFlight(taskId)
        .filter((row) => !holding.has(row.id))
        .map((row) => row.id);
      // Before any lane waits its turn: a steer sent meanwhile puts rows in
      // flight that no turn holds yet, and they are not stranded.
      this.core.options.inbox.reparkUndelivered(stranded);
      void onConversationTurn(taskId, async () => this.placedSettled(taskId));
    }
    if (ahead) return;
    void this.core.watch.sweepGates(this.core.now());
    this.core.facts.broadcastCrewCounts();
  }

  /** One task's conversation finished opening while its computer is caught up (`PlacedHost.settled`). */
  placedSettled(taskId: string): void {
    if (this.core.disposed() || this.core.options.tasks.get(taskId)?.status !== "active") return;
    void this.core.watch.sweepTaskLane(taskId, this.core.now());
    // Its review's lane may have waited for this one (`ReviewReads.awaitsBuilder`).
    const review = this.core.openReviewOf(taskId);
    if (review?.status === "active")
      void onConversationTurn(review.id, async () => {
        if (!this.core.disposed()) await this.core.watch.sweepTaskLane(review.id, this.core.now());
      });
  }
}
