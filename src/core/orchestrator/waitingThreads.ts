import type { AskRecord } from "../storage/askStore";
import type { TaskService } from "../tasks/taskService";
import type { AskEnding, AskState, AskThread } from "./askEnding";

/** What was written since the last reading: tasks, cards raised on a task, or the record as a whole. */
type Moves = { tasks: Set<string>; raised: Set<string>; reset: boolean };

const noMoves = (): Moves => ({ tasks: new Set(), raised: new Set(), reset: false });

/**
 * The messages a turn's end may pass over (docs/task-capture.md, "Answer
 * delivery"): those the last reading found waiting, each with its thread as
 * it was read then.
 *
 * A kept thread may only say that its message still waits. Work leaves a
 * thread, or ends, only by a write to a task the thread holds, or by the card
 * its choice came from going up on another task; either drops the thread
 * here. Work that joined since is missing from a kept thread, but more work
 * only keeps a message waiting longer. So a message is never acted on from a
 * kept thread: once that no longer holds, it is read again in full. The
 * message's own row, the cards and the requests save no task change, so they
 * are read as they stand each time.
 */
export class WaitingThreads {
  private kept = new Map<string, { thread: AskThread; cardId?: string }>();
  private moves = noMoves();
  private following = false;

  constructor(
    private readonly tasks: TaskService,
    private readonly ending: AskEnding,
  ) {}

  /**
   * Starts one reading: which of these messages it must read, all of them or
   * those that may have moved. Every message found waiting again is handed
   * back through `keep`.
   */
  toRead(asks: readonly AskRecord[], which: "all" | "moved"): readonly AskRecord[] {
    this.follow();
    const { kept, moves } = this;
    // Swapped before anything is read, so a write this reading makes counts for the next.
    this.kept = new Map();
    this.moves = noMoves();
    if (which === "all" || moves.reset) return asks;
    return asks.filter((ask) => {
      const held = kept.get(ask.id);
      if (!held || this.movedIn(held.thread, moves)) return true;
      if (!this.ending.stillWaits({ ...held.thread, ask }, held.cardId)) return true;
      this.kept.set(ask.id, held);
      return false;
    });
  }

  keep(thread: AskThread, state: AskState): void {
    if (state.kind === "working") this.kept.set(thread.ask.id, { thread });
    else if (state.kind === "waiting")
      this.kept.set(thread.ask.id, { thread, cardId: state.cardId });
  }

  private movedIn(thread: AskThread, moves: Moves): boolean {
    if (thread.work.some((task) => moves.tasks.has(task.id))) return true;
    for (const cardId of thread.anchors ?? []) if (moves.raised.has(cardId)) return true;
    return false;
  }

  private follow(): void {
    if (this.following) return;
    this.following = true;
    this.tasks.onChange((change) => {
      if (change.reset) this.moves.reset = true;
      // A republish wrote no row (`TaskChange.republish`).
      if (change.republish) return;
      for (const id of change.taskIds) this.moves.tasks.add(id);
      for (const id of change.removed) this.moves.tasks.add(id);
      for (const event of change.events)
        if (event.kind === "card_raised" && event.ref) this.moves.raised.add(event.ref);
    });
  }
}
