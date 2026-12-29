import { englishOf, type Said, said, saidLine } from "@shared/i18n/said";
import type { LoadDemand } from "@shared/load";
import type { ReasoningChoice } from "@shared/modelSlots";
import type { EffortSwitch, ModelSwitch } from "@shared/modelSwitch";
import {
  type AwayCopy,
  type CommittedPlacement,
  type ComputerMove,
  type HomeCopy,
  type HoursWatch,
  type LineKeep,
  type LinePlace,
  type MoveCancel,
  type PlacementSnapshot,
  type PlacementWait,
  placementReasonNote,
  placementSnapshotSchema,
  UNCOMPARED_WAIT,
} from "@shared/placement";
import type { Reasoning } from "@shared/reasoning";
import type { RepoView } from "@shared/repos";
import { type HostStamp, stampOnto, type WorkShape } from "@shared/routingPolicy";
import type { RunsIn } from "@shared/runsIn";
import type { MoveEnding, StayHold, StayTaker } from "@shared/workStay";
import type { TaskGate, TaskRecord } from "../storage/taskRecords";
import { keptWorkSaid } from "../workspace/workspaceRefs";
import { TaskGraphRefusal } from "./taskGraph";
import { runsInOf } from "./taskRunsIn";
import { TaskService } from "./taskService";
import { type TaskWriter, withShapeKey } from "./taskWriter";

/** A task's stay, as `TaskPlacement.stayOf` reads it. */
export type TaskStay = { stay: number; on: string | null };

/**
 * Where a task's work runs and what its start waits on there: its computer
 * and a move to another one, its account, the placement a start waits for,
 * its gate and its working copy. Reached as `tasks.placement`.
 */
export class TaskPlacement {
  /**
   * Told after a write that may have given back or ended a task's stay, so
   * what waits behind it goes on (`StayHolder.settle`).
   */
  stayChanged: (id: string) => void = () => {};

  constructor(private readonly writer: TaskWriter) {}

  /**
   * The task's stay now (docs/helper.md, "A task's stay"): its number, 0
   * before its first start, and the computer it is on, by its device id or
   * null for the first mate's own.
   */
  stayOf(id: string): TaskStay {
    const execution = this.writer.store.execution;
    if (!execution.exists()) return { stay: 0, on: null };
    const { stay, stayOn } = execution.stayOf(id);
    return { stay, on: stayOn };
  }

  /**
   * Where the task's stay stands (docs/helper/stay-holder.md): its
   * number, `open`, `ending` with what took it, or `ended`. A home without
   * the state columns reads every stay as open.
   */
  stayHold(id: string): StayHold {
    const execution = this.writer.store.execution;
    if (!execution.exists()) return { stay: 0, state: "open" };
    return execution.stayHold(id);
  }

  /** The tasks whose stay `taker` holds now, by id. */
  staysTakenBy(taker: StayTaker): string[] {
    const execution = this.writer.store.execution;
    return execution.exists() ? execution.takenBy(taker) : [];
  }

  /**
   * `taker` takes the task's stay, which then accepts no other work until it
   * is given back or ended; true when it was open and is taken now. A move
   * takes it at its safe pause, a close or a discard as it begins.
   */
  takeStay(id: string, taker: StayTaker): boolean {
    let taken = false;
    this.writer.write(() => {
      const execution = this.writer.store.execution;
      if (!execution.exists() || execution.stayHold(id).state !== "open") return;
      execution.setStayState(id, "ending", taker);
      taken = execution.stayHold(id).state === "ending";
    })();
    return taken;
  }

  /**
   * Gives the stay `taker` took back open, the same stay, as a move that
   * ended before its commit or a close that did not close does; true when it
   * was `taker`'s. A stay another took, or one already open, is left as it is.
   */
  giveStayBack(id: string, taker: StayTaker): boolean {
    let given = false;
    this.writer.write(() => {
      const execution = this.writer.store.execution;
      if (!execution.exists()) return;
      const hold = execution.stayHold(id);
      if (hold.state !== "ending" || hold.taker !== taker) return;
      execution.setStayState(id, "open", null);
      given = true;
    })();
    if (given) this.stayChanged(id);
    return given;
  }

  /**
   * At boot: a close or a discard lives only in the process that ran it, so
   * a stay one holds was left by a quit or a crash mid-close. Its task's
   * record says how far the close got: a closed task's stay ends, any other
   * opens again, the same stay. A move's stay is the move's own recovery's
   * (`ComputerMoves.driveComputerMoves`).
   */
  recoverInterruptedCloses(): void {
    const execution = this.writer.store.execution;
    if (!execution.exists()) return;
    for (const taker of ["close", "discard"] as const)
      for (const id of execution.takenBy(taker)) {
        const record = this.writer.store.get(id);
        if (record && TaskService.isClosed(record)) this.endStay(id);
        else this.giveStayBack(id, taker);
      }
  }

