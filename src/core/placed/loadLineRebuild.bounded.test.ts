import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-19640's approved plan, part rebuild-first-in-line: while an approved change's rebuild is
// owed, its task's waiting runs start after urgent ones and before high ones, whatever the
// task's own priority; the least-held order (INF-11418) and the 5-minute passing rule
// (INF-10591) are read with that place, and a running run never stops.
//
// Bounded check on the real line, for each of the 8 levels a task can have (4 priorities, each
// with and without an owed rebuild):
// 1. every assignment to three waiting tasks (512), the first of which also holds a running run,
//    read with the rebuilds owed, once they end, and after a restart that owes them again;
// 2. every pair of a blocked first in line and a later run that fits (64), inside its 5
//    minutes and past them.

const gib = 1024 ** 3;
// A recorded Mac reading: 14 cores at 9.5 idle give 7.6 processors.
const busy: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * gib,
    freeBytes: 16 * gib,
    availableBytes: 16 * gib,
    memoryPressure: "normal",
  },
};
// Recorded Mac rows: a crewmate's wrapper (parent 4210) leading each run's group.
const leader = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  ${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];

type Level = { priority: 0 | 1 | 2 | 3; owed: boolean };
const LEVELS: readonly Level[] = ([0, 1, 2, 3] as const).flatMap((priority) => [
  { priority, owed: false },
  { priority, owed: true },
]);
/** The plan's order, typed: urgent, an owed rebuild, high, normal, low. */
const PLACE = { urgent: 0, rebuild: 1, high: 2, normal: 3, low: 4 } as const;
function placeOf({ priority, owed }: Level): number {
  if (priority === 0) return PLACE.urgent;
  if (owed) return PLACE.rebuild;
  return priority === 1 ? PLACE.high : priority === 2 ? PLACE.normal : PLACE.low;
}

const lines: LoadLine[] = [];
beforeEach(() => {
  // The line's own two-second pass would read at moments a case does not choose.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
  vi.useRealTimers();
});

function world(folder: string) {
  const rows = [4302, 4403, 4503, 4603].flatMap(leader);
  const clock = { now: 0 };
  const levels = new Map<string, Level>();
  const open = () => {
    const line = new LoadLine({
      stateFile: join(folder, "holds.json"),
      now: () => clock.now,
      processes: async () => rows,
      groupExists: () => true,
      priority: (taskId) => levels.get(taskId)?.priority,
      rebuildOwed: (taskId) => levels.get(taskId)?.owed === true,
    });
    lines.push(line);
    line.observe(busy, rows);
    return line;
  };
  return { clock, levels, open, observe: (line: LoadLine) => line.observe(busy, rows) };
}
const demand = (cpu: number) => ({ cpu, memoryBytes: gib });
/** The waiting tasks in the order the line starts them, by how many it says wait ahead. */
const waiting = (line: LoadLine) =>
  line
    .snapshot()
    .runs.filter((run) => run.state === "waiting")
    .sort((a, b) => a.ahead - b.ahead)
    .map((run) => run.taskId);
const running = (line: LoadLine) =>
  line
    .snapshot()
    .runs.filter((run) => run.state === "running")
    .map((run) => run.taskId);

describe("an approved change's rebuild in the heavy-run line", () => {
  it("starts after urgent runs and before high ones, whatever its priority, in every mix of three tasks", async () => {
    const names = ["A", "B", "C"] as const;
    const expected = (levels: readonly Level[]) =>
      names
        .map((name, joined) => ({
          name,
          joined,
          place: placeOf(levels[joined] as Level),
          // A alone has a running run, so among equals it starts last though it joined first.
          holds: name === "A" ? 1 : 0,
        }))
        .sort((a, b) => a.place - b.place || a.holds - b.holds || a.joined - b.joined)
        .map(({ name }) => name);
    let cases = 0;
    for (const a of LEVELS)
      for (const b of LEVELS)
        for (const c of LEVELS) {
          const mix = [a, b, c];
          const said = JSON.stringify(mix);
          const w = world(scratchDir("rebuild-line-"));
          const line = w.open();
          names.forEach((name, at) => {
            w.levels.set(name, mix[at] as Level);
          });
          // A's run takes 4 of 7.6 processors; each of the three then waits for 6.
          await line.forTask("A").claim({ pid: 4302, demand: demand(4) });
          await line.forTask("A").claim({ pid: 4403, demand: demand(6) });
          await line.forTask("B").claim({ pid: 4503, demand: demand(6) });
          await line.forTask("C").claim({ pid: 4603, demand: demand(6) });
          expect(waiting(line), said).toEqual(expected(mix));
          expect(
            line
              .snapshot()
              .runs.filter((run) => run.state === "waiting" && run.rebuild)
              .map((run) => run.taskId)
              .sort(),
            said,
          ).toEqual(names.filter((_, at) => placeOf(mix[at] as Level) === PLACE.rebuild));

          // Each repair is declared: every task is back at its own priority.
          const declared = mix.map((level) => ({ ...level, owed: false }));
          names.forEach((name, at) => {
            w.levels.set(name, declared[at] as Level);
          });
          w.observe(line);
          expect(waiting(line), `${said} declared`).toEqual(expected(declared));
          expect(running(line), `${said} declared`).toEqual(["A"]);

          names.forEach((name, at) => {
            w.levels.set(name, mix[at] as Level);
          });
          line.dispose();
          await line.written();
          const again = w.open();
          expect(waiting(again), `${said} restarted`).toEqual(expected(mix));
          expect(running(again), `${said} restarted`).toEqual(["A"]);
          again.dispose();
          cases++;
        }
    expect(cases).toBe(512);
  }, 120_000);

  it("lets only a run of the same place pass a blocked first in line, for 5 minutes, in every pair", async () => {
    for (const first of LEVELS)
      for (const later of LEVELS)
        for (const minutes of [4, 6]) {
          const said = `${JSON.stringify([first, later])} after ${minutes} minutes`;
          const w = world(scratchDir("rebuild-passing-"));
          const line = w.open();
          w.levels.set("first", first).set("later", later);
          await line.forTask("other").claim({ pid: 4302, demand: demand(4) });
          await line.forTask("first").claim({ pid: 4403, demand: demand(6) });
          w.clock.now = minutes * 60_000;
          w.observe(line);
          // 3.6 processors are left: 2 fit, and only a run that ranks before first need not pass it.
          await line.forTask("later").claim({ pid: 4503, demand: demand(2) });
          const starts =
            placeOf(later) < placeOf(first) || (placeOf(later) === placeOf(first) && minutes < 5);
          expect(running(line), said).toEqual(starts ? ["other", "later"] : ["other"]);
          line.dispose();
        }
  }, 60_000);
});
