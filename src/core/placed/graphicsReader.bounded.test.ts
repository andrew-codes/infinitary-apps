import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostChildProcess } from "../host";
import {
  GRAPHICS_SILENT_MS,
  GRAPHICS_START_GAP_MS,
  GRAPHICS_WAIT_MS,
  GraphicsReader,
  type GraphicsReading,
} from "./graphicsReader";

// INF-19706: "A fault while reading a Mac's graphics chip use costs that reading only". The rules,
// over every order of STEPS things that can happen to the process that reads:
// 1. every reading is answered within its wait, whatever the process does;
// 2. a reading carries only what the process answered to that reading's own question, else nothing;
// 3. one process at a time, the second start at once and each later one twice as long after the last;
// 4. a process that is let go, or did not answer for GRAPHICS_SILENT_MS, is ended.
const STEPS = 6;
/** What the process does while a reading waits; after `waits` the next reading comes a minute on. */
const EVENTS = ["answers", "says nothing", "ends", "answers late", "has no chip", "waits"] as const;
type Event = (typeof EVENTS)[number];

type Stand = {
  /** The questions it has not answered, oldest first; it answers in order. */
  owes: { value: number; at: number }[];
  ended: boolean;
  say: (message: unknown) => void;
  exit: () => void;
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function* orders(): Generator<Event[]> {
  for (let n = 0; n < EVENTS.length ** STEPS; n++)
    yield Array.from(
      { length: STEPS },
      (_, at) => EVENTS[Math.floor(n / EVENTS.length ** at) % EVENTS.length] as Event,
    );
}

async function run(order: readonly Event[]): Promise<string | undefined> {
  let clock = 0;
  const pass = async (ms: number) => {
    clock += ms;
    vi.advanceTimersByTime(ms);
    // The reading's own promise, then this test's look at it.
    await Promise.resolve();
    await Promise.resolve();
  };
  let questions = 0;
  const stands: Stand[] = [];
  const starts: number[] = [];
  const reader = new GraphicsReader(
    {
      spawn: (): HostChildProcess => {
        let hear = (_message: unknown) => {};
        let gone = () => {};
        const stand: Stand = {
          owes: [],
          ended: false,
          say: (message) => hear(message),
          exit: () => {
            stand.ended = true;
            gone();
          },
        };
        stands.push(stand);
        starts.push(clock);
        return {
          pid: stands.length,
          postMessage: () => {
            stand.owes.push({ value: ++questions, at: clock });
          },
          onMessage: (listener) => {
            hear = listener;
          },
          onExit: (listener) => {
            gone = () => listener(null);
          },
          kill: () => {
            stand.ended = true;
          },
        };
      },
    },
    () => clock,
  );
  const answer = (stand: Stand) => {
    const question = stand.owes.shift();
    if (question) stand.say({ busy: question.value / 1000, times: [[199, question.value]] });
    return question?.value;
  };
  for (const event of order) {
    const before = questions;
    let got: GraphicsReading | undefined;
    const reading = reader.read().then((read) => {
      got = read;
    });
    const own = questions > before ? questions : undefined;
    const live = stands.filter((stand) => !stand.ended);
    if (live.length > 1) return "two processes at once";
    const [stand] = live;
    if (stand?.owes.some(({ at }) => clock - at >= GRAPHICS_SILENT_MS))
      return "a stuck process was kept";
    const due = GRAPHICS_START_GAP_MS * 2 ** (starts.length - 2);
    const free = stand || starts.length < 2 || clock - (starts.at(-1) ?? 0) >= due;
    if (own === undefined && free && !stand?.owes.length) return "a reading asked nobody";

    let expected: number | undefined;
    if (event === "answers") {
      while (stand?.owes.length) if (answer(stand) === own) expected = own;
    } else if (event === "answers late") {
      // What a process let go had already sent still arrives.
      const oldest = stands.find(({ owes }) => owes.length);
      if (oldest && answer(oldest) === own) expected = own;
    } else if (event === "ends") stand?.exit();
    else if (event === "has no chip" && stand?.owes.shift()) {
      stand.say({});
      if (!stand.ended) return "a process with no chip was kept";
    }
    await pass(GRAPHICS_WAIT_MS);
    if (!got) return "a reading outlasted its wait";
    await reading;
    if (got.busy !== (expected === undefined ? undefined : expected / 1000))
      return `a reading carried ${got.busy}, not its own answer ${expected}`;
    if (got.times?.get(199) !== expected) return "a reading carried another reading's times";
    await pass(event === "waits" ? GRAPHICS_START_GAP_MS : 2_000);
  }
  for (let at = 2; at < starts.length; at++) {
    // The gap is measured from the start before, whose own gap was half as long.
    const gap = (starts[at] ?? 0) - (starts[at - 1] ?? 0);
    if (gap < GRAPHICS_START_GAP_MS * 2 ** (at - 2)) return `start ${at + 1} came ${gap} ms on`;
  }
  reader.dispose();
  if (stands.some((stand) => !stand.ended)) return "a process outlived its reader";
  return undefined;
}

describe("a graphics reading", () => {
  it(`is its own process's answer or nothing, in time, over every order of ${STEPS} events`, async () => {
    const wrong: string[] = [];
    let orderCount = 0;
    for (const order of orders()) {
      orderCount += 1;
      const why = await run(order);
      if (why) wrong.push(`${order.join(", ")}: ${why}`);
      if (wrong.length > 5) break;
    }
    expect(wrong).toEqual([]);
    expect(orderCount).toBe(46_656);
  });
});
