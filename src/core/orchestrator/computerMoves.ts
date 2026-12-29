import { existsSync, mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, sep } from "node:path";
import { preparedPublicationRemote } from "@shared/contributions";
import { HERE, PLACE_SAID } from "@shared/deviceNames";
import {
  type ReaderLine,
  type Said,
  type SaidLine,
  type SaidPart,
  said,
  saidLine,
  saidPart,
  verbatim,
} from "@shared/i18n/said";
import { failureLine, failureSaid, SaidError } from "@shared/i18n/saidError";
import { type LeftoversReport, reportsAnything } from "@shared/leftoverPrograms";
import { AUTOMATIC_COMPUTER, type ComputerMove } from "@shared/placement";
import { agoWords, leftBehindSaid, moveOutOfReach } from "@shared/recordBar";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { MoveAnswer, MoveDestination, MoveOptions, TaskView } from "@shared/tasks";
import type { MoveEnding, StayHold } from "@shared/workStay";
import { seatTool } from "../axi/appToolWords";
import { computerBehind } from "../connection/contractChanges";
import {
  crewmateCardBodiesDir,
  crewmateEvidenceDir,
  crewmateSessionsDir,
  crewmateSourceCardsDir,
  crewmateTempDir,
} from "../paths";
import { errorText } from "../personal/errorText";
import {
  type ComputerSaid,
  hoursMoveAskedLine,
  hoursMovedLine,
  movePlace,
} from "../placed/hoursEnd";
import { MovedPlaces } from "../placed/movedPlaces";
import {
  leftCopyStays,
  noAnswer,
  noAnswerWaiting,
  noReadingWaiting,
  refusedKept,
  refusedNoLonger,
} from "../placed/moveReasons";
import { waitMoveLine } from "../placed/waitingMoves";
import { LOCAL_MACHINE_ID } from "../session/session";
import { conversationOf } from "../session/tokenFile";
import type { TaskRecord } from "../storage/taskRecords";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { TaskService } from "../tasks/taskService";
import { installSaid } from "../workspace/installText";
import type { LandingRefusal } from "../workspace/landingRehearsal";
import { defaultTaskBranch } from "../workspace/taskBranches";
import { bringTaskBranch } from "../workspace/taskClone";
import { type MovedFolders, packHomeCopy, packWork, unpackWork } from "../workspace/workMove";
import type { DependencyInstall } from "../workspace/workspaceService";
import { pathExists } from "../workspace/worktreeLink";
import { ANSWER_BOUND, ComputerMoveEligibility } from "./computerMoveEligibility";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { type MovePath, outcomeKind } from "./moveCrossing";
import { ModelWaitError } from "./moveErrors";
import { tellAwayCopies, tellHandedOver, tellLeftComputer } from "./moveTellings";
import { SourceConfirmations } from "./sourceConfirmations";
import { whoAsked } from "./switchLines";
import type { TaskMovesHost } from "./taskMoves";

/** A move step that threw past its own handling; the next tick tries it again. */
function warnMove(caught: unknown): void {
  console.warn("[crew] a move to another computer could not go on yet:", caught);
}

/** A destination as `readMoveOptions` reads it: `unanswered` when its refusal is that it did not answer. */
export type ReadDestination = MoveDestination & { unanswered?: true };

export type ReadMoveOptions =
  | Extract<MoveOptions, { ok: false }>
  | (Omit<Extract<MoveOptions, { ok: true }>, "destinations"> & {
      destinations: ReadDestination[];
    });

/**
 * A started task's moves to another computer (docs/helper.md, "Moving a
 * started task"): at a safe pause, with its key, branch, working copy and
 * record kept, and each standing move driven one step further on the shared
 * tick. Callers reach it through `TaskMoves`, which builds it and keeps
 * each public method.
 */