  /**
   * The task closed: its stay ended. Until a start opens it again only the
   * close's own working copy orders go in it (`STAY_ACTORS`, `afterEnd`).
   */
  endStay(id: string): void {
    this.writer.write(() => {
      const execution = this.writer.store.execution;
      if (!execution.exists()) return;
      // A task that never started has no stay to end.
      const hold = execution.stayHold(id);
      if (hold.stay === 0 && hold.state === "open") return;
      execution.setStayState(id, "ended", null);
    })();
    this.stayChanged(id);
  }

  /** The task's last move's one ending, or undefined before one was written. */
  moveEnding(id: string): MoveEnding | undefined {
    const execution = this.writer.store.execution;
    if (!execution.exists()) return undefined;
    return execution.get(id).moveEnding ?? undefined;
  }

  /**
   * Ends a move that did not cross (docs/helper/move-ending.md):
   * in one write, the record's move becomes `next` (null when nothing is
   * left of it, `undoing` while what it made on its destination goes) with
   * its timeline line, the stay the move took is given back open, and the
   * move's one ending is written. Answers whether this call wrote the ending:
   * false when the same move already has one, which it then keeps.
   */
  endMoveStaying(
    id: string,
    input: {
      next: ComputerMove | null;
      ending: MoveEnding;
      line?: { text: string; said?: Said; actor: "captain" | "firstmate" | "host"; feed?: boolean };
      cancel?: MoveCancel;
      cancelled?: boolean;
    },
  ): boolean {
    let wrote = false;
    this.writer.write(() => {
      this.setComputerMove(id, input.next, input.line, input.cancel, input.cancelled);
      this.giveStayBack(id, "move");
      wrote = this.writeMoveEnding(id, input.ending);
    })();
    return wrote;
  }

  /**
   * Writes `ending` unless the same move already has one; true when written,
   * and for a record that keeps no execution row, where nothing can be
   * compared.
   */
  writeMoveEnding(id: string, ending: MoveEnding): boolean {
    let wrote = true;
    this.writer.write(() => {
      const execution = this.writer.store.execution;
      if (!execution.exists()) return;
      if (execution.get(id).moveEnding?.move === ending.move) {
        wrote = false;
        return;
      }
      execution.setMoveEnding(id, ending);
    })();
    return wrote;
  }

  /** `stayOf` for each of `ids` in one read; a task with no number yet reads stay 0. */
  staysOf(ids: readonly string[]): Map<string, TaskStay> {
    const execution = this.writer.store.execution;
    const stays = new Map<string, TaskStay>(ids.map((id) => [id, { stay: 0, on: null }]));
    if (!execution.exists()) return stays;
    for (const [id, { stay, stayOn }] of execution.staysOf(ids))
      stays.set(id, { stay, on: stayOn });
    return stays;
  }

