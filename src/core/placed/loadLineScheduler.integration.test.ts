import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { readLoadJournal } from "../../../tests/helpers/loadJournal";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel, type TaskShell } from "../axi/channel";
import { hostEnv } from "../hostEnv";
import { forkChildProcess } from "../sql/forkChildProcess";
import { LoadLine } from "./loadLine";

// Native group cleanup and command polling use the existing two-second cadence.
vi.setConfig({ testTimeout: 35_000 });

// The ordinary-use Mac reading recorded by SCR-380 (loadLine.integration.test.ts), made fully
// busy and under critical pressure: with the scheduler on, a second run would wait behind it.
const busy: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
    memoryPressure: "critical",
  },
};
const bin = resolve(__dirname, "../../../resources/axi-bin");
let entry: string;
const channels: AxiChannel[] = [];
const lines: LoadLine[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(() => {
  for (const channel of channels.splice(0)) channel.close();
  for (const line of lines.splice(0)) line.dispose();
});

function run(
  shell: TaskShell,
  dir: string,
  argv: string[],
): {
  child: ChildProcessWithoutNullStreams;
  output: () => string;
  errors: () => string;
  ended: Promise<number | null>;
} {
  const child = spawn(
    join(bin, "infinitary-load-axi"),
    ["run", "--processors", "8", "--memory-mib", "16384", "--", ...argv],
    { cwd: dir, env: hostEnv({ ...shell.env }), stdio: ["pipe", "pipe", "pipe"] },
  );
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    errors += chunk.toString();
  });
  return {
    child,
    output: () => output,
    errors: () => errors,
    ended: once(child, "exit").then(([code]) => code as number | null),
  };
}

/**
 * INF-16387's approved plan: with a computer's System resource scheduler off, a declared run
 * starts at its first claim through the real native wrapper, keeping its id, cancel, peak line
 * and journal record. Fixture: real wrappers, task channel and supervisor on a recorded busy
 * Mac reading under critical pressure, which would hold the second run with the line on.
 */
describe("the native load command with the scheduler off", () => {
  it("starts a second run beside a busy one at once, ends it with its peak line, and cancels a third", async () => {
    const dir = scratchDir("infinitary-load-scheduler-off-");
    const line = new LoadLine({
      stateFile: join(dir, "load.json"),
      now: () => 0,
      scheduler: () => false,
    });
    lines.push(line);
    line.observe(busy, null);
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    channels.push(channel);
    const shell = channel.grant("off", { load: line.forTask("off") });
    const hold = "process.stdin.on('data',()=>{});console.log('holding');setInterval(()=>{},1000)";
    const first = run(shell, dir, [process.execPath, "-e", hold]);
    let second: ReturnType<typeof run> | undefined;
    let third: ReturnType<typeof run> | undefined;
    try {
      await expect.poll(first.output).toContain("holding");
      second = run(shell, dir, [process.execPath, "-e", "console.log('started beside it')"]);
      expect(await second.ended).toBe(0);
      expect(second.output()).toContain("started beside it");
      expect(second.errors()).not.toContain("state: waiting");
      expect(second.errors()).toContain("peak memory");

      third = run(shell, dir, [process.execPath, "-e", hold]);
      await expect.poll(third.output).toContain("holding");
      const running = line.snapshot().runs.filter((run) => run.state === "running");
      expect(running).toHaveLength(2);
      const thirdRun = running.at(-1);
      if (!thirdRun) throw new Error("The third run has no id");
      const cancelled = await line.forTask("off").cancel(thirdRun.id);
      expect(cancelled).toMatchObject({ id: thirdRun.id, state: "running" });
      expect(await third.ended).not.toBe(0);

      const admits = (await readLoadJournal(dir)).filter((entry) => entry.event === "admit");
      expect(admits.map((entry) => entry.basis)).toEqual([
        "scheduler-off",
        "scheduler-off",
        "scheduler-off",
      ]);
      console.info(
        "Scheduler off proof",
        JSON.stringify({ second: second.errors(), third: third.errors(), cancelled }),
      );
    } finally {
      first.child.kill("SIGTERM");
      third?.child.kill("SIGTERM");
      channel.close();
      await Promise.all([first.ended, second?.ended, third?.ended]);
    }
  });
});
