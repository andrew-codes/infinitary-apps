import { describe, expect, it } from "vitest";
import { KOFFI_GATE_SOURCE } from "./koffiGate";
import { READY_SAMPLER_SOURCE } from "./readyTime";

// INF-20116: "stopping the freeze recorder at any moment, including while its ready thread is
// still loading koffi, never ends the process". The rule that takes, from those words:
//
// The ready thread is never inside koffi when it is ended, whoever ends it, and whoever waits to
// end it always gets to, unless their wait runs out first and they leave it running.
//
// Formal verification, a bounded check: every order of the steps of the real ready thread (its
// load, and a stall of three readings) and of one or two real enders, one of them with a wait that
// runs out or none, with koffi answering every call or failing at any one of them. A step is one
// change or reading of the gate, or a call going into koffi or coming out of it.

type Answer = { value: unknown } | { failed: true };
type Actor = { answers: Answer[]; asleep: boolean; done: boolean };
/** All that one order of steps leaves behind: the gate's word, where the ready thread is, and each actor's answers so far. */
type World = { gate: number; insideKoffi: boolean; ended: boolean; actors: Actor[] };
type Step = (take: () => unknown) => unknown;
type Program = (step: Step, atomics: unknown) => void;

const READY = 0;
const READINGS = 3;
const BEAT = 7n;
const MAIN = 7001n;
const gate = new Int32Array(1);
const PAUSED = new Error("not this actor's turn");

const threadSource = new Function(
  "require",
  "process",
  "setTimeout",
  "Atomics",
  READY_SAMPLER_SOURCE,
) as (...given: unknown[]) => void;
const closeKoffiOn = new Function("Atomics", `${KOFFI_GATE_SOURCE}\nreturn closeKoffi;`) as (
  atomics: unknown,
) => (gate: Int32Array, waitMs?: number) => boolean;

/** The ready thread, on a system that answers its every call but `failing`, through its load and one stall. */
function readyThread(world: () => World, failing: number): Program {
  return (step, atomics) => {
    let calls = 0;
    const koffi = <T>(answer: T): T => {
      calls += 1;
      const fails = calls === failing;
      step(() => {
        world().insideKoffi = true;
      });
      step(() => {
        world().insideKoffi = false;
        if (fails) throw new Error("koffi failed");
      });
      return answer;
    };
    const procPidinfo = (_pid: number, flavor: number, _thread: bigint, into: Buffer) => {
      into.writeBigUInt64LE(flavor === 28 ? MAIN : 1_000_000n, 0);
      return koffi(flavor === 28 ? 8 : into.length);
    };
    const beatClock = new BigInt64Array(1).fill(BEAT);
    let hear: ((beat: bigint) => void) | undefined;
    let due: (() => void) | undefined;
    const workerThreads = {
      parentPort: {
        on: (_event: string, heard: (beat: bigint) => void) => {
          hear = heard;
        },
      },
      workerData: {
        beatClock,
        atSlot: 0,
        slots: new BigInt64Array(3),
        everyMs: 5,
        koffiPath: "koffi",
        koffiGate: gate,
      },
    };
    threadSource(
      (name: string) =>
        name === "koffi"
          ? koffi({ load: () => koffi({ func: () => koffi(procPidinfo) }) })
          : workerThreads,
      { platform: "darwin", pid: 4242, hrtime: { bigint: () => 1n } },
      (work: () => void) => {
        due = work;
      },
      atomics,
    );
    hear?.(BEAT);
    for (let reading = 1; reading < READINGS; reading += 1) {
      const work = due;
      due = undefined;
      work?.();
    }
  };
}

/**
 * Whoever ends the thread: the recorder's stop, the watchdog as it fails, or
 * the process as it ends. With `waitMs`, its wait runs out as soon as it begins.
 */
const ender =
  (world: () => World, waitMs?: number): Program =>
  (step, atomics) => {
    if (!closeKoffiOn(atomics)(gate, waitMs)) return;
    step(() => {
      if (world().insideKoffi) throw new Error("the ready thread was ended inside koffi");
      world().ended = true;
    });
  };

/**
 * The world after one more step of one actor. The actor runs from its start
 * with the answers its earlier steps had, so real code that never yields is
 * held between any two of its steps.
 */
