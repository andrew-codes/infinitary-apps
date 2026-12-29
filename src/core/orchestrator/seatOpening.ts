import { randomUUID } from "node:crypto";
import { END_TURN_WAIT_MS } from "../session/bounds";
import type { ModelSession } from "../session/session";

/** How long the conversation may take to open before the failure card says it did not. */
export const OPENING_LIMIT_MS = 5 * 60_000;

/** The conversation while it opens; `over` once it was stopped, whatever still runs of it. */
export type Opening = {
  id: string;
  startedAt: number;
  over: boolean;
  stop(why: "interrupted" | "late"): void;
};

/**
 * One attach of the first mate's conversation at a time, ended by the
 * captain's interrupt or by its own limit even when what it waits on never
 * answers, and held until an interrupted session is gone, so two never write
 * one transcript.
 */
export class SeatOpening {
  /** The conversation opening now, which the captain's interrupt and `OPENING_LIMIT_MS` stop. */
  now: Opening | undefined;
  /** How many openings the captain stopped: an asker left without a session reads whether one was its own. */
  stops = 0;
  /** The session an interrupt let go of, until nothing of it writes to the conversation any more. */
  leaving: Promise<void> | undefined;

  /** What a stop left running that may still write to the conversation's folders. */
  private readonly leftRunning = new Set<Promise<unknown>>();

  constructor(private readonly clock: () => number) {}

  /**
   * Settles once nothing a stop let go of writes to the conversation's
   * folders any more, or once its wait is up: one that never ends holds no
   * purge.
   */
  async quiet(): Promise<void> {
    await this.leaving;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, END_TURN_WAIT_MS);
    });
    await Promise.race([Promise.all(this.leftRunning), late]);
    clearTimeout(timer);
  }

  private leave(running: Promise<unknown>): void {
    const left: Promise<unknown> = running
      .catch(() => {})
      .finally(() => this.leftRunning.delete(left));
    this.leftRunning.add(left);
  }

  /** The next opening waits for this session to go; one still there after the stop's own wait is ended. */
  after(session: ModelSession): void {
    const leaving = this.gone(session).finally(() => {
      if (this.leaving === leaving) this.leaving = undefined;
    });
    this.leaving = leaving;
    this.leave(session.closed());
  }

  /** The captain interrupts the conversation while it opens: whoever asked for it goes without. */
  stop(): void {
    if (!this.now) return;
    this.stops += 1;
    this.now.stop("interrupted");
  }

  /** Runs `attach`, which lets go unused of a session it opens after `over`; nothing once stopped. */
  async open(
    attach: (opening: Opening) => Promise<ModelSession | undefined>,
  ): Promise<ModelSession | undefined> {
    let stop: Opening["stop"] = () => {};
    const stopped = new Promise<"interrupted" | "late">((resolve) => {
      stop = resolve;
    });
    const opening: Opening = {
      id: randomUUID(),
      startedAt: this.clock(),
      stop: (why) => {
        opening.over = true;
        stop(why);
      },
      over: false,
    };
    this.now = opening;
    const timer = setTimeout(() => opening.stop("late"), OPENING_LIMIT_MS);
    try {
      const attached = attach(opening);
      const ended = await Promise.race([attached, stopped]);
      if (opening.over) this.leave(attached);
      if (ended === "late")
        throw new Error(
          `The first mate's conversation did not open within ${OPENING_LIMIT_MS / 60_000} minutes.`,
        );
      return ended === "interrupted" ? undefined : ended;
    } finally {
      clearTimeout(timer);
      if (this.now === opening) this.now = undefined;
    }
  }

  private async gone(session: ModelSession): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), END_TURN_WAIT_MS);
    });
    const closed = session.closed().catch(() => {});
    if ((await Promise.race([closed, late])) === "late") {
      try {
        session.letGoNow?.();
      } catch (caught) {
        console.warn("[firstmate] an interrupted session did not let go cleanly:", caught);
      }
    }
    clearTimeout(timer);
  }
}