  /**
   * A task's conversation changed between its builder and a repair
   * (INF-10951 part 2, `repairLane.ts`): the record names the model and
   * account the conversation about to open runs on, and its resume pointer
   * the conversation it reopens; a fresh one's open records its own.
   */
  recordConversation(
    id: string,
    input: {
      model?: { provider: string; id: string };
      accountId?: string | null;
      sessionFile?: string;
    },
  ): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      this.writer.mustGet(id);
      this.writer.patch(id, {
        ...(input.model ? { model: `${input.model.provider}/${input.model.id}` } : {}),
        ...(input.accountId !== undefined ? { accountId: input.accountId } : {}),
        ...(input.sessionFile !== undefined ? { sessionFile: input.sessionFile } : {}),
        updatedAt: at,
      });
    });
    run();
  }

  /**
   * A started task moved to another provider between turns (INF-849): the
   * record names the model and account that serve it from here on, and one
   * timeline row and feed line, written as whoever asked, says so - the
   * host when the task routed again on its own because its model left every
   * level. Its key, branch, working copy and history stay.
   */
  recordMove(
    id: string,
    input: {
      model: { provider: string; id: string };
      accountId: string | null;
      actor: "captain" | "firstmate" | "host";
      text: string;
      /** The line as a fact beside its English (docs/i18n.md, "Saved facts"). */
      said?: Said;
      data: Record<string, unknown>;
      /**
       * The switch's choice kept on the shape, so a later repair or reopen
       * routes the same way: each key given is written, undefined clearing it.
       */
      choice?: Partial<Pick<WorkShape, "override_model_id" | "premium_ask" | "level_ask">>;
    },
  ): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      // The switch that waited for this moment is spent in the same write.
      let shape = withShapeKey(record.shape, "model_switch", undefined);
      for (const key of ["override_model_id", "premium_ask", "level_ask"] as const)
        if (input.choice && Object.hasOwn(input.choice, key))
          shape = withShapeKey(shape, key, input.choice[key] as never);
      this.writer.patch(id, {
        model: `${input.model.provider}/${input.model.id}`,
        accountId: input.accountId,
        ...(record.shape || input.choice ? { shape } : {}),
        updatedAt: at,
      });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor,
        kind: "note",
        text: input.text,
        data: { ...input.data, news: true, ...(input.said ? { said: input.said } : {}) },
        feed: true,
      });
    });
    run();
  }

  /**
   * A started task's move to another computer as it stands
   * (docs/helper.md, "Moving a started task"), or null once none does. A
   * `line` is one timeline row, and a feed line with `feed`, written as
   * whoever acted. Its key, branch, working copy and history stay.
   * A move set ends a cancel still waiting to be confirmed (`MoveCancel`):
   * the move asked again supersedes it. `cancel` keeps a cancel the
   * computer it leaves has not confirmed yet, in the same write that
   * clears the move. `cancelled` marks the clear as a cancel someone asked
   * for, never a move that ended on its own.
   */
  setComputerMove(
    id: string,
    move: ComputerMove | null,
    line?: { text: string; said?: Said; actor: "captain" | "firstmate" | "host"; feed?: boolean },
    cancel?: MoveCancel,
    cancelled?: boolean,
  ): void {
    const at = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      let shape = withShapeKey(record.shape, "computer_move", move ?? undefined);
      if (move || cancel) shape = withShapeKey(shape, "move_cancel", cancel);
      // Cancelling a move the app asked for the hours keeps the task where it
      // is until it closes, as Start now does: without this mark the next look
      // at its computer's hours would ask the same move again.
      const cancelledMove = cancelled ? record.shape?.computer_move : undefined;
      if (cancelledMove?.hours) shape = withShapeKey(shape, "hours_watch", { startNow: true });
      // The same for a wait: no later wait moves it off the computer it was kept on.
      if (cancelledMove?.hours || cancelledMove?.waited !== undefined)
        shape = withShapeKey(shape, "wait_move", {
          ...record.shape?.wait_move,
          stays: record.deviceId ?? null,
        });
      this.writer.patch(id, { shape, updatedAt: at });
      if (line)
        this.writer.addEvent({
          taskId: id,
          at,
          actor: line.actor,
          kind: "note",
          text: line.text,
          // A line in the app's words keeps its fact beside its English (docs/i18n.md, "Saved facts").
          data: {
            news: line.feed === true,
            ...(move ? { computerMove: move } : {}),
            ...(line.said ? { said: line.said } : {}),
          },
          feed: line.feed === true,
        });
    })();
  }

  /**
   * The captain's keep of the task in its computer's heavy-run line
   * (`WorkShape.line_kept`, docs/heavy-runs.md "A keep"), with its one feed
   * line, written as the first mate. A later keep replaces it.
   */
  keepInLine(id: string, keep: Omit<LineKeep, "at">, line: { text: string; said: Said }): void {
    const at = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const kept: LineKeep = { ...keep, at };
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "line_kept", kept),
        updatedAt: at,
      });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "firstmate",
        kind: "note",
        text: line.text,
        data: { news: true, lineKept: kept, said: line.said },
        feed: true,
      });
    })();
  }

  /**
   * A switch to another model waiting for its crewmate's turn to end
   * (docs/task-record.md, "Switching a started task to another model"), or
   * null once none waits. It replaces one already waiting. A `line` is one
   * timeline row in the Activity tab, never a feed line, written as whoever
   * acted. Returns the switch that waited before.
   */
  setModelSwitch(
    id: string,
    next: ModelSwitch | null,
    line?: { text: string; said?: Said; actor: "captain" | "firstmate" | "host" },
    /** A choice kept with no switch, as `recordMove`'s: each key given is written. */
    choice?: Partial<Pick<WorkShape, "override_model_id" | "premium_ask" | "level_ask">>,
  ): ModelSwitch | undefined {
    const at = this.writer.now();
    let before: ModelSwitch | undefined;
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      before = record.shape?.model_switch;
      if (!before && !next && !choice) return;
      let shape = withShapeKey(record.shape, "model_switch", next ?? undefined);
      for (const key of ["override_model_id", "premium_ask", "level_ask"] as const)
        if (choice && Object.hasOwn(choice, key))
          shape = withShapeKey(shape, key, choice[key] as never);
      this.writer.patch(id, { shape, updatedAt: at });
      if (line)
        this.writer.addEvent({
          taskId: id,
          at,
          actor: line.actor,
          kind: "note",
          text: line.text,
          data: {
            news: false,
            ...(next ? { modelSwitch: next } : {}),
            ...(line.said ? { said: line.said } : {}),
          },
          feed: false,
        });
    })();
    return before;
  }

  /**
   * A change of effort waiting for its crewmate's turn to end
   * (docs/task-record.md, "Changing a started task's effort"), or null once
   * none waits. It replaces one already waiting. A `line` is one timeline
   * row in the Activity tab, written as whoever acted, a feed line only
   * with `feed`; a line with `reasoning` says what the conversation opened
   * at, which the record's reasoning reads (`TaskDetail.reasoning`).
   * `effort` writes the task's own effort in the same write: Keep puts back
   * the one before, undefined clearing it.
   */
  setEffortSwitch(
    id: string,
    next: EffortSwitch | null,
    line?: {
      text: string;
      said?: Said;
      actor: "captain" | "firstmate" | "host";
      feed?: boolean;
      reasoning?: { model: string; reasoning: Reasoning };
    },
    effort?: {
      override_reasoning: ReasoningChoice | undefined;
      override_persistent?: true | undefined;
      persistent_since?: number | undefined;
    },
  ): void {
    const at = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (!record.shape?.effort_switch && !next && !effort && !line) return;
      let shape = withShapeKey(record.shape, "effort_switch", next ?? undefined);
      if (effort) {
        shape = withShapeKey(shape, "override_reasoning", effort.override_reasoning);
        shape = withShapeKey(shape, "override_persistent", effort.override_persistent);
        shape = withShapeKey(shape, "persistent_since", effort.persistent_since);
      }
      this.writer.patch(id, { shape, updatedAt: at });
      if (line)
        this.writer.addEvent({
          taskId: id,
          at,
          actor: line.actor,
          kind: "note",
          text: line.text,
          data: {
            news: line.feed === true,
            ...(next ? { effortSwitch: next } : {}),
            ...(line.reasoning ? { effortOpened: line.reasoning } : {}),
            ...(line.said ? { said: line.said } : {}),
          },
          feed: line.feed === true,
        });
    })();
  }

  /**
   * The start of the task's Persistent time budget (`persistent_since`):
   * `at` for its first request sent at Persistent, the saved start after,
   * so the deadline never moves while Persistent stays named.
   */
  persistentSince(id: string, at: number): number {
    let since = at;
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const saved = record.shape?.persistent_since;
      if (saved !== undefined) {
        since = saved;
        return;
      }
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "persistent_since", at),
        updatedAt: at,
      });
    })();
    return since;
  }

  /** Marks a move confirmed once the computer it leaves answered for it, when it is still the move `at` names. */
  confirmComputerMove(id: string, at: number): boolean {
    let confirmed = false;
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const move = record.shape?.computer_move;
      if (move?.phase !== "waiting" || move.at !== at || !move.unconfirmed) return;
      const { unconfirmed: _answered, ...rest } = move;
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "computer_move", rest),
        updatedAt: this.writer.now(),
      });
      confirmed = true;
    })();
    return confirmed;
  }

  /** Ends a cancel once the computer it stays on confirmed it, when it is still the cancel `at` names; `said` is its timeline line. */
  endMoveCancel(id: string, at: number, said: Said): boolean {
    let ended = false;
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.shape?.move_cancel?.at !== at) return;
      const now = this.writer.now();
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "move_cancel", undefined),
        updatedAt: now,
      });
      this.writer.addEvent({
        taskId: id,
        at: now,
        actor: "host",
        kind: "note",
        text: englishOf(said),
        data: { news: false, said },
        feed: false,
      });
      ended = true;
    })();
    return ended;
  }

  /**
   * The one commit of a move to another computer: the record names the
   * computer the task runs on now and its working copy there - a folder
   * here, or none here for a computer that runs work - and the move turns
   * to removing the copy it left. Its start's placement ends: it describes
   * where the task started. Refused for a closed task or one that already
   * runs on `deviceId`. It begins the task's next stay (`stayOf`), open,
   * and writes the move's one ending (`endMoveStaying`). Its line
   * is a quiet timeline row, never news or a feed line: a landed move is the
   * app's own step (INF-14952, part C).
   */
  commitComputerMove(
    id: string,
    input: {
      deviceId: string | null;
      repoDir: string;
      worktreeDir: string;
      branch: string;
      move: ComputerMove;
      actor: "captain" | "firstmate" | "host";
      text: string;
      /** The line's words as a saved fact (docs/i18n.md, "Saved facts"). */
      said?: Said;
      /** What it leaves on a computer out of reach, kept with the commit so a restart finds it. */
      awayCopy?: AwayCopy;
      /** The move's one ending, `landed`, written with the commit. */
      ending?: MoveEnding;
    },
  ): void {
    const at = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (TaskService.isClosed(record)) throw new Error("This task is closed.");
      if ((record.deviceId ?? null) === input.deviceId)
        throw new Error("This task already runs on that computer.");
      let shape = withShapeKey(record.shape, "computer_move", input.move);
      if (input.awayCopy)
        shape = withShapeKey(shape, "away_copies", [
          ...(record.shape?.away_copies ?? []).slice(-15),
          input.awayCopy,
        ]);
      // What this Mac brought home was the computer it left: the next one's starts afresh.
      shape = withShapeKey(shape, "home_copy", undefined);
      // A move the app asked keeps its hours mark, unpaused there; one the
      // captain asked names the computer, so neither the hours nor a wait
      // moves it on.
      const byApp = input.move.hours !== undefined || input.move.waited !== undefined;
      const watch = record.shape?.hours_watch;
      // Start now named no computer, so where the app moves the task its hours hold again.
      const { paused: _left, startNow: _began, ...unpaused } = watch ?? {};
      shape = withShapeKey(shape, "hours_watch", byApp && watch ? unpaused : undefined);
      const { stays: _stays, ...waits } = record.shape?.wait_move ?? {};
      shape = withShapeKey(shape, "wait_move", {
        ...waits,
        landed: at,
        ...(byApp ? {} : { stays: input.deviceId }),
      });
      this.writer.patch(id, {
        deviceId: input.deviceId,
        placement: null,
        repoDir: input.repoDir,
        worktreeDir: input.worktreeDir,
        branch: input.branch,
        workspaceState: "present",
        shape,
        updatedAt: at,
      });
      // The move's one commit begins the task's next stay, open, on the
      // computer it lands on, and writes the move's one ending.
      if (this.writer.store.execution.exists())
        this.writer.store.execution.advanceStay(id, input.deviceId);
      if (input.ending) this.writeMoveEnding(id, input.ending);
      this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor,
        kind: "note",
        text: input.text,
        data: {
          news: false,
          computerMove: input.move,
          ...(input.said ? { said: input.said } : {}),
        },
        feed: false,
      });
    })();
    this.stayChanged(id);
  }

  /**
   * What the app keeps of a started Automatic task for its computer's own
   * work hours (`WorkShape.hours_watch`, docs/helper/computer-work-hours.md),
   * null for nothing, with one Activity and feed line in the app's words
   * when given.
   */
  setHoursWatch(id: string, watch: HoursWatch | null, line?: { text: string; said: Said }): void {
    const at = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "hours_watch", watch ?? undefined),
        updatedAt: at,
      });
      if (line)
        this.writer.addEvent({
          taskId: id,
          at,
          actor: "host",
          kind: "note",
          text: line.text,
          data: { news: true, said: line.said },
          feed: true,
        });
    })();
  }

  /**
   * The app asks a move for the task's waiting heavy run
   * (`WorkShape.wait_move`): written before the ask, so a refused or lost ask
   * still counts and it asks at most once in `WAIT_MOVE_GAP_MS`. Quiet: the
   * ask itself writes the line.
   */
  waitMoveAsked(id: string, demand: LoadDemand): void {
    const asked = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "wait_move", {
          ...record.shape?.wait_move,
          asked,
          demand,
        }),
      });
    })();
  }

  /**
   * A task the work service on this same computer ran, taken over by the
   * first mate arriving here (docs/devices.md, "The work already there"):
   * it runs on this computer from now on, its working copy where it was and
   * its conversation file in its folder here. An open task with a
   * conversation opens a new one told what changed (`move`); one not
   * started goes back in line to start here; a closed one keeps only its
   * history. `line` is one timeline row, never a feed line.
   */
  takeOverHere(
    id: string,
    input: {
      worktreeDir: string;
      sessionFile?: string;
      accountId?: string | null;
      move?: ComputerMove;
      line?: Said;
    },
  ): void {
    const at = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      let shape = record.shape;
      if (input.move) {
        shape = withShapeKey(shape, "computer_move", input.move);
        shape = withShapeKey(shape, "home_copy", undefined);
      }
      this.writer.patch(id, {
        deviceId: null,
        placement: null,
        worktreeDir: input.worktreeDir,
        ...(input.worktreeDir && !TaskService.isClosed(record)
          ? { workspaceState: "present" as const }
          : {}),
        ...(input.sessionFile !== undefined ? { sessionFile: input.sessionFile } : {}),
        ...(input.accountId !== undefined ? { accountId: input.accountId } : {}),
        ...(shape !== record.shape ? { shape } : {}),
        updatedAt: at,
      });
      // Taken over here, it begins a stay on this computer: what the work
      // service here kept of it reads as an earlier stay's.
      if (this.writer.store.execution.exists()) this.writer.store.execution.advanceStay(id, null);
      if (input.line)
        this.writer.addEvent({
          taskId: id,
          at,
          actor: "host",
          kind: "note",
          text: englishOf(input.line),
          data: {
            news: false,
            said: input.line,
            ...(input.move ? { computerMove: input.move } : {}),
          },
          feed: false,
        });
    })();
  }

  /**
   * The task's move ended with it on `to`: every place its runs kept that no
   * line holds yet goes to `to`'s line (`WorkShape.line_places`), a later
   * move's end sending one not yet given to where the task runs then.
   * Answers the places as they stand. Quiet: no timeline row.
   */
  linePlacesDue(id: string, to: string): LinePlace[] {
    let due: LinePlace[] = [];
    this.writer.write(() => {
      const record = this.writer.store.get(id);
      const places = record?.shape?.line_places;
      if (!record || !places?.length) return;
      due = places.map((place) => ({ ...place, due: to }));
      if (places.every((place) => place.due === to)) return;
      this.writer.patch(id, { shape: withShapeKey(record.shape, "line_places", due) });
    })();
    return due;
  }

  /** The line places named `ids` are held by the line they went to, so they leave the task. */
  linePlacesGiven(id: string, ids: readonly string[]): void {
    this.writer.write(() => {
      const record = this.writer.store.get(id);
      const places = record?.shape?.line_places;
      if (!record || !places) return;
      const left = places.filter((place) => !ids.includes(place.id));
      if (left.length === places.length) return;
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "line_places", left.length ? left : undefined),
      });
    })();
  }

  /**
   * The commit this Mac just brought home of the branch of a task on a
   * computer that runs work, and when (`WorkShape.home_copy`): what a move
   * continues from if that computer is out of reach. Quiet: no timeline row.
   */
  recordHomeCopy(id: string, copy: HomeCopy): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.shape?.home_copy?.sha === copy.sha) return;
      this.writer.patch(id, { shape: withShapeKey(record.shape, "home_copy", copy) });
    })();
  }

  /**
   * What the task left on computers it moved off while they were out of
   * reach, as it stands now (`WorkShape.away_copies`); an empty list clears
   * it. A `line` is one timeline row, and a feed line with `feed`; a line in
   * the app's words keeps its fact beside its English (docs/i18n.md, "Saved facts").
   */
  setAwayCopies(
    id: string,
    entries: readonly AwayCopy[],
    line?: { text: string; said?: Said; feed?: boolean },
  ): void {
    const at = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "away_copies", entries.length ? [...entries] : undefined),
      });
      if (line)
        this.writer.addEvent({
          taskId: id,
          at,
          actor: "host",
          kind: "note",
          text: line.text,
          data: { news: line.feed === true, ...(line.said ? { said: line.said } : {}) },
          feed: line.feed === true,
        });
    })();
  }

  /**
   * The host's stamp and the tier it computes to (S3), written onto the
   * record as it stands (INF-416 piece F). The stamp carries only the
   * fields the host owns (`HOST_STAMP_FIELDS`); a model, a basis or any
   * other field a person owns stays, including one cleared while the
   * stamp was in flight. Deliberately quiet - a shape explains a routing
   * decision rather than being a state change, and it rides
   * `routing_decisions` for the audit either way.
   */
  recordShape(id: string, stamp: HostStamp, difficulty: TaskRecord["difficulty"]): void {
    const run = this.writer.write(() => {
      const current = this.writer.mustGet(id).shape ?? { kind: "unclear" as const };
      this.writer.patch(id, {
        shape: stampOnto(current, stamp),
        difficulty,
        updatedAt: this.writer.now(),
      });
    });
    run();
  }

  /**
   * The latest Automatic wait, on the record rather than in process memory,
   * so a restart keeps the words and does not say the line again. Not the
   * could-not-start notice. Null clears it once the task is no longer waiting.
   */
  setPlacementWait(id: string, wait: PlacementWait | null): void {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record) return;
      const shape = record.shape ?? { kind: "unclear" as const };
      const current = shape.placement_wait;
      if (wait === null) {
        if (!current) return;
        this.writer.patch(id, {
          shape: withShapeKey(shape, "placement_wait", undefined),
          updatedAt: this.writer.now(),
        });
        return;
      }
      // A wait saved before its fact was gains it when it is said again.
      if (
        current?.kind === wait.kind &&
        current.words === wait.words &&
        JSON.stringify(current.said) === JSON.stringify(wait.said)
      )
        return;
      this.writer.patch(id, {
        shape: {
          ...shape,
          placement_wait: {
            ...wait,
            since:
              current?.kind === wait.kind
                ? (current.since ?? this.writer.now())
                : this.writer.now(),
          },
        },
        updatedAt: this.writer.now(),
      });
    });
    run();
  }

  /**
   * The approved version of an earlier part this task's working copy starts
   * on (`shape.built_on`, docs/task-graph.md, "A part that starts at
   * approval"), written at its start and moved to a newer approved version
   * of that part once the task's version builds on it ("Following the part
   * under it", `followBase`). Quiet, like the placement wait.
   */
  setBuiltOn(id: string, builtOn: NonNullable<WorkShape["built_on"]>): void {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record) return;
      const shape = record.shape ?? { kind: "unclear" as const };
      this.writer.patch(id, {
        shape: { ...shape, built_on: builtOn },
        updatedAt: this.writer.now(),
      });
    });
    run();
  }

  /** Re-binding at a resume attachment point updates the account column. */
  setAccountId(id: string, accountId: string | null): void {
    const run = this.writer.write(() =>
      this.writer.patch(id, { accountId, updatedAt: this.writer.now() }),
    );
    run();
  }

  /** Evaluate against every durable pending reservation and commit in one writer transaction.
   * The callback is synchronous: no preparation or other asynchronous work can interleave.
   */
  commitPlacement(
    id: string,
    choose: (pending: readonly TaskRecord[]) => PlacementSnapshot | undefined,
  ): CommittedPlacement | undefined {
    return this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.placement && record.placement.reservation !== "ended") return record.placement;
      if (TaskService.isClosed(record) || record.branch || record.sessionFile) return undefined;
      const chosen = choose(this.writer.store.pendingPlacements());
      if (!chosen) return undefined;
      const snapshot = placementSnapshotSchema.parse(chosen);
      if (record.placement && snapshot.computerId !== record.placement.snapshot.computerId)
        throw new Error("A committed task cannot move to another computer.");
      const placement: CommittedPlacement = { snapshot, reservation: "pending" };
      this.writer.patch(id, {
        placement,
        deviceId: snapshot.computerId,
        ...(snapshot.acceptedFallback
          ? {
              shape: {
                ...(record.shape ?? { kind: "unclear" as const }),
                placement_fallback_accepted: true,
              },
            }
          : {}),
        updatedAt: this.writer.now(),
      });
      const reason = placementReasonNote(snapshot);
      this.writer.addEvent({
        taskId: id,
        at: this.writer.now(),
        actor: "host",
        kind: "note",
        text: reason.text,
        data: { news: true, ...reason.data },
        feed: true,
      });
      return placement;
    })();
  }

  pendingPlacements(): TaskRecord[] {
    return this.writer.store.pendingPlacements();
  }

  waitForPlacement(id: string, acceptedFallback: boolean, wait = UNCOMPARED_WAIT): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.status !== "open") return;
      const shape = record.shape ?? { kind: "unclear" as const };
      if (
        record.startPolicy === "when-ready" &&
        (!acceptedFallback || shape.placement_fallback_accepted)
      )
        return;
      this.writer.patch(id, {
        startPolicy: "when-ready",
        shape: { ...shape, ...(acceptedFallback ? { placement_fallback_accepted: true } : {}) },
        updatedAt: this.writer.now(),
      });
      this.writer.addEvent({
        taskId: id,
        at: this.writer.now(),
        actor: "host",
        kind: "note",
        text: wait.words,
        data: {
          ...(wait.said ? { said: wait.said } : {}),
          // A wait that queues the task says when its start was asked for (`requestHolds`).
          ...(record.startPolicy === "on-request" ? { startAsked: true, journal: true } : {}),
        },
        feed: false,
      });
    })();
  }

  beginPlacementPreparation(id: string): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (TaskService.isClosed(record)) throw new Error("This task is closed.");
      if (record.placement && !record.placement.preparationStarted)
        this.writer.patch(id, {
          placement: { ...record.placement, preparationStarted: true },
          updatedAt: this.writer.now(),
        });
    })();
  }

  /** Only the placement owner presents evidence of observation or completion. */
  releasePlacement(id: string, orderId: string, evidence: "observed" | "ended"): void {
    this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (
        !record?.placement ||
        record.placement.snapshot.orderId !== orderId ||
        record.placement.reservation !== "pending"
      )
        return;
      this.writer.patch(id, {
        placement: { ...record.placement, reservation: evidence },
        updatedAt: this.writer.now(),
      });
    })();
  }

  /**
   * The person at the computer Automatic chose said Not now to the task's
   * start (docs/managed-policy.md, "A yes on this computer"): the choice
   * and the computer it wrote go together, so the next start compares the
   * computers again rather than waiting bound to one it leaves out. Only
   * the order presented goes, and never from a task that holds a branch or
   * a conversation, which stays where it started.
   */
  clearPlacement(id: string, orderId: string): void {
    this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (
        !record?.placement ||
        record.placement.snapshot.orderId !== orderId ||
        record.branch ||
        record.sessionFile
      )
        return;
      this.writer.patch(id, { placement: null, deviceId: null, updatedAt: this.writer.now() });
    })();
  }

  /** Bind a computer before its first turn; a committed Automatic choice stays fixed. */
  setDevice(id: string, deviceId: string | null): void {
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.placement && record.placement.snapshot.computerId !== deviceId)
        throw new TaskGraphRefusal("A committed task stays on the computer it chose.");
      this.writer.patch(id, { deviceId, updatedAt: this.writer.now() });
    })();
  }

  /**
   * Where a starting task's commands run, saved with it: once it began it
   * keeps this answer, whatever its project says by then, since its folder
   * and its container were made for that one. A queued task's claim settled
   * it already (`TaskStarts.claimForDispatch`); this settles any other start.
   */
  settleRunsIn(id: string, repo: Partial<Pick<RepoView, "kind" | "runsIn">> | undefined): RunsIn {
    return this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const runsIn = runsInOf(record, repo);
      if (runsIn !== (record.runsIn ?? null))
        this.writer.patch(id, { runsIn, updatedAt: this.writer.now() });
      return runsIn;
    })();
  }

  /**
   * A computer that runs work is being removed: each live task's own Runs
   * on that names it is forgotten, as each project's moves home
   * (docs/helper.md, "A task's own Runs on"). Answers their ids.
   */
  forgetRunsOn(deviceId: string): string[] {
    const at = this.writer.now();
    const line = saidLine(said("recordNoteTaskRunsOnRemoved"));
    const run = this.writer.write(() =>
      this.writer.store.listByStatus("open", "active").flatMap((record) => {
        if (!record.shape || record.shape.runs_on_ask !== deviceId) return [];
        this.writer.patch(record.id, {
          shape: withShapeKey(record.shape, "runs_on_ask", undefined),
          updatedAt: at,
        });
        this.writer.addEvent({
          taskId: record.id,
          at,
          actor: "host",
          kind: "note",
          text: line.text,
          data: { news: true, said: line.said },
        });
        return [record.id];
      }),
    );
    return run();
  }

  /**
   * One computer's two entries became one (docs/devices.md, "One computer,
   * one entry"): each live task's own Runs on that names the entry that went
   * names the one kept instead. Answers their ids. A caller moving them for
   * another reason, such as carrying a computer's tasks on (docs/devices.md,
   * "Joined again"), passes the record `line` that says why.
   */
  moveRunsOn(
    from: string,
    into: string,
    words: string,
    line: string | Said = said("recordNoteTaskRunsOnOneRow", { computer: words }),
  ): string[] {
    // A line in the app's words is saved as a fact beside its English (docs/i18n.md, "Saved facts").
    const text = typeof line === "string" ? line : englishOf(line);
    const data = typeof line === "string" ? undefined : { said: line };
    const at = this.writer.now();
    const run = this.writer.write(() =>
      this.writer.store.listByStatus("open", "active").flatMap((record) => {
        if (!record.shape || record.shape.runs_on_ask !== from) return [];
        this.writer.patch(record.id, {
          shape: withShapeKey(record.shape, "runs_on_ask", into),
          updatedAt: at,
        });
        this.writer.addEvent({
          taskId: record.id,
          at,
          actor: "host",
          kind: "note",
          text,
          ...(data ? { data } : {}),
        });
        return [record.id];
      }),
    );
    return run();
  }

  /**
   * Re-hold an open row (a captain answer routed it to another wait), with
   * its status line as words, or as a fact the record words in the reader's
   * language.
   */
  setGate(id: string, gate: TaskGate | null, line?: string | Said): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      this.writer.patch(id, { gate, updatedAt: at });
      if (line) {
        this.writer.addEvent({
          taskId: id,
          at,
          actor: "host",
          kind: "status",
          text: typeof line === "string" ? line : englishOf(line),
          data: typeof line === "string" ? { gate } : { gate, said: line },
          feed: false,
        });
      }
    });
    run();
  }

  /**
   * Puts back the note of where a closed task's work was saved, found again
   * by its ref (`findLostSaves`), dated at the close it belongs to. Nothing
   * when the task was opened again or says it by now.
   */
  nameLostSave(id: string, save: { ref: string; sha: string }): void {
    this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record?.closedAt || !TaskService.isClosed(record)) return;
      if (this.writer.events.latestWithObject(id, "note", "saved")) return;
      // What the save held beside its commit went with the first note.
      const saved = keptWorkSaid({ ...save, dirty: false, unlandedCommits: 0 });
      const line = saidLine(said("recordNoteHostCopyRemoved", { saved }));
      this.writer.addEvent({
        taskId: id,
        at: record.closedAt,
        actor: "host",
        kind: "note",
        text: line.text,
        data: { saved: save, news: false, said: line.said },
        feed: false,
      });
    })();
  }

  /** The worktree is gone; the record and its session stay (D2). */
  markWorkspaceRemoved(id: string): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const placement = this.writer.mustGet(id).placement;
      if (placement) this.releasePlacement(id, placement.snapshot.orderId, "ended");
      this.writer.patch(id, { workspaceState: "removed", updatedAt: at });
      const line = saidLine(said("recordNoteTaskWorkingCopyRemoved"));
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "note",
        text: line.text,
        data: { news: false, said: line.said },
        feed: false,
      });
    });
    run();
  }
}
