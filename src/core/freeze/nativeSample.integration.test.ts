import { execFileSync } from "node:child_process";
import { closeSync, constants, existsSync, openSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFreezes } from "../../../tests/helpers/freezeRecord";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { type FreezeIncident, FreezeRecorder } from "./freezeRecorder";
import { armWatchdog } from "./watchdog";

let recorder: FreezeRecorder | undefined;
afterEach(async () => {
  await recorder?.stop();
  recorder = undefined;
});

/** Runs `hold` on a main thread a recorder watches, and answers the completed line its native sample is on. */
async function sampledStall(recordPath: string, hold: () => void) {
  await armWatchdog();
  recorder = new FreezeRecorder({ recordPath, childEnv: hostEnv(), onFreeze: () => {} });
  recorder.start();
  hold();
  return vi.waitFor(
    () => {
      const line = readFreezes(recordPath).find((one) => "wallMs" in one && one.native);
      if (!line?.native) throw new Error("no completed line holds a native sample");
      return { ...line, native: line.native };
    },
    { timeout: 10_000 },
  );
}

/** Holds the main thread until a shell script ends. Atomics.wait would not do: V8 answers for its JavaScript while it waits. */
function waitOnProgram(script: string, ...args: string[]): void {
  execFileSync("/bin/sh", ["-c", script, "sh", ...args], {
    env: hostEnv(),
    stdio: "ignore",
    timeout: 80_000,
  });
}

function expectWaitOnProgram(native: NonNullable<FreezeIncident["native"]>): void {
  expect(native.frames[0]).toMatchObject({
    name: "kevent",
    library: "libsystem_kernel.dylib",
    samples: native.samples,
  });
  // What the main thread waits for: a program it started and waits on.
  expect(native.frames.map((frame) => frame.name).join("\n")).toContain(
    "node::SyncProcessRunner::Spawn(",
  );
  // The main thread's stack begins in the loader; every other thread's begins in pthread.
  expect(native.frames.at(-1)).toMatchObject({ name: "start", library: "dyld" });
}

// INF-16244: "When a core main-thread stall passes a few seconds with no
// JavaScript frame captured, the freeze recorder keeps a native stack sample
// of the main thread beside the stall, so a wait outside JavaScript names its
// native frames."
describe.runIf(process.platform === "darwin")("a real stall's native sample", () => {
  // The program ends only once the record holds the sample, so the sample is
  // written while the stall goes on: an app that never recovers still leaves
  // it behind.
  it("names the native wait a stuck main thread is in, while it is still stuck", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-native-"), "freezes.jsonl");
    const { native } = await sampledStall(recordPath, () =>
      waitOnProgram('until grep -q \'"native":\' "$1"; do sleep 0.1; done', recordPath),
    );
    expectWaitOnProgram(native);
  }, 90_000);

  // INF-17252: one of the longest waits with no call path came while a write
  // of the record was stuck too. A pipe nobody reads holds that write here
  // until the sampler has come and gone. The write then moves the pipe onto
  // the record, so the program waits for the next one to replace it.
  it("names the wait even while the record's write is stuck", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-stuck-"), "freezes.jsonl");
    const pipe = `${recordPath}.next`;
    execFileSync("/usr/bin/mkfifo", [pipe], { env: hostEnv() });
    try {
      const { native } = await sampledStall(recordPath, () =>
        waitOnProgram(
          `until /usr/bin/pgrep -f "$1"; do sleep 0.1; done
          while /usr/bin/pgrep -f "$1"; do sleep 0.1; done
          cat "$2"
          until [ -f "$3" ]; do sleep 0.1; done`,
          `^/usr/bin/sample ${process.pid} `,
          pipe,
          recordPath,
        ),
      );
      expectWaitOnProgram(native);
    } finally {
      // A failed run leaves the thread in that write, where nothing can end it.
      if (existsSync(pipe)) {
        const reader = openSync(pipe, constants.O_RDONLY | constants.O_NONBLOCK);
        await recorder?.stop();
        closeSync(reader);
      }
    }
  }, 90_000);
});
