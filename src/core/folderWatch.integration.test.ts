import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildFolderWatchHelper } from "../../scripts/build-load-supervisor";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { FOLDER_WATCH_HELPER, type FolderWatcher, FolderWatchProgram } from "./folderWatch";
import { RUN_FORCE_DIR, RUN_FORCE_WATCH_SOURCE } from "./helper/runForce";
import { loadBinProgram } from "./loadBin";

/**
 * INF-18705: the app must keep answering while a Mac's file change service
 * restarts, so the program the app ships watches its folders for it. These
 * run that program on real folders; no test here restarts the service, which
 * every program on the computer shares (docs/fseventsd.md).
 */

const repoRoot = resolve(import.meta.dirname, "../..");
const open: FolderWatcher[] = [];
const runs: ChildProcess[] = [];
afterEach(() => {
  for (const watcher of open.splice(0)) watcher.close();
  for (const run of runs.splice(0)) run.kill("SIGKILL");
});

/** The built program under a path of this test's own, so only it answers to that path. */
function ownProgram(): string {
  buildFolderWatchHelper();
  const own = join(scratchDir("infinitary-folder-watch-program-"), FOLDER_WATCH_HELPER);
  copyFileSync(
    loadBinProgram({ packaged: false, resourcesDir: "", appDir: repoRoot }, FOLDER_WATCH_HELPER),
    own,
  );
  return own;
}

const running = (program: string): number[] => {
  try {
    return execFileSync("/usr/bin/pgrep", ["-f", program], { encoding: "utf8" })
      .trim()
      .split("\n")
      .map(Number);
  } catch {
    return [];
  }
};

/** Writes the file until it is heard: a Mac tells a new watch only of changes from a moment after it opens. */
async function writtenAndHeard(file: string, heard: () => boolean): Promise<void> {
  await expect
    .poll(
      () => {
        if (!heard()) writeFileSync(file, `${performance.now()}`);
        return heard();
      },
      { timeout: 10_000, interval: 100 },
    )
    .toBe(true);
}

describe.skipIf(process.platform !== "darwin")("a Mac's folder watches", () => {
  it("name what changed inside each folder, with what its folders hold only when asked", async () => {
    const dir = scratchDir("infinitary-folder-watch-");
    mkdirSync(join(dir, "in/temp"), { recursive: true });
    const program = new FolderWatchProgram(ownProgram());
    const deep = new Set<string | null>();
    const flat = new Set<string | null>();
    open.push(
      program.watch(
        dir,
        { recursive: true, ignore: (name) => name.startsWith("in/temp/") },
        (_event, name) => deep.add(name),
      ),
      program.watch(dir, {}, (_event, name) => flat.add(name)),
    );
    await writtenAndHeard(join(dir, "ready"), () => deep.has("ready") && flat.has("ready"));
    writeFileSync(join(dir, "in/temp/left out"), "");
    writeFileSync(join(dir, "in/deep é\nname"), "");
    writeFileSync(join(dir, "last"), "");
    await expect.poll(() => deep.has("last") && flat.has("last"), { timeout: 10_000 }).toBe(true);
    expect([...deep]).toContain("in/deep é\nname");
    expect([...deep].filter((name) => name?.startsWith("in/temp/"))).toEqual([]);
    expect([...flat].filter((name) => name?.includes("/"))).toEqual([]);
  });

  it("go on after their program is ended, told that any name may have changed meanwhile", async () => {
    const dir = realpathSync(scratchDir("infinitary-folder-watch-"));
    const own = ownProgram();
    const program = new FolderWatchProgram(own, 10);
    const heard: (string | null)[] = [];
    open.push(program.watch(dir, {}, (_event, name) => heard.push(name)));
    await writtenAndHeard(join(dir, "before"), () => heard.includes("before"));
    expect(heard).not.toContain(null);
    const [first] = running(own);
    process.kill(first as number, "SIGKILL");
    await expect.poll(() => heard, { timeout: 10_000 }).toContain(null);
    await writtenAndHeard(join(dir, "after"), () => heard.includes("after"));
    expect(running(own)).not.toContain(first);
  });

  it("leave no program running once the last of them closes", async () => {
    const dir = scratchDir("infinitary-folder-watch-");
    const own = ownProgram();
    const program = new FolderWatchProgram(own);
    const watchers = [program.watch(dir, {}, () => {}), program.watch(dir, {}, () => {})];
    await expect.poll(() => running(own).length).toBe(1);
    watchers[0]?.close();
    watchers[1]?.close();
    await expect.poll(() => running(own)).toEqual([]);
  });
});

// docs/run.md: a force stop reaches a run whose main thread is stuck, at the change itself.
describe.skipIf(process.platform !== "darwin")("a stuck run's reading of force stops", () => {
  it("hears its stop through a program of its own, with no clock to help it", async () => {
    const dataDir = scratchDir("infinitary-folder-watch-");
    const dir = join(dataDir, RUN_FORCE_DIR);
    mkdirSync(dir);
    const startedAt = "2026-12-25T18:45:29.019Z";
    const own = ownProgram();
    const run = spawn(
      process.execPath,
      [
        "-e",
        `const { Worker } = require("node:worker_threads");
        const worker = new Worker(process.env.WATCH, { eval: true, workerData: JSON.parse(process.env.DATA) });
        worker.once("message", () => {
          process.stdout.write("reading\\n", () => setTimeout(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0), 100));
        });`,
      ],
      {
        env: {
          ...process.env,
          WATCH: RUN_FORCE_WATCH_SOURCE,
          DATA: JSON.stringify({
            dir,
            startedAt,
            every: 60 * 60_000,
            backup: 60 * 60_000,
            program: own,
            env: {},
          }),
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    runs.push(run);
    const ended = new Promise<string | null>((done) => run.once("exit", (_code, by) => done(by)));
    await new Promise<void>((done) => run.stdout?.once("data", () => done()));
    await expect.poll(() => running(own).length).toBe(1);
    writeFileSync(
      join(dir, "one.json"),
      JSON.stringify({ pid: run.pid, startedAt, until: Date.now() + 10_000 }),
    );
    // A new watch may miss the stop itself, and any later change in the folder has it read.
    let changes = 0;
    const nudge = setInterval(() => writeFileSync(join(dir, `other-${changes++}`), ""), 100);
    void ended.then(() => clearInterval(nudge));
    expect(await ended).toBe("SIGKILL");
  });
});
