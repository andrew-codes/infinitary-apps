import { join } from "node:path";
import type { LoadDemand } from "@shared/load";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { KEPT_PLACE_MS, LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// Outside request #2120 and its approved plan (INF-15829, "keep its place until its task runs
// it again"): a waiting run an app restart ended rejoins ahead of every run that joined after it,
// with its first join time, when its task asks again with the same processors and memory, however
// long after; while away it holds nothing in the line. A wrapper that ends while the app runs
// keeps its place for 2 minutes only (INF-8949).
//
// Bounded check: every sequence of 4 events, each one of a restart, task A asking again with its
// first declaration or another one, a newcomer task asking, task A's oldest waiting wrapper
// ending while the app runs, and 3 minutes passing, run on the real line after R runs and A then
// B wait. After every event the waiting runs must read in the order and with the waits worked
// out by the plain rule below, and after the sequence a reading with room for one more run must
// start the first of them, so no place away holds room. The spent passing window is the example
// test's claim (loadRestartPlaces.test.ts), not this one's.

const reading: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0 },
  memory: {
    totalBytes: 24 * 1024 ** 3,
    freeBytes: 16 * 1024 ** 3,
    availableBytes: 16 * 1024 ** 3,
    memoryPressure: "normal",
  },
};
// 80 percent of 10.5 idle processors is 8.4, and R's 4 reserved processors leave 4.4 to give:
// one run of either declaration fits, and never two whose first is the larger.
const roomForOne: typeof reading = {
  ...reading,
  sequence: 2,
  cpu: { logicalCpus: 14, idleFraction: 10.5 / 14 },
};
// Recorded Mac rows: a crewmate's wrapper (parent 4210) leading each run's group.
const leader = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
const gib = 1024 ** 3;
const first: LoadDemand = { cpu: 4, memoryBytes: 2 * gib };
const other: LoadDemand = { cpu: 2, memoryBytes: gib };
const minute = 60_000;

const lines: LoadLine[] = [];
beforeEach(() => {
  // The line's own two-second pass would end groups at moments the sequence does not choose.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
  vi.useRealTimers();
});

type Event = "restart" | "same" | "other" | "newcomer" | "end" | "wait";
const EVENTS: readonly Event[] = ["restart", "same", "other", "newcomer", "end", "wait"];
type Place = { task: string; demand: LoadDemand; joined: number };

/** The rule, kept apart from the line: who waits, in which order, and since when. */
class Expected {
  live: (Place & { pid: number })[] = [];
  away: Place[] = [];
  brief: (Place & { until: number })[] = [];

  claim(task: string, demand: LoadDemand, pid: number, wall: number, now: number): void {
    this.brief = this.brief.filter((place) => place.until > now);
    const matches = (place: Place) =>
      place.task === task &&
      place.demand.cpu === demand.cpu &&
      place.demand.memoryBytes === demand.memoryBytes;
    const oldest = [...this.away.filter(matches), ...this.brief.filter(matches)].sort(
      (a, b) => a.joined - b.joined,
    )[0];
    this.away = this.away.filter((place) => place !== oldest);
    this.brief = this.brief.filter((place) => place !== oldest);
    this.live.push({ task, demand, pid, joined: oldest?.joined ?? wall });
  }

  /** Every waiting wrapper ends at a quit, and the 2-minute places live in memory only. */
  restart(): void {
    this.away.push(...this.live.map(({ task, demand, joined }) => ({ task, demand, joined })));
    this.live = [];
    this.brief = [];
  }

  end(task: string, now: number): number | undefined {
    const run = this.waiting().find((each) => each.task === task);
    if (!run) return undefined;
    this.live = this.live.filter((each) => each !== run);
    this.brief.push({ task, demand: run.demand, joined: run.joined, until: now + KEPT_PLACE_MS });
    return run.pid;
  }

  waiting() {
    return [...this.live].sort((a, b) => a.joined - b.joined);
  }
}

function sequences(length: number): Event[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
}

async function play(events: readonly Event[]): Promise<void> {
  const folder = scratchDir("restart-orders-");
  const clock = { now: 0, wall: Date.parse("2026-12-19T15:00:00-08:00") };
  const groups = new Map<number, ProcessReading[]>();
  const rows = () => [...groups.values()].flat();
  const open = () => {
    const line = new LoadLine({
      stateFile: join(folder, "holds.json"),
      now: () => clock.now,
      wallClock: () => clock.wall,
      processes: async () => rows(),
      groupExists: (pid) => groups.has(pid),
    });
    lines.push(line);
    return line;
  };
  const step = (ms: number) => {
    clock.now += ms;
    clock.wall += ms;
  };
  let line = open();
  let pid = 5001;
  const expected = new Expected();
  let newcomers = 0;
  const claim = async (task: string, demand: LoadDemand) => {
    pid += 2;
    groups.set(pid, leader(pid));
    step(1_000);
    expected.claim(task, demand, pid, clock.wall, clock.now);
    await line.forTask(task).claim({ pid, demand });
  };

  line.observe(reading, rows());
  pid += 2;
  groups.set(pid, leader(pid));
  await line.forTask("R").claim({ pid, demand: first });
  await claim("A", first);
  await claim("B", first);

  const seen: string[] = [];
  for (const event of events) {
    seen.push(event);
    if (event === "restart") {
      line.dispose();
      await line.written();
      for (const run of expected.live) groups.delete(run.pid);
      expected.restart();
      step(10_000);
      line = open();
    } else if (event === "same") await claim("A", first);
    else if (event === "other") await claim("A", other);
    else if (event === "newcomer") await claim(`N${++newcomers}`, first);
    else if (event === "end") {
      const ended = expected.end("A", clock.now);
      if (ended !== undefined) groups.delete(ended);
    } else step(3 * minute);
    // A restart's line sees its ended groups only at its first pass, after the next event.
    if (event !== "restart") line.observe(reading, rows(), clock.now);

    const runs = line.snapshot().runs;
    expect(
      runs.filter((run) => run.state === "running").map((run) => run.taskId),
      `${seen}`,
    ).toEqual(["R"]);
    const waiting = runs
      .filter((run) => run.state === "waiting")
      .sort((a, b) => a.ahead - b.ahead)
      .map((run) => [run.taskId, run.demand.cpu, run.ageMs]);
    const want = expected
      .waiting()
      .map((run) => [run.task, run.demand.cpu, clock.wall - run.joined]);
    if (event === "restart") continue;
    expect(waiting, `${seen}`).toEqual(want);
  }

  // A place away reserves nothing: with room for one more run, the first waiting run starts.
  line.observe(reading, rows(), clock.now);
  step(2_000);
  line.observe(roomForOne, rows(), clock.now);
  const front = expected.waiting()[0];
  const started = line
    .snapshot()
    .runs.filter((run) => run.state === "running" && run.taskId !== "R")
    .map((run) => `${run.taskId} ${run.demand.cpu}`);
  if (front)
    expect(started, `${seen}, then room for one`).toContain(`${front.task} ${front.demand.cpu}`);
  else expect(started, `${seen}, then room for one`).toEqual([]);
}

describe("a waiting run an app restart ended", () => {
  it("rejoins in first-join order after every sequence of 4 restarts, claims, ends and waits", async () => {
    const all = sequences(4);
    expect(all).toHaveLength(6 ** 4);
    for (const events of all) {
      await play(events);
      for (const line of lines.splice(0)) line.dispose();
    }
  }, 25_000);
});
