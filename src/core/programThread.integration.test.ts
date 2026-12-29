import { execFileSync, spawnSync } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import { closeSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { Worker } from "node:worker_threads";
import { afterAll, describe, expect, it, onTestFinished } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { hostEnv } from "./hostEnv";
import { execFailure } from "./placed/execFailure";
import { readLsof } from "./placed/openFiles";
import { programOutput, programsStarted, startProgram, startProgramInline } from "./programThread";
import { git } from "./workspace/git";
import { runGitProcess } from "./workspace/gitProcess";

/** The programs' thread now running, which an earlier test here may have started. */
let thread: Worker | undefined;
const noteThread = (message: unknown) => {
  thread = (message as { worker: Worker }).worker;
};
subscribe("worker_threads", noteThread);
afterAll(() => void unsubscribe("worker_threads", noteThread));

/**
 * INF-19722: on a busy Mac the main thread waited up to 568 ms at a time to
 * collect a git or lsof that was still ending, and the window was frozen for
 * all of it. Whichever thread starts a program collects it, so the main
 * thread starts neither.
 */
describe("a git or lsof the app runs", () => {
  /** How many programs this thread starts while `work` runs: Node says each on its own thread alone. */
  async function startedHere(work: () => Promise<unknown>): Promise<number> {
    let started = 0;
    const count = () => {
      started += 1;
    };
    subscribe("child_process", count);
    try {
      await work();
    } finally {
      unsubscribe("child_process", count);
    }
    return started;
  }

  it("is started, and so collected, by a thread other than the caller's", async () => {
    const repo = scratchDir("infinitary-program-thread-");
    expect(await startedHere(() => git(repo, ["init", "--quiet"]))).toBe(0);
    // Its time limit makes git lead a group of its own.
    expect(await startedHere(() => git(repo, ["status"], { timeoutMs: 60_000 }))).toBe(0);
    expect(await startedHere(() => readLsof(["-p", "1"], { timeoutMs: 60_000 }))).toBe(0);
  });

  it("is started by the caller's thread when its number is asked for, which comes before anything else", async () => {
    const heard: number[] = [];
    let answer: Promise<string> | undefined;
    const started = await startedHere(() => {
      answer = runGitProcess("git", ["--version"], {
        env: hostEnv(),
        maxBuffer: 1024,
        onStart: (pid) => heard.push(pid),
      });
      expect(heard).toEqual([expect.any(Number)]);
      return answer;
    });
    expect(started).toBe(1);
    expect(await answer).toMatch(/^git version /);
  });

  // `droppedWork.ts` tells a diff too long to read from a git that failed by this code.
  it("keeps the reason a run failed, across the threads", async () => {
    const run = (file: string, args: string[], maxBuffer: number) =>
      runGitProcess(file, args, { env: hostEnv(), maxBuffer });
    await expect(run("git", ["--version"], 4)).rejects.toMatchObject({
      message: "stdout maxBuffer length exceeded",
      code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
      cmd: "git --version",
      stdout: "git ",
    });
    await expect(run("infinitary-no-such-program", [], 4)).rejects.toMatchObject({
      message: "spawn infinitary-no-such-program ENOENT",
      code: "ENOENT",
    });
    await expect(run("git", ["no-such-command"], 1024)).rejects.toMatchObject({
      code: 1,
      killed: false,
      signal: null,
      stderr: expect.stringContaining("'no-such-command' is not a git command"),
    });
  });

  // INF-18708: a reading that gave nothing names its cause, which a test run prints.
  it("keeps why a reading gave no answer, across the threads", async () => {
    const why = (script: string, { file = "/bin/sh", maxBuffer = 1024, limit = 60_000 } = {}) =>
      programOutput({ file, args: ["-c", script], env: hostEnv(), maxBuffer }, limit).then(
        () => "answered",
        (caught: unknown) => execFailure(caught, limit, 40),
      );
    expect(
      await Promise.all([
        why("exit 3"),
        why("kill -KILL $$"),
        why("echo longer", { maxBuffer: 4 }),
        // Its input stays open, so only the limit ends it.
        why("read go", { limit: 1 }),
        why("", { file: "infinitary-no-such-program" }),
        why("exit 0"),
      ]),
    ).toEqual([
      "exited 3 after 40 ms",
      "ended by SIGKILL after 40 ms",
      "listed past its output limit after 40 ms",
      "timed out at its 1 ms limit",
      "could not start (ENOENT)",
      "answered",
    ]);
  });
});

/**
 * Outside issue #1770: where programs start slowly, the start of one holds the
 * thread that runs them all. A program that ended meanwhile did so in time,
 * however late that thread hears of it.
 */
describe("a program's own time limit", () => {
  const limitMs = 2_000;
  const hold = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const version = () => ({ file: "git", args: ["--version"], env: hostEnv(), maxBuffer: 1024 });

  it("keeps the answer of a program that ended while the thread it runs on was held", async () => {
    const run = startProgramInline({ ...version(), limitMs });
    hold(limitMs + 500);
    expect(await run.ended).toMatchObject({ code: 0, stopped: false });
  });

  it("stops a git that does not answer within it, and says so", async () => {
    await expect(
      runGitProcess("/bin/sh", ["-c", "sleep 600"], { ...version(), limitMs: 50 }),
    ).rejects.toMatchObject({
      name: "GitTookTooLong",
      message: "Git took too long to answer, so Infinitary stopped it.",
    });
  });
});

// A program that started holds none of the sockets this process has open (`connection/listenPastStarts.ts`).
describe("the programs handed to the programs' thread", () => {
  it("have all started once it says so, whether or not they ended", async () => {
    const marker = scratchDir("infinitary-programs-started-");
    const runs = Array.from({ length: 8 }, () =>
      startProgram({
        file: "/bin/sh",
        // Its input stays open, so only a stop ends it.
        args: ["-c", "read go", marker],
        env: hostEnv(),
        maxBuffer: 1024,
      }),
    );
    await programsStarted();
    const listed = spawnSync("pgrep", ["-f", marker], { encoding: "utf8" });
    for (const run of runs) run.stop();
    expect(listed.stdout.trim().split("\n")).toHaveLength(runs.length);
    expect((await Promise.all(runs.map((run) => run.ended))).map((end) => end.stopped)).toEqual(
      runs.map(() => true),
    );
  });

  it("are waited for no longer once the thread ended, and not at all without one", async () => {
    await programOutput({ file: "true", args: [], env: hostEnv(), maxBuffer: 1024 }, 60_000);
    const asked = programsStarted();
    expect(asked).toBeInstanceOf(Promise);
    const ended = once(thread as Worker, "exit");
    await thread?.terminate();
    await Promise.all([asked, ended]);
    expect(programsStarted()).toBeUndefined();
  });
});

type Step = "start" | "let go" | "stop";
/** `run` is the first or second program; the thread itself ends at `null`. */
type Event = { run: 0 | 1; step: Step } | null;

/** One program's life: it ends by itself, is stopped, or is stopped once it had ended. */
const LIVES: Step[][] = [
  ["start", "let go"],
  ["start", "stop"],
  ["start", "let go", "stop"],
];

function interleaved(one: Event[], other: Event[]): Event[][] {
  const [first] = one;
  const [second] = other;
  if (first === undefined) return [other];
  if (second === undefined) return [one];
  return [
    ...interleaved(one.slice(1), other).map((rest) => [first, ...rest]),
    ...interleaved(one, other.slice(1)).map((rest) => [second, ...rest]),
  ];
}

/** Every order of two programs' lives, the first starting first, with the thread ending at each point of each or never. */
function everyOrder(): Event[][] {
  const steps = (life: Step[], run: 0 | 1): Event[] => life.map((step) => ({ run, step }));
  const orders = LIVES.flatMap((one) =>
    LIVES.flatMap((other) => interleaved(steps(one, 0), steps(other, 1))),
  ).filter(([first]) => first?.run === 0);
  return orders.flatMap((order) => [
    order,
    ...Array.from({ length: order.length + 1 }, (_, at) => [
      ...order.slice(0, at),
      null,
      ...order.slice(at),
    ]),
  ]);
}

/**
 * The rule: every program handed to the thread is answered with its own end,
 * whatever order ends and stops arrive in, and one whose thread ends first
 * is answered that it was lost, while the next still runs. Each program is a
 * real one that ends only when let go, so the test places every event.
 */
describe("two programs on the programs' thread", () => {
  it("are each answered with their own end, in every order of their ends, their stops and the thread's own end", async () => {
    const orders = everyOrder();
    const dir = scratchDir("infinitary-program-orders-");
    const gates = orders.map((_, at) => [join(dir, `${at}-0`), join(dir, `${at}-1`)] as const);
    execFileSync("mkfifo", gates.flat());
    // A program outlives the thread that ran it, as a git does the app.
    onTestFinished(() => void spawnSync("pkill", ["-f", dir]));

    const wrong: unknown[] = [];
    for (const [at, order] of orders.entries()) {
      // Open for both, so letting go waits for no reader and one that opens later still reads it.
      const open = gates[at]?.map((gate) => openSync(gate, "r+")) ?? [];
      const letGo = (run: 0 | 1) => writeSync(open[run] as number, "go\n");
      const runs: ReturnType<typeof startProgram>[] = [];
      const answers: unknown[] = [];
      const expected: unknown[] = [];
      const running = new Set<0 | 1>();
      for (const event of order) {
        if (event === null) {
          if (thread) {
            const ended = once(thread, "exit");
            await thread.terminate();
            await ended;
          }
          thread = undefined;
          for (const run of running) expected[run] = "lost with the thread";
          running.clear();
          continue;
        }
        const { run, step } = event;
        const waits = running.has(run);
        if (step === "start") {
          running.add(run);
          const gate = gates[at]?.[run] as string;
          const program = startProgram({
            file: "/bin/sh",
            // `read` holds the shell itself, so a stop reaches it at once.
            args: ["-c", `read go < "$0"; echo ${run}; echo "${run} said" >&2; exit ${run}`, gate],
            env: hostEnv(),
            maxBuffer: 1024,
            ownGroup: run === 0,
          });
          runs[run] = program;
          void program.ended.then(({ error, ...end }) => {
            answers[run] = error ? "lost with the thread" : end;
          });
          continue;
        }
        if (step === "let go") {
          if (waits) {
            letGo(run);
            expected[run] = {
              stdout: `${run}\n`,
              stderr: `${run} said\n`,
              code: run,
              signal: null,
              stopped: false,
            };
          }
        } else {
          // Asked twice: the second finds it stopped already.
          runs[run]?.stop();
          runs[run]?.stop();
          if (waits)
            expected[run] = {
              stdout: "",
              stderr: "",
              code: null,
              signal: "SIGTERM",
              stopped: true,
            };
        }
        running.delete(run);
        await runs[run]?.ended;
      }
      await Promise.all(runs.map((run) => run.ended));
      if (JSON.stringify(answers) !== JSON.stringify(expected))
        wrong.push({ order, answers, expected });
      for (const fd of open) closeSync(fd);
    }
    expect({ orders: orders.length, wrong }).toEqual({ orders: 292, wrong: [] });
  }, 60_000);
});
