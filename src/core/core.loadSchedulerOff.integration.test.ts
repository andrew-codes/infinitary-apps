import { expect, it, vi } from "vitest";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { startCore } from "./index";
import * as processResources from "./placed/processResources";
import { ResourceSampler } from "./placed/resourceSampler";
import { seedTask } from "./tasks/seedTask";

// INF-16387's approved plan: "Turning it off while runs wait asks in place, naming how many; on
// Turn off each waiting run starts at its next claim and running runs keep going." This reaches
// the first mate's computer's own answer to the switch, which the window's question reads.
it("refuses turning the home's scheduler off while a run waits, naming how many, and starts it at its next claim once told to", async () => {
  const dir = scratchDir("home-scheduler-off-");
  // The crewmate's shell, the load wrapper it runs and the run's own group.
  const rows =
    processResources.processesFromPs(`  117 1 117 0:00.02 1984 Tue Oct 27 11:03:35 2026
  118 117 117 0:00.03 3100 Tue Oct 27 11:03:35 2026
  119 118 119 0:01.46 6320 Tue Oct 27 11:03:36 2026`) ?? [];
  const processSpy = vi.spyOn(processResources, "readProcesses").mockResolvedValue(rows);
  const kill = process.kill.bind(process);
  const groupSpy = vi
    .spyOn(process, "kill")
    .mockImplementation((pid, signal) => (pid === -119 && signal === 0 ? true : kill(pid, signal)));
  // No idle processor and critical pressure, so a run waits while the scheduler is on.
  const sampleSpy = vi.spyOn(ResourceSampler.prototype, "read").mockResolvedValue({
    status: "sampled",
    epoch: "5e2b8c71-0d4f-4a93-b6e1-7c9f3a2d1e48",
    sequence: 1,
    sampleMs: 2000,
    cpu: { logicalCpus: 10, idleFraction: 0 },
    memory: {
      totalBytes: 24 * 1024 ** 3,
      freeBytes: 1024 ** 3,
      availableBytes: 1024 ** 3,
      memoryPressure: "critical",
    },
  });
  const core = await startCore(fakeHost(dir).host);
  try {
    core.services.ticker.stop();
    const turn = (on: boolean, startWaiting: boolean) =>
      core.dispatch("inf:devices:set-scheduler", [null, on, startWaiting]);
    expect(await turn(true, false)).toEqual({ ok: true });
    const task = seedTask(core.services.tasks, {
      id: "6a1f3c2e",
      title: "Run the desktop checks",
      status: "idle",
      startPolicy: "on-request",
      branch: "inf/desktop-checks",
    });
    core.services.shellGroups.add(117, task.id);
    await core.services.computerResourceFeed.readCurrent();
    const load = core.services.loadLine.forTask(task.id);
    const input = { pid: 119, demand: { cpu: 4, memoryBytes: 8 * 1024 ** 3 } };
    expect((await load.claim(input)).state).toBe("waiting");

    expect(await turn(false, false)).toEqual({ ok: false, refused: "waiting", waiting: 1 });
    expect(core.services.loadScheduler.isOn(null)).toBe(true);
    expect(await turn(false, true)).toEqual({ ok: true });
    expect(core.services.loadScheduler.isOn(null)).toBe(false);
    expect((await load.claim(input)).state).toBe("running");
  } finally {
    await core.dispose();
    sampleSpy.mockRestore();
    groupSpy.mockRestore();
    processSpy.mockRestore();
  }
});
