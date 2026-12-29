import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { bundleGraphicsProcess } from "../../../tests/helpers/graphicsBundle";
import { hostEnv } from "../hostEnv";
import { forkChildProcess } from "../sql/forkChildProcess";
import { GraphicsReader, type GraphicsReading } from "./graphicsReader";

const exec = promisify(execFile);

/** Each program's graphics time in milliseconds as `ioreg` prints the driver's entries; none where it lists no Apple chip. */
async function listed(): Promise<Map<number, number>> {
  const { stdout } = await exec(
    "/usr/sbin/ioreg",
    ["-r", "-c", "AGXDeviceUserClient", "-d", "1", "-w", "0"],
    { env: hostEnv(), encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const times = new Map<number, number>();
  for (const entry of stdout.split("+-o ").slice(1)) {
    const pid = Number(/"IOUserClientCreator" = "pid (\d+),/.exec(entry)?.[1]);
    let spent = 0;
    for (const [, time] of entry.matchAll(/"accumulatedGPUTime"=(\d+)/g)) spent += Number(time);
    times.set(pid, (times.get(pid) ?? 0) + spent / 1e6);
  }
  return times;
}

// INF-17878's approved plan: "Read the chip's busy share and each program's graphics time from
// the system's graphics driver entries, natively, starting no program. A Mac that does not answer
// shows no graphics figure, never 0", read since INF-19706 by one lasting process apart from the
// app. `ioreg`, the system's own printer of those entries, is the independent reader; a virtual
// Mac has no Apple chip of its own, so there both list none.
describe.skipIf(process.platform !== "darwin")("the graphics chip's driver entries", () => {
  it("reads each program's time as ioreg prints it, or nothing where ioreg lists no chip", async () => {
    const forks = forkChildProcess(await bundleGraphicsProcess());
    let ended = false;
    const reader = new GraphicsReader({
      spawn: () => {
        const child = forks.spawn();
        child.onExit(() => {
          ended = true;
        });
        return child;
      },
    });
    let before = new Map<number, number>();
    let reading: GraphicsReading = {};
    try {
      // The first questions may pass while the process starts; one with no chip to read is let go.
      await vi.waitFor(
        async () => {
          before = await listed();
          reading = await reader.read();
          if (!ended) expect(reading).not.toEqual({});
        },
        { timeout: 20_000 },
      );
    } finally {
      reader.dispose();
    }
    const { busy, times: read } = reading;
    const after = await listed();
    const { stdout: chip } = await exec(
      "/usr/sbin/ioreg",
      ["-r", "-c", "AGXAccelerator", "-d", "1"],
      {
        env: hostEnv(),
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    if (!chip.trim()) {
      expect({ read, busy }).toEqual({ read: undefined, busy: undefined });
      return;
    }
    expect(busy).toBeGreaterThanOrEqual(0);
    expect(busy).toBeLessThanOrEqual(1);
    // A program's time only grows while it keeps its connections, so the read falls between the two.
    const wrong = [...before].filter(([pid, then]) => {
      const now = read?.get(pid);
      const later = after.get(pid);
      return (
        later !== undefined && later >= then && !(now !== undefined && now >= then && now <= later)
      );
    });
    expect(wrong).toEqual([]);
    expect(read?.size).toBeGreaterThan(0);
  });
});
