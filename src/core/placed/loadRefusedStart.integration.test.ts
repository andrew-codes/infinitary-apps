import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildLoadSupervisor } from "../../../scripts/build-load-supervisor";
import { answering, startAnswering } from "../../../tests/helpers/loadWrapperAnswers";

// INF-19753: on Dec 26, 2026 a full process table refused every new process on a Mac mini twice,
// about 20 seconds each time (INF-19757), and runs of five tasks that only waited in line ended
// with "fork: Resource temporarily unavailable" and exit 128, their programs never started.
// Intent, its goal: such a run keeps waiting and keeps its place, says so plainly, asks again,
// starts its program when its turn comes and never twice, and ends only on a cancel, a signal or
// its turn.
vi.setConfig({ testTimeout: 150_000 });
beforeAll(() => buildLoadSupervisor(), 60_000);

const mac = process.platform === "darwin";
/**
 * A Mac's bash 3.2 ends at once when a process is refused, and then waits the two-second cadence.
 * Bash 4 and later first try again for 15 seconds, so Linux runs fewer orders, all side by side.
 */
const MOST = mac ? 2 : 1;
const AT_ONCE = mac ? 16 : 40;
/** Refusals in a row that outlast each of that evening's two spells, of about 20 seconds. */
const SPELL = "F".repeat(mac ? 12 : 2);
const REFUSED = "state: waiting; this computer cannot start another process right now";

describe("a waiting run whose computer refuses to start a process", () => {
  /**
   * Formal verification, bounded: whatever waits, lost connections, timeouts and refused process
   * starts (for the claim, the pause between claims or the launcher's own request) come before,
   * the run asks under one process number, starts its program once and only on an answer that
   * says so, and ends for nothing else but a refused key.
   * Failure: a refused start ends the run, takes its process number and with it its place, takes
   * an answer it never got for a start, starts the program twice, or is not said once a spell.
   */
  it("asks again as the same process, and starts once and only when told", async () => {
    const ask = answering();
    const orders = [""];
    for (const order of orders)
      if (order.length < MOST) orders.push(...["W", "L", "T", "F", "P", "U"].map((l) => order + l));
    const cases = ["W", "F"].flatMap((first) =>
      orders.flatMap((order) => [`${first}${order}R`, `${first}${order}K`]),
    );
    expect(cases).toHaveLength(2 * 2 * (mac ? 1 + 6 + 36 : 1 + 6));
    // The last two are refused at their turn, before the program: the run asks for its start again.
    cases.push(`W${SPELL}R`, "RFR", "WRFFR");
    const wrong: unknown[] = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let mine = next++; mine < cases.length; mine = next++) {
          const answers = cases[mine] ?? "";
          const { code, ran, unasked, errors, asked } = await ask(answers);
          const starts = answers.endsWith("R");
          const right =
            code === (starts ? 0 : 1) &&
            ran === (starts ? "ran\n" : "") &&
            unasked === "" &&
            asked.length === answers.replace(/[FP]/g, "").length &&
            new Set(asked).size === 1 &&
            errors.split(REFUSED).length - 1 === (answers.match(/[FPU]+/g) ?? []).length &&
            !/fork/i.test(errors);
          if (!right) wrong.push({ answers, code, ran, unasked, errors, asked });
        }
      }),
    );
    expect(wrong).toEqual([]);
  });

  /**
   * Failure: a run that is refused a process survives its cancel, or a stop of its caller, at some
   * moment of its pause, its fresh start or its next try, and later starts its program.
   */
  it("ends on a signal at any moment of a refusal, its program never started", async () => {
    const start = startAnswering();
    const runs = await Promise.all(
      Array.from({ length: 24 }, async (_, at) => {
        const { run, asked } = start(`W${"F".repeat(60)}R`);
        await expect.poll(run.errors, { timeout: 60_000 }).toContain(REFUSED);
        const leader = Number(/--pid (\d+)/.exec(asked()[0] ?? "")?.[1]);
        // One whole cadence, in steps of a tenth of a second.
        await new Promise((settle) => setTimeout(settle, at * 100));
        // A cancel signals the run's group, and a stopped shell command its caller.
        process.kill(at % 2 ? -leader : run.pid, "SIGTERM");
        const code = await run.ended;
        return { code, ran: run.output(), errors: run.errors(), left: groupLives(leader) };
      }),
    );
    for (const run of runs) {
      expect(run).toMatchObject({ code: 143, ran: "", left: false });
      expect(run.errors).toContain(
        "ended: signal TERM from outside the program ended this run while it waited in line; its program never started",
      );
    }
  });

  /**
   * Bash that catches a signal acts on it only once the process it waits for ends, and a claim is
   * held for up to half a minute.
   * Failure: a signal to the waiting shell alone waits for its claim's answer.
   */
  it.each(["SIGTERM", "SIGHUP"] as const)(
    "still ends at once on %s while its claim is held",
    async (signal) => {
      const { run, asked } = startAnswering()("WH");
      await expect.poll(asked, { timeout: 20_000 }).toHaveLength(2);
      const leader = Number(/--pid (\d+)/.exec(asked()[0] ?? "")?.[1]);
      process.kill(leader, signal);
      try {
        const late = new Promise((settle) => setTimeout(() => settle("late"), 10_000));
        expect(await Promise.race([run.ended, late])).toBe(signal === "SIGTERM" ? 143 : 129);
      } finally {
        if (groupLives(leader)) process.kill(-leader, "SIGKILL");
      }
    },
  );
});

describe("a run whose program is refused its process", () => {
  /** A run told to start whose supervisor is refused, once it has said so. */
  const refusedItsProgram = async () => {
    const { run, asked } = startAnswering()("WRS");
    await expect.poll(run.errors, { timeout: 60_000 }).toContain("so the program has not started");
    return { run, leader: Number(/--pid (\d+)/.exec(asked()[0] ?? "")?.[1]) };
  };

  /**
   * Linux alone lets another program raise a running program's process limit, which is how the
   * refusal ends here. The supervisor is the same C on both.
   * Failure: the refused start ends the run, or the program starts more than once.
   */
  it.runIf(process.platform === "linux")(
    "starts it once when the computer can, saying once that it waits",
    async () => {
      const { run, leader } = await refusedItsProgram();
      // Long enough that another try is refused too, and says nothing new.
      await new Promise((settle) => setTimeout(settle, 2_500));
      expect(run.output()).toBe("");
      await promisify(execFile)("prlimit", ["--pid", String(leader), "--nproc=4096:"]);
      expect(await run.ended).toBe(0);
      expect(run.output()).toBe("ran\n");
      expect(run.errors().match(/has not started/g)).toHaveLength(1);
    },
  );

  /** Failure: a cancel cannot end a run that waits for its program's process. */
  it("ends on a signal before it starts", async () => {
    const { run, leader } = await refusedItsProgram();
    process.kill(-leader, "SIGTERM");
    expect(await run.ended).toBe(143);
    expect(run.output()).toBe("");
  });
});

function groupLives(leader: number): boolean {
  try {
    process.kill(-leader, 0);
    return true;
  } catch {
    return false;
  }
}