export class ComputerMoves {
  /** When each waiting move last asked the computer it leaves whether it answers (`sourceSilent`). */
  private readonly sourceAsked = new Map<string, number>();
  /** Waiting moves whose ask of the computer they leave is in flight (`sourceSilent`). */
  private readonly sourceAsking = new Set<string>();
  /** Waiting moves whose last pack on the computer they leave failed, so it is asked next. */
  private readonly packFailedThere = new Set<string>();
  /** Tasks whose move to another computer is being carried out now (`runComputerMove`). */
  private readonly computerMoving = new Set<string>();
  private readonly confirmations: SourceConfirmations;
  /** Tasks whose moved-off or unfinished copy is being removed now (`retireMovedSource`, `undoMovedDestination`). */
  private readonly clearingMoves = new Set<string>();
  /** In-flight moves, including reopening and source/destination cleanup, until their writes end. */
  private readonly computerMoveOperations = new Set<Promise<void>>();
  private readonly moveFact = Symbol("computer move facts");
  readonly eligibility: ComputerMoveEligibility;
  /** Set once the resource readings it needs are attached (`waitingMovesOf`); until then a move for a wait waits. */
  appMoveCheck: AppMoveCheck | undefined;
  /** Where heavy runs that left a line for a move go when it ends, and the crewmate's word of it. */
  private readonly movedPlaces: MovedPlaces;

  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: TaskMovesHost,
    /** `TaskMoves`' own moves to another model, which a move to another computer waits for. */
    private readonly models: {
      switchingModel(taskId: string): boolean;
      waitsForModel(taskId: string): boolean;
    },
  ) {
    this.eligibility = new ComputerMoveEligibility(options, {
      computerSaid: (id) => computerSaid(id, this.computerName(id)),
      now: () => host.now(),
      runtime: (id) => host.runtime(id),
      isPersonalTask: (id) => host.isPersonalTask(id),
      clientJobStart: (id) => host.clientJobStart(id),
      clientTaskCount: (id) => host.clientTaskCount(id),
      modelName: (model) => host.modelName(model),
      beingUpdated: (id) => host.beingUpdated(id),
      waitsOnAwaySource: (record) => this.waitsOnAwaySource(record),
      moveHoldsStay: (id) => movesHoldStay(options.tasks.stays.hold(id)),
      laneHeld: (id) => host.laneHeld(id),
      switchingModel: (id) => models.switchingModel(id),
    });
    const look = (id: string) => void this.runComputerMove(id).catch(warnMove);
    this.movedPlaces = new MovedPlaces({
      tasks: options.tasks,
      inbox: options.inbox,
      computerName: (id) => this.computerName(id),
      resend: (computer) => void options.moveChangedLine?.(computer),
      goesOn: (id) => this.goesOn(id),
    });
    this.confirmations = new SourceConfirmations(
      options,
      host,
      look,
      this.eligibility,
      (id, end) => {
        if (options.tasks.placement.writeMoveEnding(id, end)) this.movedPlaces.moveEnded(id, end);
      },
    );
  }

  isCrossing(taskId: string): boolean {
    return this.computerMoving.has(taskId);
  }

  /** Every move operation still writing, for the quit to wait on. */
  operations(): Iterable<Promise<void>> {
    return this.computerMoveOperations.values();
  }

  private waitsForModel(taskId: string): boolean {
    return this.models.waitsForModel(taskId);
  }

  /**
   * Where a started task could move now (docs/helper.md, "Moving a started
   * task"): the computer it runs on, and each other computer with why it
   * cannot take the task, when it cannot. A refusal is text.
   */
  async moveOptions(taskId: string): Promise<MoveOptions> {
    const read = await this.readMoveOptions(taskId);
    if (!read.ok) return read;
    return {
      ...read,
      destinations: read.destinations.map(({ unanswered: _unanswered, ...shown }) => shown),
    };
  }

  /**
   * `moveOptions`, each destination marked when its refusal is that it did
   * not answer, for the home move's Ready list, which names that computer
   * once instead of each task (docs/devices.md, "The Ready list").
   */
  async readMoveOptions(taskId: string, only?: ReadonlySet<string>): Promise<ReadMoveOptions> {
    const record = this.options.tasks.get(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const refused = this.moveRefusal(record);
    if (refused) return refusalOf(refused);
    const from = this.computerOf(record);
    const away = this.eligibility.isAway(from, record.id) ? await this.awayLine(record) : undefined;
    if (away && "refused" in away) return refusalOf(away.refused);
    const ids = [RUNS_ON_THIS_MAC, ...(this.options.machines?.computers() ?? [])].filter(
      (id) => id !== from && (only === undefined || only.has(id)),
    );
    const destinations: ReadDestination[] = [];
    for (const id of ids) {
      const refused = await this.eligibility.destinationRefusal(record, id);
      destinations.push({
        id,
        name: this.computerName(id),
        ...(refused ? { unavailable: refused.text } : {}),
        ...(refused?.said ? { unavailableSaid: refused.said } : {}),
        ...(refused?.unanswered ? { unanswered: true } : {}),
      });
    }
    return {
      ok: true,
      from: this.computerName(from),
      destinations,
      ...(away ? { leftBehind: away.line.text, leftBehindSaid: away.line.said } : {}),
    };
  }

  /**
   * What a move off a computer out of reach continues from - the commit of
   * the task's branch this Mac holds - and what stays behind, in one line;
   * a refusal naming the ways out when this Mac holds none of its commits.
   */
  private async awayLine(
    record: TaskRecord,
  ): Promise<{ head: string; at?: number; line: SaidLine } | { refused: SaidLine }> {
    const from = this.computerName(this.computerOf(record));
    const home = await this.options.machines?.homeCopy?.(record.id).catch(() => undefined);
    if (!home)
      return {
        refused: saidLine(
          said("crewmateMoveNoCommits", {
            task: `${record.key || record.id} "${record.title}"`,
            computer: from,
          }),
        ),
      };
    return {
      head: home.head,
      ...(home.at !== undefined ? { at: home.at } : {}),
      line: saidLine(
        leftBehindSaid(
          from,
          home.head,
          home.at !== undefined ? { at: home.at, now: this.host.now() } : undefined,
        ),
      ),
    };
  }

  /**
   * Move a started task to another computer (docs/helper.md, "Moving a
   * started task"): the record's Move to a computer, or move_task. It keeps
   * its key, branch, working copy, files and record. It moves at a safe
   * pause - its crewmate's turn over and nothing it started still running.
   * Its crewmate keeps working until then; the lane is held only once the
   * work starts crossing (`moveHoldsLane`). A refusal is text and changes nothing.
   */
  async requestComputerMove(
    taskId: string,
    ask: string,
    by: "captain" | "firstmate",
    keep: readonly string[] = [],
    leaveBehind = false,
    /** The card whose captain choice asked it (`ComputerMove.card`). */
    card?: string,
    /**
     * Why the app asks it itself: the work hours of the computer it runs on
     * ended (`ComputerMove.hours`), or its heavy run waited in that computer's
     * line (`ComputerMove.waited`), in minutes.
     */
    own?: AppMoveCause,
  ): Promise<MoveAnswer> {
    const record = this.options.tasks.get(taskId) ?? this.options.tasks.resolve(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    // A move waiting on a computer that went out of reach may go without it.
    const replacing = leaveBehind && this.waitsOnAwaySource(record);
    const refused = this.moveRefusal(record, replacing);
    if (refused) return refusalOf(refused);
    let to: string;
    try {
      to = this.host.placement.resolveRunsOn(ask);
    } catch (caught) {
      return refusalOf(failureLine(caught));
    }
    if (to === AUTOMATIC_COMPUTER)
      return { ok: false, text: `Name the computer ${handle} moves to.` };
    const from = this.computerOf(record);
    if (to === from)
      return refusalOf(
        saidLine(
          said("crewmateMoveAlreadyThere", {
            task: handle,
            computer: movePlace(to, this.computerName(to)),
          }),
        ),
      );
    const kept = [...new Set(keep.map((path) => path.trim()).filter(Boolean))];
    const outside = kept.find(
      (path) => isAbsolute(path) || path === ".." || normalize(path).startsWith(`..${sep}`),
    );
    if (outside)
      return {
        ok: false,
        text: `${handle} cannot move: ${outside} is outside its working copy; keep names files in it.`,
      };
    const unavailable = await this.eligibility.destinationRefusal(record, to);
    if (unavailable) return cannotMove(handle, unavailable);
    const fromName = this.computerName(from);
    const toName = this.computerName(to);
    // The captain's yes to leaving work behind asks that computer first: one
    // that is connected but refuses every order is as out of reach as one gone.
    if (leaveBehind && from !== RUNS_ON_THIS_MAC && !this.eligibility.isAway(from, record.id))
      await this.options.machines?.answers?.(from);
    // Off a computer out of reach, it continues from what this Mac holds,
    // and only once what stays behind was said and the move leaves it.
    const away = this.eligibility.isAway(from, record.id) ? await this.awayLine(record) : undefined;
    if (away && "refused" in away) return refusalOf(away.refused);
    if (away && !leaveBehind)
      return refusalOf({
        text: `${handle} did not move: ${moveOutOfReach(fromName)} ${away.line.text} Move it to ${toName} leaving that behind only on the captain's yes, or wait for ${fromName} to be back and it moves with everything.`,
        // When the commit was brought here nests a level too deep for this fact, so a window's words leave it out.
        said: said("crewmateMoveLeavesWork", {
          task: handle,
          from: fromName,
          left: saidPart("recordMoveLeavesBehind", {
            commit: away.head.slice(0, 7),
            computer: fromName,
          }),
          to: movePlace(to, toName),
        }),
      });
    if (away && kept.length)
      return {
        ok: false,
        text: `${handle} cannot move: keep names files in its working copy on ${fromName}, which is out of reach.`,
      };
    // Its rehearsal on the computer it moves to: a refusal there asks nothing of the computer it leaves.
    // What it serves is read as it last said: a computer just back may not
    // answer a fresh read yet, and the safe pause reads it fresh before anything is let go.
    let refusal: LandingRefusal | undefined;
    try {
      refusal = await this.eligibility.landingRefusal(record, to, from, away, false);
    } catch (caught) {
      const error = errorText(caught);
      return cannotMove(handle, saidLine(noAnswer(nameUnlessHome(to, toName), error)));
    }
    if (refusal) return cannotMove(handle, refusal);
    // The record may have moved on while the destination was read.
    const now = this.options.tasks.get(record.id);
    const again = now
      ? this.moveRefusal(now, replacing && this.waitsOnAwaySource(now))
      : verbatim(`Unknown task "${taskId}".`);
    if (again) return refusalOf(again);
    const who = whoAsked(by);
    const at = this.host.now();
    // A computer out of reach cannot answer; its move leaves it as it is.
    const answers = Boolean(this.options.moveChangedLine) && !away;
    this.options.tasks.placement.setComputerMove(
      record.id,
      {
        from,
        to,
        by,
        at,
        phase: "waiting",
        ...(answers ? { unconfirmed: true as const } : {}),
        ...(kept.length ? { keep: kept } : {}),
        ...(away
          ? { away: { head: away.head, ...(away.at !== undefined ? { at: away.at } : {}) } }
          : {}),
        ...(away && SourceConfirmations.mayList(now, from) ? { listed: true as const } : {}),
        ...(card ? { card } : {}),
        ...(own ? ("waited" in own ? own : { hours: own }) : {}),
      },
      own
        ? {
            ...("waited" in own
              ? waitMoveLine(
                  own.waited,
                  computerSaid(from, fromName),
                  computerSaid(to, toName),
                  "asked",
                )
              : hoursMoveAskedLine(computerSaid(from, fromName), computerSaid(to, toName))),
            actor: "host",
            feed: true,
          }
        : {
            text: away
              ? `${who} asked to move it from ${fromName}, out of reach, to ${toName}, leaving behind what only ${fromName} holds`
              : `${who} asked to move it from ${fromName} to ${toName}`,
            actor: by,
          },
    );
    this.host.broadcastCrewCounts();
    if (!(await this.confirmations.move(record.id, from, at)))
      return { ok: true, text: SourceConfirmations.unconfirmedMove(handle, toName, fromName) };
    const waiting = this.eligibility.pauseBlockers(record.id);
    // The answer comes before the move lands, so it says only that it was asked.
    return {
      ok: true,
      text: waiting.length
        ? `Asked to move ${handle} to ${toName}; it has not moved yet and moves once ${waiting.join(" and ")}. Messages to it wait from when its work starts crossing until it is open on ${toName}.`
        : away
          ? `Asked to move ${handle} to ${toName} from commit ${away.head.slice(0, 7)}, which ${HERE.this} holds; it has not moved yet, keeps its key, cards and branch, and leaves what only ${fromName} holds there.`
          : `Asked to move ${handle} to ${toName}; it has not moved yet, and keeps its key, branch, working copy and files.`,
    };
  }

  /**
   * The crew line's word on a started task whose computer is out of reach
   * (docs/helper.md, "Moving a task off a computer that is out of reach"):
   * what this Mac holds of it, and that a move on the captain's yes
   * continues it elsewhere. Undefined while its computer is in reach, or
   * it cannot move at all. Never a wake: the first mate reads it when
   * the captain asks about the task.
   */
  awayFact(record: TaskRecord): string | undefined {
    const from = this.computerOf(record);
    if (!this.eligibility.isAway(from, record.id)) return undefined;
    const waiting = this.waitsOnAwaySource(record);
    if (this.eligibility.moveBlocker(record, waiting)) return undefined;
    const name = this.computerName(from);
    const home = record.shape?.home_copy;
    const held = home
      ? `${HERE.This} holds its commit ${home.sha.slice(0, 7)}, brought here ${agoWords(home.at, this.host.now())}.`
      : `${HERE.This} has no record of which of its commits it holds.`;
    return `${moveOutOfReach(name)} ${held} On the captain's yes, ${seatTool("move_task")} with leave_behind continues it on another computer from what ${HERE.this} holds, leaving behind what only ${name} holds; without leave_behind, ${seatTool("move_task")} says what that is and moves nothing.${waiting ? " Its move asked earlier waits for that computer meanwhile." : ""}`;
  }

  /** A move waits on the computer it leaves, which is out of reach now, and leaves nothing behind yet. */
  private waitsOnAwaySource(record: TaskRecord): boolean {
    const move = record.shape?.computer_move;
    return (
      move?.phase === "waiting" &&
      !move.away &&
      !this.computerMoving.has(record.id) &&
      this.eligibility.isAway(move.from, record.id)
    );
  }

  async cancelComputerMove(taskId: string, by: "captain" | "firstmate"): Promise<MoveAnswer> {
    const record = this.options.tasks.get(taskId) ?? this.options.tasks.resolve(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    const move = record.shape?.computer_move;
    if (!move || move.phase === "undoing")
      return refusalOf(saidLine(said("crewmateMoveNone", { task: handle })));
    if (move.phase !== "waiting" || this.computerMoving.has(record.id))
      return refusalOf(
        saidLine(
          said("crewmateMoveTooLateToCancel", {
            task: handle,
            to: movePlace(move.to, this.computerName(move.to)),
          }),
        ),
      );
    return {
      ok: true,
      text: await this.confirmations.cancelMove(record.id, handle, move, by),
    };
  }

  /**
   * A task's move as its record shows it: whether it may move now, and the
   * move that stands with what still stops a safe pause (`TaskView`).
   */
  computerMoveFacts(record: TaskRecord): Pick<TaskView, "movable" | "computerMove"> {
    return this.options.tasks.projectedFact(record, this.moveFact, () =>
      this.eligibility.readComputerMoveFacts(record),
    );
  }

  computerOf(record: TaskRecord): string {
    return this.eligibility.computerOf(record);
  }

  computerName(id: string): string {
    return this.eligibility.computerName(id);
  }

  private moveRefusal(record: TaskRecord, replacing = false): ReaderLine | undefined {
    return this.eligibility.moveBlocker(record, replacing)?.();
  }

  private localMoveFolders(taskId: string): MovedFolders {
    const paths = this.options.paths;
    return {
      evidence: crewmateEvidenceDir(paths, taskId),
      "card-bodies": crewmateCardBodiesDir(paths, taskId),
      "source-cards": crewmateSourceCardsDir(paths, taskId),
      sessions: crewmateSessionsDir(paths, taskId),
      handover: join(crewmateTempDir(paths, taskId), HANDOVER_IN_DIR_NAME),
    };
  }

  /**
   * Every standing move to another computer goes one step further: one
   * waiting for a safe pause moves once nothing stops it, a commit's old
   * working copy is removed, and a copy a move that did not finish made is
   * removed. A move a quit cut off while its work crossed did not finish.
   * Runs on the shared tick and once at boot. The work crossing and the
   * new conversation's install run on their own, so a large pack or a long
   * install never holds the rest of the tick; `computerMoving` keeps a
   * later tick from starting either twice.
   */
  async driveComputerMoves(): Promise<void> {
    for (const record of this.options.tasks.listActive()) {
      this.confirmations.resume(record);
      const move = record.shape?.computer_move;
      if (this.computerMoving.has(record.id)) continue;
      // A stay a move took is given back by the step that ends it; one a
      // quit left taken while the move had not begun crossing (waiting) or
      // had nothing left (none) opens again, the same stay.
      if (move?.phase !== "moving" && move?.phase !== "undoing") this.giveBackTaken(record.id);
      if (!move) continue;
      if (move.phase === "waiting") void this.runComputerMove(record.id).catch(warnMove);
      else if (move.phase === "moving")
        await this.endUnfinishedMove(record.id, saidPart("crewmateMoveInterrupted"));
      else if (move.phase === "retiring" && (move.restartFrom !== undefined || move.preparing)) {
        // A reopen waiting for a model, or for its computer's update, goes
        // again once that wait ends.
        if (!this.waitsForModel(record.id) && !this.host.waitsForUpdate(record.id))
          void this.reopenMovedTask(record.id).catch(warnMove);
      } else if (move.phase === "retiring") await this.retireMovedSource(record.id);
      else await this.undoMovedDestination(record.id);
    }
    // A task closed meanwhile moves no further; what its move left goes with its close.
    for (const record of this.options.tasks.listWithComputerMove()) {
      if (!TaskService.isClosed(record)) continue;
      if (this.computerMoving.has(record.id)) continue;
      this.options.tasks.placement.setComputerMove(record.id, null);
    }
  }

  tellAwayCopies(taskId: string): void {
    tellAwayCopies(this.options, this, taskId);
  }

  tellLeftComputer(taskId: string, deviceId: string, report: LeftoversReport, order: string): void {
    tellLeftComputer(this.options, this, taskId, deviceId, report, order);
  }

  /**
   * Whether a waiting move off a computer in reach that answers nothing - it
   * refuses its roster read, or has caught up for no answer past
   * `ANSWER_BOUND` - stops here rather than packing there. That computer is
   * asked again while it refuses, after a pack there failed, and once per
   * `ANSWER_BOUND` past that bound from the ask. Its notice is said once,
   * on the move and its timeline, with the choice to move without what only
   * it holds (`waitsOnAwaySource`), and goes once that computer answers.
   */
  private async sourceSilent(move: ComputerMove, taskId: string): Promise<boolean> {
    if (move.away || move.from === RUNS_ON_THIS_MAC) return false;
    // A sweep meanwhile waits for the ask in flight rather than packing past it.
    if (this.sourceAsking.has(taskId)) return true;
    const machines = this.options.machines;
    const now = this.host.now();
    const last = this.sourceAsked.get(taskId);
    if (
      machines?.refusingSince?.(move.from) !== undefined ||
      this.packFailedThere.delete(taskId) ||
      (now - move.at >= ANSWER_BOUND && (last === undefined || now - last >= ANSWER_BOUND))
    ) {
      this.sourceAsked.set(taskId, now);
      this.sourceAsking.add(taskId);
      try {
        await machines?.answers?.(move.from);
      } finally {
        this.sourceAsking.delete(taskId);
      }
    }
    const record = this.options.tasks.get(taskId);
    const current = record?.shape?.computer_move;
    if (!record || current?.phase !== "waiting" || current.at !== move.at || current.away)
      return false;
    if (this.computerMoving.has(taskId)) return false;
    const fact = said("crewmateMoveSourceSilent", { computer: this.computerName(move.from) });
    const notice = saidLine(fact);
    // Out of reach, the move's own footer already says so.
    const silent =
      this.eligibility.isAway(move.from, taskId) &&
      (machines?.refusingSince?.(move.from) !== undefined ||
        machines?.catchingUpSince?.(move.from, taskId) !== undefined);
    if (!silent) {
      if (current.problem === notice.text)
        this.options.tasks.placement.setComputerMove(taskId, withProblem(current, undefined));
      return false;
    }
    if (current.problem !== notice.text)
      this.options.tasks.placement.setComputerMove(taskId, withProblem(current, notice), {
        ...notice,
        actor: "host",
      });
    return true;
  }

  /** Keep the whole lifetime, not just the task-id exclusion, for the quit to await. */
  private trackComputerMove(operation: Promise<void>): Promise<void> {
    const tracked = operation.finally(() => this.computerMoveOperations.delete(tracked));
    this.computerMoveOperations.add(tracked);
    return tracked;
  }

  /**
   * The move itself, at a safe pause: the crewmate's conversation is let
   * go, the work is packed where it runs - the branch's commits, what is
   * staged and what is not, the files git does not track and the task's own
   * folders - and unpacked on the destination, checked against what left.
   * Then the record names the destination once, which begins the task's
   * next stay (docs/helper.md, "A task's stay"), a new conversation opens there with the
   * brief and where the earlier conversation is, and the old working copy
   * goes. A failure before that commit leaves the task where it was.
   */
  runComputerMove(taskId: string, stays?: () => void): Promise<void> {
    return this.trackComputerMove(
      this.options.tasks.stays
        .asHolder(taskId, () => this.runComputerMoveOperation(taskId))
        .then((started) => {
          if (!started) stays?.();
        }),
    );
  }

  /** Gives back open the stay this task's move took, when it holds one; the same stay. */
  private giveBackTaken(taskId: string): void {
    if (this.options.tasks.placement.giveStayBack(taskId, "move")) this.host.broadcastCrewCounts();
  }

  /** Resolves true once the move started carrying the work, false when it stays put for now. */
  private async runComputerMoveOperation(taskId: string): Promise<boolean> {
    if (this.computerMoving.has(taskId) || this.host.disposed()) return false;
    const record = this.options.tasks.get(taskId);
    let move = record?.shape?.computer_move;
    if (!record || move?.phase !== "waiting") return false;
    if (move.away && !this.eligibility.isAway(move.from, taskId)) {
      // Back in reach, it no longer leaves that computer as it is, so its line confirms it first.
      const { away: _back, listed: _was, ...whole } = move;
      move = this.options.moveChangedLine ? { ...whole, unconfirmed: true } : whole;
      this.options.tasks.placement.setComputerMove(taskId, move, {
        text: `${this.computerName(whole.from)} is back before it moved, so it moves with everything it holds there`,
        actor: "host",
      });
      if (move.unconfirmed && !(await this.confirmations.move(taskId, move.from, move.at)))
        return false;
      move = whole;
    }
    const away = move.away;
    if ((await this.sourceSilent(move, taskId)) || this.eligibility.pauseBlockers(taskId).length) {
      this.host.broadcastCrewCounts();
      return false;
    }
    // The ask above waited: a move another call started or changed meanwhile is that call's.
    const fresh = this.options.tasks.get(taskId)?.shape?.computer_move;
    if (fresh?.phase !== "waiting" || fresh.at !== move.at || fresh.unconfirmed) return false;
    if (this.computerMoving.has(taskId) || this.host.disposed()) return false;
    this.sourceAsked.delete(taskId);
    // The safe pause: the move takes the task's stay, so every other actor
    // waits behind it or is refused at its door until the move gives it back
    // (docs/helper/stay-holder.md). A stay a close or a discard took,
    // or one that ended, is not the move's to take.
    if (!this.options.tasks.stays.take(taskId, "move")) return false;
    // Held through its rehearsal too, so no other look starts it and no cancel lands mid-read.
    this.computerMoving.add(taskId);
    // Its rehearsal, before anything is let go: a refusal ends the move with nothing changed.
    let refusal: LandingRefusal | undefined;
    let stands: LandingRefusal | "unread" | undefined;
    try {
      refusal = await this.eligibility.landingRefusal(record, move.to, move.from, away);
      // Read last: hours may have closed, or a keep been recorded, since it was asked.
      if (!refusal) stands = await this.appMoveStands(taskId, move);
    } catch (caught) {
      this.waitsForAnswer(
        taskId,
        move,
        noAnswerWaiting(nameUnlessHome(move.to, this.computerName(move.to)), errorText(caught)),
      );
      return false;
    }
    if (stands === "unread") {
      this.waitsForAnswer(
        taskId,
        move,
        noReadingWaiting(nameUnlessHome(move.to, this.computerName(move.to))),
      );
      return false;
    }
    refusal ??= stands;
    if (refusal) {
      this.computerMoving.delete(taskId);
      this.refuseMove(taskId, move, refusal);
      return true;
    }
    const machines = this.options.machines;
    const attempt = String(this.host.now());
    const pack = join(this.options.paths.crewmatesDir, taskId, "move", `move-${attempt}.pack`);
    let committed = false;
    try {
      const runtime = this.host.runtime(taskId);
      if (runtime) {
        this.host.releaseSession(runtime);
        this.host.forgetRuntime(taskId);
        // A conversation on a computer out of reach closes there once it is back.
        if (!away) await runtime.session?.closed().catch(() => {});
      }
      // A copy it left there when it moved off that computer out of reach
      // goes first, its work saved here: its closed conversation there
      // takes no moved work.
      const leftThere = record.shape?.away_copies?.findLast((entry) => entry.from === move.to);
      if (leftThere && leftThere.kept?.removed === undefined) {
        try {
          if (!machines?.removeAwayCopy) throw new Error(`${HERE.this} cannot remove it`);
          await machines.removeAwayCopy(move.to, taskId);
        } catch (caught) {
          this.options.tasks.placement.setComputerMove(
            taskId,
            withProblem(
              move,
              saidLine(
                said("crewmateMoveLeftCopyFirst", {
                  computer: this.computerName(move.to),
                  error: failureSaid(caught),
                }),
              ),
            ),
          );
          this.giveBackTaken(taskId);
          return true;
        }
      }
      this.options.tasks.placement.setComputerMove(
        taskId,
        withProblem({ ...move, phase: "moving" }, undefined),
      );
      this.host.broadcastCrewCounts();
      mkdirSync(dirname(pack), { recursive: true, mode: 0o700 });
      let out: { head: string; branch: string; repoDir: string };
      try {
        if (away) {
          // What this Mac holds stands in for the working copy out of reach.
          const home = await machines?.homeCopy?.(taskId);
          if (!home) throw new SaidError(saidPart("crewmateMoveHoldsNone"));
          if (home.head !== away.head) throw new SaidError(saidPart("crewmateMoveCommitChanged"));
          if (move.to !== RUNS_ON_THIS_MAC)
            await packHomeCopy(
              home.repoDir,
              home.head,
              home.branch,
              this.localMoveFolders(taskId),
              pack,
            );
          out = { head: home.head, branch: home.branch, repoDir: home.repoDir };
        } else if (move.from === RUNS_ON_THIS_MAC) {
          const cwd = record.worktreeDir || "";
          await bringTaskBranch(cwd, { whole: true });
          const { manifest } = await packWork(
            cwd,
            record.branch || "",
            this.localMoveFolders(taskId),
            pack,
            move.keep,
            this.options.gitCreated?.createdBy(taskId),
          );
          out = { head: manifest.head, branch: manifest.branch, repoDir: record.repoDir };
        } else {
          if (!machines?.moveOut) throw new Error("this Mac cannot reach that computer's work");
          out = await machines.moveOut(move.from, taskId, attempt, pack, move.keep);
        }
      } catch (caught) {
        // Nothing has changed anywhere yet: the move waits, and says why.
        this.options.tasks.placement.setComputerMove(
          taskId,
          withProblem(
            move,
            saidLine(said("crewmateMoveNotPacked", { error: failureSaid(caught) })),
          ),
        );
        this.packFailedThere.add(taskId);
        this.giveBackTaken(taskId);
        return true;
      }
      const toName = this.computerName(move.to);
      let cwd: string;
      let branch = out.branch;
      let accountId: string | undefined;
      if (move.to === RUNS_ON_THIS_MAC) {
        const model = this.eligibility.modelOfTask(record);
        const selecting = model
          ? this.options.accounts?.selectForSpawn(taskId, model.provider, { model: model.id })
          : undefined;
        accountId = selecting instanceof Promise ? await selecting : selecting;
        if (model && this.options.accounts && !accountId)
          throw new SaidError(
            saidPart("crewmateMoveAccountGone", { model: this.host.modelName(model) }),
          );
        // As a computer that runs work makes it (`WorkingCopies.moveIn`), so its rehearsal reads the same.
        const workspace = await this.options.workspace.createTaskWorktree(
          taskId,
          out.repoDir,
          {
            headSha: out.head,
          },
          preparedPublicationRemote(record),
          { moving: out.branch },
        );
        // Its folders here are already the ones a move off a computer out of reach carries.
        if (!away) {
          const arrived = await unpackWork(workspace.cwd, pack, this.localMoveFolders(taskId));
          if (arrived.created) this.options.gitCreated?.carryCreated(taskId, arrived.created);
        }
        cwd = workspace.cwd;
        branch = workspace.branch;
      } else {
        if (!machines?.moveIn) throw new Error(`${toName} cannot take a started task`);
        const copy = await machines.moveIn(move.to, taskId, attempt, {
          repoId: record.repoId,
          head: out.head,
          branch: out.branch,
          pack,
        });
        cwd = copy.cwd;
        branch = copy.branch || out.branch;
      }
      // Its conversation starts over wherever it lands, in the stay the
      // commit begins: a conversation still held here refuses the commit.
      machines?.heldForMove?.(taskId);
      const who = whoAsked(move.by);
      const fromName = this.computerName(move.from);
      this.options.tasks.placement.commitComputerMove(taskId, {
        deviceId: move.to === RUNS_ON_THIS_MAC ? null : move.to,
        repoDir: out.repoDir,
        worktreeDir: move.to === RUNS_ON_THIS_MAC ? cwd : "",
        branch,
        move: {
          ...withProblem(move, undefined),
          phase: "retiring",
          ...(move.from === RUNS_ON_THIS_MAC && record.worktreeDir
            ? { fromDir: record.worktreeDir }
            : {}),
          restartFrom: conversationOf(record.sessionFile ?? ""),
          preparing: true,
        },
        ...((move.hours || move.waited !== undefined) && !away
          ? {
              actor: "host" as const,
              ...appMovedLine(
                move,
                computerSaid(move.from, fromName),
                computerSaid(move.to, toName),
              ),
            }
          : {
              actor: move.by,
              text: away
                ? `${who} moved it from ${fromName}, out of reach, to ${toName}; it continues from commit ${out.head.slice(0, 7)}, which ${HERE.this} held, and keeps its key, cards and branch; what only ${fromName} held stays there`
                : `${who} moved it from ${fromName} to ${toName}; it keeps its key, branch, working copy and files`,
            }),
        ...(away ? { awayCopy: { from: move.from, head: out.head, at: this.host.now() } } : {}),
        ending: endingOf(move, "landed"),
      });
      // One that throws from here ends a committed move, never an unfinished one.
      committed = true;
      // A computer that runs work binds its own account there again.
      this.options.tasks.placement.setAccountId(taskId, accountId ?? null);
      this.host.broadcastCrewCounts();
      await rm(pack, { force: true });
      // Still held: nothing on its lane starts a turn before it reopened there.
      await this.reopenMovedTask(taskId, true);
    } catch (caught) {
      if (!committed) {
        this.computerMoving.delete(taskId);
        await this.endUnfinishedMove(taskId, failureSaid(caught));
      } else {
        // Its record names the destination: the next tick reopens it there.
        this.options.tasks.note(
          taskId,
          said("recordNoteCrewMovedNotReopened", { error: errorText(caught) }),
          { news: true },
        );
      }
    } finally {
      await rm(pack, { force: true }).catch(() => {});
      this.computerMoving.delete(taskId);
      // Whatever ended it before its commit, the stay it took opens again.
      if (!committed) this.giveBackTaken(taskId);
      this.host.broadcastCrewCounts();
    }
    if (committed) {
      this.goOnAfterMove(taskId);
      await this.retireMovedSource(taskId);
    }
    return true;
  }

  /**
   * A moved task's crewmate goes on at once where it runs now, as one
   * after a model switch does (`carryOn`): its new conversation's restart
   * words ride the next full turn and never start one of their own
   * (`CrewFacts.served`), so with nothing else on its lane it would sit
   * idle until something woke it. A task in the backlog or stopped takes
   * only the words sent to it, and a held lane nothing, a lane stuck at its
   * provider or held after the app stopped under its turn included: a
   * computer move answers neither (docs/inbox.md), and `laneHeld` leaves
   * both out.
   */
  private goOnAfterMove(taskId: string): void {
    // Its one word that the move ended rides this turn, its runs' places sent ahead, once
    // its conversation is open: a waiting reopen tells it then, so a place's keep starts claimable.
    const runtime = this.host.runtime(taskId);
    if (runtime) this.tellEnding(taskId, "landed");
    if (runtime && this.goesOn(taskId)) this.host.carryOn(runtime);
    else this.host.deliverLane(taskId);
  }

  /** Whether its crewmate goes on once its move ends; a conversation let go goes on too, as `deliverLane` reopens it. */
  private goesOn(taskId: string): boolean {
    return (
      this.options.tasks.get(taskId)?.backlogSince == null &&
      this.host.runtime(taskId)?.turn.stage !== "stopped" &&
      !this.host.laneHeld(taskId) &&
      this.options.inbox.stuck(taskId) === undefined
    );
  }

  /**
   * A committed move's new conversation where the task runs now: it opens
   * told it moved (`restartFrom`, read by `resumeTask`), and its
   * dependencies install there before anything on its lane starts a turn,
   * as a first turn's do (`prepareFirstTurn`). The lane stays held
   * meanwhile, by the record's `preparing` until the install is over, so a
   * quit mid-install installs again at the next launch before any turn;
   * `held` says the caller already holds it, and retires the copy it left
   * itself. A failure is kept for the next tick.
   */
  private reopenMovedTask(taskId: string, held = false): Promise<void> {
    return this.trackComputerMove(this.reopenMovedTaskOperation(taskId, held));
  }

  private async reopenMovedTaskOperation(taskId: string, held = false): Promise<void> {
    if (!held) {
      if (this.computerMoving.has(taskId) || this.host.disposed()) return;
      this.computerMoving.add(taskId);
    }
    const before = this.options.tasks.get(taskId);
    // A copy a work service handed over is the one its dependencies were installed in.
    const joined = before?.shape?.computer_move?.joined === true;
    // A conversation a work service handed over reopens as it was, its own
    // turn under way there or not, so it takes no turn of its own here.
    const handedOver = joined && before?.shape?.computer_move?.restartFrom === undefined;
    try {
      const resumed =
        this.host.runtime(taskId) ?? (await this.host.resumeTask(taskId, "move-reopen"));
      const machine = this.host.machineOf(taskId);
      const installing = joined
        ? undefined
        : machine !== LOCAL_MACHINE_ID
          ? this.options.machines?.install(machine, taskId)
          : resumed.workspace?.cwd
            ? this.options.workspace.installDependencies(resumed.workspace.cwd)
            : undefined;
      const install = await installing?.catch(
        (caught): DependencyInstall => ({ outcome: "failed", ms: 0, error: errorText(caught) }),
      );
      if (install && install.outcome !== "skipped" && this.options.tasks.get(taskId))
        this.options.tasks.note(taskId, installSaid(install), {
          news: install.outcome === "failed",
          data: {
            install: install.outcome,
            ms: install.ms,
            ...(install.outcome === "failed" ? { error: install.error } : {}),
          },
        });
      const prepared = this.options.tasks.get(taskId)?.shape?.computer_move;
      if (prepared?.preparing) {
        const { preparing: _done, ...rest } = prepared;
        this.options.tasks.placement.setComputerMove(taskId, rest);
      }
      if (handedOver) tellHandedOver(this.options, taskId, before?.activity === "running");
    } catch (caught) {
      // Its record names the destination: the next tick reopens it there,
      // and a wait for a model, or for that computer's update, already said
      // why once.
      if (caught instanceof ModelWaitError) return;
      if (computerBehind(caught) && this.host.waitsForUpdate(taskId)) return;
      // A handed-over conversation that cannot reopen here opens a new one
      // on the next tick, told what changed (`restartFrom`).
      const handed = this.options.tasks.get(taskId)?.shape?.computer_move;
      if (handed?.joined && handed.restartFrom === undefined && before?.sessionFile) {
        this.options.tasks.placement.setComputerMove(taskId, {
          ...handed,
          restartFrom: conversationOf(before.sessionFile),
        });
        return;
      }
      const fact = said("recordNoteCrewMovedNotReopened", { error: errorText(caught) });
      const problem = saidLine(fact);
      const move = this.options.tasks.get(taskId)?.shape?.computer_move;
      if (move && move.problem !== problem.text) {
        this.options.tasks.placement.setComputerMove(taskId, withProblem(move, problem));
        this.options.tasks.note(taskId, fact, { news: true });
      }
    } finally {
      if (!held) this.computerMoving.delete(taskId);
    }
    if (held || !this.host.runtime(taskId)) return;
    if (handedOver) this.host.deliverLane(taskId);
    else this.goOnAfterMove(taskId);
    await this.retireMovedSource(taskId);
  }

  /** Whether a move the app asked itself may still land, by the rule it was asked by; the captain's always may. */
  private async appMoveStands(
    taskId: string,
    move: ComputerMove,
  ): Promise<LandingRefusal | "unread" | undefined> {
    if (!move.hours && move.waited === undefined) return undefined;
    const record = this.options.tasks.get(taskId);
    if (!record || (!this.appMoveCheck && move.waited !== undefined)) return "unread";
    const stopped = await this.appMoveCheck?.(record, move);
    if (stopped === undefined || stopped === "unread") return stopped;
    return {
      kind: "placement",
      ...(stopped === "kept"
        ? refusedKept(nameUnlessHome(move.from, this.computerName(move.from)))
        : refusedNoLonger(nameUnlessHome(move.to, this.computerName(move.to)))),
    };
  }

  /** A move whose destination did not answer at the safe pause waits, and says so where its task shows it. */
  private waitsForAnswer(taskId: string, move: ComputerMove, why: SaidPart): void {
    this.computerMoving.delete(taskId);
    this.giveBackTaken(taskId);
    const problem = saidLine(why);
    const now = this.options.tasks.get(taskId)?.shape?.computer_move;
    if (now && this.sameMove(taskId, move) && now.problem !== problem.text)
      this.options.tasks.placement.setComputerMove(taskId, withProblem(now, problem));
    this.host.broadcastCrewCounts();
  }

  /**
   * A move its rehearsal refused at the safe pause (docs/helper.md, "A
   * move's rehearsal"): nothing was let go, so the task stays where it is
   * with its conversation open, its runs keep their place in its computer's
   * line, and nothing was made on the computer it was to move to. Its
   * timeline and the feed say why, and the first mate hears it once as the
   * typed fact a move that did not finish sends, with the refusal's words
   * as its reason.
   */
  private refuseMove(taskId: string, move: ComputerMove, refusal: LandingRefusal): void {
    const record = this.options.tasks.get(taskId);
    if (!record || !this.sameMove(taskId, move)) return;
    const from = this.computerName(move.from);
    const to = this.computerName(move.to);
    const wrote = this.options.tasks.placement.endMoveStaying(taskId, {
      next: null,
      ending: endingOf(move, "stayed", refusal.text),
      line: {
        ...saidLine(
          said("crewmateMoveNotStarted", {
            to: movePlace(move.to, to),
            reason: refusal.said ?? refusal.text,
            from: movePlace(move.from, from),
          }),
        ),
        actor: "host",
        feed: true,
      },
    });
    if (wrote) this.tellEnding(taskId, "stayed");
    this.host.broadcastCrewCounts();
    this.host.deliverLane(taskId);
  }

  /**
   * Tells the move's one ending (`TaskPlacement.moveEnding`) to those who
   * read it, once each: the crewmate's notice and the line's places
   * (`MovedPlaces.moveEnded`, once by the move), and, for a move that
   * stayed with a reason, the first mate's wake. Only the step that wrote the
   * ending tells the first mate, so it hears it at most once. A landed move
   * with no ending of its own - one an older build committed, or one a
   * first mate arriving here took over (`TaskPlacement.takeOverHere`) -
   * writes it now from the move on record, so it is told all the same.
   */
  private tellEnding(taskId: string, expected: MoveEnding["outcome"]): void {
    const record = this.options.tasks.get(taskId);
    let ending = this.options.tasks.placement.moveEnding(taskId);
    const move = record?.shape?.computer_move;
    if (expected === "landed" && move && ending?.move !== move.at) {
      ending = endingOf(move, "landed");
      this.options.tasks.placement.writeMoveEnding(taskId, ending);
    }
    if (!record || ending?.outcome !== expected) return;
    if (ending.outcome === "stayed" && ending.reason !== undefined && ending.by !== undefined)
      this.host.tellFirstmate(taskId, {
        facts: {
          kind: "computer-move-unfinished",
          task: { id: record.id, key: record.key || record.id, title: record.title },
          from: this.computerName(ending.from),
          to: this.computerName(ending.to),
          reason: ending.reason,
          by: ending.by,
          ...(ending.hours ? { hours: true as const } : {}),
          ...(ending.waited ? { waited: true as const } : {}),
          ...(ending.card ? { card: ending.card } : {}),
          at: ending.move,
        },
      });
    this.movedPlaces.moveEnded(taskId, ending);
  }

  /**
   * A move that did not finish before its commit: the task stays where it
   * was, with its work and conversation there untouched, and its timeline
   * and the feed say why. The first mate hears it as a typed fact, so it
   * answers where the move was asked. What the move made on the destination
   * is removed next (`undoing`).
   */
  private async endUnfinishedMove(taskId: string, why: string | SaidPart): Promise<void> {
    const record = this.options.tasks.get(taskId);
    const move = record?.shape?.computer_move;
    if (!record || !move) return;
    const from = this.computerName(move.from);
    const to = this.computerName(move.to);
    const problem = typeof why === "string" ? verbatim(why) : saidLine(why);
    const reason = problem.text;
    // One write: the move turns to undoing, the stay it took opens again and
    // its one ending is written, so a quit from here on finds it ended.
    const wrote = this.options.tasks.placement.endMoveStaying(taskId, {
      next: withProblem({ ...move, phase: "undoing" }, problem),
      ending: endingOf(move, "stayed", reason),
      line: {
        ...saidLine(
          said("crewmateMoveNotFinished", {
            to: movePlace(move.to, to),
            reason: why,
            from: movePlace(move.from, from),
          }),
        ),
        actor: "host",
        feed: true,
      },
    });
    // Told before the undo: a quit during it leaves phase undoing, whose boot path tells nothing.
    if (wrote) this.tellEnding(taskId, "stayed");
    this.host.broadcastCrewCounts();
    await this.undoMovedDestination(taskId);
    this.host.deliverLane(taskId);
  }

  /** Removes the copy an unfinished move made on its destination; retried while out of reach. */
  private undoMovedDestination(taskId: string): Promise<void> {
    return this.trackComputerMove(this.undoMovedDestinationOperation(taskId));
  }

  private async undoMovedDestinationOperation(taskId: string): Promise<void> {
    const record = this.options.tasks.get(taskId);
    const move = record?.shape?.computer_move;
    if (!record || move?.phase !== "undoing" || this.clearingMoves.has(taskId)) return;
    this.clearingMoves.add(taskId);
    try {
      if (move.to === RUNS_ON_THIS_MAC) {
        const cwd = join(this.options.paths.worktreesDir, taskId);
        // The branch here is the copy this Mac holds of a task on another
        // computer, and an away move's only one in reach: only the tree goes.
        if (existsSync(cwd) && cwd !== record.worktreeDir)
          await this.options.workspace.removeTaskWorktree(
            {
              taskId,
              cwd,
              branch: record.branch || defaultTaskBranch(taskId),
              repoDir: record.repoDir,
            },
            { keepBranch: move.from !== RUNS_ON_THIS_MAC },
          );
      } else {
        await this.options.machines?.retireMoved?.(move.to, taskId, move.at);
      }
      if (this.sameMove(taskId, move)) this.options.tasks.placement.setComputerMove(taskId, null);
    } catch (caught) {
      // Kept, and tried again on the next tick.
      console.warn("[crew] a moved copy could not be removed yet:", caught);
    } finally {
      this.clearingMoves.delete(taskId);
    }
  }

  /** The task's move is still `move` in the same phase: a newer ask is never cleared by an older one's end. */
  private sameMove(taskId: string, move: Pick<ComputerMove, "at" | "to" | "phase">): boolean {
    const now = this.options.tasks.get(taskId)?.shape?.computer_move;
    return (
      now !== undefined && now.at === move.at && now.to === move.to && now.phase === move.phase
    );
  }

  /** Removes the working copy a committed move left on the computer it left; retried while out of reach. */
  private retireMovedSource(taskId: string): Promise<void> {
    return this.trackComputerMove(this.retireMovedSourceOperation(taskId));
  }

  private async retireMovedSourceOperation(taskId: string): Promise<void> {
    const record = this.options.tasks.get(taskId);
    const move = record?.shape?.computer_move;
    if (!record || move?.phase !== "retiring" || this.clearingMoves.has(taskId)) return;
    // Its old conversation stays until a new one opened where it runs now.
    if (move.restartFrom !== undefined || move.preparing) return;
    // A copy left on a computer out of reach stays there, as the crossing
    // map says of the working copy on that path; its return keeps it by the
    // leftover rule (`away_copies`, `PlacedCopies.retireLeftover`). A work
    // service that handed its work over left no copy: its copy is the one
    // the task runs in now.
    if (move.joined || outcomeKind("workingCopy", committedPath(move)) === "staysBehind") {
      if (this.sameMove(taskId, move)) this.options.tasks.placement.setComputerMove(taskId, null);
      return;
    }
    this.clearingMoves.add(taskId);
    try {
      if (move.from === RUNS_ON_THIS_MAC) {
        const left = await this.options.leftovers?.leave?.(taskId);
        if (left && reportsAnything(left))
          this.tellLeftComputer(taskId, RUNS_ON_THIS_MAC, left, String(move.at));
        if (move.fromDir && (await pathExists(move.fromDir)))
          await this.options.workspace.removeTaskWorktree({
            taskId,
            cwd: move.fromDir,
            branch: record.branch || defaultTaskBranch(taskId),
            repoDir: record.repoDir,
          });
      } else {
        if (!this.options.machines?.retireMoved)
          throw new Error(`${this.computerName(move.from)} cannot remove it`);
        await this.options.machines.retireMoved(move.from, taskId, move.at);
      }
      if (this.sameMove(taskId, move))
        this.options.tasks.placement.setComputerMove(taskId, null, {
          text: `the working copy it left on ${this.computerName(move.from)} was removed`,
          actor: "host",
        });
    } catch (caught) {
      const error = failureSaid(caught);
      const problem = saidLine(
        leftCopyStays(nameUnlessHome(move.from, this.computerName(move.from)), error),
      );
      if (move.problem !== problem.text && this.sameMove(taskId, move))
        this.options.tasks.placement.setComputerMove(taskId, withProblem(move, problem));
    } finally {
      this.clearingMoves.delete(taskId);
      this.host.broadcastCrewCounts();
    }
  }
}

/**
 * The way a committed move left its computer, for the crossing map: a move
 * asked off a computer out of reach stays that way once it committed, even
 * when that computer is back since.
 */
function committedPath(move: ComputerMove): MovePath {
  if (move.away) return "away";
  return move.from === RUNS_ON_THIS_MAC ? "home" : "computer";
}

/** Whether a stay is held by its task's move (`StayHolder`). */
export function movesHoldStay(hold: StayHold): boolean {
  return hold.state === "ending" && hold.taker === "move";
}

/** The move's one ending (`MoveEnding`), as the step that ends it writes it. */
function endingOf(move: ComputerMove, outcome: MoveEnding["outcome"], reason?: string): MoveEnding {
  return {
    move: move.at,
    outcome,
    from: move.from,
    to: move.to,
    by: move.by,
    ...(reason !== undefined ? { reason } : {}),
    ...(move.hours ? { hours: true as const } : {}),
    ...(move.waited !== undefined ? { waited: true as const } : {}),
    ...(move.card ? { card: move.card } : {}),
  };
}

/** Why the app asks a move itself: the computer's work hours ended, or a heavy run waited there, in minutes. */
export type AppMoveCause = { workHours: true } | { waited: number };

/**
 * Whether a move the app asked itself may still land: `kept` once its computer
 * was named or kept meanwhile, `destination` once the computer it goes to may
 * not take it, `unread` when that computer gave no current reading.
 */
export type AppMoveCheck = (
  record: TaskRecord,
  move: ComputerMove,
) => Promise<"kept" | "destination" | "unread" | undefined>;

/** A move the app asked itself, once done, as Activity says it. */
function appMovedLine(
  move: Pick<ComputerMove, "hours" | "waited">,
  from: ComputerSaid,
  to: ComputerSaid,
) {
  return move.waited !== undefined
    ? waitMoveLine(move.waited, from, to, "moved")
    : hoursMovedLine(move.hours ?? {}, from, to);
}

/** The name of a computer that is not the first mate's own, whose sentences have messages without one. */
function nameUnlessHome(id: string, name: string): string | null {
  return id === RUNS_ON_THIS_MAC ? null : name;
}

/** This computer fills a saved fact's blank as its catalog part, so every language words it. */
function computerSaid(id: string, name: string): ComputerSaid {
  return nameUnlessHome(id, name) ?? PLACE_SAID.this;
}

/** `move` with why its last try did not finish, its fact beside its English, or with no such reason. */
function withProblem(move: ComputerMove, problem: ReaderLine | undefined): ComputerMove {
  return { ...move, problem: problem?.text, problemSaid: problem?.said };
}

/** A move, or its cancel, refused when asked: the words an agent reads and the fact a window words. */
function refusalOf(line: {
  text: string;
  said?: Said | undefined;
}): Extract<MoveAnswer, { ok: false }> {
  return { ok: false, text: line.text, ...(line.said ? { said: line.said } : {}) };
}

/** A task that cannot move, with why as it was refused. */
function cannotMove(
  task: string,
  why: { text: string; said?: SaidPart | undefined },
): Extract<MoveAnswer, { ok: false }> {
  return refusalOf({
    text: `${task} cannot move: ${why.text}`,
    said: said("crewmateMoveCannot", { task, reason: why.said ?? why.text }),
  });
}
