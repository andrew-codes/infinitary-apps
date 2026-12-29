import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CLAIM_HOLD_MS } from "./loadClaims";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-17309, its goal: a change in a long heavy-run line no longer makes every waiting run ask the
// app again in the same moment. A lab line of 188 runs asked 187 times within a tenth of a second,
// and macOS, which holds 128 connections for a busy app, refused other crew commands.
//
// The rule: a waiting run's held claim is answered at once when its run starts or leaves the line,
// and otherwise in turn, never within a tenth of a second of another such answer and never later
// than its hold and one turn for each held claim.

const MIB = 1024 ** 2;
const STARTED = "Tue Dec 22 00:12:40 2026";
const demand = { cpu: 1, memoryBytes: 2048 * MIB };
/** The Mac mini of 2026-12-22 (loadLine.passReads.test.ts): 14 processors, 64 GiB, too busy for one more run. */
const busy: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 2.4 / 14 },
  memory: {
    totalBytes: 64 * 1024 ** 3,
    freeBytes: 32 * 1024 ** 3,
    availableBytes: 32 * 1024 ** 3,
    memoryPressure: "normal",
  },
};
/**
 * Idle processors with room for one more run of one processor and never two: the line gives 80
 * percent of them, less one for each of the `running` runs whose launch no receipt has confirmed.
 */
const roomForOne = (running: number): typeof busy => ({
  ...busy,
  cpu: { logicalCpus: 14, idleFraction: (running + 1.5) / 0.8 / 14 },
});

