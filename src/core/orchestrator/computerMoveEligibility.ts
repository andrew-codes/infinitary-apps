import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { COMPUTER, HERE } from "@shared/deviceNames";
import {
  englishOf,
  type ReaderLine,
  type Said,
  said,
  saidLine,
  saidPart,
  verbatim,
} from "@shared/i18n/said";
import { offeringKey, parseOfferingKey } from "@shared/modelSlots";
import { resetWhen } from "@shared/modelWhy";
import type { ComputerMove } from "@shared/placement";
import { leftBehindSaid, moveOutOfReachSaid } from "@shared/recordBar";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { ComputerMoveView, TaskView } from "@shared/tasks";
import { noSuchComputerWords, takesNoNewWorkSaid } from "@shared/workComputer";
import { seatTool } from "../axi/appToolWords";
import type { MoveRefusal } from "../placed/automaticPlacement";
import { type ComputerSaid, movePlace } from "../placed/hoursEnd";
import { spentWhereServed } from "../routing/spentAllowance";
import type { TaskRecord } from "../storage/taskRecords";
import { reviewOpen } from "../tasks/movingOffLine";
import { TaskService } from "../tasks/taskService";
import {
  arrivingBranchTaken,
  diskFreeBytes,
  type LandingCheck,
  type LandingRefusal,
  type LandingRefusalKind,
  spaceSaid,
  unreadTipCheck,
  workNeedBytes,
} from "../workspace/landingRehearsal";
import { defaultTaskBranch } from "../workspace/taskBranches";
import { checkedOutHead } from "./checkedOutHead";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { liveAdviceUnder } from "./intakeAdvice";
import { type MovePath, waitsFor } from "./moveCrossing";
import { readsBuilder } from "./reviewCopy";
import { describeStatus } from "./settleService";

/**
 * How long a computer in reach may go without moving a task's move on -
 * catching up, or a waiting move making no progress - before the move
 * counts it, or asks it, as answering nothing.
 */
export const ANSWER_BOUND = 15 * 60 * 1000;

/**
 * A move to another computer holds its task's lane while it holds the
 * task's stay (`taken`: from its safe pause, before its rehearsal's read,
 * until it lands or stays; docs/helper/stay-holder.md), and in the
 * stay it lands in until its new conversation opened there and its
 * dependencies installed (`restartFrom`, `preparing`, `reopenMovedTask`). A
 * move still waiting for a safe pause holds nothing: what it waits for,
 * such as the task's own review, may need the crewmate's next turn
 * (INF-7437). Read by `CrewFacts.laneHold` and by the record's footer, so
 * both say one span.
 */
export function moveHoldsLane(move: ComputerMove | undefined, taken: boolean): boolean {
  return taken || move?.restartFrom !== undefined || move?.preparing === true;
}

type EligibilityHost = {
  /** The computer as a saved fact's blank names it. */
  computerSaid(id: string): ComputerSaid;
  now(): number;
  runtime(taskId: string): TaskRuntime | undefined;
  isPersonalTask(taskId: string): boolean;
  clientJobStart(taskId: string): number | undefined;
  /** The background tasks the task's Claude client runs on this Mac now. */
  clientTaskCount(taskId: string): number;
  modelName(model: { provider: string; id: string }): string;
  beingUpdated(deviceId: string): boolean;
  waitsOnAwaySource(record: TaskRecord): boolean;
  /** Whether the task's own move holds its stay (`StayHolder`). */
  moveHoldsStay(taskId: string): boolean;
  laneHeld(taskId: string): boolean;
  /** A switch to another model runs for the task now (`TaskMoves.runMove`). */
  switchingModel(taskId: string): boolean;
};

/** `destinationRefusal`'s answer: a move refusal and its rehearsal kind. */
export type DestinationRefusal = MoveRefusal & { kind: LandingRefusalKind };

