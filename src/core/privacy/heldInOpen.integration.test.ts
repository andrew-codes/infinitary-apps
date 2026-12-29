import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { heldInOpen } from "./heldInOpen";

// #922, by INF-18541's approved plan: a program counts as held only once shown
// to be, "such as by its stack". Real programs and macOS's own `sample`.
it.skipIf(process.platform !== "darwin")(
  "tells a real program waiting in open from one that sleeps, and reads nothing of one that is gone",
  async () => {
    const pipe = join(scratchDir("held-in-open-"), "pipe");
    execFileSync("/usr/bin/mkfifo", [pipe]);
    const started: ChildProcess[] = [
      spawn("/bin/cat", [pipe], { stdio: "ignore" }),
      spawn("/bin/sleep", ["120"], { stdio: "ignore" }),
    ];
    onTestFinished(() => {
      for (const child of started) child.kill("SIGKILL");
    });
    const [waiting, sleeping] = started.map((child) => child.pid ?? 0);
    expect(
      await Promise.all([heldInOpen(waiting!), heldInOpen(sleeping!), heldInOpen(99_999_999)]),
    ).toEqual([true, false, undefined]);
  },
  60_000,
);
