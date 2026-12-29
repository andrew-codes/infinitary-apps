import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RESOURCE_REFRESH_MS, type ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readLoadJournal } from "../../../tests/helpers/loadJournal";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { NEVER_A_TASKS_WHY, NOT_SIGNALLED, NOT_THE_TASKS } from "./groupOwners";
import { type LoadJobs, loadGroupExists, stopLoadGroup } from "./loadGroup";
import { LoadLine } from "./loadLine";
import type { Held } from "./loadRunCalls";
import { ProcessAttribution, type ProcessReading, processesFromPs } from "./processResources";
import { processRoots } from "./processRoots";
import { QuietRun } from "./quietRun";
import { ShellGroups } from "./shellGroups";
import { windowsBirth } from "./windowsProcesses";

// The bug report: a crewmate asked the line for a place naming process 1. The line kept a
// running hold on it, and the quiet-run notice then advised a cancel, which would have sent
// SIGTERM and SIGKILL to every program of the user. Its ask is the two rules checked here on
// the real LoadLine: a run takes a place only when its process group is the asking task's, and
// no signal goes to a group that was never shown to be (docs/heavy-runs.md, "Whose group it is").
// No test here signals a process: every signal is recorded by a stand-in and sent nowhere.
// Fixture: Mac ps rows in the shape of a live Mac with a Claude, a Pi and an Antigravity
// crewmate, and the owners the app keeps for each (`ProcessRoots`, `ShellGroups`).

const APP = 40001;
const BIRTH = "Thu Dec 24 16:02:11 2026";
const row = (pid: number, parent: number, group: number, started = BIRTH) =>
  `${pid} ${parent} ${group} 0:07.41 3100 ${started} S`;
const TABLE = [
  "1 0 1 460:48.22 25040 Fri Dec  4 18:15:59 2026 Ss",
  row(880, 1, 880), // the person's editor
  row(39000, 1, 39000), // the terminal the app was started from
  row(APP, 39000, APP),
  // task-a's Claude client, its shell, the shell's wrapper and the run's group.
  row(40010, APP, APP),
  row(61200, 40010, 61200),
  row(61207, 61200, 61200),
  row(61208, 61207, 61208),
  // task-a's shell 61300 ended; the wrapper it left running with & waits on.
  row(61307, 1, 61300),
  row(61308, 61307, 61308),
  // task-b's Pi shell, wrapper and run.
  row(52100, APP, 52100),
  row(52101, 52100, 52100),
  row(52102, 52101, 52102),
  // task-b's Antigravity program, whose shells name themselves to nobody.
  row(40030, APP, APP),
  row(63000, 40030, 63000),
  row(63001, 63000, 63000),
  row(63002, 63001, 63002),
  // task-a's run 66000 lost its wrapper; its program started another run.
  row(66000, 1, 66000),
  row(66001, 66000, 66000),
  row(66002, 66001, 66002),
  // A tmux server no shell of the app's leads to, and a run in it.
  row(64000, 1, 64000),
  row(64001, 64000, 64001),
  // task-a's shell 65000 ended and the person's terminal took its number.
  row(65000, 1, 65000, "Thu Dec 24 16:31:40 2026"),
  row(65001, 65000, 65001, "Thu Dec 24 16:31:41 2026"),
].join("\n");

const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * 1024 ** 3,
    freeBytes: 16 * 1024 ** 3,
    availableBytes: 16 * 1024 ** 3,
    memoryPressure: "normal",
  },
};
const demand = { cpu: 1, memoryBytes: 10 * 1024 ** 2 };

