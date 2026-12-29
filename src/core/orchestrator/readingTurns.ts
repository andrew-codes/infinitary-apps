import { setImmediate } from "node:timers";

/**
 * Hands the main thread to one reading per event-loop turn, in the order
 * their answers came: a look's check readings and run watch readings
 * share one line, since one look sets both off. They ask the host together,
 * so the answers land together, and each sets off up to four record writes
 * and all that hears them: run back to back, 48 check readings held the main
 * thread for a second on the captain's record (INF-17159).
 *
 * The readings form one line because Node runs every immediate already queued
 * before it takes other work, so an immediate each would still run as one
 * stretch. A reading that finds no line goes on at once, and one that has the
 * turn keeps it for every answer it gets in it, so only readings behind
 * another wait. While the line runs, `hold` keeps the board's push and the
 * presentation refresh for its end: spread over turns, the writes would
 * otherwise set off a push every few readings in place of one.
 */
export class ReadingTurns {
  private readonly waiting: { reading: object; resume: () => void }[] = [];
  /** Whose turn it is; undefined while no line runs. */
  private current: object | undefined;
  /** Whether that reading went on since the line's last immediate. */
  private wentOn = false;

  constructor(
    private readonly hold: () => (() => void) | undefined,
    /** Runs `run` in a later turn of the event loop; Node's own, which a test's fake timers leave. */
    private readonly nextTurn: (run: () => void) => void = (run) => setImmediate(run),
  ) {}

  /** Resolves once `reading` has the turn, which lasts until its next wait. */
  next(reading: object): Promise<void> {
    if (this.current && this.current !== reading) {
      return new Promise((resume) => {
        this.waiting.push({ reading, resume });
      });
    }
    this.wentOn = true;
    if (!this.current) {
      this.current = reading;
      this.start();
    }
    return Promise.resolve();
  }

  /**
   * `answer`, handed on once `reading` has the turn. A failed one waits for
   * it too: a host that is down fails every reading at once.
   */
  async after<T>(reading: object, answer: Promise<T>): Promise<T> {
    try {
      return await answer;
    } finally {
      await this.next(reading);
    }
  }

  private start(): void {
    const release = this.hold();
    const turn = () => {
      // The loop takes a host's answers and runs its immediates in one turn, so a reading
      // that just went on has this one, and the next in line waits for the one after.
      if (this.wentOn) {
        this.wentOn = false;
        this.nextTurn(turn);
        return;
      }
      const next = this.waiting.shift();
      this.current = next?.reading;
      if (next) {
        next.resume();
        this.nextTurn(turn);
        return;
      }
      // A turn after the last reading's, so what that one wrote is held too.
      release?.();
    };
    this.nextTurn(turn);
  }
}
