import { AsyncLocalStorage } from "node:async_hooks";
import { describe, expect, it } from "vitest";
import { BatchTurns, CREW_WRITE_TURN_MS, type TurnRequest } from "./turns";

// Intent: the captain's ask after INF-17002, "once we understood it, we should figure out a
// durable fix so this doesn't happen again", and its plan's part 1. The rules, in plain words,
// for one project's batch record:
// 1. One turn runs at a time.
// 2. No pass or job starts while a write waits; writes start in the order they were asked.
// 3. A pass asked while another waits joins it: two passes never start one after the other
//    without a pass asked after the first one started.
// 4. Each ask of a pass is answered only once a pass has ended that started after the ask and
//    after every job asked before it, such as an early run with a held batch's fix.
// 5. A crewmate's write leaves unrun, and says why, exactly when it was still waiting 2 minutes
//    after it was asked or when the home gave up on its request; no other write is dropped.
// 6. Every turn not dropped runs once the turns ahead of it end.
// 7. A write asked inside a request while a turn runs names what it waits behind, and names
//    the record it writes once it starts.
// 8. Each turn's work runs in the async context it was asked in, never the context of the
//    turn before it, so a pass waiting behind a crewmate's request never runs inside that
//    request's limit.
//
// Bounded check: every sequence of up to 6 events below, run on the real `BatchTurns`, with
// each rule checked after every event and once the queue drained. Every write, a crewmate's
// or not, is asked inside a request of its own, as the app's own reading of a project's merge
// ways can be, and `giveUp` ends the newest write's request.

type Event = "pass" | "job" | "write" | "crew" | "end" | "wait" | "giveUp";
const EVENTS: readonly Event[] = ["pass", "job", "write", "crew", "end", "wait", "giveUp"];
const BOUND = 6;

type Ask = {
  kind: "pass" | "job" | "write" | "crew";
  tick: number;
  askedAt: number;
  started?: number;
  ended?: number;
  answered?: number;
  error?: string;
  /** A crewmate's write may be dropped: it was still waiting at its 2 minutes or at its give-up. */
  droppable?: boolean;
  steps: string[];
  abort?: AbortController;
  /** Something ran when it was asked. */
  queued: boolean;
};

/**
 * The async context each ask is made in, one store for every sequence as the request limit's
 * own is: a store made for each of the 137,256 sequences ran the check out of memory.
 */
const asker = new AsyncLocalStorage<Ask>();

const flush = async () => {
  for (let hop = 0; hop < 30; hop++) await Promise.resolve();
};

