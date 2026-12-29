import type { ModelSession, SessionEvent } from "../../src/core/session/session.ts";

/** A stretch in which no turn ran while the builder's background work did, and what it called that work. */
export type BackgroundWait = { from: number; to: number; work: string[] };

/**
 * What a builder's client still has to do once its prompt's turn ends. A command the builder started
 * in the background outlives that turn, and the client takes a turn of its own when it ends
 * (docs/claude-client.md, `continuation_started`), as every crewmate in the app relies on.
 */
export class BackgroundWork {
  readonly waits: BackgroundWait[] = [];
  private running = 0;
  private names: string[] = [];
  /**
   * The client reports ended work before it says the turn that work brings began, and a runner can
   * read both late, in one go: a count of zero alone would end the trial just before that turn.
   */
  private turnOwed = false;
  private failure: Error | undefined;
  private wake = () => {};

  constructor(private readonly session: Pick<ModelSession, "isStreaming">) {}

  observe(event: SessionEvent): void {
    if (event.type === "background_work_changed") {
      const idle = !this.session.isStreaming();
      if (event.count === undefined && idle)
        this.failure = new Error("The client ended while its background work ran");
      if (idle && (event.count ?? 0) < this.running) this.turnOwed = true;
      this.running = event.count ?? 0;
      // The wait for an owed turn is still that of the work that brings it.
      if (event.tasks?.length) this.names = event.tasks.map(({ description }) => description);
    } else if (event.type === "continuation_started") this.turnOwed = false;
    else if (event.type === "continuation_ended") {
      if (event.error !== undefined) this.failure = new Error(event.error);
    } else return;
    this.wake();
  }

  /** Read `ended` again: a limit reached between turns reaches no turn, so no event follows it. */
  look(): void {
    this.wake();
  }

  /**
   * Called once the prompt settled. Resolves between turns: when the last one left no background
   * work, or once `ended`. True when the trial ended during a wait, with that work still going on. A
   * client that failed on its own rejects, as its prompt would.
   */
  async finish(ended: () => boolean): Promise<boolean> {
    let waited = false;
    for (;;) {
      const idle = !this.session.isStreaming();
      if (idle && ended()) return waited;
      if (this.failure && !ended()) throw this.failure;
      if (idle && this.running === 0 && !this.turnOwed) return false;
      const from = Date.now();
      const work = this.names;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      if (idle) this.waits.push({ from, to: Date.now(), work });
      waited = idle;
    }
  }
}
