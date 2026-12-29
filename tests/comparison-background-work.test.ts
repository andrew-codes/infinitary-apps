import { expect, it } from "vitest";
import { BackgroundWork } from "../scripts/evals/backgroundWork.ts";
import type { SessionEvent } from "../src/core/session/session.ts";

/** What can happen next to a paired builder's client, in the order Claude Code 2.1.356 reports it. */
type Step =
  | "work starts"
  | "work ends"
  | "a watched line arrives"
  | "the turn answers"
  | "the owed turn begins"
  | "the story is accepted"
  | "a limit is reached"
  | "the client exits";
type Outcome = "goes on" | "ended" | "ended while waiting" | "failed";

/**
 * A paired trial over a stand-in for the builder's session. The client reads the notice of ended work
 * before it goes idle, or begins a turn for it once idle; a watched line begins one too, its work still
 * running. `outcome` is what the rule says of the steps so far, kept apart from the follower's reading.
 */
class Trial {
  outcome: Outcome = "goes on";
  read: Outcome = "goes on";
  private streaming = true;
  private prompt = true;
  private running = 0;
  private notices = 0;
  private stopped = false;
  private settlePrompt = () => {};
  private readonly work = new BackgroundWork({ isStreaming: () => this.streaming });

  constructor() {
    void new Promise<void>((resolve) => {
      this.settlePrompt = resolve;
    })
      .then(() => this.work.finish(() => this.stopped))
      .then(
        (waiting) => {
          this.read = waiting ? "ended while waiting" : "ended";
        },
        () => {
          this.read = "failed";
        },
      );
  }

  /** The steps the client can take from here; none once the trial is over. */
  next(): Step[] {
    const steps: Step[] = [];
    if (this.outcome !== "goes on") return steps;
    if (this.running > 0) steps.push("work ends");
    if (this.streaming) {
      if (this.running < 2) steps.push("work starts");
      steps.push("the turn answers", "the story is accepted");
    } else {
      if (this.running > 0) steps.push("a watched line arrives");
      if (this.notices > 0) steps.push("the owed turn begins");
    }
    // A prompt whose client exits rejects by itself, before the follower is asked.
    if (!this.prompt) steps.push("the client exits");
    steps.push("a limit is reached");
    return steps;
  }

  take(step: Step): void {
    if (step === "work starts") this.count(this.running + 1);
    else if (step === "work ends") {
      this.notices++;
      this.count(this.running - 1);
    } else if (step === "a watched line arrives" || step === "the owed turn begins") {
      this.notices = 0;
      this.streaming = true;
      this.emit({ type: "continuation_started" });
    } else if (step === "the turn answers") {
      // A notice that came in meanwhile keeps the same turn going.
      if (this.notices > 0) this.notices = 0;
      else {
        this.endTurn();
        if (this.running === 0) this.outcome = "ended";
      }
    } else if (step === "the client exits") {
      this.outcome = "failed";
      this.count(undefined);
      if (this.streaming) this.endTurn("Claude stopped before the turn finished.");
    } else {
      this.outcome = this.streaming ? "ended" : "ended while waiting";
      this.stopped = true;
      if (this.streaming) queueMicrotask(() => this.endTurn());
      this.work.look();
    }
  }

  private count(running: number | undefined): void {
    this.running = running ?? 0;
    this.emit({ type: "background_work_changed", count: running });
  }

  private endTurn(error?: string): void {
    this.streaming = false;
    if (this.prompt) {
      this.prompt = false;
      this.settlePrompt();
    } else this.emit({ type: "continuation_ended", ...(error ? { error } : {}) });
  }

  private emit(event: SessionEvent): void {
    this.work.observe(event);
  }
}

/** Everything the runner had waiting on a promise has run. */
const read = () => new Promise<void>((resolve) => setImmediate(resolve));
const STEPS = 6;

// INF-17728: a paired trial goes on while its builder's background work runs and through the turn that
// work's end brings, and ends only at the accepted story, a turn that leaves none, or a limit. Bounded
// check: every order of up to six client steps with up to two jobs, each read by the runner in every
// grouping, since a busy runner reads several of the client's lines in one go.
it("ends a paired trial only at its story, a limit, or a turn that leaves no background work", async () => {
  const seen = new Set<Outcome>();
  const orders: Step[][] = [];
  const grow = (steps: Step[]) => {
    const trial = new Trial();
    for (const step of steps) trial.take(step);
    const next = steps.length < STEPS ? trial.next() : [];
    if (steps.length > 0) orders.push(steps);
    for (const step of next) grow([...steps, step]);
  };
  grow([]);
  const wrong: string[] = [];
  const run = async (steps: Step[], readAfter: number) => {
    const trial = new Trial();
    for (const [at, step] of steps.entries()) {
      trial.take(step);
      // A limit comes from a timer, so the runner has read every line before it.
      const apart = at === steps.length - 1 || steps[at + 1] === "a limit is reached";
      if (!apart && !(readAfter & (1 << at))) continue;
      await read();
      if (trial.read !== trial.outcome)
        wrong.push(
          `${steps.slice(0, at + 1).join(", ")} [${readAfter}]: ${trial.read}, not ${trial.outcome}`,
        );
    }
    seen.add(trial.outcome);
  };
  for (const steps of orders)
    for (let readAfter = 0; readAfter < 1 << (steps.length - 1); readAfter++)
      await run(steps, readAfter);
  expect(wrong.slice(0, 5)).toEqual([]);
  // Every kind of ending was reached, so no part of the rule passed for want of a case.
  expect([...seen].sort()).toEqual(["ended", "ended while waiting", "failed", "goes on"]);
});
