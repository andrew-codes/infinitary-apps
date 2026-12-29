import { join } from "node:path";
import type { LoadDemand } from "@shared/load";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// The captain's ask (INF-16387's approved plan, part scheduler-switch): the heavy-run line is a
// per-computer switch, System resource scheduler, off by default. The plan's rule: with the
// scheduler off no run waits past its next claim, and turning it on or off never stops, pauses
// or re-queues a running run.
//
// Bounded check: every sequence of 4 events, each one of a new task's run claiming, every
// waiting wrapper claiming again (and each run an app restart ended claiming anew), turning the
// scheduler off, turning it on, the oldest running run's group ending, a reading under critical
// memory pressure, the task of the newest run in the line cancelling it, and an app restart
// (a new line on the same saved file, the waiting wrappers ended), run on the real line after
// R runs alone and A waits behind it on a computer with no idle processors. After every event:
// each run that was running and did not end is still running, and while the scheduler is off a
// run that claimed in that event is running.

const reading: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "9b3e61c0-2f4a-4d7e-8c15-6a0d2e7f4b91",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0 },
  memory: {
    totalBytes: 64 * 1024 ** 3,
    freeBytes: 2 * 1024 ** 3,
    availableBytes: 2 * 1024 ** 3,
    memoryPressure: "normal",
  },
};
const critical: typeof reading = {
  ...reading,
  memory: { ...reading.memory, memoryPressure: "critical" },
};
// Recorded Mac rows: a crewmate's wrapper (parent 4210) leading each run's group.
const leader = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
const demand: LoadDemand = { cpu: 4, memoryBytes: 8 * 1024 ** 3 };

type Event = "new" | "again" | "off" | "on" | "end" | "pressure" | "cancel" | "restart";
const EVENTS: readonly Event[] = [
  "new",
  "again",
  "off",
  "on",
  "end",
  "pressure",
  "cancel",
  "restart",
];

function sequences(length: number): Event[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
}

const lines: LoadLine[] = [];
beforeEach(() => {
  // The line's own two-second pass would read at moments the sequence does not choose.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
  vi.useRealTimers();
});

async function play(events: readonly Event[]): Promise<void> {
  const folder = scratchDir("scheduler-orders-");
  const clock = { now: 0 };
  let scheduler = true;
  const groups = new Map<number, { task: string; rows: ProcessReading[] }>();
  const rows = () => [...groups.values()].flatMap((group) => group.rows);
  const open = () => {
    const opened = new LoadLine({
      stateFile: join(folder, "holds.json"),
      now: () => clock.now,
      processes: async () => rows(),
      groupExists: (pid) => groups.has(pid),
      // A signalled group ends at once, as a program that honours SIGTERM does.
      stopGroup: (group) => {
        groups.delete(group);
      },
      scheduler: () => scheduler,
    });
    lines.push(opened);
    return opened;
  };
  let line = open();
  /** Tasks whose waiting wrapper an app restart ended; each claims again with a new wrapper. */
  const placed = new Set<string>();
  let pid = 7001;
  let tasks = 0;
  const claim = async (task: string, at?: number) => {
    let own = at;
    if (own === undefined) {
      pid += 2;
      own = pid;
      groups.set(own, { task, rows: leader(own) });
    }
    clock.now += 1_000;
    await line.forTask(task).claim({ pid: own, demand });
    return own;
  };
  const state = (task: string) => line.snapshot().runs.find((run) => run.taskId === task)?.state;
  const running = () =>
    line
      .snapshot()
      .runs.filter((run) => run.state === "running")
      .map((run) => run.taskId);

  line.observe(reading, rows(), clock.now);
  await claim("R");
  await claim("A");
  expect(running()).toEqual(["R"]);

  const seen: string[] = [];
  for (const event of events) {
    seen.push(event);
    const before = running();
    const claimed: string[] = [];
    let ended: string | undefined;
    if (event === "new") {
      tasks += 1;
      claimed.push(`T${tasks}`);
      await claim(`T${tasks}`);
    } else if (event === "again") {
      for (const [at, group] of [...groups])
        if (state(group.task) === "waiting") {
          claimed.push(group.task);
          await claim(group.task, at);
        }
      for (const task of [...placed]) {
        placed.delete(task);
        claimed.push(task);
        await claim(task);
      }
    } else if (event === "off" || event === "on") {
      scheduler = event === "on";
      line.reconsider();
    } else if (event === "end") {
      const oldest = [...groups].find(([, group]) => state(group.task) === "running");
      if (oldest) {
        groups.delete(oldest[0]);
        ended = oldest[1].task;
      }
    } else if (event === "cancel") {
      const newest = line.snapshot().runs.at(-1);
      if (newest) {
        await line.forTask(newest.taskId).cancel(newest.id);
        ended = newest.taskId;
      }
    } else if (event === "restart") {
      for (const [at, group] of [...groups])
        if (state(group.task) === "waiting") {
          groups.delete(at);
          placed.add(group.task);
        }
      line.dispose();
      await line.written();
      line = open();
    }
    clock.now += 2_000;
    line.observe(event === "pressure" ? critical : reading, rows(), clock.now);

    const after = running();
    for (const task of before)
      if (task !== ended) expect(after, `${seen}: ${task} kept running`).toContain(task);
    if (!scheduler)
      for (const task of claimed)
        expect(state(task), `${seen}: ${task} started at its claim`).toBe("running");
  }
}

describe("the System resource scheduler", () => {
  it("starts every claim while off and never stops a running run, in every sequence of 4 events", async () => {
    const all = sequences(4);
    expect(all).toHaveLength(8 ** 4);
    for (const events of all) {
      await play(events);
      for (const line of lines.splice(0)) line.dispose();
    }
  }, 60_000);
});
