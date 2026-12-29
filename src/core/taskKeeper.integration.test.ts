import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildTaskKeeper } from "../../scripts/build-load-supervisor";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type JobExit, JobManager } from "./jobs/jobManager";
import { asTaskProgram, keepTaskProgramsThrough, resetTaskKeeper } from "./taskPrograms";

/**
 * INF-18314 (#2397): a crewmate ended a leftover test's parent. That parent was the person's
 * service manager, so Infinitary and every other crewmate's work stopped with it. Between the
 * app and each crew program now stands a keeper (scripts/task-keeper.c), and these run the real
 * one under the real `asTaskProgram`, with real shells and real signals.
 */

type Row = { parent: number; group: number; name: string; state: string };

function row(pid: number): Row | undefined {
  try {
    const text = readFileSync(`/proc/${pid}/stat`, "utf8");
    const end = text.lastIndexOf(")");
    const [state = "", parent = "0", group = "0"] = text.slice(end + 2).split(" ");
    const name = text.slice(text.indexOf("(") + 1, end);
    return { name, state, parent: Number(parent), group: Number(group) };
  } catch {
    return undefined;
  }
}
const lives = (pid: number) => !["Z", "X", undefined].includes(row(pid)?.state);
const parentOf = (pid: number) => row(pid)?.parent ?? 0;

/** The only parent a test here signals: with no keeper it would be the machine's own. */
function keeperOf(pid: number): number {
  const keeper = parentOf(pid);
  expect(row(keeper)?.name).toBe("infinitary-keep");
  return keeper;
}

const started: ChildProcess[] = [];
const leftovers: number[] = [];

/** A shell that runs each line it is given, started as the app starts a crewmate's program. */
function crewShell(detached = true) {
  const command = asTaskProgram("/bin/bash", ["-c", 'while read -r line; do eval "$line"; done']);
  const child = spawn(command.file, command.args, { detached, stdio: ["pipe", "pipe", "ignore"] });
  started.push(child);
  const exited = once(child, "exit") as Promise<[number | null, NodeJS.Signals | null]>;
  const answer = async (line: string): Promise<string> => {
    const told = once(child.stdout as NodeJS.ReadableStream, "data");
    child.stdin?.write(`${line}\n`);
    return String((await told)[0]).trim();
  };
  return {
    child,
    exited,
    say: (line: string) => child.stdin?.write(`${line}\n`),
    answer,
    /** A program whose own starter is gone, as a test runner that was stopped leaves its test. */
    leave: async () => {
      const pid = Number(await answer("p=$(sleep 300 >/dev/null 2>&1 & echo $!); echo $p"));
      leftovers.push(pid);
      return pid;
    },
  };
}