function table(): ProcessReading[] {
  const rows = processesFromPs(TABLE);
  if (!rows) throw new Error("the process table did not read");
  return rows;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The owners the app keeps for the programs in `TABLE`. */
function crewShells(): ShellGroups {
  cleanups.push(
    processRoots.add(40010, "task-a", true),
    processRoots.add(40030, "task-b", true),
    processRoots.add(52100, "task-b"),
    processRoots.addGroup(66000, "task-a", BIRTH),
  );
  const shells = new ShellGroups();
  shells.add(61200, "task-a", BIRTH);
  shells.add(61300, "task-a")();
  shells.add(52100, "task-b");
  shells.add(65000, "task-a")();
  return shells;
}

function open(saved: Held[] = [], rows = table(), jobs?: LoadJobs) {
  const dir = scratchDir("group-owners-");
  const stateFile = join(dir, "holds.json");
  if (saved.length) writeFileSync(stateFile, JSON.stringify(saved));
  const signals: [number, string][] = [];
  /** The groups the line asked the system about, whether each still exists. */
  const asked = new Set<number>();
  const clock = { now: 0 };
  const living = new Set(rows.map((each) => each.group));
  const shells = crewShells();
  const line = new LoadLine({
    stateFile,
    now: () => clock.now,
    wallClock: () => Date.parse("2026-12-24T16:40:00-08:00") + clock.now,
    processes: async () => rows.filter((each) => living.has(each.group)),
    groupExists: (group) => {
      asked.add(group);
      return living.has(group);
    },
    owners: { shells: (group) => shells.of(group), app: APP },
    ...(jobs ? { jobs } : {}),
    stopGroup: (group, signal) => {
      signals.push([group, signal]);
      living.delete(group);
    },
  });
  cleanups.push(() => line.dispose());
  return {
    line,
    clock,
    signals,
    asked,
    living,
    rows,
    holds: (): number[] => line.snapshot().runs.map((run) => heldPid(line, run.taskId, run.id)),
    saved: (): Held[] => JSON.parse(readFileSync(stateFile, "utf8")),
    journal: () => readLoadJournal(dir),
  };
}

function heldPid(line: LoadLine, taskId: string, hold: string): number {
  return (
    line
      .forTask(taskId)
      .groups()
      .find((each) => each.id === hold)?.pid ?? 0
  );
}

/** Every program leading a process group in `TABLE`, with the task it runs for, worked out by hand. */
const PROGRAMS: { what: string; pid: number; task?: string }[] = [
  { what: "the system's first process", pid: 1 },
  { what: "the person's editor", pid: 880 },
  { what: "the terminal the app was started from", pid: 39000 },
  { what: "the app", pid: APP },
  { what: "a Claude crewmate's shell", pid: 61200, task: "task-a" },
  { what: "a run from a Claude crewmate's shell", pid: 61208, task: "task-a" },
  { what: "a run whose shell ended", pid: 61308, task: "task-a" },
  { what: "a Pi crewmate's shell", pid: 52100, task: "task-b" },
  { what: "a run from a Pi crewmate's shell", pid: 52102, task: "task-b" },
  { what: "an Antigravity crewmate's shell", pid: 63000, task: "task-b" },
  { what: "a run from an Antigravity crewmate", pid: 63002, task: "task-b" },
  { what: "a run already declared", pid: 66000, task: "task-a" },
  { what: "a run a run's own program started", pid: 66002, task: "task-a" },
  { what: "a tmux server", pid: 64000 },
  { what: "a run in a tmux session", pid: 64001 },
  { what: "a program that took an ended shell's number", pid: 65000 },
  { what: "a program of the terminal that took it", pid: 65001 },
];

describe("whose process group a run is", () => {
  it("gives a place only to the task a group runs for, and signals only a group it gave one", async () => {
    const leaders = table().filter((each) => each.pid === each.group);
    expect(PROGRAMS.map(({ pid }) => pid).sort()).toEqual(leaders.map(({ pid }) => pid).sort());
    let cases = 0;
    for (const { what, pid, task } of PROGRAMS)
      for (const asking of ["task-a", "task-b", "task-c"])
        for (const sampled of [true, false]) {
          cases++;
          const { line, holds, signals, rows } = open();
          if (sampled) line.observe(reading, rows);
          const named = `${asking} naming ${what}`;
          const claim = line.forTask(asking).claim({ pid, demand });
          if (asking !== task) {
            await expect(claim, named).rejects.toThrow(NOT_THE_TASKS);
            expect(holds(), named).toEqual([]);
            expect(signals, named).toEqual([]);
          } else {
            const { id } = await claim;
            expect(holds(), named).toEqual([pid]);
            if (!id) throw new Error(`${named} has no hold`);
            await line.forTask(asking).cancel(id);
            expect(signals, named).toEqual([[pid, "SIGTERM"]]);
            expect(holds(), named).toEqual([]);
          }
          for (const cleanup of cleanups.splice(0).reverse()) cleanup();
        }
    expect(cases).toBe(102);
  });

  // The shapes a hold can have on the disk as the app opens: from this app, which saves that its
  // group was shown to be its task's, and from an app before it.
  const SAVED: {
    what: string;
    pid: number;
    started?: string;
    owned?: true;
    launch?: Held["launch"];
    stays: "from the open" | "from the first reading" | "no";
    signalled: boolean;
    /** Whether the line may ask the system if the group still exists, which is a signal too. */
    askedAbout: boolean;
  }[] = [
    {
      what: "the system's first process",
      pid: 1,
      started: "Fri Dec  4 18:15:59 2026",
      stays: "no",
      signalled: false,
      askedAbout: false,
    },
    {
      what: "the app's own group",
      pid: APP,
      stays: "from the first reading",
      signalled: false,
      askedAbout: false,
    },
    {
      what: "the group of a program above the app",
      pid: 39000,
      stays: "from the first reading",
      signalled: false,
      askedAbout: false,
    },
    {
      what: "the app's own group, marked owned",
      pid: APP,
      owned: true,
      stays: "from the first reading",
      signalled: false,
      askedAbout: true,
    },
    {
      what: "the person's editor",
      pid: 880,
      stays: "from the open",
      signalled: false,
      askedAbout: false,
    },
    {
      what: "a run this app saved",
      pid: 61208,
      owned: true,
      stays: "from the open",
      signalled: true,
      askedAbout: true,
    },
    {
      what: "a run an earlier app saved with its verified launch",
      pid: 66000,
      launch: { pid: 66001, started: BIRTH },
      stays: "from the open",
      signalled: true,
      askedAbout: true,
    },
  ];

  it("signals a saved run only where its group was shown to be its task's", async () => {
    let cases = 0;
    for (const { what, pid, started, owned, launch, stays, signalled } of SAVED)
      for (const state of ["running", "waiting"] as const)
        for (const cancelled of ["before the first reading", "after it"] as const) {
          cases++;
          const named = `${what}, ${state}, cancelled ${cancelled}`;
          const id = "3e0b7a52-93f1-4d08-8f5c-6a1d20c4be97";
          const { line, holds, signals, rows } = open([
            {
              id,
              taskId: "task-a",
              demand,
              pid,
              started: started ?? BIRTH,
              state,
              joined: Date.parse("2026-12-24T16:17:51-08:00"),
              ...(owned ? { owned } : {}),
              ...(launch ? { launch } : {}),
            },
          ]);
          expect(holds(), named).toEqual(stays === "no" ? [] : [pid]);
          if (cancelled === "after it") {
            line.observe(reading, rows);
            expect(holds(), named).toEqual(stays === "from the open" ? [pid] : []);
            expect(line.endedRuns(), named).toEqual([]);
          }
          const listed = holds().length > 0;
          const cancel = line.forTask("task-a").cancel(id);
          if (signalled) {
            await cancel;
            expect(signals, named).toEqual([[pid, "SIGTERM"]]);
          } else {
            await expect(cancel, named).rejects.toThrow(
              listed ? NOT_SIGNALLED : `This task has no run ${id}`,
            );
            expect(signals, named).toEqual([]);
          }
          for (const cleanup of cleanups.splice(0).reverse()) cleanup();
        }
    expect(cases).toBe(28);
  });

  // A saved hold on process 1 had the line's 2-second watch call `kill(-1, 0)`, which walks every
  // process on the computer and froze the app for up to 15 seconds (INF-17511's reading).
  it("asks the system whether a saved run's group exists only where it was shown to be its task's", async () => {
    vi.useFakeTimers();
    let cases = 0;
    for (const { what, pid, started, owned, launch, askedAbout, stays } of SAVED)
      for (const state of ["running", "waiting"] as const) {
        cases++;
        const named = `${what}, ${state}`;
        const caller = { pid: 61207, started: BIRTH };
        const { line, asked, holds, living, rows } = open([
          {
            id: "3e0b7a52-93f1-4d08-8f5c-6a1d20c4be97",
            taskId: "task-a",
            demand,
            pid,
            started: started ?? BIRTH,
            state,
            caller,
            joined: Date.parse("2026-12-24T16:17:51-08:00"),
            ...(owned ? { owned } : {}),
            ...(launch ? { launch } : {}),
          },
        ]);
        // Its wrapper asks for its peak too, which waits for the group to end.
        const peak = line
          .forTask("task-a")
          .peak(caller.pid)
          .catch(() => undefined);
        await vi.advanceTimersByTimeAsync(3 * RESOURCE_REFRESH_MS);
        await peak;
        expect([...asked], named).toEqual(askedAbout ? [pid] : []);
        expect(holds(), named).toEqual(stays === "no" ? [] : [pid]);
        // The program ends, and the next process table no longer lists its group.
        living.delete(pid);
        line.observe(
          reading,
          rows.filter((each) => each.group !== pid),
        );
        expect(holds(), named).toEqual([]);
        for (const cleanup of cleanups.splice(0).reverse()) cleanup();
      }
    expect(cases).toBe(14);
  });

  // On Windows no wrapper sends a launch: the line reads one from the table, whoever's program
  // the hold names. Identities are the run INF-15191 recorded on hosted Windows (#1979).
  it("ends a saved Windows run only where it joined as its task's, never for a launch the table shows", async () => {
    const win = (pid: number, parent: number, ticks: bigint): ProcessReading => ({
      pid,
      parent,
      group: 4160,
      started: windowsBirth(ticks),
      bornMs: Number(ticks / 10_000n - 11_644_473_600_000n),
      residentBytes: 6_000_000,
    });
    const rows = [win(4160, 0, 134421042127881572n), win(6620, 0, 134421042137890112n)];
    const launch = { pid: 6620, started: windowsBirth(134421042137890112n) };
    let cases = 0;
    for (const owned of [true, undefined])
      for (const read of [launch, undefined])
        for (const cancelled of ["before the first reading", "after it"] as const) {
          cases++;
          const named = `${owned ? "owned" : "not shown"}, ${read ? "launch saved" : "no launch"}, cancelled ${cancelled}`;
          const saved: Held = {
            id: "6c1f7d2e-3b4a-4f59-8e21-9d0c7a5b3e14",
            taskId: "task-a",
            demand,
            pid: 4160,
            started: windowsBirth(134421042127881572n),
            state: "running",
            joined: 1_797_630_612_903,
            admitted: 1_797_630_612_906,
            ...(owned ? { owned } : {}),
            ...(read ? { launch: read } : {}),
          };
          const jobs = { lead: (_pid: number, started: string) => started, adopt: () => true };
          const { line, holds, signals, saved: kept } = open([saved], rows, jobs);
          if (cancelled === "after it") {
            line.observe(reading, rows);
            await line.written();
            expect(kept()[0]?.launch, named).toEqual(launch);
          }
          const cancel = line.forTask("task-a").cancel(saved.id);
          if (owned) await cancel;
          else await expect(cancel, named).rejects.toThrow(NOT_SIGNALLED);
          expect(signals, named).toEqual(owned ? [[4160, "SIGTERM"]] : []);
          expect(holds(), named).toEqual(owned ? [] : [4160]);
          for (const cleanup of cleanups.splice(0).reverse()) cleanup();
        }
    expect(cases).toBe(8);
  });

  it("never sends a signal to group 1 or below, whoever asks", () => {
    const sent: [number, string][] = [];
    const stop = stopLoadGroup(undefined, (pid, signal) => sent.push([pid, signal]));
    for (const group of [1, 0, -1, Number.NaN])
      expect(() => stop(group, "SIGKILL")).toThrow("takes no signal");
    expect(sent).toEqual([]);
    stop(61208, "SIGTERM");
    expect(sent).toEqual([[-61208, "SIGTERM"]]);
  });

  it("never asks the system whether group 1 or below exists, whoever asks", () => {
    const asked = vi.spyOn(process, "kill").mockReturnValue(true);
    for (const group of [1, 0, -1, Number.NaN]) expect(loadGroupExists(group)).toBe(false);
    expect(asked).not.toHaveBeenCalled();
    expect(loadGroupExists(61208)).toBe(true);
    expect(asked.mock.calls).toEqual([[-61208, 0]]);
  });
});

describe("a saved hold on the system's first process", () => {
  // The hold's saved form, as the line that kept it wrote it.
  const FALSE_HOLD: Held = {
    id: "5b1f0c9e-2f74-4a0a-9a35-8c7d41e6f012",
    taskId: "task-a",
    demand,
    pid: 1,
    started: "Fri Dec  4 18:15:59 2026",
    state: "running",
    joined: 1798157871845,
    admitted: 1798157876075,
  };
  const RUN: Held = {
    id: "0f9d6a3b-71c2-4e55-b1de-93a4c5d8e770",
    taskId: "task-a",
    demand: { cpu: 4, memoryBytes: 4 * 1024 ** 3 },
    pid: 66000,
    started: BIRTH,
    state: "running",
    launch: { pid: 66001, started: BIRTH },
    joined: 1798157871845,
    admitted: 1798157876075,
  };

  it("leaves as the app opens with no signal, and the run beside it stays", async () => {
    const { line, holds, signals, saved, journal } = open([FALSE_HOLD, RUN]);
    expect(holds()).toEqual([66000]);
    expect(saved().map((held) => held.pid)).toEqual([66000]);
    expect(signals).toEqual([]);
    const [entry, ...more] = await journal();
    expect(more).toEqual([]);
    expect(entry).toMatchObject({
      event: "release",
      hold: FALSE_HOLD.id,
      why: NEVER_A_TASKS_WHY,
    });
    // Its task never ran or waited for it, so its Timeline gets no time from it.
    expect(line.endedRuns()).toEqual([]);
  });

  // The live hold credited one task with 1,050 programs, 59.6 GB and 13.5 of 14 processors:
  // process 1 counted as the task's, and from the next pass so did every program under it.
  it("credits its task with no other program's use, nor does any hold a cancel would refuse", () => {
    const { rows } = open([
      FALSE_HOLD,
      { ...FALSE_HOLD, id: "a2c81d4f-5e06-4b9b-8d13-f07e6b25c934", pid: 880, started: BIRTH },
      { ...RUN, pid: 61308 },
    ]);
    const attribution = new ProcessAttribution();
    const credited = () =>
      [...attribution.owners(rows, processRoots.read(), processRoots.readGroups())]
        .filter(([, owner]) => owner === "task-a")
        .map(([pid]) => pid);
    credited();
    // Its client and what that started, the run it saved, and the run already declared.
    expect(credited()).toEqual([40010, 61200, 61207, 61208, 61308, 66000, 66001, 66002]);
  });

  it("sends its task no quiet-run notice, nor does any hold a cancel would refuse", () => {
    const editor: Held = { ...FALSE_HOLD, id: "a2c81d4f-5e06-4b9b-8d13-f07e6b25c934", pid: 880 };
    const waiting: Held = {
      ...RUN,
      id: "c64e2b90-1a7d-4f38-9c02-5d8be1f3a647",
      taskId: "task-b",
      pid: 52102,
      state: "waiting",
      demand: { cpu: 14, memoryBytes: 20 * 1024 ** 3 },
      owned: true,
    };
    const { line, clock, rows } = open([
      FALSE_HOLD,
      { ...editor, started: BIRTH },
      { ...RUN, owned: true },
      waiting,
    ]);
    const told: string[] = [];
    const quiet = new QuietRun({
      open: () => true,
      woken: () => false,
      steer: (_taskId, wake) => told.push(JSON.stringify(wake)),
    });
    for (const at of [0, 11 * 60_000]) {
      clock.now = at;
      line.observe(reading, rows);
      quiet.observe({
        computers: [
          {
            computerId: null,
            label: "Mac mini",
            reading: { status: "fresh", observation: reading, ageMs: 0 },
            load: { status: "fresh", ...line.snapshot() },
          },
        ],
      });
    }
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(RUN.id);
  });
});
