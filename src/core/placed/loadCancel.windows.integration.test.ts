import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel } from "../axi/channel";
import { hostEnv } from "../hostEnv";
import { windowsBash } from "../pi/windowsBash";
import { forkChildProcess } from "../sql/forkChildProcess";
import { LoadLine } from "./loadLine";

const exec = promisify(execFile);

/**
 * How long a case waits for its run's program to start. A hosted Windows machine at times
 * stalls every program it starts for seconds on end, outside any test too, while the task
 * channel still answers in milliseconds. A run's start is about seven programs under Git
 * Bash; the first case took 17 s in a passing alpha's check, and its start took more than
 * 30 s in a failed one, where a case's start usually takes about a second.
 */
const START_MS = 90_000;
// Past the start, the case's cancel and its run's end, which the same stall slows.
vi.setConfig({ testTimeout: START_MS + 30_000 });

/**
 * INF-15530: on Windows, a crewmate cancelled its running heavy run by its id and the
 * cancel ended every program in the run's job with status 143, but a run whose program
 * was one of Git Bash's own, such as a bash script or its sleep, exited 0 with no ended
 * line, since Git Bash reads such a program ended from outside as exiting 0; a native
 * program's run exited 143 with the line. Both kinds now end 143 with the ended line, and
 * a run whose program ends on its own keeps its status (docs/heavy-runs.md, "Cancelling a run").
 * Fixture: the real load launcher and wrapper under Git Bash, the task channel and its
 * command process, the line with Windows' own process table and jobs, and the
 * cancel a crewmate runs. Failure: a cancelled run that exits other than 143, says its end
 * other than once, prints its end after its peak line or lets its script run on, or a
 * run that ends on its own said to be cancelled. Windows only: other systems end a run's
 * group with a real signal, which loadCancel.integration.test.ts covers.
 */
const windows = process.platform === "win32";
const AXI_BIN = resolve(__dirname, "../../../resources/axi-bin");
const LAUNCHER = join(AXI_BIN, "infinitary-load-axi").replace(/\\/g, "/");
const ENDED =
  "ended: signal TERM from outside the program ended this run after its program started\n";

// The ordinary-use Mac reading recorded by SCR-380, as loadLine.integration.test.ts drives admission with.
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0.77 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};

let entry: string;
const stops: (() => unknown)[] = [];
beforeAll(async () => {
  if (windows) entry = await bundleAxiProcess();
}, 120_000);
// A case's cleanup can cancel a run still there, which waits out the termination's grace
// and the kill before the run's wrapper ends; a stall slows that as it slows a start.
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
}, 60_000);

/**
 * A run of `file` (written with `text`) through the load command in Git Bash, as a
 * crewmate's shell starts it, and the task's shell for its other load commands.
 */
