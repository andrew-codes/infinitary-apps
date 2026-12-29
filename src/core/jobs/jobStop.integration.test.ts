import { execFile, spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ResourceObservation } from "@shared/resources";
import { encode } from "@toon-format/toon";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel, type TaskShell } from "../axi/channel";
import { withCrewShell } from "../claude/claudeCrewShell";
import { ComputerBrowsers } from "../helper/browsers";
import { hostEnv } from "../hostEnv";
import { createEventBashTool } from "../pi/bashTool";
import { windowsBash } from "../pi/windowsBash";
import { NOT_THE_TASKS } from "../placed/groupOwners";
import { LoadLine } from "../placed/loadLine";
import { readProcesses } from "../placed/processResources";
import { ShellGroups } from "../placed/shellGroups";
import { windowsJobs } from "../placed/windowsProcesses";
import { forkChildProcess } from "../sql/forkChildProcess";
import { type JobExit, JobManager, type JobStop, withJobStop } from "./jobManager";

const exec = promisify(execFile);

vi.setConfig({ testTimeout: 35_000 });

// The ordinary-use Mac reading recorded by SCR-380 (loadLine.integration.test.ts), with its
// processors fully busy: the lone run starts and every later one waits behind it.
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
  },
};
const stillClock = () => 0;
const bin = resolve(__dirname, "../../../resources/axi-bin");
const launcher = join(bin, "infinitary-load-axi");
let entry: string;
const channels: AxiChannel[] = [];
const lines: LoadLine[] = [];
const managers: JobManager[] = [];
const computers: ComputerBrowsers[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 180_000);
const marks: string[] = [];
afterEach(async () => {
  for (const jobs of managers.splice(0)) jobs.disposeAll();
  for (const computer of computers.splice(0)) computer.closeAll();
  for (const channel of channels.splice(0)) channel.close();
  for (const line of lines.splice(0)) line.dispose();
  // A Windows case that failed leaves its disposable sleepers to their numbers.
  for (const mark of marks.splice(0))
    for (const program of await marked(mark))
      await exec("taskkill.exe", ["/F", "/PID", String(program.pid)]).catch(() => undefined);
});

/** A job manager and the load line that knows a task's own runs by its shells, as each app wires them. */
function crewShell(dir: string): {
  line: LoadLine;
  jobs: JobManager;
  exits: JobExit[];
  shellGroups: ShellGroups;
} {
  const shellGroups = new ShellGroups();
  const line = new LoadLine({
    stateFile: join(dir, "load.json"),
    now: stillClock,
    wallClock: stillClock,
    owners: { shells: (group) => shellGroups.of(group) },
  });
  lines.push(line);
  line.observe(busy, null);
  const exits: JobExit[] = [];
  const jobs = new JobManager({ onExit: (exit) => exits.push(exit), belowUi: false, shellGroups });
  managers.push(jobs);
  return { line, jobs, exits, shellGroups };
}

/** One load command in the task's shell, as a crewmate runs it: on Windows, in Git Bash. */
async function command(
  shell: TaskShell,
  dir: string,
  args: string[],
): Promise<{ code: number; stdout: string }> {
  const bash = process.platform === "win32" ? windowsBash() : undefined;
  if (process.platform === "win32" && !bash) throw new Error("this Windows has no Git Bash");
  try {
    const { stdout } = await exec(
      bash ?? launcher,
      bash ? [launcher.replace(/\\/g, "/"), ...args] : args,
      { cwd: dir, env: hostEnv(shell.env), encoding: "utf8", windowsHide: true },
    );
    return { code: 0, stdout };
  } catch (error) {
    const failed = error as { code: number; stdout: string };
    return { code: failed.code, stdout: failed.stdout };
  }
}

/**
 * INF-11899 part H: a crewmate waited an hour on its own earlier test job,
 * which held its working copy: the job manager stopped jobs only for a whole
 * task or at quit, and the job's heavy run had taken its own place in the
 * line, in a process group of its own. A crewmate now stops one of its own
 * jobs with its load command's cancel, by the id its shell answered.
 * Fixture: the crewmate's bash tool and the home's load grant
 * (`withJobStop`), the real job manager running a background job in a task's
 * shell, whose command takes its own place through the real native load wrapper,
 * as a self-placing gate does; the real task channel and command processes.
 * Failure: a receipt without the command, another task's cancel reaching the job, the owner's cancel leaving
 * the heavy run's group running or its place held, or the end told other
 * than once, as the owner's stop.
 */