async function play(sequence: readonly Event[]): Promise<string[]> {
  const broken: string[] = [];
  let tick = 0;
  let clock = 0;
  const armed: { due: number; run: () => void }[] = [];
  let request: TurnRequest | undefined;
  const turns = new BatchTurns({
    now: () => clock,
    name: () => "meter",
    request: () => request,
    schedule: (ms, run) => {
      const timer = { due: clock + ms, run };
      armed.push(timer);
      return () => {
        const at = armed.indexOf(timer);
        if (at >= 0) armed.splice(at, 1);
      };
    },
  });
  const asks: Ask[] = [];
  const passStarts: Ask[] = [];
  let ends: (() => void)[] = [];
  let runningNow = 0;
  const waitingWrites = () =>
    asks.filter(
      (ask) =>
        (ask.kind === "write" || ask.kind === "crew") &&
        ask.started === undefined &&
        ask.error === undefined,
    );

  const work = (ask: Ask) => () => {
    tick += 1;
    runningNow += 1;
    if (runningNow > 1) broken.push(`rule 1: two turns ran at once (${sequence.join(" ")})`);
    if ((ask.kind === "pass" || ask.kind === "job") && waitingWrites().length)
      broken.push(`rule 2: a ${ask.kind} started while a write waited (${sequence.join(" ")})`);
    if (ask.kind === "write" || ask.kind === "crew") {
      const earlier = waitingWrites().find((other) => other.tick < ask.tick && other !== ask);
      if (earlier)
        broken.push(`rule 2: a write started before one asked earlier (${sequence.join(" ")})`);
    }
    if (ask.kind === "pass") {
      const previous = passStarts.at(-1);
      if (
        previous &&
        !asks.some((other) => other.kind === "pass" && other.tick > (previous.started as number))
      )
        broken.push(`rule 3: two passes started with no ask between (${sequence.join(" ")})`);
      passStarts.push(ask);
    }
    if (ask.error !== undefined) broken.push(`rule 5: a dropped write ran (${sequence.join(" ")})`);
    if (asker.getStore() !== ask)
      broken.push(
        `rule 8: a ${ask.kind} ran outside its own ask's context (${sequence.join(" ")})`,
      );
    ask.started = tick;
    return new Promise<void>((resolve) => {
      ends.push(() => {
        tick += 1;
        runningNow -= 1;
        ask.ended = tick;
        resolve();
      });
    });
  };

  const ask = (kind: Ask["kind"]) => {
    tick += 1;
    const entry: Ask = { kind, tick, askedAt: clock, steps: [], queued: runningNow > 0 };
    asks.push(entry);
    if (kind === "crew" || kind === "write") {
      entry.abort = new AbortController();
      request = { step: (step) => entry.steps.push(step), signal: entry.abort.signal };
    }
    const asked = asker.run(entry, () =>
      kind === "pass" ? turns.pass("repo", work(entry)) : turns.take("repo", kind, work(entry)),
    );
    request = undefined;
    asked.then(
      () => {
        tick += 1;
        entry.answered = tick;
      },
      (caught: unknown) => {
        tick += 1;
        entry.answered = tick;
        entry.error = caught instanceof Error ? caught.message : String(caught);
      },
    );
  };

  const check = () => {
    for (const entry of asks) {
      if (entry.error !== undefined && (entry.kind !== "crew" || !entry.droppable))
        broken.push(`rule 5: a ${entry.kind} was dropped (${sequence.join(" ")})`);
      if (entry.error !== undefined && entry.started !== undefined)
        broken.push(`rule 5: a write that ran was dropped (${sequence.join(" ")})`);
      if (entry.kind === "crew" && entry.droppable && entry.started === undefined && !entry.error)
        broken.push(`rule 5: a waiting write was kept past its drop (${sequence.join(" ")})`);
      if (entry.kind === "pass" && entry.answered !== undefined) {
        const jobsBefore = asks.filter((job) => job.kind === "job" && job.tick < entry.tick);
        const answeredBy = passStarts.find(
          (pass) =>
            (pass.started as number) > entry.tick &&
            jobsBefore.every(
              (job) => job.started !== undefined && job.started < (pass.started as number),
            ) &&
            pass.ended !== undefined &&
            pass.ended < (entry.answered as number),
        );
        if (!answeredBy)
          broken.push(`rule 4: a pass ask was answered early (${sequence.join(" ")})`);
      }
    }
  };

  for (const event of sequence) {
    if (event === "end") ends.shift()?.();
    else if (event === "wait") {
      clock += CREW_WRITE_TURN_MS;
      for (const entry of waitingWrites())
        if (entry.kind === "crew" && entry.queued && clock - entry.askedAt >= CREW_WRITE_TURN_MS)
          entry.droppable = true;
      for (const timer of armed.filter((each) => each.due <= clock)) {
        armed.splice(armed.indexOf(timer), 1);
        timer.run();
      }
    } else if (event === "giveUp") {
      const newest = asks.filter((entry) => entry.kind === "crew" || entry.kind === "write").at(-1);
      if (
        newest?.kind === "crew" &&
        newest.started === undefined &&
        newest.error === undefined &&
        newest.queued
      )
        newest.droppable = true;
      newest?.abort?.abort(new Error("the home gave up on this request"));
    } else ask(event);
    await flush();
    check();
  }
  for (let left = 0; left < 4 * BOUND && ends.length; left++) {
    ends.shift()?.();
    await flush();
    check();
  }
  ends = [];
  for (const entry of asks) {
    if (entry.answered === undefined)
      broken.push(`rule 6: a ${entry.kind} was never answered (${sequence.join(" ")})`);
    if (entry.kind !== "crew" && entry.kind !== "write") continue;
    if (!entry.queued && entry.steps[0]?.startsWith("waiting for"))
      broken.push(`rule 7: a write that ran at once said it waited (${sequence.join(" ")})`);
    const first = entry.steps[0] ?? "";
    if (entry.queued && !/^waiting for .*meter's/.test(first))
      broken.push(`rule 7: a waiting write named no wait (${sequence.join(" ")})`);
    if (entry.started !== undefined && entry.steps.at(-1) !== "recording in meter's batches")
      broken.push(`rule 7: a started write did not name its record (${sequence.join(" ")})`);
    if (entry.error !== undefined && !entry.error.endsWith("Send it again."))
      broken.push(`rule 5: a dropped write did not say to send it again (${sequence.join(" ")})`);
  }
  return broken;
}

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const event of EVENTS) yield [...head, event];
}

describe("one project's turns at its batch record (bounded check)", () => {
  it(`keeps every rule over every sequence of up to ${BOUND} events`, async () => {
    const broken = new Set<string>();
    let cases = 0;
    for (let length = 1; length <= BOUND; length++)
      for (const sequence of sequences(length)) {
        cases += 1;
        for (const each of await play(sequence)) broken.add(each);
      }
    expect([...broken].slice(0, 20)).toEqual([]);
    // 7 + 7² + 7³ + 7⁴ + 7⁵ + 7⁶ sequences.
    expect(cases).toBe(137_256);
  }, 120_000);
});
