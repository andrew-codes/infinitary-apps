import { expect, it, vi } from "vitest";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { readFreezes } from "../../tests/helpers/freezeRecord";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { FREEZE_THRESHOLD_MS } from "./freeze/freezeRecorder";
import { armWatchdog } from "./freeze/watchdog";
import { startCore } from "./index";
import { appPathsFor } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

// This file is not about the utility-QoS clamp, so what the product spawns runs
// at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * INF-9428's captain pick: a stall's line says how many task writes were
 * committed in it. The recorder's own tests hand it a counter; this holds that
 * the booted core counts its real record's writes, and counts neither the
 * presentation pass's republished rows nor a change of what a row shows.
 */
it("notes on a stall's line the task writes committed in it, and no republished row", async () => {
  const dir = scratchDir("infinitary-core-freeze-writes-");
  process.env.PI_OFFLINE = "1";
  vi.stubEnv("INFINITARY_FREEZE_RECORDER", "1");
  // As the app's entry does: a watchdog not armed first can miss the call path
  // of a stall that comes while it still connects.
  armWatchdog();
  // The recorder reads the windows inside a heartbeat. A hold run as that beat
  // ends starts its own stall, with none of the start's late work before it.
  let afterBeat: (() => void) | undefined;
  const windowState = () => {
    if (afterBeat) queueMicrotask(afterBeat);
    afterBeat = undefined;
    return "none" as const;
  };
  const core = await startCore({ ...fakeHost(dir).host, windowState });
  try {
    core.services.ticker.stop();
    const { tasks } = core.services;
    const holdWhileSavingThreeTasks = () => {
      const ids = ["fz-chart", "fz-buoys", "fz-tides"];
      for (const id of ids)
        tasks.create({
          id,
          title: `Check ${id}`,
          prompt: "p",
          repoId: null,
          startPolicy: "on-request",
        });
      tasks.refreshPresentation(ids);
      tasks.invalidatePresentation();
      const until = performance.now() + FREEZE_THRESHOLD_MS * 8;
      while (performance.now() < until) JSON.stringify(tasks.get("fz-chart"));
    };
    afterBeat = holdWhileSavingThreeTasks;
    const record = () => readFreezes(appPathsFor(dir).freezeRecordPath);
    await vi.waitFor(
      () =>
        expect(record()).toContainEqual(
          expect.objectContaining({
            status: "completed",
            taskWrites: 3,
            frames: expect.arrayContaining([
              expect.objectContaining({ name: "holdWhileSavingThreeTasks" }),
            ]),
          }),
        ),
      { timeout: 15_000, interval: 50 },
    );
  } finally {
    await core.dispose();
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
  }
}, 60_000);