describe.skipIf(process.platform === "win32")("stopping a task's own background job", () => {
  it("stops the owner's job and the heavy run it placed, refuses another task, and tells the end once", async () => {
    const dir = scratchDir("infinitary-job-stop-");
    const { line, jobs, exits } = crewShell(dir);
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    channels.push(channel);
    const owner = channel.grant("owner", {
      load: withJobStop(line.forTask("owner"), jobs, "owner"),
    });
    const other = channel.grant("other", {
      load: withJobStop(line.forTask("other"), jobs, "other"),
    });

    // The crewmate's own bash tool, in a shell that has the load command.
    const bash = createEventBashTool(
      (input) =>
        jobs.run({
          ownerId: "owner",
          command: input.command,
          cwd: dir,
          background: true,
          shell: owner,
        }),
      true,
    );
    const receipt = await bash.execute(
      "c1",
      {
        command: `"${launcher}" run --processors 4 --memory-mib 4096 -- "${process.execPath}" -e "setInterval(() => {}, 1000)"`,
      },
      undefined,
      undefined,
      {} as Parameters<typeof bash.execute>[4],
    );
    const text = (receipt.content[0] as { text: string }).text;
    const jobId = /background job ([0-9a-f]{8});/.exec(text)?.[1];
    if (!jobId) throw new Error(`the command did not become a job: ${text}`);
    expect(text).toContain(`To stop it early, run \`infinitary-load-axi cancel ${jobId}\`.`);
    await expect
      .poll(() => line.snapshot().runs.map((run) => [run.taskId, run.state]), { timeout: 15_000 })
      .toEqual([["owner", "running"]]);

    const refused = await command(other, dir, ["cancel", jobId]);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toContain(
      `This task has no running background job ${jobId}; nothing was stopped.`,
    );
    expect(jobs.hasRunningJobs("owner")).toBe(true);
    expect(line.snapshot().runs.map((run) => run.taskId)).toEqual(["owner"]);

    const stopped = await command(owner, dir, ["cancel", jobId]);
    expect(stopped.code).toBe(0);
    // The command's table is TOON, which quotes an id of digits alone.
    expect(stopped.stdout).toContain(`${encode({ stopped: jobId, signal: "TERM", groups: 2 })}\n`);
    // #2088: it answers once what it stopped has ended, never a kill it did not see.
    expect(stopped.stdout).toMatch(/ None of the \d+ processes it found still runs\. /);
    expect(stopped.stdout).toContain("Its end reaches you once, as a job you stopped.");

    await expect.poll(() => jobs.hasRunningJobs("owner"), { timeout: 10_000 }).toBe(false);
    await expect.poll(() => line.forTask("owner").groups(), { timeout: 10_000 }).toEqual([]);
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({ jobId, ownerId: "owner", stopped: "owner" });

    const again = await command(owner, dir, ["cancel", jobId]);
    expect(again.code).not.toBe(0);
    expect(exits).toHaveLength(1);
  });

  // The ask on the line's false hold: refuse a group the asking task does not own, and keep valid
  // runs working. The shell here ends before its run asks, so only its kept group shows whose it is.
  it("takes the run a task's ended shell left behind, and no program the task did not start", async () => {
    const dir = scratchDir("infinitary-job-owner-");
    const { line, jobs } = crewShell(dir);
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    channels.push(channel);
    const owner = channel.grant("owner", { load: line.forTask("owner") });
    // Started by this test, in a process group of its own, as the person's own program would be.
    const foreign = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      detached: true,
      stdio: "ignore",
    });
    try {
      await once(foreign, "spawn");
      const refused = await command(owner, dir, [
        "claim",
        ...["--pid", String(foreign.pid), "--processors", "1", "--memory-mib", "10"],
      ]);
      expect(refused.code).not.toBe(0);
      expect(refused.stdout).toContain(NOT_THE_TASKS);
      expect(line.snapshot().runs).toEqual([]);

      const ran = await jobs.run({
        ownerId: "owner",
        command: `(while kill -0 $$ 2>/dev/null; do sleep 0.05; done; exec "${launcher}" run --processors 1 --memory-mib 64 -- "${process.execPath}" -e "setInterval(() => {}, 1000)") >/dev/null 2>&1 &`,
        cwd: dir,
        shell: owner,
      });
      expect(ran).toMatchObject({ kind: "done", exitCode: 0 });
      await expect
        .poll(() => line.snapshot().runs.map((run) => [run.taskId, run.state]), { timeout: 15_000 })
        .toEqual([["owner", "running"]]);
      const [run] = line.snapshot().runs;
      const stopped = await command(owner, dir, ["cancel", run?.id ?? ""]);
      expect(stopped.stdout).toContain("signal: TERM");
      expect(line.snapshot().runs).toEqual([]);
      expect(foreign.exitCode ?? foreign.signalCode).toBeNull();
    } finally {
      const ended = once(foreign, "exit");
      foreign.kill("SIGKILL");
      await ended;
    }
  });

  // A computer that runs work for its home grants the load command through
  // ComputerBrowsers, whose cancel must reach that computer's job manager
  // under the granted task alone.
  it("routes a work computer's cancel of a job id to its job manager, under the task it granted", async () => {
    const dir = scratchDir("infinitary-job-stop-computer-");
    const line = new LoadLine({
      stateFile: join(dir, "load.json"),
      now: stillClock,
      wallClock: stillClock,
    });
    lines.push(line);
    const asked: [string, string][] = [];
    const computer = await ComputerBrowsers.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
      load: line,
      stopJob: async (task, jobId): Promise<JobStop | undefined> => {
        asked.push([task, jobId]);
        return task === "owner"
          ? { jobId, already: false, groups: 1, signal: "TERM", found: 2, left: [] }
          : undefined;
      },
      evidenceDir: (task) => join(dir, task, "evidence"),
      tell: async () => undefined,
      ask: async () => undefined,
      log: () => undefined,
    });
    computers.push(computer);
    const owner = computer.grant("owner", { browser: false, load: true }).shell;
    const other = computer.grant("other", { browser: false, load: true }).shell;

    const refused = await command(other, dir, ["cancel", "30d411a0"]);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toContain(
      "This task has no running background job 30d411a0; nothing was stopped.",
    );
    const stopped = await command(owner, dir, ["cancel", "30d411a0"]);
    expect(stopped.code).toBe(0);
    expect(stopped.stdout).toContain(
      `${encode({ stopped: "30d411a0", signal: "TERM", groups: 1 })}\n`,
    );
    expect(asked).toEqual([
      ["other", "30d411a0"],
      ["owner", "30d411a0"],
    ]);
  });
});

