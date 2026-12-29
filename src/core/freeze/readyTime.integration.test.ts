import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runAlone } from "../../../tests/helpers/runAlone";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { type FreezeLine, FreezeRecorder } from "./freezeRecorder";
import { armWatchdog } from "./watchdog";

// INF-17894: "Make each main-thread freeze record say how long that thread was
// ready to run but not running." These run the real threads against the real
// system; readyTime.test.ts holds the arithmetic and the unavailable answers.

const HOLD_MS = 800;

// Each case runs the recorder a second, then stalls it (docs/test-cohorts/ready-time.md).
vi.setConfig({ testTimeout: 15_000 });

const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const each of undo.splice(0).reverse()) await each();
});

/** The first stall of a recorder that has had time to start its threads, and what it says of the ready time. */
async function stallOf(hold: () => void) {
  armWatchdog();
  const path = join(scratchDir("infinitary-freeze-ready-"), "freezes.jsonl");
  let held = false;
  let tell: (line: FreezeLine) => void = () => {};
  const recorded = new Promise<FreezeLine>((resolve) => {
    tell = resolve;
  });
  const recorder = new FreezeRecorder({
    recordPath: path,
    childEnv: hostEnv(),
    onFreeze: (line) => {
      // A busy runner can stall the main thread before the hold does.
      if (held && "wallMs" in line && line.wallMs >= HOLD_MS) tell(line);
    },
  });
  undo.push(() => recorder.stop());
  recorder.start();
  await new Promise((done) => setTimeout(done, 1_000));
  held = true;
  hold();
  const line = await recorded;
  if (!line.ready || !("ms" in line.ready)) {
    throw new Error(`no ready time: ${JSON.stringify(line.ready)}`);
  }
  return { line, ready: line.ready };
}

function spin(): void {
  const until = performance.now() + HOLD_MS;
  while (performance.now() < until);
}

describe.runIf(process.platform !== "win32")("a real stall's ready time", () => {
  it("is next to none while the main thread waits for something else", async () => {
    const { ready } = await stallOf(() =>
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, HOLD_MS),
    );
    expect(ready.ms).toBeLessThan(ready.overMs / 4);
  });

  it("and its processor time fill a stall that never waits", async () => {
    const { line, ready } = await stallOf(spin);
    expect(ready.ms + line.cpuMs).toBeGreaterThan(ready.overMs * 0.75);
  });
});

/** The main thread's time ready with no processor so far, as Linux itself counts it. */
const kernelReadyMs = () =>
  Number(readFileSync(`/proc/self/task/${process.pid}/schedstat`, "utf8").split(" ")[1]) / 1e6;

describe.runIf(process.platform === "linux")("a main thread kept from its processor", () => {
  it("was ready for as long as Linux's own count says", async () => {
    const taskset = (...args: string[]) =>
      execFileSync("taskset", args, { env: hostEnv(), encoding: "utf8" });
    const main = String(process.pid);
    const allowed = taskset("-cp", main).split(": ")[1]?.trim() ?? "";
    const one = allowed.split(/[-,]/)[0] ?? "";
    // The main thread alone shares one processor with three others that never rest.
    for (let each = 0; each < 3; each++) {
      const busy = spawn("taskset", ["-c", one, "sh", "-c", "while :; do :; done"], {
        env: hostEnv(),
        stdio: "ignore",
      });
      undo.push(() => busy.kill("SIGKILL"));
    }
    undo.push(() => taskset("-cp", allowed, main));
    taskset("-cp", one, main);
    let kernelMs = 0;
    const { line, ready } = await stallOf(() => {
      const before = kernelReadyMs();
      spin();
      kernelMs = kernelReadyMs() - before;
    });
    expect(kernelMs).toBeGreaterThan(line.wallMs / 3);
    const expected = (kernelMs * ready.overMs) / line.wallMs;
    expect(Math.abs(ready.ms - expected)).toBeLessThan(ready.overMs * 0.15);
  });
});

/**
 * Runs `work` in a process of its own where koffi takes a tenth of a second
 * longer to load, or with `held` until `work` has written the file `release`,
 * all of it in the ready thread's own declaration made over and over: a load as
 * published takes about 3 ms, and only an end inside one of koffi's own calls
 * shows the fault, a small part of that. `recording(ms)` starts a recorder and
 * gives it back `ms` after the thread began to load koffi, or after the start
 * with `early`; the thread leaves a file `loading` as it begins and one
 * `loaded` as those calls end.
 */
