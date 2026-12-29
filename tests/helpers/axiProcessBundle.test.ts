import { sep } from "node:path";
import { describe, expect, it } from "vitest";
import { AXI_PROCESS_RUN_DIR } from "./axiProcessRunBundle";

// Kilobytes: the most this worker has held since it started, read on both
// sides of the import, which waits for the run's build.
const peakBefore = process.resourceUsage().maxRSS;
const { bundleAxiProcess } = await import("./axiProcessBundle");
const peakGrewMib = (process.resourceUsage().maxRSS - peakBefore) / 1024;

/** The build's own peak, measured as a plain Node process's maximum resident memory (1,050 MB). */
const BUILD_PEAK_MIB = 1_000;

describe("the command process a Vitest run builds", () => {
  // Intent: INF-17143's finding, fixed under the captain's standing direction
  // to fix defects on main: the run's first test to ask for the command
  // process waited out its whole build, and on a busy Linux runner that took
  // src/core/placed/placedCallbacks.test.ts past its 10 s limit.
  // It is this worker's first ask, and an ask that still had to reach Vitest's
  // own process could not answer before the event loop's next turn.
  it("is in the worker before the file's first test, so no test's limit holds the build", async () => {
    const asked = bundleAxiProcess();
    const nextTurn = new Promise<string>((done) => setImmediate(done, "still waiting"));

    expect(await Promise.race([asked, nextTurn])).toMatch(/axiProcess\.mjs$/);
  });

  // Intent: INF-16717's finding, fixed under the captain's standing direction
  // to fix defects on main: src/core/placed/placedCallbacks.test.ts built the
  // command process six times in its own worker, whose heap reached the 2 GB
  // V8 gives Node on GitHub's macos-15 runner, and the worker died.
  it("is built once for the whole run, outside this file's worker", async () => {
    const first = await bundleAxiProcess();
    const again = await bundleAxiProcess();

    expect(peakGrewMib).toBeLessThan(BUILD_PEAK_MIB / 4);
    expect(again).toBe(first);
    // The run's own folder, the one place every file of the run can find it.
    expect(first.startsWith(`${process.env[AXI_PROCESS_RUN_DIR]}${sep}`)).toBe(true);
  });
});
