import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { helperHomeFixture, join_, person } from "../../tests/helpers/helperHome";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import type { Conversations } from "./helper/conversations";
import { startHelper } from "./helper/run";
import { startCore } from "./index";
import { NOT_THE_TASKS } from "./placed/groupOwners";
import type { LoadLine } from "./placed/loadLine";
import type { ShellGroups } from "./placed/shellGroups";
import { seedTask } from "./tasks/seedTask";

// The ask: the heavy-run line refuses a process group the asking task does not own
// (docs/heavy-runs.md, "Whose group it is"). Each computer's own line reads that from the shells
// it keeps for its crew, so this checks both started apps, the home and a computer that runs work.
// Fixture: a real program this test starts in a process group of its own, and the system's own
// process table. Nothing asks for a stop here; the test ends its own program.
const { home, runs } = helperHomeFixture();
const programs: ChildProcess[] = [];
afterEach(async () => {
  for (const program of programs.splice(0)) {
    const ended = once(program, "exit");
    program.kill("SIGKILL");
    await ended;
  }
});

/** A program leading its own process group, by its number. */
async function program(): Promise<number> {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    detached: true,
    stdio: "ignore",
  });
  await once(child, "spawn");
  programs.push(child);
  if (!child.pid) throw new Error("the program did not start");
  return child.pid;
}

async function takesOnlyItsOwn(line: LoadLine, shells: Pick<ShellGroups, "add">, taskId: string) {
  const pid = await program();
  const claim = () =>
    line.forTask(taskId).claim({ pid, demand: { cpu: 1, memoryBytes: 64 * 1024 ** 2 } });
  await expect(claim()).rejects.toThrow(NOT_THE_TASKS);
  expect(line.taskIds()).toEqual([]);
  shells.add(pid, taskId);
  await claim();
  expect(line.taskIds()).toEqual([taskId]);
}

// Windows starts no process groups: there `jobStop.integration.test.ts` runs a crewmate's own
// shell and its run through the same rule.
describe.skipIf(process.platform === "win32")("whose runs a started app's line takes", () => {
  it("takes at the home only a program in a shell it keeps for the asking task", async () => {
    const core = await startCore(fakeHost(scratchDir("line-owners-home-")).host);
    try {
      const task = seedTask(core.services.tasks, {
        id: "6a1f3c2e",
        title: "Run the desktop checks",
        status: "idle",
        startPolicy: "on-request",
        branch: "inf/desktop-checks",
      });
      await takesOnlyItsOwn(core.services.loadLine, core.services.shellGroups, task.id);
    } finally {
      await core.dispose();
    }
  });

  it("takes on a computer that runs work only a program in a shell it keeps for the asking task", async () => {
    const at = await home();
    const dataDir = scratchDir("line-owners-work-");
    const joined = await join_(await at.link(), dataDir, person().io);
    if (!joined.ok) throw new Error(joined.reason);
    // A conversation an earlier run left here, so the conversations load at start.
    mkdirSync(join(dataDir, "tasks", "t-left"), { recursive: true });
    let given: { line: LoadLine | undefined; shells: ShellGroups | undefined } | undefined;
    const started = startHelper({
      dataDir,
      say: () => {},
      retryMs: [20],
      conversations: async (start) => {
        given = { line: start.load, shells: start.shellGroups };
        return {
          host: { stopping: () => {}, reached: () => {}, homeAsked: () => {} },
          close: async () => {},
        } as unknown as Conversations;
      },
    });
    if (!started.ok) throw new Error(started.reason);
    runs.push(started.run);
    await expect.poll(() => given).toBeDefined();
    if (!given?.line || !given.shells) throw new Error("the conversations got no line or shells");
    await takesOnlyItsOwn(given.line, given.shells, "t-left");
  });
});