function endingRecorders(work: string, held = false) {
  const dir = scratchDir("infinitary-freeze-koffi-");
  return runAlone(
    "src/core/freeze/freezeRecorder.ts",
    `const { existsSync, rmSync, writeFileSync } = await import("node:fs");
const { Worker } = await import("node:worker_threads");
const [slowKoffi, loading, loaded, release] = ${JSON.stringify(
      ["koffi.cjs", "loading", "loaded", "release"].map((name) => join(dir, name)),
    )};
let watchdog;
const post = Worker.prototype.postMessage;
Worker.prototype.postMessage = function (message, ...rest) {
  if (message?.record) {
    watchdog = this;
    writeFileSync(
      slowKoffi,
      \`const koffi = require(\${JSON.stringify(message.record.koffiPath)});
const lib = koffi.load("/usr/lib/libSystem.B.dylib");
const fs = require("node:fs");
fs.writeFileSync(\${JSON.stringify(loading)}, "");
do {
  const until = performance.now() + 100;
  while (performance.now() < until)
    lib.func("int proc_pidinfo(int pid, int flavor, uint64_t arg, void *buffer, int size)");
} while (${held} && !fs.existsSync(\${JSON.stringify(release)}));
fs.writeFileSync(\${JSON.stringify(loaded)}, "");
module.exports = koffi;\`,
    );
    message.record.koffiPath = slowKoffi;
  }
  return post.call(this, message, ...rest);
};
const hold = setInterval(() => {}, 60_000);
const rest = (ms) => new Promise((done) => setTimeout(done, ms));
const recording = async (ms, early) => {
  rmSync(loading, { force: true });
  const recorder = new thread.FreezeRecorder({
    recordPath: ${JSON.stringify(join(dir, "freezes.jsonl"))},
    onFreeze() {},
  });
  recorder.start();
  while (!early && !existsSync(loading)) await rest(1);
  await rest(ms);
  return recorder;
};
const atEveryMoment = async (end) => {
  for (let ms = 0; ms < 30; ms += 10) await end(await recording(ms, true));
  for (let ms = 0; ms < 120; ms += 10) await end(await recording(ms));
};
${work}
clearInterval(hold);`,
  );
}

// INF-20116: "On a Mac, stopping the freeze recorder at any moment, including while its ready
// thread is still loading koffi, never ends the process; shown by a check that ends that thread
// at varied moments". Off a Mac the thread uses no koffi.
describe.runIf(process.platform === "darwin")("ending the ready thread at any moment", () => {
  it.each([
    ["the recorder stops", "await atEveryMoment((recorder) => recorder.stop());"],
    [
      "the watchdog fails",
      `await atEveryMoment(async () => {
  const ended = new Promise((resolve) => watchdog.once("exit", resolve));
  watchdog.postMessage({ at: null });
  await ended;
});`,
    ],
  ])("leaves the process running when %s", async (_when, work) => {
    const ran = endingRecorders(work);
    await vi.waitFor(() => expect(ran.ended).toBeDefined());
    expect({ ended: ran.ended, errors: ran.errors }).toEqual({
      ended: { code: 0, signal: null },
      errors: "",
    });
  });

  it("leaves the process running when a stop gives up on a thread that stays in koffi", async () => {
    const ran = endingRecorders(
      `const recorder = await recording(0);
await recorder.stop();
writeFileSync(release, "");
while (!existsSync(loaded)) await rest(1);
await rest(300);`,
      true,
    );
    await vi.waitFor(() => expect(ran.ended).toBeDefined());
    expect({ ended: ran.ended, errors: ran.errors }).toEqual({
      ended: { code: 0, signal: null },
      errors: "",
    });
  });

  it("lets a process that ends with its recorder running end as it asked", async () => {
    const runs = [0, 20, 40, 60].map((ms) =>
      endingRecorders(`await recording(${ms});\nprocess.exit(7);`),
    );
    await vi.waitFor(() => expect(runs.every((ran) => ran.ended)).toBe(true));
    for (const ran of runs) expect(ran.ended).toEqual({ code: 7, signal: null });
  });
});
