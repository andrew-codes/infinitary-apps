import { englishOf, said } from "@shared/i18n/said";
import type { ComputerMove, MoveCancel } from "@shared/placement";
import type { MoveEnding } from "@shared/workStay";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

type ConfirmationsHost = {
  /** What waited on the task's lane, once its line confirmed the cancel. */
  deliverLane(taskId: string): void;
  broadcastCrewCounts(): void;
  now(): number;
};

/**
 * A move to another computer, or its cancel, counts only once the heavy-run
 * line of the computer it leaves answered an order sent after it
 * (docs/heavy-runs.md, "A task that moves"). Until then the record keeps it
 * unconfirmed - the move's `unconfirmed`, the task's `move_cancel` - so a
 * look on any path, a restart included, sees it: an unconfirmed move does
 * not look for its safe pause, and an unconfirmed cancel holds the task's
 * lane. Each answer settles only the move or cancel it was asked for, by
 * its `at`.
 */
export class SourceConfirmations {
  /** Moves and cancels asked of their line in this run by task and `at`, so a tick asks each once and a restart asks again. */
  private readonly askedMoves = new Set<string>();
  private readonly askedCancels = new Set<string>();
  /** Cancels this run saw confirmed, so a call whose own reply came later still answers so. */
  private readonly confirmedCancels = new Set<string>();

  constructor(
    private readonly options: Pick<CrewSupervisorOptions, "tasks" | "moveChangedLine">,
    private readonly host: ConfirmationsHost,
    /** The move's look for its safe pause, once its line confirmed it. */
    private readonly look: (taskId: string) => void,
    private readonly names: { computerName(id: string): string },
    /** The move was called off: its one ending (`MoveEnding`), written and told once. */
    private readonly ended: (taskId: string, end: MoveEnding) => void = () => {},
  ) {}

  /**
   * Resolves true once the move `at` names counts, looking for its safe
   * pause; false while it waits for its answer. A move written without
   * `unconfirmed`, off a computer out of reach, counts at once.
   */
  async move(taskId: string, from: string, at: number): Promise<boolean> {
    const move = this.options.tasks.get(taskId)?.shape?.computer_move;
    const line =
      move?.at === at && move.unconfirmed ? this.options.moveChangedLine?.(from) : undefined;
    this.askedMoves.add(`${taskId}:${at}`);
    if (!line) {
      if (!this.confirmMove(taskId, at)) this.look(taskId);
      return true;
    }
    void line.applied.then(() => this.confirmMove(taskId, at));
    return (await line.confirmed.catch(() => false)) && this.settledMove(taskId, at);
  }

  /**
   * Cancels a waiting `move` as `by` asked, and answers where the cancel
   * stands. A move that left its computer as it is (`away`), replacing no
   * move or cancel that computer may still list, or with no line to tell,
   * it counts at once; otherwise the task keeps it as its `move_cancel`
   * until that computer confirms it, even while it is out of reach.
   */
  async cancelMove(
    taskId: string,
    handle: string,
    move: ComputerMove,
    by: "captain" | "firstmate",
  ): Promise<string> {
    const [fromName, toName] = [
      this.names.computerName(move.from),
      this.names.computerName(move.to),
    ];
    // Only a move that left its computer as it is, replacing nothing it lists, is on no list there.
    const cancel =
      (move.away && !move.listed) || !this.options.moveChangedLine
        ? undefined
        : { from: move.from, to: move.to, at: this.host.now() };
    const fact = said(cancel ? "crewmateMoveCancelAsked" : "crewmateMoveCancelled", {
      to: toName,
      from: fromName,
    });
    const line = { text: englishOf(fact), said: fact, actor: by };
    this.options.tasks.placement.setComputerMove(taskId, null, line, cancel, true);
    // With no line to confirm it, the move ends here; otherwise once that line confirms.
    if (!cancel)
      this.ended(taskId, {
        move: move.at,
        outcome: "called-off",
        from: move.from,
        to: move.to,
        by: move.by,
      });
    this.host.broadcastCrewCounts();
    return SourceConfirmations.cancelAnswer(handle, fromName, await this.cancel(taskId, cancel));
  }

