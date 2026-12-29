import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import {
  captureAttribution,
  captureContext,
  captureResult,
} from "../../../tests/helpers/captureLogLines";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { processRoots } from "../placed/processRoots";
import { startCaptureWatch } from "./captureWatch";

// INF-17679: real programs, as a crewmate and the app start them, with only
// macOS's log made up, since a real request needs a real microphone.

/** A program that writes one byte every 20 ms, as a recorder writes sound; `$1` is its file. */
const RECORDER = 'while :; do printf x >> "$1"; sleep 0.02; done';

const size = (file: string) => (existsSync(file) ? statSync(file).size : 0);
const writes = (file: string, past: number) =>
  expect.poll(() => size(file), { timeout: 10_000 }).toBeGreaterThan(past);

it.skipIf(process.platform === "win32")(
  "ends a task's recorder and names its task, while the app's own helper records on",
  async () => {
    const dir = scratchDir("capture-watch-");
    const recorded = join(dir, "crew");
    const dictated = join(dir, "own");
    // A crewmate's shell the app started, which starts the recorder and prints its number.
    const shell = spawn(
      "/bin/sh",
      ["-c", `/bin/sh -c '${RECORDER}' recorder "$1" & echo $!; wait`, "sh", recorded],
      {
        stdio: ["ignore", "pipe", "ignore"],
        detached: true,
      },
    );
    const helper = spawn("/bin/sh", ["-c", RECORDER, "helper", dictated], { stdio: "ignore" });
    const release = processRoots.add(shell.pid ?? 0, "task-a");
    // A test cut off at its limit never reaches a `finally`, and these programs would run for good.
    onTestFinished(() => {
      release();
      helper.kill("SIGKILL");
      if (shell.exitCode === null && shell.signalCode === null && shell.pid)
        process.kill(-shell.pid, "SIGKILL");
    });
    let hear: (line: string) => void = () => {};
    const watch = startCaptureWatch({
      log: (heard) => {
        hear = heard.line;
        return { stop: () => {} };
      },
      shellGroups: { of: () => undefined },
      places: () => [],
      execPath: "/Applications/Example.app/Contents/MacOS/Example",
    });
    onTestFinished(watch.stop);
    const [printed] = (await once(shell.stdout, "data")) as [Buffer];
    const recorder = Number(printed.toString().trim());
    await writes(recorded, 0);
    await writes(dictated, 0);
    const ask = (request: string, accessing: number, program: string) => {
      const asked = { request, responsible: process.pid, accessing, program };
      hear(captureContext(asked));
      hear(captureAttribution(asked));
      hear(captureResult(request, 2));
    };
    ask("210.1", helper.pid ?? 0, "/Applications/Example.app/Contents/Frameworks/Helper");
    ask("210.2", recorder, "/opt/example/bin/recorder");
    // The shell's wait ends only once the recorder is gone.
    await once(shell, "exit");
    expect(watch.reading()).toMatchObject([
      { taskId: "task-a", device: "microphone", program: "recorder" },
    ]);
    await writes(dictated, size(dictated));
    expect(helper.exitCode ?? helper.signalCode).toBeNull();
  },
  30_000,
);
