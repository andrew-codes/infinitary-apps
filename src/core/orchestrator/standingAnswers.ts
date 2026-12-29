import type { DeclaredWait } from "../storage/heartbeatLooks";
import type { InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import type { Standing, StandingRow, StandingWorkHost } from "./standingWork";
import { newestLook, nextLook } from "./standstill";

/**
 * Which rows are due (docs/automation.md, "The standstill clock"): a row shown is not a row
 * handled, so a look counts only once it was answered. An answer is a steer the first mate sent
 * after the look, an open card that asks the captain, or a wait the first mate declared. What it
 * declared is kept and shown back, never judged here.
 */

export type AnswerHost = Pick<StandingWorkHost, "tasks" | "waits"> & {
  inbox: Pick<InboxStore, "looks">;
};

/**
 * Why a clock owes a look: it came due and was not shown since, it was shown and got no answer,
 * or the first mate asked to see it again by now.
 */
type Owed = "due" | "unanswered" | "again";

/** One clock on a row; a request with no work has the row's own. */
type Clock = { id: string; task?: TaskRecord; at: number };

export class RowAnswers {
  private questions?: Map<string, string[]>;

  constructor(
    private readonly host: AnswerHost,
    private readonly now: number,
  ) {}

  /** Read once, and only when a look needs it: the heartbeat asks on every tick. */
  private get asked(): Map<string, string[]> {
    this.questions ??= this.host.waits.openQuestions();
    return this.questions;
  }

  /** The clocks on a row that owe a look. */
  due(row: StandingRow): Standing[] {
    return row.clocks.filter(({ task, step }) =>
      Boolean(this.owes(row, { id: task.id, task, at: step.at })),
    );
  }

  rowDue(row: StandingRow): boolean {
    return this.reasons(row).length > 0;
  }

  /** Whether a clock on the row was shown and got no answer. */
  unanswered(row: StandingRow): boolean {
    return this.reasons(row).includes("unanswered");
  }

  private reasons(row: StandingRow): Owed[] {
    const clocks: Clock[] = row.ask
      ? [{ id: row.id, at: row.ask.at }]
      : row.clocks.map(({ task, step }) => ({ id: task.id, task, at: step.at }));
    return clocks.flatMap((clock) => this.owes(row, clock) ?? []);
  }

  /** When the clock last came due. Parked work is the captain's: its one new fact is due once. */
  private turnOf(row: StandingRow, clock: Clock): number | undefined {
    return row.released ?? newestLook(clock.at, this.now);
  }

  private owes(row: StandingRow, clock: Clock): Owed | undefined {
    const turn = this.turnOf(row, clock);
    if (turn === undefined) return undefined;
    const look = this.lookSince(clock.id, row.id, turn);
    const wait = look === undefined ? undefined : this.host.inbox.looks.waitOn(row.id);
    // Its own earlier time brings the row back; a later one never holds it past `turn`.
    if (look !== undefined && wait && wait.at >= look)
      return wait.again !== undefined && this.now >= wait.again ? "again" : undefined;
    if (this.answeredOnTask(row, clock, turn) || this.answeredOnEnd(row, look)) return undefined;
    return look === undefined ? "due" : "unanswered";
  }

  private lookSince(id: string, rowId: string, turn: number): number | undefined {
    const look = this.host.inbox.looks.inspectionAt(id, rowId);
    return look !== undefined && look >= turn ? look : undefined;
  }

  /**
   * The task itself was steered or asked about since a row last showed it: that answer holds
   * wherever its wait ends now, since asking about it moves its wait to the captain's cards.
   */
  private answeredOnTask(row: StandingRow, { id, task }: Clock, turn: number): boolean {
    if (!task) return false;
    const look = this.host.inbox.looks.lastInspection(id);
    if (look === undefined || look < turn) return false;
    if (this.steered(task, look) || this.asks(id)) return true;
    return (
      row.line?.kind === "your-captain" &&
      this.host.waits.witnesses(id, this.now).mergeHeldOnly !== true
    );
  }

  /** What the row's wait ends on was steered or asked about since this row showed the clock. */
  private answeredOnEnd(row: StandingRow, look: number | undefined): boolean {
    if (look === undefined || !row.task) return false;
    return this.steered(row.task, look) || this.asks(row.task.id);
  }

  private asks(id: string): boolean {
    return this.asked.has(id);
  }

  /** The newest steer by the first mate, to the task or to a review of it, which its row stands for. */
  private steer(task: TaskRecord, since: number): { at: number; text: string } | undefined {
    const { tasks } = this.host;
    return [task, ...tasks.graph.openChildren(task.id).filter(TaskService.isDeliveryChild)]
      .flatMap(({ id }) => tasks.turns.latestFirstmateSteer(id, since) ?? [])
      .sort((a, b) => b.at - a.at)[0];
  }

  private steered(task: TaskRecord, since: number): boolean {
    return this.steer(task, since) !== undefined;
  }

  /** What the first mate last did about the row, for the row to show beside its facts. */
  last(row: StandingRow): {
    wait?: DeclaredWait;
    steer?: { at: number; text: string };
    cards: string[];
  } {
    const wait = this.host.inbox.looks.waitOn(row.id);
    const own = row.clocks.find(({ task }) => task.id === row.id);
    const steer = row.task && own ? this.steer(row.task, own.step.at) : undefined;
    const ids = new Set([
      ...(row.task ? [row.task.id] : []),
      ...row.clocks.map(({ task }) => task.id),
    ]);
    const cards = new Set([...ids].flatMap((id) => this.asked.get(id) ?? []));
    return { ...(wait ? { wait } : {}), ...(steer ? { steer } : {}), cards: [...cards] };
  }

  /** When an answered row is next due at the latest; undefined for one shown once for its fact. */
  returnsAt(row: StandingRow): number | undefined {
    if (row.released !== undefined) return undefined;
    const steps = row.ask ? [row.ask.at] : row.clocks.map(({ step }) => step.at);
    return Math.min(...steps.map((at) => nextLook(at, this.now)));
  }
}