async function started(file: string, text: string, command: (file: string) => string[]) {
  const bash = windowsBash();
  if (!bash) throw new Error("this Windows has no Git Bash");
  const dir = scratchDir("infinitary-windows-cancel-");
  const line = new LoadLine({ stateFile: join(dir, "load.json") });
  // The line refuses a reading older than its limit, and opening the channel and starting
  // Git Bash on a busy computer can take longer than that.
  line.observe(reading, null);
  const fresh = setInterval(() => line.observe(reading, null), 1_000);
  stops.push(() => {
    clearInterval(fresh);
    line.dispose();
  });
  const channel = await AxiChannel.open({
    spawner: forkChildProcess(entry),
    binDir: AXI_BIN,
    version: "9.9.9-test",
    keysDir: join(dir, "keys"),
  });
  stops.push(() => channel.close());
  const shell = channel.grant("heavy", { load: line.forTask("heavy") });
  // A file, not -e: Git Bash reads a Windows command line its own way and drops an
  // inline program's quotes and braces.
  const program = join(dir, file).replace(/\\/g, "/");
  writeFileSync(program, text);
  const child: ChildProcess = spawn(
    bash,
    [LAUNCHER, "run", "--processors", "2", "--memory-mib", "1024", "--", ...command(program)],
    { cwd: dir, env: hostEnv(shell.env), stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
  );
  let output = "";
  let errors = "";
  child.stdout?.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr?.on("data", (chunk) => {
    errors += chunk.toString();
  });
  const ended = once(child, "exit").then(([code]) => code as number | null);
  // A case that fails before its cancel still ends what its run started, through the
  // line's own cancel, which ends every program in the run's job.
  stops.push(async () => {
    for (const run of line.snapshot().runs)
      if (run.id)
        await line
          .forTask("heavy")
          .cancel(run.id)
          .catch(() => undefined);
    child.stdin?.end();
    await ended;
  });
  await expect
    .poll(() => output, { timeout: START_MS })
    .toContain("ready")
    .catch((error: unknown) => {
      // Whether the run got as far as its place in the line.
      const held = line.snapshot().runs.map((run) => run.state);
      throw new Error(
        `the run never started; the line held ${JSON.stringify(held)}; it said: ${errors}`,
        { cause: error },
      );
    });
  return {
    line,
    ended,
    output: () => output,
    errors: () => errors,
    /** The load command in the task's shell, as a crewmate runs it. */
    load: async (args: string[]) =>
      (
        await exec(bash, [LAUNCHER, ...args], {
          cwd: dir,
          env: hostEnv(shell.env),
          windowsHide: true,
        })
      ).stdout,
  };
}

/** The wrapper's last line: the run's peak beside its declaration. */
const PEAK_LAST = /(^|\n)peak memory [^\n]*1024 MiB declared[^\n]*\n$/;

describe.skipIf(!windows)("a heavy run its task cancels on Windows", () => {
  const payloads = [
    {
      kind: "a native program",
      file: "payload.js",
      text: "console.log('ready');process.stdin.resume();",
      command: (file: string) => [process.execPath, file],
    },
    {
      kind: "a Git Bash script running two sleeps",
      file: "payload.sh",
      text: "/usr/bin/sleep 600 &\n/usr/bin/sleep 600 &\necho ready\nwait\necho after-wait\n",
      command: (file: string) => ["/usr/bin/bash", file],
    },
  ];

  it.each(payloads)(
    "ends 143 with one ended line before its peak when the cancel ends $kind",
    async ({ kind, file, text, command }) => {
      const run = await started(file, text, command);
      const [held] = run.line.snapshot().runs;
      expect(held).toMatchObject({ taskId: "heavy", state: "running" });
      if (!held?.id) throw new Error("the run holds a place");
      expect(await run.load(["cancel", held.id])).toContain(
        `cancelled: ${held.id}\nwas: running\nsignal: TERM`,
      );
      const code = await run.ended;
      // The exit can come before the wrapper's last output arrives.
      await expect.poll(run.errors).toMatch(PEAK_LAST);
      const errors = run.errors();
      console.info("Windows cancelled run", JSON.stringify({ kind, code, errors }));
      expect(code).toBe(143);
      expect(errors.split(ENDED)).toHaveLength(2);
      expect(errors).toMatch(new RegExp(`${ENDED}peak memory [^\\n]*\\n$`));
      expect(errors).not.toContain("cancelled:");
      // The cancel ended the program itself, not only the wrapper waiting for it.
      expect(run.output()).not.toContain("after-wait");
      expect(run.line.snapshot().runs).toEqual([]);
    },
  );

  it("keeps the status of a Git Bash script that ends on its own, with no ended line", async () => {
    const run = await started("payload.sh", "echo ready\nexit 3\n", (file) => [
      "/usr/bin/bash",
      file,
    ]);
    expect(await run.ended).toBe(3);
    await expect.poll(run.errors).toMatch(PEAK_LAST);
    expect(run.errors()).not.toContain("ended:");
    expect(run.errors()).not.toContain("cancelled:");
  });
});