export class ComputerMoveEligibility {
  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: EligibilityHost,
  ) {}

  /** The free disk space where this Mac's working copies go (`CrewSupervisorOptions.freeBytes`). */
  private freeBytes(dir: string): number {
    return (this.options.freeBytes ?? diskFreeBytes)(dir);
  }

  /**
   * The computer a task runs on answers nothing for a move - out of reach,
   * in reach but refusing its roster read as a computer stuck stopping does,
   * or catching up past `ANSWER_BOUND` - and is not being updated, so a
   * move can only leave what it holds behind (docs/helper.md, "Moving a
   * task off a computer that is out of reach").
   */
  isAway(from: string, taskId: string): boolean {
    if (from === RUNS_ON_THIS_MAC || this.host.beingUpdated(from)) return false;
    const machines = this.options.machines;
    if (machines?.refusingSince?.(from) !== undefined) return true;
    if (machines?.ready(from, taskId) === true) return false;
    const since = machines?.catchingUpSince?.(from, taskId);
    return since === undefined || this.host.now() - since >= ANSWER_BOUND;
  }

  readComputerMoveFacts(record: TaskRecord): Pick<TaskView, "movable" | "computerMove"> {
    const move = record.shape?.computer_move;
    if (move) {
      if (move.phase === "undoing") return {};
      const home = move.phase === "waiting" ? record.shape?.home_copy : undefined;
      // A move waiting on a computer gone out of reach offers to go without it.
      const leftBehind =
        home && this.host.waitsOnAwaySource(record)
          ? saidLine(
              leftBehindSaid(this.computerName(move.from), home.sha, {
                at: home.at,
                now: this.host.now(),
              }),
            )
          : undefined;
      const waits = move.phase === "waiting" ? this.pauseWaits(record.id) : [];
      return {
        computerMove: {
          from: this.computerName(move.from),
          to: this.computerName(move.to),
          state: move.phase,
          waitingFor: waits.map(englishOf),
          ...(waits.length ? { waitingForSaid: waits } : {}),
          ...(move.problem ? { problem: move.problem } : {}),
          ...(move.problem && move.problemSaid ? { problemSaid: move.problemSaid } : {}),
          ...(leftBehind
            ? { leftBehind: leftBehind.text, leftBehindSaid: leftBehind.said, toId: move.to }
            : {}),
          ...this.messagesFact(record.id, move),
        },
      };
    }
    // A cancel the computer it stays on has not confirmed yet holds the task's messages.
    const cancel = record.shape?.move_cancel;
    if (cancel && !TaskService.isClosed(record))
      return {
        computerMove: {
          from: this.computerName(cancel.from),
          to: this.computerName(cancel.to),
          state: "waiting",
          waitingFor: [],
          cancelling: true,
          messages: "wait",
        },
      };
    if (this.moveBlocker(record)) return {};
    const from = this.computerOf(record);
    // Off a computer out of reach, only with a commit of it brought here to continue from.
    if (this.isAway(from, record.id) && !record.shape?.home_copy) return {};
    const others = [RUNS_ON_THIS_MAC, ...(this.options.machines?.computers() ?? [])].filter(
      (id) => id !== from,
    );
    return others.length ? { movable: true } : {};
  }

  /**
   * What happens to messages to a task while it moves, for its footer:
   * they wait while the move holds its lane, and reach it while a move
   * waits, nothing else holds the lane and the computer it leaves is not
   * out of reach for a move (`isAway`). Another hold - that computer out of
   * reach, being updated or catching up, a cost limit, a spent allowance
   * or a model wait - says neither, as that hold's own words say why it
   * waits.
   */
  private messagesFact(taskId: string, move: ComputerMove): Pick<ComputerMoveView, "messages"> {
    if (moveHoldsLane(move, this.host.moveHoldsStay(taskId))) return { messages: "wait" };
    if (move.phase === "waiting" && !this.host.laneHeld(taskId) && !this.isAway(move.from, taskId))
      return { messages: "reach" };
    return {};
  }

  computerOf(record: TaskRecord): string {
    return record.deviceId ?? RUNS_ON_THIS_MAC;
  }

  computerName(id: string): string {
    return id === RUNS_ON_THIS_MAC
      ? HERE.this
      : (this.options.machines?.nameOf(id) ?? `the other ${COMPUTER.one}`);
  }

  /**
   * The bulk view needs eligibility, not a refusal sentence for each row.
   * Only a refusal the record's Move can still meet, as the task changed
   * under its picker, has a fact: the record offers no Move for the others,
   * so only the first mate reads them.
   */
  moveBlocker(record: TaskRecord, replacing = false): (() => ReaderLine) | undefined {
    const task = `${record.key || record.id} "${record.title}"`;
    const served = (rest: string) => () => verbatim(`${task} ${rest}`);
    // Never started, its place is its Runs on, which the first mate can still change.
    if (
      record.kind === "work" &&
      record.status === "open" &&
      !record.placement &&
      !record.branch &&
      !record.sessionFile
    )
      return served(
        // i18n-exempt: a refusal served to the first mate; the window offers no Move for a task that has not started
        `has not started, so it starts where its Runs on says; change that with ${seatTool("update_task")} runs_on.`,
      );
    if (record.kind !== "work" || record.status !== "active" || TaskService.isClosed(record))
      return () => ({
        // The first mate reads which status it has; a window shows that in the record itself.
        text: `${task} is ${describeStatus(record)}; only started work moves to another computer.`,
        said: said("crewmateMoveNotUnderWay", { task }),
      });
    if (!record.sessionFile || !record.branch)
      return served("has no working copy of its own to move.");
    if (this.host.isPersonalTask(record.id))
      return served(`builds in your personal workspace, which stays on ${HERE.this}.`);
    if (record.shape?.in_place)
      return served("works in its project's own folder, which stays where it is.");
    if (record.shape?.kind === "review")
      return served("is a review and follows its builder's computer.");
    const move = replacing ? undefined : record.shape?.computer_move;
    if (move?.phase === "waiting" || move?.phase === "moving")
      return () =>
        saidLine(
          said("crewmateMoveUnderWay", {
            task,
            to: movePlace(move.to, this.computerName(move.to)),
          }),
        );
    if (move) return () => saidLine(said("crewmateMoveStillFinishing", { task }));
    const from = this.computerOf(record);
    const machines = this.options.machines;
    // Out of reach, it moves leaving what that computer holds behind.
    if (this.isAway(from, record.id)) return undefined;
    if (from !== RUNS_ON_THIS_MAC && machines?.takesMoves?.(from) !== true)
      // A computer out of reach has no version to read until it is back.
      return () =>
        machines?.ready(from, record.id) !== true
          ? saidLine(moveOutOfReachSaid(this.computerName(from)))
          : verbatim(
              `Infinitary on ${this.computerName(from)} cannot move a started task yet. Update it first.`,
            );
    return undefined;
  }

  /**
   * Why a started task cannot move to `to`, read from what this Mac holds of
   * that computer: whether it is in reach and on a build that takes moves,
   * whether an account there serves the task's model with allowance left,
   * and the facts a start reads of it. `fresh` asks that computer again for
   * what it serves, as a move's rehearsal at the safe pause does.
   */
  async destinationRefusal(
    record: TaskRecord,
    to: string,
    fresh = false,
  ): Promise<DestinationRefusal | undefined> {
    const name = this.computerName(to);
    const repo = record.repoId ? this.options.repos.get(record.repoId) : undefined;
    // What a start reads of a computer: its system, chip and programs, and
    // its own sign-in where the project lives; a project kept here only
    // crosses in a bundle (docs/helper.md, "Moving a started task").
    const eligible = async (): Promise<DestinationRefusal | undefined> => {
      const refused = await this.options.automaticPlacement?.moveRefusal(
        record,
        repo,
        to === RUNS_ON_THIS_MAC ? null : to,
        name,
      );
      return refused && { ...refused, kind: refused.unanswered ? "reach" : "placement" };
    };
    if (to === RUNS_ON_THIS_MAC) return eligible();
    const machines = this.options.machines;
    if (!machines?.computers().includes(to))
      return {
        kind: "reach",
        text: noSuchComputerWords(seatTool("app_state")),
        said: saidPart("crewmateMoveNoSuchComputer"),
      };
    if (machines.takesNewWork?.(to) === false)
      return { kind: "placement", ...saidLine(takesNoNewWorkSaid(name)) };
    // Reach first: a computer out of reach has no version to read until it is back.
    if (machines.ready(to, record.id) !== true)
      return { kind: "reach", ...saidLine(moveOutOfReachSaid(name)), unanswered: true };
    if (machines.takesMoves?.(to) !== true || !machines.moveIn)
      return {
        kind: "build",
        ...saidLine(saidPart("crewmateMoveNeedsUpdate", { computer: name })),
      };
    const model = this.modelOfTask(record);
    if (model) {
      // A fresh read that gets no answer is no answer, never no account:
      // the move it is for waits for one (docs/helper.md, "A move's rehearsal").
      const pool = await machines.served(to, fresh, record.id).catch((caught: unknown) => {
        if (fresh) throw caught;
        return undefined;
      });
      // An account a spent allowance holds binds no model there
      // (`AccountSelector.crewAccount`), so a model an account there lists
      // is read for a spent allowance, as routing reads it there, before
      // asking whether an account binds it. A computer too old to list what
      // it serves is read by provider, as `serves` below reads it.
      const listed = pool
        ? (pool.servedBy?.has(offeringKey(model)) ?? pool.accounts.has(model.provider))
        : false;
      const spent = pool && listed ? spentWhereServed(pool, model, this.host.now()) : undefined;
      if (spent)
        return {
          kind: "allowance",
          ...saidLine(
            spent.resetsAt !== undefined
              ? saidPart("crewmateMoveSpentThere", {
                  model: this.host.modelName(model),
                  computer: name,
                  time: resetWhen(spent.resetsAt, this.host.now()),
                })
              : saidPart("crewmateMoveSpentThereUnread", {
                  model: this.host.modelName(model),
                  computer: name,
                }),
          ),
        };
      const serves = pool
        ? (pool.modelAccounts?.has(offeringKey(model)) ?? pool.accounts.has(model.provider))
        : false;
      if (!serves)
        return {
          kind: "account",
          ...saidLine(
            saidPart("crewmateMoveNoAccountThere", {
              computer: name,
              model: this.host.modelName(model),
            }),
          ),
        };
    }
    return eligible();
  }

  /**
   * A move's rehearsal (docs/helper.md, "A move's rehearsal"): the checks
   * the landing runs on `to`, run before the computer the task leaves lets
   * anything go and changing nothing on either computer. What this Mac
   * holds of `to` is read again unless `fresh` is false (`destinationRefusal`); then `to`
   * answers what making the task's working copy there would refuse - one
   * order to a computer that runs work, or the same reading of this Mac's
   * own disk and repository (`WorkspaceService.rehearseMovingWorktree`).
   * A computer on a build that cannot answer refuses nothing more, as
   * before. Throws when `to` did not answer the order.
   */
  async landingRefusal(
    record: TaskRecord,
    to: string,
    from: string,
    away?: { head: string },
    fresh = true,
  ): Promise<LandingRefusal | undefined> {
    const known = await this.destinationRefusal(record, to, fresh);
    if (known) return { kind: known.kind, text: known.text, said: known.said };
    const branch = record.branch || defaultTaskBranch(record.id);
    const repoDir = record.repoDir || undefined;
    // A move to this Mac from a computer in reach reads no head: its landing replaces this
    // Mac's branch with the arriving one (`arrivingBranchTaken`), so that branch is never
    // read against the head. A move off a computer out of reach brings no branch, so its
    // `away.head` is read against this Mac's branch.
    const head =
      away?.head ??
      (to === RUNS_ON_THIS_MAC
        ? undefined
        : await checkedOutHead(this.options, record).catch(() => undefined));
    const needBytes = await workNeedBytes(repoDir);
    if (to !== RUNS_ON_THIS_MAC) {
      // The move removes this copy before it lands (`ComputerMoves.runComputerMoveOperation`).
      const left = record.shape?.away_copies?.findLast((entry) => entry.from === to);
      const asked = this.options.machines?.rehearseMoveIn?.(to, record.id, {
        repoId: record.repoId,
        ...(head ? { head } : {}),
        branch,
        needBytes,
        ...(left && left.kept?.removed === undefined ? { leftGoes: true } : {}),
      });
      return (await asked)?.refused;
    }
    return (await this.landingHereRefusal(record, { from, away, repoDir, branch, head, needBytes }))
      .refused;
  }

  /** `landingRefusal` on this Mac: what the landing here would refuse, read without changing it. */
  private async landingHereRefusal(
    record: TaskRecord,
    at: {
      from: string;
      away: { head: string } | undefined;
      repoDir: string | undefined;
      branch: string;
      head: string | undefined;
      needBytes: number;
    },
  ): Promise<LandingCheck> {
    const model = this.modelOfTask(record);
    const pick = model
      ? await this.options.accounts?.pickForSpawn?.(record.id, model.provider, { model: model.id })
      : undefined;
    if (model && pick && !pick.accountId)
      return {
        refused: {
          kind: "account",
          ...saidLine(
            saidPart("crewmateMoveRefusedNoAccount", { model: this.host.modelName(model) }),
          ),
        },
      };
    if (!at.repoDir || !existsSync(at.repoDir))
      return {
        refused: {
          kind: "repository",
          ...saidLine(saidPart("crewmateMoveRefusedNoRepository")),
        },
      };
    const free = this.freeBytes(existingParent(this.options.paths.worktreesDir));
    if (free < at.needBytes)
      return { refused: { kind: "space", ...saidLine(spaceSaid(free, at.needBytes)) } };
    // Its branch arrives from the computer it leaves before its working copy is made here.
    if (
      at.from !== RUNS_ON_THIS_MAC &&
      !at.away &&
      (await arrivingBranchTaken(at.repoDir, record, at.branch))
    )
      return {
        refused: {
          kind: "branch",
          ...saidLine(saidPart("crewmateMoveRefusedBranchTaken", { branch: at.branch })),
        },
      };
    const read = await this.options.workspace.rehearseMovingWorktree(
      record.id,
      at.repoDir,
      at.head,
      at.branch,
    );
    if (read.refused) return { refused: read.refused };
    if (read.unread)
      return unreadTipCheck(at.repoDir, read.unread.branch, read.unread.tip, at.head);
    return {};
  }

  modelOfTask(record: TaskRecord): { provider: string; id: string } | undefined {
    const routed = this.options.router?.servedChoice(record.id)?.model;
    if (routed) return { provider: routed.provider, id: routed.id };
    if (!record.model) return undefined;
    const parsed = parseOfferingKey(record.model);
    return parsed.provider ? { provider: parsed.provider, id: parsed.id } : undefined;
  }

  /**
   * What a move of the task asked now would wait for beyond its turn and
   * commands, which end once its waiting heavy runs leave the line (the
   * line-wait offer, docs/heavy-runs.md, "A task that moves").
   */
  moveWouldWaitFor(taskId: string): string[] {
    const record = this.options.tasks.get(taskId);
    return record ? this.lastingWaits(record).map(englishOf) : [];
  }

  /**
   * The safe pause's blockers that outlast the crewmate's turn: its merge,
   * its page and its review. Off a computer out of reach, the page and the
   * review stay behind with it, as the crossing map says of the page.
   */
  private lastingWaits(record: TaskRecord, path: MovePath = this.pathOf(record)): Said[] {
    const blockers: Said[] = [];
    if (record.pendingSettle) blockers.push(said("crewmateMoveMergeSettles"));
    // A live page, or one in the captain's hands, never moves or closes under the captain.
    const page = waitsFor("browserPage", path);
    if (
      page &&
      (this.options.browsers?.fact(record.id)?.state === "open" ||
        this.options.browsers?.withCaptain(record.id) === true)
    )
      blockers.push(page);
    if (path !== "away" && reviewOpen(this.options.tasks, record.id))
      blockers.push(...this.reviewWaits(record.id));
    return blockers;
  }

  /**
   * How the task leaves the computer it runs on, for the crossing map: off
   * one out of reach only while a move asked that way still finds it so.
   */
  pathOf(record: TaskRecord): MovePath {
    const move = record.shape?.computer_move;
    const from = move?.from ?? this.computerOf(record);
    if (move?.away && this.isAway(from, record.id)) return "away";
    return from === RUNS_ON_THIS_MAC ? "home" : "computer";
  }

  /**
   * What each open review of the task waits for before it closes (#1112):
   * one still reading finishes; one whose last report asked the first mate
   * waits for its answer; and a code pass kept for the proof read waits for
   * the builder's live validation (docs/delivery-rigor.md, "A pass goes
   * directly to the builder"), which the builder runs while its move waits.
   */
  private reviewWaits(taskId: string): Said[] {
    const waits = this.options.tasks.graph
      .children(taskId)
      .flatMap((child) =>
        child.shape?.kind === "review"
          ? [child, ...liveAdviceUnder(this.options.tasks, child.id)]
          : [],
      )
      .filter((child) => !TaskService.isClosed(child))
      .map((review) => {
        if (!readsBuilder(review)) return REVIEW_FINISHES;
        const runtime = this.host.runtime(review.id);
        if (runtime && (runtime.turn.busy || runtime.session?.isStreaming() === true))
          return REVIEW_FINISHES;
        if (this.options.tasks.lastReportEntries(review.id).at(-1)?.declared.needsFirstmate)
          return "crewmateMoveReviewAsksFirstmate";
        const assigned = review.delivery?.headSha;
        if (assigned && review.delivery?.passedHead === assigned)
          return "crewmateMoveReviewReadsValidation";
        return REVIEW_FINISHES;
      });
    return [...new Set(waits)].map((name) => said(name));
  }

  /** `pauseWaits` in English, for the words the first mate reads. */
  pauseBlockers(taskId: string): string[] {
    return this.pauseWaits(taskId).map(englishOf);
  }

  /** What still stops the move's safe pause, each as the fact its record words. */
  private pauseWaits(taskId: string): Said[] {
    const record = this.options.tasks.get(taskId);
    if (!record) return [];
    const move = record.shape?.computer_move;
    // What the move waits for of the task's own stores is the crossing map's;
    // off a computer out of reach nothing there can be waited for, so its
    // turn, its commands and its page stay behind with it.
    const path = this.pathOf(record);
    const away = path === "away";
    const runtime = this.host.runtime(taskId);
    const blockers: Said[] = [];
    // Its heavy runs there leave that computer's line only once it answered (`SourceConfirmations`).
    if (!away && move?.unconfirmed)
      blockers.push(
        said("crewmateMoveSourceConfirms", { computer: this.host.computerSaid(move.from) }),
      );
    const turn = waitsFor("crewTurn", path);
    if (turn && runtime && (runtime.turn.busy || runtime.session?.isStreaming() === true))
      blockers.push(turn);
    // A switch to another model goes first at a turn's end, in place; the
    // move to another computer waits for the pause after it.
    const modelSwitch = waitsFor("modelSwitch", path);
    if (modelSwitch && (record.shape?.model_switch || this.host.switchingModel(taskId)))
      blockers.push(modelSwitch);
    const commands = waitsFor("runningCommands", path);
    if (
      commands &&
      (this.options.hasRunningJobs?.(taskId) === true ||
        this.host.clientJobStart(taskId) !== undefined ||
        this.host.clientTaskCount(taskId) > 0)
    )
      blockers.push(commands);
    blockers.push(...this.lastingWaits(record, path));
    // Off a computer out of reach only the destination is waited for.
    for (const id of move ? (away ? [move.to] : [move.from, move.to]) : []) {
      if (id === RUNS_ON_THIS_MAC) continue;
      if (this.host.beingUpdated(id) || this.options.machines?.ready(id, taskId) !== true)
        blockers.push(said("crewmateMoveComputerInReach", { computer: this.computerName(id) }));
    }
    return blockers;
  }
}

/** The wait an open review names while it still reads the change. */
const REVIEW_FINISHES = "crewmateMoveReviewFinishes";

/** `dir`, or its nearest folder that exists, whose disk a working copy there goes on. */
function existingParent(dir: string): string {
  let at = dir;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return at;
}