function after(before: World, who: number, programs: (world: () => World) => Program[]): World {
  const world = structuredClone(before);
  const actor = world.actors[who];
  const program = programs(() => world)[who];
  if (!actor || !program) throw new Error(`no actor ${who}`);
  let replayed = 0;
  let moved = false;
  let paused = false;
  const pause = () => {
    paused = true;
    throw PAUSED;
  };
  const step: Step = (take) => {
    if (paused) pause();
    let answer = actor.answers[replayed];
    if (!answer) {
      if (moved) pause();
      moved = true;
      try {
        answer = { value: take() };
      } catch (error) {
        if (error === PAUSED || !String(error).includes("koffi failed")) throw error;
        answer = { failed: true };
      }
      actor.answers.push(answer);
    }
    replayed += 1;
    if ("failed" in answer) throw new Error("koffi failed");
    return answer.value;
  };
  const change = (next: (word: number) => number) =>
    step(() => {
      const word = world.gate;
      world.gate = next(word);
      return word;
    });
  const atomics = {
    // The thread's other shared memory, which no step here depends on.
    load: (memory: BigInt64Array, at: number) => (paused ? pause() : memory[at]),
    store: (memory: BigInt64Array, at: number, value: bigint) => {
      if (paused) pause();
      memory[at] = value;
    },
    compareExchange: (_gate: unknown, _at: number, expected: number, value: number) =>
      change((word) => (word === expected ? value : word)),
    or: (_gate: unknown, _at: number, bits: number) => change((word) => word | bits),
    and: (_gate: unknown, _at: number, bits: number) => change((word) => word & bits),
    wait: (_gate: unknown, _at: number, expected: number, waitMs?: number) =>
      step(() => {
        if (world.gate !== expected) return "not-equal";
        if (waitMs !== undefined) return "timed-out";
        actor.asleep = true;
        return pause();
      }),
    notify: () =>
      step(() => {
        for (const sleeper of world.actors.filter((each) => each.asleep)) {
          sleeper.asleep = false;
          sleeper.answers.push({ value: "ok" });
        }
      }),
  };
  try {
    program(step, atomics);
  } catch (error) {
    if (error !== PAUSED) throw error;
  }
  actor.done = !paused;
  return world;
}

/**
 * Goes through every world the steps can reach, in every order, with one ender
 * per wait. The answer is how many had an ender waiting, or done waiting, while
 * the thread was in koffi.
 */
function everyOrder(waits: (number | undefined)[], failing: number): number {
  const programs = (world: () => World) => [
    readyThread(world, failing),
    ...waits.map((waitMs) => ender(world, waitMs)),
  ];
  const seen = new Set<string>();
  let met = 0;
  const left: World[] = [
    {
      gate: 0,
      insideKoffi: false,
      ended: false,
      actors: Array.from({ length: 1 + waits.length }, () => ({
        answers: [],
        asleep: false,
        done: false,
      })),
    },
  ];
  for (let world = left.pop(); world; world = left.pop()) {
    const key = JSON.stringify(world);
    if (seen.has(key)) continue;
    seen.add(key);
    const here = world;
    if (here.insideKoffi && here.actors.some((actor) => actor.asleep || actor.done)) met += 1;
    const next = here.actors.flatMap((actor, who) =>
      actor.done || actor.asleep || (who === READY && here.ended) ? [] : [who],
    );
    if (!next.length && here.actors.some((actor) => actor.asleep)) {
      throw new Error("whoever ends the ready thread waits for good");
    }
    left.push(...next.map((who) => after(here, who, programs)));
  }
  return met;
}

describe("the gate between the ready thread and koffi", () => {
  // The load goes into koffi five times, and each reading of the stall once more.
  const CALLS = 5 + READINGS;

  it.each([
    ["one", [undefined]],
    ["two", [undefined, undefined]],
    ["one whose wait runs out", [1]],
    ["two, one of whose waits runs out,", [undefined, 1]],
  ])("holds every order of %s ending the thread until it is out of koffi", (_who, waits) => {
    for (let failing = 0; failing <= CALLS; failing += 1) {
      expect(everyOrder(waits, failing)).toBeGreaterThan(0);
    }
  });
});