describe.runIf(process.platform === "linux")("a crew program's keeper", () => {
  vi.setConfig({ testTimeout: 30_000 });
  beforeAll(async () => {
    buildTaskKeeper();
    await keepTaskProgramsThrough({
      packaged: false,
      resourcesDir: "",
      appDir: resolve(__dirname, "../.."),
    });
  });
  afterEach(() => {
    for (const child of started.splice(0)) child.kill("SIGKILL");
    for (const pid of leftovers.splice(0))
      if (row(pid)?.name === "sleep") process.kill(pid, "SIGKILL");
  });
  afterAll(resetTaskKeeper);

  /**
   * The rule: whatever order a crewmate's program leaves leftovers, ends their parent (asked or
   * by force, alone or with its whole process group) and ends itself in, no leftover's parent is
   * ever a process that stands above the keepers. Every order of up to five of those steps runs, less the ones where a step finds
   * nothing to act on. A leftover left before a step that ended its parent has ended with it.
   */
  it("holds every leftover, or has ended it, after each order of up to five steps", async () => {
    type Step = "leave" | "ask" | "force" | "force group" | "end";
    const orders: Step[][] = [];
    const grow = (order: Step[], held: boolean, running: boolean, forced: boolean) => {
      if (order.length === 5 || (!running && !held)) {
        orders.push(order);
        return;
      }
      if (running) grow([...order, "leave"], true, true, forced);
      if (held) grow([...order, "ask"], false, running, forced);
      if (held) grow([...order, "force"], false, running, true);
      if (held) grow([...order, "force group"], false, running, true);
      if (running) grow([...order, "end"], held && !forced, false, forced);
    };
    grow([], false, true, false);
    // By hand: 20 with no force, 22 with one and 4 with two, each force done in two ways.
    expect(orders).toHaveLength(20 + 22 * 2 + 4 * 4);

    const run = async (order: Step[]) => {
      const shell = crewShell();
      let held: number[] = [];
      let forced = false;
      const at = (step: number) => `${order.slice(0, step + 1).join(", ")}`;
      for (const [index, step] of order.entries()) {
        if (step === "leave") held.push(await shell.leave());
        if (step === "ask" || step === "force" || step === "force group") {
          const keeper = keeperOf(held[0] as number);
          const group = row(keeper)?.group as number;
          // Never the test's own group: the one signalled is led by a keeper.
          expect(row(group)?.name).toBe("infinitary-keep");
          process.kill(step === "force group" ? -group : keeper, step === "ask" ? "SIGTERM" : 9);
          forced ||= step !== "ask";
        }
        if (step === "end") {
          shell.say("exit 7");
          expect(await shell.exited, at(index)).toEqual([7, null]);
        }
        if ((step !== "leave" && step !== "end") || (step === "end" && forced)) {
          await expect
            .poll(() => held.filter(row), { message: at(index), interval: 5, timeout: 4_000 })
            .toEqual([]);
          held = [];
        }
        for (const pid of held) {
          expect(lives(pid), at(index)).toBe(true);
          expect(row(parentOf(pid))?.name, at(index)).toBe("infinitary-keep");
        }
      }
      shell.child.kill("SIGKILL");
    };
    for (let next = 0; next < orders.length; next += 8)
      await Promise.all(orders.slice(next, next + 8).map(run));
  });

  it("ends a leftover that ignores being asked, and what it started, after five seconds, and none left since", async () => {
    const shell = crewShell();
    const pid = Number(
      await shell.answer(
        `p=$(bash -c 'trap "" TERM; sleep 300 >/dev/null & echo $!; exec >/dev/null; while :; do wait; done' 2>/dev/null &); echo $p`,
      ),
    );
    leftovers.push(pid);
    const stubborn = parentOf(pid);
    process.kill(keeperOf(stubborn), "SIGTERM");
    await new Promise((done) => setTimeout(done, 1_000));
    expect(lives(stubborn)).toBe(true);
    const since = await shell.leave();
    await expect.poll(() => lives(stubborn), { timeout: 8_000 }).toBe(false);
    expect(lives(pid)).toBe(false);
    await new Promise((done) => setTimeout(done, 200));
    expect(lives(since)).toBe(true);
    shell.say("exit 0");
    expect(await shell.exited).toEqual([0, null]);
  });

  it("lets one a stop never reached run on, though it is left while another is being ended", async () => {
    const shell = crewShell();
    const stubborn = Number(
      await shell.answer(
        `p=$(bash -c 'trap "" TERM; echo $$; exec >/dev/null; while :; do sleep 1; done' 2>/dev/null &); echo $p`,
      ),
    );
    leftovers.push(stubborn);
    // As a Claude crewmate's next command: under the program at the stop, left two seconds after it.
    const later = Number(
      await shell.answer(
        "bash -c 'sleep 300 >/dev/null 2>&1 & echo $!; exec >/dev/null; sleep 2; :' &",
      ),
    );
    leftovers.push(later);
    // The system counts a start in hundredths of a second: well apart, so it reads as the older.
    await new Promise((done) => setTimeout(done, 300));
    process.kill(keeperOf(stubborn), "SIGTERM");
    expect(row(parentOf(later))?.name).toBe("bash");
    await expect.poll(() => row(parentOf(later))?.name, { timeout: 4_000 }).toBe("infinitary-keep");
    expect(lives(stubborn)).toBe(true);
    await expect.poll(() => lives(stubborn), { timeout: 8_000 }).toBe(false);
    await new Promise((done) => setTimeout(done, 200));
    expect(lives(later)).toBe(true);
    shell.say("exit 0");
    expect(await shell.exited).toEqual([0, null]);
  });

  it("answers as the program ends, with its exit or signal, and waits for no leftover", async () => {
    const plain = crewShell();
    await plain.leave();
    plain.say("exit 3");
    expect(await plain.exited).toEqual([3, null]);
    const signalled = crewShell();
    await signalled.leave();
    signalled.say("kill -SEGV $$");
    expect(await signalled.exited).toEqual([null, "SIGSEGV"]);
  });

  it("passes a signal on once, whether the app signals the group or the one process", async () => {
    for (const detached of [true, false]) {
      const shell = crewShell(detached);
      expect(await shell.answer("n=0; trap 'n=$((n+1))' TERM; echo set")).toBe("set");
      const pid = shell.child.pid as number;
      if (detached) {
        // Two signals at once can merge, which would hide one front added to the group's own.
        process.kill(pid, "SIGTERM");
        await new Promise((done) => setTimeout(done, 200));
        expect(await shell.answer("echo $n")).toBe("0");
      }
      process.kill(detached ? -pid : pid, "SIGTERM");
      await new Promise((done) => setTimeout(done, 200));
      expect(await shell.answer("echo $n")).toBe("1");
      const inside = Number(await shell.answer("echo $$"));
      shell.child.kill("SIGKILL");
      expect(await shell.exited).toEqual([null, "SIGKILL"]);
      await expect.poll(() => lives(inside), { timeout: 3_000 }).toBe(false);
    }
  });

  it("holds no folder and shows no command line of the program it stands for", async () => {
    const shell = crewShell();
    const pid = await shell.leave();
    const keeper = keeperOf(pid);
    for (const each of [keeper, parentOf(keeper), shell.child.pid as number])
      expect(readFileSync(`/proc/${each}/cmdline`, "utf8").replace(/\0+$/, "")).toBe(
        "infinitary-keeper",
      );
    expect(await shell.answer(`readlink /proc/${keeper}/cwd`)).toBe("/");
  });

  it("stops a job with a leftover in a group of its own, counting no keeper among its groups", async () => {
    const exits: JobExit[] = [];
    const jobs = new JobManager({ onExit: (exit) => exits.push(exit), belowUi: false });
    try {
      const cwd = scratchDir("infinitary-keeper-job-");
      const job = await jobs.run({
        ownerId: "795ec4ec",
        command: "(setsid sleep 300 >/dev/null 2>&1 & echo $!); sleep 300",
        cwd,
        capMs: 500,
      });
      if (job.kind !== "job") throw new Error("the command ended early");
      const pid = Number(job.tail);
      leftovers.push(pid);
      const keeper = keeperOf(pid);
      const stop = await jobs.stopOwned("795ec4ec", job.jobId);
      // The shell's group and the leftover's own.
      expect(stop).toMatchObject({ groups: 2, signal: "TERM", left: [] });
      await expect.poll(() => exits.length).toBe(1);
      expect(exits[0]).toMatchObject({ stopped: "owner" });
      expect(lives(pid)).toBe(false);
      await expect.poll(() => row(keeper)).toBeUndefined();
    } finally {
      jobs.disposeAll();
    }
  });

  it("is off, with the reason logged, where the system refuses a call it needs", async () => {
    // A system with no open file to spare, as the kernel itself refuses it.
    const appDir = scratchDir("infinitary-keeper-refused-");
    const wrapper = join(appDir, "vendor/load-bin/infinitary-keeper");
    const real = resolve(__dirname, "../../vendor/load-bin/infinitary-keeper");
    mkdirSync(join(wrapper, ".."), { recursive: true });
    writeFileSync(wrapper, `#!/bin/sh\nulimit -n 4\nexec "${real}" "$@"\n`);
    chmodSync(wrapper, 0o755);
    const logged = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await keepTaskProgramsThrough({ packaged: false, resourcesDir: "", appDir });
      expect(asTaskProgram("/bin/true", []).kept).toBeUndefined();
      expect(logged.mock.calls.flat().join()).toMatch(/^\[task-keeper\] off: .*open files/s);
    } finally {
      logged.mockRestore();
    }
  });
});