  /**
   * Where the cancel `at` names stands after its line's first reply:
   * `confirmed` once it counts, delivering what waited; `pending` while it
   * waits for its answer; `superseded` once the move was asked again
   * before it counted. No cancel kept, for a move its computer never had
   * to confirm (`cancelMove`), delivers at once.
   */
  private async cancel(taskId: string, cancel: MoveCancel | undefined): Promise<CancelState> {
    if (!cancel) {
      this.host.deliverLane(taskId);
      return "confirmed";
    }
    this.askedCancels.add(`${taskId}:${cancel.at}`);
    const line = this.options.moveChangedLine?.(cancel.from);
    if (line) void line.applied.then(() => this.endCancel(taskId, cancel));
    if (!line || (await line.confirmed.catch(() => false))) this.endCancel(taskId, cancel);
    if (this.confirmedCancels.has(`${taskId}:${cancel.at}`)) return "confirmed";
    return this.options.tasks.get(taskId)?.shape?.move_cancel?.at === cancel.at
      ? "pending"
      : "superseded";
  }

  /**
   * Asks again for a move or cancel this run has not asked for, such as
   * one a restart found unconfirmed. Runs on the shared tick and at boot,
   * before the boot's looks.
   */
  resume(record: TaskRecord): void {
    const move = record.shape?.computer_move;
    if (
      move?.phase === "waiting" &&
      move.unconfirmed &&
      !this.askedMoves.has(`${record.id}:${move.at}`)
    )
      void this.move(record.id, move.from, move.at);
    const cancel = record.shape?.move_cancel;
    if (cancel && !this.askedCancels.has(`${record.id}:${cancel.at}`))
      void this.cancel(record.id, cancel);
  }

  /** Whether the move `at` names is still the task's and was this call's to confirm; it then looks. */
  private confirmMove(taskId: string, at: number): boolean {
    if (!this.options.tasks.placement.confirmComputerMove(taskId, at)) return false;
    this.host.broadcastCrewCounts();
    this.look(taskId);
    return true;
  }

  /** The move `at` names counts: confirmed now, or by an answer that came first. */
  private settledMove(taskId: string, at: number): boolean {
    if (this.confirmMove(taskId, at)) return true;
    const move = this.options.tasks.get(taskId)?.shape?.computer_move;
    return move?.at === at && !move.unconfirmed;
  }

  private endCancel(taskId: string, cancel: MoveCancel): void {
    const fact = said("crewmateMoveCancelConfirmed", {
      computer: this.names.computerName(cancel.from),
    });
    if (!this.options.tasks.placement.endMoveCancel(taskId, cancel.at, fact)) return;
    this.confirmedCancels.add(`${taskId}:${cancel.at}`);
    this.ended(taskId, {
      move: cancel.at,
      outcome: "called-off",
      from: cancel.from,
      to: cancel.to,
    });
    this.host.broadcastCrewCounts();
    this.host.deliverLane(taskId);
  }

  /**
   * Whether `from`'s line may still list `record` as moving: an ordinary
   * waiting move off it, or a cancel it has not confirmed. A leave-behind
   * move replacing one keeps it (`ComputerMove.listed`); only an ordinary
   * move is replaced by one.
   */
  static mayList(record: TaskRecord | undefined, from: string): boolean {
    const move = record?.shape?.computer_move;
    const waits = move?.phase === "waiting" && move.from === from && !move.away;
    return Boolean(waits) || record?.shape?.move_cancel?.from === from;
  }

  /** The answer to a move asked of a computer whose line has not confirmed it yet; served to the first mate. */
  static unconfirmedMove(handle: string, toName: string, fromName: string): string {
    // i18n-exempt: a tool answer served to the first mate
    return `Asked to move ${handle} to ${toName}; ${fromName} has not confirmed it yet, so it has not moved and its heavy runs there keep their places until ${fromName} answers.`;
  }

  /** The answer to a cancel, by where it stands (`cancel`); served to the first mate. */
  private static cancelAnswer(handle: string, fromName: string, state: CancelState): string {
    // i18n-exempt: tool answers served to the first mate
    if (state === "confirmed") return `${handle} stays on ${fromName}.`;
    // i18n-exempt: a tool answer served to the first mate
    if (state === "superseded")
      return `${handle}'s move was asked for again before ${fromName} confirmed the cancel, so that move stands.`;
    // i18n-exempt: a tool answer served to the first mate
    return `Asked to cancel ${handle}'s move; ${fromName} has not confirmed the cancel yet, so its heavy runs there are refused and messages to it wait until ${fromName} answers.`;
  }
}

type CancelState = "confirmed" | "pending" | "superseded";