/**
 * The programs Windows' own list shows with `mark` in their command line,
 * read from Windows itself, never through the app's code.
 */
async function marked(mark: string): Promise<{ pid: number; name: string }[]> {
  const { stdout } = await exec(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress",
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );
  const rows = JSON.parse(stdout) as {
    ProcessId: number;
    Name: string;
    CommandLine: string | null;
  }[];
  return rows
    .filter((row) => row.CommandLine?.includes(mark))
    .map((row) => ({ pid: row.ProcessId, name: row.Name }));
}

/**
 * #2088: on Windows, stopping a task's background job by its id ended only
 * its shell's own programs. Git Bash's exec ends the program that started
 * each script or program, so the nested heavy run's wrapper, its leader,
 * its program and what that started read as having no parent, and
 * `taskkill /T` never reached them: they ran on, the run kept its place in
 * the line, and the answer said what was left would be killed. The task's
 * end and the app's quit used the same `taskkill /T`.
 * Fixture: the real job manager running, in a task's Git Bash shell, a
 * command whose one step is a heavy run through the real native load
 * wrapper, whose program is a Git Bash script that starts two disposable
 * sleepers, as the reporter's nested run did; the real task channel and
 * load line. What still runs is read from Windows' own process list.
 * Failure: any program of the job still listed after the stop's answer, or
 * after the task's end or the quit; the answer naming no end it saw; the
 * end told other than once, as the owner's stop; or the run kept in the line.
 */
