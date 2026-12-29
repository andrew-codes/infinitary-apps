import type { IdleLadderHost } from "./idleLadder";
import type { NextMove } from "./nextMove";

/** How many started tasks the boot sweep reconciles on one turn of the main thread (`runInTurns`). */
const STARTED_PAGE = 5;

/**
 * The idle reconciler's pass over every live task (`IdleLadder.reconcileIdle`,
 * docs/report-sort.md, "The idle ladder"): the ladder decides about one
 * started task, the next-move check about the parts that wait for a start,
 * and this goes over them, in one turn of the main thread or a page a turn.
 */
export class IdlePass {
  /** The idle clocks the pass under way starts, written together as it ends (`reconcileStarted`). */
  private clocksToStart: string[] | undefined;

  constructor(
    private readonly host: Pick<IdleLadderHost, "tasks" | "runtime">,
    private readonly nextMove: Pick<NextMove, "reconcile" | "reconcileInTurns">,
    private readonly acts: {
      checkCutOffs: () => void;
      reconcileTask: (taskId: string, now: number) => void;
    },
  ) {}

  run(now: number): void {
    // One projection per pass: each witness re-reads its task, and each
    // read composed the whole record again, its saved delivery facts
    // parsed anew each time (INF-3412). A write inside clears it.
    this.host.tasks.readProjection(() => {
      // Every live task: the started ones the loop reads, and the open parts,
      // their parents and the work waiting on them the next-move check reads.
      const live = [...this.host.tasks.listOpen(), ...this.host.tasks.listActive()].map(
        (record) => record.id,
      );
      this.host.tasks.readAhead(live);
      this.acts.checkCutOffs();
      const started = this.host.tasks.listActive().map((record) => record.id);
      this.reconcileStarted(started, now, () => {
        // Any write, even one that changes nothing, clears what the pass read
        // ahead, and the check would then read every open part again row by
        // row. A task's reconcile above may write, so the check reads ahead
        // again, which reads only what a write cleared. It runs before the
        // clocks' commit for the same reason (INF-15995); it reads no idle
        // clock, so it sees the same record either way.
        this.host.tasks.readAhead(live);
        this.nextMove.reconcile(now);
      });
    });
  }

  /**
   * The boot sweep's pass: `run` a page of tasks at a time, each on a turn of
   * the main thread that `nextTurn` settles on. In one turn, the first pass over a record of 1,600 live tasks held the main thread about
   * 0.15 s with the record in memory (INF-17647). Each page reads its tasks
   * as they stand on its turn, so what moved since the sweep began is read
   * as the minute's pass would read it.
   */
  async runInTurns(now: () => number, nextTurn: () => Promise<void>): Promise<void> {
    const tasks = this.host.tasks;
    tasks.readProjection(() => this.acts.checkCutOffs());
    const started = tasks.listActive().map((record) => record.id);
    for (let from = 0; from < started.length; from += STARTED_PAGE) {
      await nextTurn();
      const page = started.slice(from, from + STARTED_PAGE);
      tasks.readProjection(() => {
        tasks.readAhead(page);
        this.reconcileStarted(page, now());
      });
    }
    await this.nextMove.reconcileInTurns(now, nextTurn);
  }

  /**
   * Reconciles these started tasks, then runs `then`, then writes the idle
   * clocks they start in one commit: a clock is its task's last act in the
   * pass, and no other task's reconcile reads it. One commit each, at the
   * start after a quit cut every turn short, ran every task-change listener
   * the app wires once per started task.
   */
  private reconcileStarted(ids: readonly string[], now: number, then = () => {}): void {
    const clocks: string[] = [];
    this.clocksToStart = clocks;
    try {
      for (const id of ids) this.acts.reconcileTask(id, now);
      this.clocksToStart = undefined;
      then();
    } finally {
      this.clocksToStart = undefined;
      // A turn that began later in the pass ended the stretch a clock would
      // start. Read before the first write, which clears the projection.
      const idle = clocks.filter(
        (id) =>
          this.host.tasks.get(id)?.idleSince == null && this.host.runtime(id)?.turn.busy !== true,
      );
      if (idle.length > 0)
        this.host.tasks.together(() => {
          for (const id of idle) this.host.tasks.turns.markIdle(id, { at: now });
        });
    }
  }

  /** Starts a task's idle clock: with the others of the pass under way, or at once outside one. */
  startClock(taskId: string, now: number): void {
    if (this.clocksToStart) this.clocksToStart.push(taskId);
    else this.host.tasks.turns.markIdle(taskId, { at: now });
  }
}
