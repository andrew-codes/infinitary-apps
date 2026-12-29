import { cpSync } from "node:fs";
import { dirname, join } from "node:path";
import type { LoadDemand } from "@shared/load";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-17495: a heavy run that had started and was killed when the app ended gets its earlier place
// in line back when its task runs the same command again, as a run still waiting does; a run that
// ended by itself or was cancelled while the app ran keeps none.
//
// Bounded check: every sequence of 4 events, each one of the app ending and taking every run with
// it, the app ending while started runs go on, task A's run ending, its program ending while a
// process it left goes on, A cancelling its run, A asking again and a newcomer asking, run on the
// real line after A's run starts and B's waits. After every event the line must hold exactly the
// runs, each waiting since the time, that the plain rule below works out.

// No idle processor, so only a run with nothing else running starts.
const reading: ResourceObservation = {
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
// Recorded Mac rows: a crewmate's wrapper (parent 4210) leading its run's group.
const leader = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
/** A process the ended program left in its group. */
const leftover = (pid: number): ProcessReading[] =>
  processesFromPs(`${pid + 50_000}  1  ${pid} 0:00.03  3100 Tue Nov  3 21:25:11 2026
`) ?? [];
const demand: LoadDemand = { cpu: 1, memoryBytes: 7168 * 1024 ** 2 };

const lines: LoadLine[] = [];
beforeEach(() => {
  // The line's own two-second pass would end groups at moments the sequence does not choose.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
  vi.useRealTimers();
});

function world() {
  const clock = { now: 0, wall: Date.parse("2026-12-24T01:03:00-08:00") };
  const groups = new Map<number, ProcessReading[]>();
  const rows = () => [...groups.values()].flat();
  let stateFile = join(scratchDir("killed-run-"), "holds.json");
  let signalled: (() => void) | undefined;
  const start = () => {
    const line = new LoadLine({
      stateFile,
      now: () => clock.now,
      wallClock: () => clock.wall,
      processes: async () => rows(),
      groupExists: (pid) => groups.has(pid),
      stopGroup: (pid) => {
        signalled?.();
        groups.delete(pid);
      },
    });
    lines.push(line);
    return line;
  };
  let line = start();
  let pid = 5001;
  const step = (ms: number) => {
    clock.now += ms;
    clock.wall += ms;
  };
  const look = (seen = reading) => line.observe(seen, rows(), clock.now);
  look();
  return {
    clock,
    groups,
    look,
    step,
    line: () => line,
    ask: async (task: string, needs = demand) => {
      pid += 2;
      groups.set(pid, leader(pid));
      step(1_000);
      await line.forTask(task).claim({ pid, demand: needs });
      return pid;
    },
    reopen: async () => {
      line.dispose();
      await line.written();
      step(10_000);
      line = start();
    },
    /** Opens the app later from the files as they stood when a cancel's signal was sent. */
    stopAtSignal: () => {
      const folder = scratchDir("killed-run-cut-");
      signalled = () => cpSync(dirname(stateFile), folder, { recursive: true });
      return () => {
        stateFile = join(folder, "holds.json");
      };
    },
  };
}

const EVENTS = ["killed", "goes on", "ends", "leaves one", "cancel", "ask", "newcomer"] as const;
type Event = (typeof EVENTS)[number];

function sequences(length: number): Event[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
}

async function play(events: readonly Event[]): Promise<void> {
  const w = world();
  type Run = { task: string; pid: number; joined: number; over: boolean };
  let live: Run[] = [];
  let away: { task: string; joined: number }[] = [];
  const ask = async (task: string) => {
    const pid = await w.ask(task);
    const place = away.filter((each) => each.task === task).sort((a, b) => a.joined - b.joined)[0];
    away = away.filter((each) => each !== place);
    live.push({ task, pid, joined: place?.joined ?? w.clock.wall, over: false });
  };
  /** The app ended: these runs ended with it, and only one not already over keeps its place. */
  const endedAway = (runs: readonly Run[]) => {
    for (const run of runs) w.groups.delete(run.pid);
    live = live.filter((run) => !runs.includes(run));
    away.push(...runs.filter((run) => !run.over).map(({ task, joined }) => ({ task, joined })));
  };
  await ask("A");
  await ask("B");
  w.look();

  let newcomers = 0;
  const seen: string[] = [];
  for (const event of events) {
    seen.push(event);
    const groups = w.line().forTask("A").groups();
    const started = (run: Run) =>
      groups.some((group) => group.pid === run.pid && group.state === "running");
    const run = live.find((each) => each.task === "A" && !each.over && started(each));
    if (event === "killed") {
      await w.reopen();
      endedAway(live);
      // This line sees its runs' groups gone only at its first look, after the next event.
      continue;
    }
    if (event === "goes on") {
      const waiting = new Set(
        w
          .line()
          .snapshot()
          .runs.filter((each) => each.state === "waiting")
          .map((each) => each.taskId + (each.ageMs ?? 0)),
      );
      const gone = live.filter((each) => waiting.has(each.task + (w.clock.wall - each.joined)));
      await w.reopen();
      endedAway(gone);
    } else if (event === "ask") await ask("A");
    else if (event === "newcomer") await ask(`N${++newcomers}`);
    else if (run && event === "ends") {
      w.groups.delete(run.pid);
      live = live.filter((each) => each !== run);
    } else if (run && event === "leaves one") {
      w.groups.set(run.pid, leftover(run.pid));
      run.over = true;
    } else if (run && event === "cancel") {
      const hold = groups.find((group) => group.pid === run.pid);
      await w
        .line()
        .forTask("A")
        .cancel(hold?.id ?? "");
      live = live.filter((each) => each !== run);
    }
    w.step(1_000);
    w.look();
    const held = w.line().snapshot().runs;
    expect(held.map((each) => `${each.taskId} ${each.ageMs}`).sort(), `${seen}`).toEqual(
      live.map((each) => `${each.task} ${w.clock.wall - each.joined}`).sort(),
    );
  }
}

describe("a started run the app's end killed", () => {
  it("keeps its place, and one already over none, in every sequence of 4 events", async () => {
    const all = sequences(4);
    expect(all).toHaveLength(7 ** 4);
    for (const events of all) {
      await play(events);
      for (const line of lines.splice(0)) line.dispose();
    }
  }, 60_000);

  it("rejoins first in line with its passing window spent, so no smaller run passes it", async () => {
    const w = world();
    // 80 percent of 9.5 idle processors is 7.6 to give: beside R's 4, C's 2 fit and A's 6 do not.
    const room = { ...reading, cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 } };
    const large = { ...demand, cpu: 6 };
    w.look(room);
    await w.ask("A", large);
    const joined = w.clock.wall;
    w.step(272 * 60_000);
    w.look(room);
    await w.reopen();
    w.groups.clear();
    w.look(room);
    await w.ask("R", { cpu: 4, memoryBytes: 1024 ** 3 });
    await w.ask("A", large);
    await w.ask("C", { cpu: 2, memoryBytes: 1024 ** 3 });
    expect(w.line().snapshot().runs).toMatchObject([
      { taskId: "R", state: "running" },
      { taskId: "A", state: "waiting", ahead: 0, ageMs: w.clock.wall - joined },
      { taskId: "C", state: "waiting", ahead: 1 },
    ]);
  });

  it("keeps its place when a process it left outlives the app's end", async () => {
    const w = world();
    const pid = await w.ask("A");
    const joined = w.clock.wall;
    w.look();
    await w.reopen();
    w.groups.set(pid, leftover(pid));
    w.look();
    w.groups.delete(pid);
    w.look();
    await w.ask("A");
    expect(w.line().snapshot().runs).toMatchObject([{ taskId: "A", ageMs: w.clock.wall - joined }]);
  });

  it("keeps none when the app ends just after its task cancelled it", async () => {
    const w = world();
    await w.ask("A");
    w.look();
    const cut = w.stopAtSignal();
    await w
      .line()
      .forTask("A")
      .cancel(w.line().forTask("A").groups()[0]?.id ?? "");
    cut();
    await w.reopen();
    expect(w.line().snapshot().runs).toHaveLength(1);
    w.look();
    await w.ask("A");
    expect(w.line().snapshot().runs).toMatchObject([{ taskId: "A", ageMs: 0 }]);
  });
});
