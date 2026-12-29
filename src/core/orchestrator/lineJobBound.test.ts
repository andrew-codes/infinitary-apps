import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { endTurn, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { idleLadderHarness } from "../../../tests/helpers/idleLadderHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ComputerLoads } from "../placed/computerLoads";
import { LoadLine } from "../placed/loadLine";
import { processesFromPs } from "../placed/processResources";
import { JOB_ASK_MS } from "./jobBound";

fakeCrewTimersEachTest();

describe("the heavy-run job bound approved in INF-7916 part 2", () => {
  const { clock, hostClock, stopped } = idleLadderHarness();

  it("keeps an idle task moving only until its fresh line run has waited two hours, and notes it only once it has run two hours", async () => {
    const computer = { id: "work-computer", label: "Work computer" };
    // The process identity is a recorded Mac reading, as in loadLine.test.ts.
    const processes = processesFromPs("  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026") ?? [];
    const line = new LoadLine({
      stateFile: join(scratchDir("line-job-bound-"), "holds.json"),
      now: hostClock,
      wallClock: hostClock,
      processes: async () => processes,
      groupExists: () => true,
    });
    const loads = new ComputerLoads({
      local: line,
      now: hostClock,
      overrides: () => [],
      moving: () => [],
      work: {
        ask: async () => line.snapshot(),
        inReach: () => true,
        takesCurrentWork: () => true,
        onWorkDevice: () => () => {},
      },
    });
    try {
      const readJob = (taskId: string) => loads.oldestLineJob(taskId, computer, hostClock());
      // The shell job that declared the run wraps it and started first, as a crewmate's
      // `infinitary-load-axi run` does.
      let wrapperStart: number | undefined;
      const { taskId, at, ops, crewmate, sorts, idleSince } = await stopped({
        hasRunningJobs: (id) => loads.hasTask(id, computer.id),
        oldestLineJob: readJob,
        lineRun: (id) => loads.waitingRun(id, computer.id),
        oldestRunningJob: () =>
          wrapperStart === undefined
            ? undefined
            : {
                jobId: "job-3",
                command: "infinitary-load-axi run --processors 4 --memory-mib 8192 -- pnpm test",
                startedAt: wrapperStart,
              },
      });
      const wakeLines = () =>
        ops.filter((op) => op.includes("Nothing stopped the run.") || op.includes("job-3"));
      wrapperStart = idleSince - 1_000;
      clock.now = idleSince;
      const hold = await line.forTask(taskId).claim({
        pid: 119,
        demand: { cpu: 4, memoryBytes: 8 * 1024 ** 3 },
      });
      expect(readJob(taskId)).toBeUndefined();
      await loads.refresh(computer.id);
      clock.now = idleSince + 60_000;
      expect(readJob(taskId)).toBeUndefined();

      clock.now = idleSince + 7_199_999;
      await loads.refresh(computer.id);
      await at(7_199_999);
      const sortsBeforeBound = sorts.filter(
        ({ rule }) => rule === "idle-nudge" || rule === "job-bound",
      );
      expect(sortsBeforeBound).toEqual([]);
      expect(wakeLines()).toEqual([]);

      clock.now++;
      await loads.refresh(computer.id);
      await at(7_200_000);
      // INF-16813 part quiet-line-wakes: a run still waiting is the line wake's to tell, so the
      // bound sends no note for it or its wrapper, and the task still stops counting as moving.
      expect(wakeLines()).toEqual([]);
      expect(sorts.some(({ rule }) => rule === "idle-nudge")).toBe(true);
      expect(line.snapshot().runs).toMatchObject([{ id: hold.id, state: "waiting" }]);
      await endTurn(crewmate, taskId);
      clock.now += 100;
      line.observe(
        {
          status: "sampled",
          epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
          sequence: 1,
          sampleMs: 2000,
          cpu: { logicalCpus: 14, idleFraction: 0.8 },
          memory: {
            totalBytes: 24 * 1024 ** 3,
            freeBytes: 16 * 1024 ** 3,
            availableBytes: 16 * 1024 ** 3,
            memoryPressure: "normal",
          },
        },
        processes,
      );
      expect(line.snapshot().runs).toMatchObject([{ id: hold.id, state: "running" }]);
      await loads.refresh(computer.id);
      await at(7_200_100);
      // The bound counts a run from its admission, so a run that only waited gets no note.
      expect(wakeLines()).toEqual([]);
      // The running wrapper earns its one question 15 minutes after that end, which the crewmate declines.
      clock.now = idleSince + 7_200_100 + JOB_ASK_MS;
      await loads.refresh(computer.id);
      await at(7_200_100 + JOB_ASK_MS);
      await endTurn(crewmate, taskId, "Not waiting on it.");

      clock.now = idleSince + 7_200_100 + 7_199_999;
      await loads.refresh(computer.id);
      await at(7_200_100 + 7_199_999);
      expect(wakeLines()).toEqual([]);
      clock.now++;
      await loads.refresh(computer.id);
      await at(7_200_100 + 7_200_000);
      // The long-run note stays the sign of a run holding the line past the bound.
      expect(wakeLines()).toEqual([
        `[fm-op] Task ${taskId} "Job": heavy run on Work computer is running after 2h in its line. It no longer counts as the task moving, so the idle ladder now watches the task. Nothing stopped the run.`,
      ]);
      const evidence = process.env.INFINITARY_LINE_WAIT_EVIDENCE;
      if (evidence) {
        writeFileSync(
          join(evidence, "line-job-bound.json"),
          JSON.stringify(
            {
              beforeBound: sortsBeforeBound,
              afterBound: sorts,
              wake: wakeLines(),
              lineAfterWake: line.snapshot(),
            },
            null,
            2,
          ),
        );
      }
    } finally {
      loads.dispose();
      line.dispose();
    }
  });
});