const groupOf = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 ${STARTED}
${pid}  ${pid - 1}  ${pid} 0:00.03  3100 ${STARTED}
`) ?? [];

type Answer = { at: number; said: "waiting" | "running" | "gone"; heldMs: number; held: boolean };
type Wrapper = { pid: number; asked: number; asking: boolean; answers: Answer[] };

const undo: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
});
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
  vi.useRealTimers();
});

/**
 * The real line with one run going, which an empty line starts whatever its reading, and `count`
 * runs waiting behind it, whose stand-in wrappers ask, wait two seconds
 * and ask again.
 */
async function waitingLine(count: number) {
  const all: Wrapper[] = Array.from({ length: count + 1 }, (_, i) => ({
    pid: 30_002 + 2 * i,
    asked: 0,
    asking: false,
    answers: [],
  }));
  let rows = all.flatMap(({ pid }) => groupOf(pid));
  let pressed = false;
  let sequence = 0;
  const line = new LoadLine({
    stateFile: join(scratchDir("wait-answers-"), "holds.json"),
    now: () => Date.now(),
    wallClock: () => Date.now(),
    processes: async () => rows,
    groupExists: (group) => rows.some((row) => row.pid === group),
  });
  const stopped = new AbortController();
  undo.push(() => {
    stopped.abort();
    line.dispose();
  });
  const observe = (reading = busy) =>
    line.observe(
      {
        ...reading,
        sequence: ++sequence,
        memory: { ...reading.memory, memoryPressure: pressed ? "warning" : "normal" },
      },
      rows,
    );
  const task = (wrapper: Wrapper) => `task-${wrapper.pid}`;
  const wrap = async (wrapper: Wrapper): Promise<void> => {
    while (!stopped.signal.aborted) {
      wrapper.asked = Date.now();
      wrapper.asking = true;
      const said = await line
        .forTask(task(wrapper))
        .claim({ pid: wrapper.pid, demand }, { signal: stopped.signal })
        .then(
          (answer) => answer.state,
          () => "gone" as const,
        );
      wrapper.asking = false;
      const at = Date.now();
      wrapper.answers.push({
        at,
        said,
        heldMs: at - wrapper.asked,
        held: wrapper.answers.length > 0,
      });
      if (said !== "waiting") return;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  };
  const settle = async (ms = 0) => {
    // The disk takes real time, which the faked clock does not pass.
    await line.written();
    await vi.advanceTimersByTimeAsync(ms);
    await line.written();
    await vi.advanceTimersByTimeAsync(0);
  };
  /** Time passing with the sampler's reading every two seconds, as the app takes it. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 2000) {
      await settle(Math.min(left, 2000));
      if (left >= 2000) observe();
    }
    await settle();
  };
  observe();
  for (const wrapper of all) {
    void wrap(wrapper);
    await settle();
  }
  await pass(4000);
  const wrappers = all.slice(1);
  expect(line.snapshot().runs.filter((run) => run.state === "waiting")).toHaveLength(count);
  return {
    wrappers,
    settle,
    pass,
    start: () =>
      observe(roomForOne(line.snapshot().runs.filter((run) => run.state === "running").length)),
    press: () => {
      pressed = !pressed;
      observe();
    },
    /** The first waiting run's group ends, so every run behind it moves up. */
    leave: () => {
      const first = line.snapshot().runs.find((run) => run.state === "waiting");
      const gone = wrappers.find((wrapper) => task(wrapper) === first?.taskId)?.pid ?? 0;
      rows = rows.filter((row) => row.pid !== gone && row.pid !== gone - 1);
      observe();
    },
    stateOf: (wrapper: Wrapper) =>
      line.snapshot().runs.find((run) => run.taskId === task(wrapper))?.state,
  };
}

const turnsOf = (wrappers: readonly Wrapper[]): Answer[] =>
  wrappers
    .flatMap(({ answers }) => answers.filter(({ held, said }) => held && said === "waiting"))
    .sort((a, b) => a.at - b.at);
const closest = (turns: readonly Answer[]): number =>
  Math.min(...turns.slice(1).map((turn, i) => turn.at - (turns[i]?.at ?? 0)));

const EVENTS = ["leave", "start", "press", "moment", "hold"] as const;
type Event = (typeof EVENTS)[number];

/**
 * Formal verification, bounded: every sequence of 4 events on the real line with 5 runs waiting,
 * each event one of the first run leaving, room for one run, memory pressure rising or easing,
 * 50 ms passing and a whole hold passing.
 */
it("tells a start or an exit at once and every other wait in turn, in every sequence of 4 events", async () => {
  let sequences: Event[][] = [[]];
  for (let i = 0; i < 4; i++)
    sequences = sequences.flatMap((so) => EVENTS.map((event) => [...so, event]));
  expect(sequences).toHaveLength(625);
  const wrong: unknown[] = [];
  let starts = 0;
  let exits = 0;
  let turns = 0;
  for (const sequence of sequences) {
    const f = await waitingLine(5);
    const late: unknown[] = [];
    for (const event of sequence) {
      if (event === "leave") f.leave();
      if (event === "start") f.start();
      if (event === "press") f.press();
      if (event === "moment") await f.pass(50);
      if (event === "hold") await f.pass(CLAIM_HOLD_MS);
      await f.settle();
      for (const wrapper of f.wrappers)
        if (wrapper.asking && f.stateOf(wrapper) !== "waiting")
          late.push({ event, pid: wrapper.pid, line: f.stateOf(wrapper) ?? "left" });
    }
    await f.pass(CLAIM_HOLD_MS + 4000);
    const told = turnsOf(f.wrappers);
    const gap = closest(told);
    const longest = Math.max(...told.map(({ heldMs }) => heldMs));
    const said = f.wrappers.map(({ answers }) => answers.at(-1)?.said);
    starts += said.filter((last) => last === "running").length;
    exits += said.filter((last) => last === "gone").length;
    turns += told.length;
    if (late.length || gap < 100 || longest > CLAIM_HOLD_MS + 5 * 100)
      wrong.push({ sequence, late, gap, longest });
    for (const step of undo.splice(0).reverse()) step();
    await f.settle();
  }
  expect(wrong).toEqual([]);
  // Each of the 4 places holds each event in 125 sequences, and 5 runs outlast 4 events, so every
  // exit ends one run's wait. Room starts one run too, except under memory pressure.
  const starting = sequences.reduce((sum, sequence) => {
    let pressed = false;
    let room = 0;
    for (const event of sequence) {
      if (event === "press") pressed = !pressed;
      if (event === "start" && !pressed) room++;
    }
    return sum + room;
  }, 0);
  expect({ starts, exits }).toEqual({ starts: starting, exits: 4 * 125 });
  expect(turns).toBeGreaterThan(625);
}, 60_000);

/**
 * Fixture: 188 runs, the longest line INF-17304 counted, and 600, past the 200 a tenth of a second
 * apart serves in 20 seconds. Failure: a change makes most of the line ask in one moment, or the
 * last run hears of it so late that its claim passes the channel's one-minute bound.
 */
it.each([
  { count: 188, inTwoSeconds: 21 },
  { count: 600, inTwoSeconds: 70 },
])(
  "spreads the asks after a change in a line of $count runs",
  async ({ count, inTwoSeconds }) => {
    const f = await waitingLine(count);
    const changed = Date.now();
    f.leave();
    await f.pass(26_000);
    const left = f.wrappers.slice(1);
    const heard = left.map(({ answers }) => answers.find(({ at, held }) => held && at >= changed));
    expect(heard.filter((answer) => answer === undefined)).toEqual([]);
    const times = heard.map((answer) => (answer?.at ?? 0) - changed).sort((a, b) => a - b);
    const most = Math.max(
      ...times.map((from) => times.filter((at) => at >= from && at <= from + 2000).length),
    );
    // Each answered run asks again two seconds later, so these are also the asks in two seconds.
    expect(most).toBeLessThanOrEqual(inTwoSeconds);
    expect(times.at(-1)).toBeLessThanOrEqual(24_000);
    expect(Math.max(...heard.map((answer) => answer?.heldMs ?? 0))).toBeLessThan(60_000);
  },
  30_000,
);
