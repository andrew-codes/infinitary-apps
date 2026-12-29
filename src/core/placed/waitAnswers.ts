/** The shortest time between two answers that only say a run still waits. */
export const WAIT_ANSWER_GAP_MS = 100;
/**
 * How long every held claim together may take to hear such an answer. With the
 * claim's hold (`CLAIM_HOLD_MS`) before it, it stays under the channel's
 * one-minute bound, so a line of more than 200 runs shortens the gap instead.
 */
export const WAIT_ANSWER_SPREAD_MS = 20_000;

/**
 * Gives held claims their turn to answer that their run still waits, one at a
 * time. A change in the line reaches every run behind it, and each answered
 * wrapper asks again two seconds later on a new connection: told together, a
 * long line overflows the connections the system keeps waiting for a busy app,
 * and any crew command sent in that moment is refused (INF-17309). Turns
 * chain, each set after the last, so an app that was busy catches up at the
 * same pace instead of all at once.
 */
export class WaitAnswers {
  private readonly due = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** `held` counts the claims the line now keeps. */
  constructor(private readonly held: () => number) {}

  /** Queues `answer` behind those already due; asked again, it keeps its turn. */
  add(answer: () => void): void {
    this.due.add(answer);
    if (!this.timer) this.next();
  }

  /** Takes back an answer with nothing left to say, or already given. */
  delete(answer: () => void): void {
    this.due.delete(answer);
  }

  private next(): void {
    const [answer] = this.due;
    if (!answer) return;
    this.due.delete(answer);
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.next();
      },
      Math.min(WAIT_ANSWER_GAP_MS, WAIT_ANSWER_SPREAD_MS / this.held()),
    );
    this.timer.unref?.();
    answer();
  }
}