describe.runIf(process.platform === "win32")(
  "stopping a task's own background job on Windows",
  () => {
    async function nestedRunJob() {
      const dir = scratchDir("infinitary-job-stop-windows-");
      const { line, jobs, exits } = crewShell(dir);
      const channel = await AxiChannel.open({
        spawner: forkChildProcess(entry),
        binDir: bin,
        version: "9.9.9-test",
        keysDir: join(dir, "keys"),
      });
      channels.push(channel);
      const owner = channel.grant("owner", {
        load: withJobStop(line.forTask("owner"), jobs, "owner"),
      });
      const mark = `900.${randomInt(100_000, 999_999)}`;
      marks.push(mark);
      const run = `"${launcher.replace(/\\/g, "/")}" run --processors 1 --memory-mib 64 -- /usr/bin/bash -c '/usr/bin/sleep ${mark} & /usr/bin/sleep ${mark} & wait'`;
      const outcome = await jobs.run({
        ownerId: "owner",
        command: `echo job-started; ${run}; echo "job-after-run $?"`,
        cwd: dir,
        background: true,
        shell: owner,
      });
      if (outcome.kind !== "job")
        throw new Error(`the command did not become a job: ${outcome.output}`);
      await expect
        .poll(() => line.snapshot().runs.map((each) => each.state), { timeout: 60_000 })
        .toEqual(["running"]);
      await expect
        .poll(
          async () => (await marked(mark)).filter((program) => /^sleep/i.test(program.name)).length,
          {
            timeout: 60_000,
            interval: 1_000,
          },
        )
        .toBe(2);
      return { dir, line, jobs, exits, owner, mark, jobId: outcome.jobId };
    }

    it("ends every program of the job and its nested run, says none still runs, and tells the end once", async () => {
      const { dir, line, jobs, exits, owner, mark, jobId } = await nestedRunJob();

      const stopped = await command(owner, dir, ["cancel", jobId]);
      const left = await marked(mark);

      expect(stopped.code).toBe(0);
      expect(stopped.stdout).toContain(
        `${encode({ stopped: jobId, signal: "KILL", groups: 1 })}\n`,
      );
      expect(stopped.stdout).toMatch(/ None of the \d+ processes it found still runs\. /);
      expect(left).toEqual([]);
      await expect.poll(() => jobs.hasRunningJobs("owner"), { timeout: 10_000 }).toBe(false);
      await expect.poll(() => line.forTask("owner").groups(), { timeout: 10_000 }).toEqual([]);
      expect(exits).toHaveLength(1);
      expect(exits[0]).toMatchObject({ jobId, ownerId: "owner", stopped: "owner" });
    }, 180_000);

    it("ends every program of the job and its nested run when its task ends", async () => {
      const { line, jobs, exits, mark } = await nestedRunJob();

      jobs.killForOwner("owner");

      await expect.poll(() => marked(mark), { timeout: 15_000, interval: 1_000 }).toEqual([]);
      await expect.poll(() => line.forTask("owner").groups(), { timeout: 10_000 }).toEqual([]);
      expect(exits).toEqual([]);
    }, 180_000);

    it("ends every program of the job and its nested run when the app quits", async () => {
      const { line, jobs, mark } = await nestedRunJob();

      jobs.disposeAll();

      await expect.poll(() => marked(mark), { timeout: 15_000, interval: 1_000 }).toEqual([]);
      await expect.poll(() => line.forTask("owner").groups(), { timeout: 10_000 }).toEqual([]);
    }, 180_000);

    // The ask on the line's false hold, as above. Git Bash leaves no parents to go up through, so
    // a Claude crewmate's run is its task's here only by the job its shell claimed.
    it("takes a Claude crewmate's run as its task's, and makes no job for a program the task did not start", async () => {
      const dir = scratchDir("infinitary-job-owner-windows-");
      const { line, shellGroups } = crewShell(dir);
      const channel = await AxiChannel.open({
        spawner: forkChildProcess(entry),
        binDir: bin,
        version: "9.9.9-test",
        keysDir: join(dir, "keys"),
        shellGroups,
      });
      channels.push(channel);
      const owner = channel.grant("owner", { load: line.forTask("owner") });
      const env = withCrewShell(hostEnv(owner.env), { path: [bin] });
      const slashed = (path: string) => path.replace(/\\/g, "/");
      const program = join(dir, "payload.js");
      writeFileSync(program, "process.stdin.resume().on('end', () => process.exit(0));");
      const run = `"${slashed(launcher)}" run --processors 1 --memory-mib 64 -- "${slashed(process.execPath)}" "${slashed(program)}"`;
      const shell = spawn(
        windowsBash() ?? "bash",
        ["-c", `'${env.CLAUDE_CODE_SHELL_PREFIX ?? ""}' '${run}'`],
        { cwd: dir, env, stdio: ["pipe", "ignore", "pipe"], windowsHide: true },
      );
      let errors = "";
      shell.stderr.on("data", (chunk) => {
        errors += chunk.toString();
      });
      const ended = once(shell, "exit");
      const foreign = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        stdio: "ignore",
        windowsHide: true,
      });
      const foreignEnded = once(foreign, "exit");
      const running = [["owner", "running"]];
      const runs = () => line.snapshot().runs.map((each) => [each.taskId, each.state]);
      try {
        await expect
          .poll(runs, { timeout: 30_000 })
          .toEqual(running)
          .catch((error: unknown) => {
            throw new Error(`the line did not take the run; it said: ${errors}`, { cause: error });
          });
        const pid = foreign.pid ?? 0;
        await expect(
          line.forTask("owner").claim({ pid, demand: { cpu: 1, memoryBytes: 64 * 1024 ** 2 } }),
        ).rejects.toThrow(NOT_THE_TASKS);
        expect(runs()).toEqual(running);
        expect(windowsJobs.exists(pid)).toBe(false);
        expect(foreign.exitCode ?? foreign.signalCode).toBeNull();

        shell.stdin.end();
        expect((await ended)[0], errors).toBe(0);
        await expect
          .poll(
            async () => {
              line.observe(busy, await readProcesses());
              return runs();
            },
            { timeout: 30_000 },
          )
          .toEqual([]);
      } finally {
        shell.stdin.end();
        foreign.kill();
        await Promise.all([ended, foreignEnded]);
      }
    }, 180_000);
  },
);
