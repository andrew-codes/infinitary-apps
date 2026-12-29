import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { findFolderHolders } from "../src/core/placed/folderHolders";
import { stopWithWorker, workerWatcher } from "./e2e/workerApps";
import { CHROMIUM_TEMP } from "./helpers/browserChromiumTemp";
import { withoutLoadLine } from "./helpers/noLoadLine";
import { reachMark } from "./helpers/reachMark";
import { SCRATCH_FOLDERS_FILE } from "./helpers/runScratchFolders";
import { leakReport } from "./helpers/runTempRoot";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * The run-level temp guard (tests/helpers/runTempRoot.ts), driven through a
 * real vitest run of its own: a run's scratch lives in one private TMPDIR,
 * what a test forgot fails the run by name, and nothing reaches the shared
 * temp directory either way.
 */
const repoRoot = join(__dirname, "..");
const config = join(__dirname, "fixtures", "temp-leak", "vitest.config.ts");
const browserConfig = join(__dirname, "fixtures", "temp-leak", "vitest.browser.config.ts");

type Program = readonly [string, ...string[]];

/** Node in a macOS sandbox that refuses one thing. */
const nodeRefused = (rule: string): Program => [
  "/usr/bin/sandbox-exec",
  "-p",
  `(version 1)(allow default)(deny ${rule})`,
  process.execPath,
];

/** A run whose reading of its root's holders fails. */
const NODE_WITHOUT_LSOF = nodeRefused('process-exec (literal "/usr/sbin/lsof")');

function fixtureCommand(
  sharedTmp: string,
  env: Record<string, string> = {},
  fixtureConfig = config,
  runner = "vitest",
  [program, ...before]: Program = [process.execPath],
) {
  const childEnv = hostEnv({ ...env, TMPDIR: sharedTmp });
  // This suite's own run owns its root; the fixture run must open its own.
  delete childEnv.INFINITARY_UNIT_TEMP_ROOT_OWNED;
  return {
    program,
    args: [
      ...before,
      ...(runner === "vitest"
        ? [join(repoRoot, "node_modules", "vitest", "vitest.mjs"), "run", "--config", fixtureConfig]
        : [
            join(repoRoot, "node_modules", "@playwright", "test", "cli.js"),
            "test",
            "--config",
            fixtureConfig,
          ]),
    ],
    options: {
      cwd: repoRoot,
      // A fixture run never asks the line for a place of its own: a focused
      // run holds none to pass on (scripts/vitest-run.ts), and each fixture
      // run then waited behind the whole line until its time limit. A vitest
      // fixture still rides a hold this run passes on; the journey gate
      // checks one against the line from its own process group, which refuses
      // the hold of this run's gate group, so a Playwright fixture starts at
      // once, as in CI (docs/testing.md).
      env: withoutLoadLine(childEnv),
      timeout: 90_000,
    },
  };
}

function runFixture(...fixture: Parameters<typeof fixtureCommand>) {
  const { program, args, options } = fixtureCommand(...fixture);
  const result = spawnSync(program, args, { ...options, encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
}

type FixtureRun = ReturnType<typeof runFixture>;

const UNREAD_HOLDERS = "Could not check programs holding ";

/**
 * The run that read which programs held `run`'s root: `run` itself, or a
 * later plain run whose sweep did. A run whose reading fails passes and
 * keeps its root, and the next run's sweep ends and names what it held
 * (tests/helpers/runTempRoot.ts); a busy Mac fails one such reading now and
 * then. Three sweeps at most, so a reading that always fails still fails the case.
 */
function heldRead(shared: string, run: FixtureRun): FixtureRun & { kind?: string } {
  let read = run;
  for (let sweeps = 0; read.output.includes(UNREAD_HOLDERS) && sweeps < 3; sweeps++) {
    expect(read.status, read.output).toBe(0);
    read = runFixture(shared);
  }
  return read === run ? run : { ...read, kind: "unit" };
}

/** `runFixture` without waiting, for what happens beside a run. */
function beginFixture(...fixture: Parameters<typeof fixtureCommand>) {
  const { program, args, options } = fixtureCommand(...fixture);
  const child = spawn(program, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", (text: string) => {
      output += text;
    });
  const ended = once(child, "close").then(([status]) => ({ status, output }));
  return { child, ended };
}

const startFixture = (...fixture: Parameters<typeof fixtureCommand>) =>
  beginFixture(...fixture).ended;

/** A run held still at one step of its sweep (fixtures/temp-leak/pauseSweep.ts) until `go`. */
async function pausedRun(shared: string, step: "read" | "clear") {
  const marks = scratchDir("infinitary-sweep-marks-");
  const reached = reachMark(join(marks, "reached"));
  const run = beginFixture(
    shared,
    { INFINITARY_FIXTURE_PAUSE: step, INFINITARY_FIXTURE_MARKS: marks },
    config,
    "vitest",
    [process.execPath, "--import", join(__dirname, "fixtures", "temp-leak", "pauseSweep.ts")],
  );
  onTestFinished(() => void run.child.kill("SIGKILL"));
  const at = await Promise.race([reached.then(() => "paused"), run.ended]);
  expect(at).toBe("paused");
  return { ...run, go: () => writeFileSync(join(marks, "go"), "") };
}

/** The root of a run whose process has ended, as the next run's sweep finds it. */
function endedRoot(shared: string): string {
  const exited = spawnSync(process.execPath, ["-e", ""]);
  const root = join(shared, "infinitary-runs", `unit-${exited.pid}-KILLED`);
  mkdirSync(root, { recursive: true });
  return root;
}

/**
 * An ended run's root as one was found: a test had made a folder in it
 * read-only and ended before opening it again. The link to `outside` is in
 * that folder, since a removal that fails there still takes one beside it.
 */
function leaveShutFolder(shared: string, outside: string): void {
  const project = join(endedRoot(shared), "infinitary-land-refused-Z2Jv05");
  const shut = join(project, ".git", "infinitary-merge-411ecb3a", "ignored");
  mkdirSync(join(shut, "folder-to-file"), { recursive: true });
  writeFileSync(join(shut, "keys.env"), "");
  symlinkSync(outside, join(shut, "outside"));
  chmodSync(shut, 0o555);
  onTestFinished(() => {
    if (existsSync(shut)) chmodSync(shut, 0o755);
  });
}

/** A program working in `folder`; one given `also` to run keeps its channel to this test. */
async function startHolder(folder: string, also?: string) {
  const child = spawn(
    process.execPath,
    ["-e", `${also ?? ""} process.send('ready'); setInterval(() => {}, 1000)`],
    {
      cwd: folder,
      env: hostEnv(),
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );
  await once(child, "message");
  if (!also) child.disconnect();
  return child;
}

function fixturePids(file: string): number[] {
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map(Number) : [];
}

function stopFixturePids(file: string): void {
  for (const pid of fixturePids(file)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* Already ended. */
    }
  }
}

describe("the run's private temp root", () => {
  it("passes a run whose scratch directories were all removed, and leaves the shared temp dir as it found it", () => {
    const shared = scratchDir("infinitary-shared-tmp-");

    const run = runFixture(shared);

    expect(run.output).toContain("1 passed");
    expect(run.status).toBe(0);
    expect(readdirSync(shared)).toEqual([]);
  }, 120_000);

  it("fails a run that left a directory behind, naming it, and still removes it", () => {
    const shared = scratchDir("infinitary-shared-tmp-");

    const run = runFixture(shared, { INFINITARY_FIXTURE_LEAK: "infinitary-fixture-stray-" });

    expect(run.status).toBe(1);
    expect(run.output).toContain("The unit run left 1 temp entry behind.");
    expect(run.output).toMatch(/ {2}infinitary-fixture-stray-\w{6}\n/);
    expect(run.output).not.toContain("infinitary-fixture-scratch-");
    expect(readdirSync(shared)).toEqual([]);
  }, 120_000);

  // Approved cleanup plan: a run ends its leftover programs and fails by name,
  // including detached children holding paths scratch cleanup already removed.
  it.each(["file", "cwd", "kill", "socket", "multiple"])(
    "ends a %s leftover, fails by pid and name, and removes the run root",
    (mode) => {
      const shared = scratchDir("infinitary-program-run-");
      const pidFile = join(shared, "leftover.pid");
      try {
        const run = heldRead(
          shared,
          runFixture(shared, {
            INFINITARY_FIXTURE_PROGRAM: mode,
            INFINITARY_FIXTURE_PID: pidFile,
          }),
        );
        const pids = fixturePids(pidFile);
        expect(pids).toHaveLength(mode === "multiple" ? 2 : 1);
        expect(run.status, run.output).toBe(1);
        expect(run.output).toContain(`The unit run left ${pids.length} program(s) behind.`);
        for (const pid of pids) {
          expect(run.output).toMatch(
            new RegExp(`  \\S.* \\(pid ${pid}\\): ${mode === "kill" ? "killed" : "ended"}`),
          );
          expect(() => process.kill(pid, 0)).toThrow();
        }
        expect(readdirSync(shared)).toEqual(["leftover.pid"]);
      } finally {
        // A broken cleanup must not make this regression leave a real daemon.
        stopFixturePids(pidFile);
      }
    },
    120_000,
  );

  it.each(["clean", "multiple"])(
    "applies end-and-fail to a %s Playwright run too",
    (mode) => {
      const shared = scratchDir("infinitary-journey-run-");
      const pidFile = join(shared, "journey.pid");
      try {
        const run = heldRead(
          shared,
          runFixture(
            shared,
            {
              INFINITARY_FIXTURE_PROGRAM: mode === "clean" ? "" : mode,
              INFINITARY_FIXTURE_PID: pidFile,
              INFINITARY_FIXTURE_OUTPUT: join(shared, "output"),
              INFINITARY_E2E_MIC_PREFLIGHT: "0",
            },
            join(__dirname, "fixtures", "temp-leak", "playwright.config.ts"),
            "playwright",
          ),
        );
        expect(run.status, run.output).toBe(mode === "clean" ? 0 : 1);
        if (mode === "multiple") {
          const pids = fixturePids(pidFile);
          expect(pids).toHaveLength(2);
          expect(run.output).toContain(`The ${run.kind ?? "e2e"} run left 2 program(s) behind.`);
          for (const pid of pids) {
            expect(run.output).toContain(`(pid ${pid}): ended`);
            expect(() => process.kill(pid, 0)).toThrow();
          }
        }
        expect(existsSync(join(shared, "infinitary-runs"))).toBe(false);
      } finally {
        stopFixturePids(pidFile);
      }
    },
    120_000,
  );

  it.each(["clean", "multiple"])(
    "closes Vitest's own Chromium without hiding a %s daemon case",
    (mode) => {
      const shared = scratchDir("infinitary-browser-run-");
      const pidFile = join(shared, "unowned.pid");
      try {
        const run = heldRead(
          shared,
          runFixture(
            shared,
            {
              INFINITARY_FIXTURE_PROGRAM: mode === "clean" ? "" : mode,
              INFINITARY_FIXTURE_PID: pidFile,
            },
            browserConfig,
          ),
        );
        expect(run.status, run.output).toBe(mode === "clean" ? 0 : 1);
        if (mode === "multiple") {
          const pids = fixturePids(pidFile);
          expect(pids).toHaveLength(2);
          expect(run.output).toContain("The unit run left 2 program(s) behind.");
          for (const pid of pids) {
            expect(run.output).toContain(`(pid ${pid}): ended`);
            expect(() => process.kill(pid, 0)).toThrow();
          }
        }
        expect(existsSync(join(shared, "infinitary-runs"))).toBe(false);
      } finally {
        stopFixturePids(pidFile);
      }
    },
    120_000,
  );

  // Playwright's Chromium on Linux keeps its shared memory as files in
  // TMPDIR, each unlinked right after it is made; one is left when a process
  // ends in between, which the fixture stands in for beside the real ones.
  it.runIf(process.platform === "linux")(
    "keeps Chromium's shared memory in its own folder, so a file a Chromium process leaves fails no run",
    () => {
      const shared = scratchDir("infinitary-chromium-run-");
      const record = join(shared, "shared-memory.txt");

      const run = runFixture(shared, { INFINITARY_FIXTURE_CHROMIUM: record }, browserConfig);

      const files = readFileSync(record, "utf8").split("\n").filter(Boolean);
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        expect(basename(dirname(file))).toBe(CHROMIUM_TEMP);
        expect(basename(dirname(dirname(file)))).toMatch(/^unit-\d+-/);
      }
      expect(run.status, run.output).toBe(0);
      expect(readdirSync(shared)).toEqual(["shared-memory.txt"]);
    },
    120_000,
  );

  it("still fails a browser run that left a directory behind, naming only it", () => {
    const shared = scratchDir("infinitary-browser-leak-");
    const chromium: Record<string, string> =
      process.platform === "linux"
        ? { INFINITARY_FIXTURE_CHROMIUM: join(shared, "shared-memory.txt") }
        : {};

    const run = runFixture(
      shared,
      { ...chromium, INFINITARY_FIXTURE_LEAK: "infinitary-fixture-stray-" },
      browserConfig,
    );

    expect(run.status).toBe(1);
    expect(run.output).toContain("The unit run left 1 temp entry behind.");
    expect(run.output).toMatch(/ {2}infinitary-fixture-stray-\w{6}\n/);
    expect(run.output).not.toContain(".org.chromium.Chromium.");
    expect(existsSync(join(shared, "infinitary-runs"))).toBe(false);
  }, 120_000);

  it("leaves a non-provider program in a browser profile folder to that folder's owner", () => {
    const shared = scratchDir("infinitary-browser-owner-");
    const pidFile = join(shared, "browser.pid");
    try {
      const run = runFixture(shared, {
        INFINITARY_FIXTURE_PROGRAM: "browser",
        INFINITARY_FIXTURE_PID: pidFile,
      });
      expect(run.status, run.output).toBe(0);
      const [pid] = fixturePids(pidFile);
      expect(pid).toBeDefined();
      expect(process.kill(Number(pid), 0)).toBe(true);
    } finally {
      stopFixturePids(pidFile);
    }
  }, 120_000);

  it("keeps production descendant protection but lets a finished runner find its own child", async () => {
    const folder = scratchDir("infinitary-run-child-");
    const child = await startHolder(folder);
    try {
      expect(await findFolderHolders([folder])).toEqual({ status: "checked", holders: [] });
      const reading = await findFolderHolders([folder], { protectDescendants: false });
      expect(reading.status).toBe("checked");
      if (reading.status === "checked")
        expect(reading.holders.map((h) => h.pid)).toEqual([child.pid]);
    } finally {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
  }, 120_000);

  it("ends an abandoned run's holder before sweeping, but leaves a live run's holder alone", async () => {
    const shared = scratchDir("infinitary-abandoned-program-");
    const exited = spawnSync(process.execPath, ["-e", ""]);
    const abandoned = join(shared, "infinitary-runs", `unit-${exited.pid}-KILLED`);
    const live = join(shared, "infinitary-runs", `unit-${process.pid}-LIVE00`);
    mkdirSync(abandoned, { recursive: true });
    mkdirSync(live, { recursive: true });
    const leftover = await startHolder(abandoned);
    const running = await startHolder(live);
    const ended = once(leftover, "exit");
    const runningEnded = once(running, "exit");
    try {
      const run = heldRead(shared, runFixture(shared));
      expect(run.status, run.output).toBe(1);
      expect(run.output).toContain(`(pid ${leftover.pid}): ended`);
      expect(run.output).not.toContain(`(pid ${running.pid})`);
      expect(process.kill(Number(running.pid), 0)).toBe(true);
      expect(existsSync(abandoned)).toBe(false);
      expect(existsSync(live)).toBe(true);
    } finally {
      leftover.kill("SIGKILL");
      running.kill("SIGKILL");
      await Promise.all([ended, runningEnded]);
    }
  }, 120_000);

  // A Linux unit run whose tests all passed failed on "MainThread (pid 4192): gone", a
  // program that ended on its own as the stop reached it. A journey run's "sleep (pid
  // 14851): ended" was still running, as a program the kill or neither ended is.
  it("fails a run for each program the stop found running, and for none that had already ended", () => {
    const gone = { pid: 4192, name: "MainThread", outcome: "gone" } as const;
    const report = leakReport("unit", {
      entries: [],
      programs: [
        gone,
        { pid: 14851, name: "sleep", outcome: "ended" },
        { pid: 14852, name: "node", outcome: "killed" },
        { pid: 14853, name: "node", outcome: "survived" },
      ],
      unreadable: [],
    });

    expect(report).toBe(
      [
        "The unit run left 3 program(s) behind. Stop and await each child before its test finishes:",
        "  sleep (pid 14851): ended",
        "  node (pid 14852): killed",
        "  node (pid 14853): survived",
      ].join("\n"),
    );
    expect(leakReport("unit", { entries: [], programs: [gone], unreadable: [] })).toBe("");
  });

  // That program was the journey launcher's watcher: tests/e2e-provider-addresses.bounded.test.ts
  // launches from inside a scratch checkout, and the watcher lives until its worker exits,
  // which Vitest waits for only after the run's teardown has scanned.
  it.skipIf(process.platform === "win32")(
    "keeps the launcher's worker watcher out of a folder the test launched from",
    async () => {
      const checkout = scratchDir("infinitary-watcher-checkout-");
      const here = process.cwd();
      process.chdir(checkout);
      try {
        stopWithWorker(join(checkout, "no-app"));
      } finally {
        process.chdir(here);
      }

      const pid = workerWatcher()?.pid;
      expect(pid !== undefined && process.kill(pid, 0)).toBe(true);
      expect(await findFolderHolders([checkout], { protectDescendants: false })).toEqual({
        status: "checked",
        holders: [],
      });
    },
    120_000,
  );

  // A run whose 491 tests all passed, on a Mac at a load average of 113, failed because it
  // could not read which programs held its root. The program left here is what such a run
  // misses: its folder has to outlast the run, and the next run has to find it.
  it.runIf(process.platform === "darwin")(
    "passes a run that could not read its root's holders, keeping the root until the next run ends them",
    () => {
      const shared = scratchDir("infinitary-unread-holders-");
      const pidFile = join(shared, "unread.pid");
      try {
        const unread = runFixture(
          shared,
          { INFINITARY_FIXTURE_PROGRAM: "cwd", INFINITARY_FIXTURE_PID: pidFile },
          config,
          "vitest",
          NODE_WITHOUT_LSOF,
        );
        const [pid] = fixturePids(pidFile);
        const [kept = ""] = readdirSync(join(shared, "infinitary-runs"));

        expect(unread.status, unread.output).toBe(0);
        expect(unread.output).toContain(
          `Could not check programs holding ${join(shared, "infinitary-runs", kept)} (lsof could not start (EPERM)); kept it for the next run.`,
        );
        expect(process.kill(Number(pid), 0)).toBe(true);

        const next = runFixture(shared);

        expect(next.status, next.output).toBe(1);
        expect(next.output).toContain(`(pid ${pid}): ended`);
        expect(readdirSync(shared)).toEqual(["unread.pid"]);
      } finally {
        stopFixturePids(pidFile);
      }
    },
    120_000,
  );

  it("sweeps a root a killed run left, and never one whose run is still going", () => {
    const shared = scratchDir("infinitary-shared-tmp-");
    const exited = spawnSync(process.execPath, ["-e", ""]);
    const killedUnit = join(shared, "infinitary-runs", `unit-${exited.pid}-KILLED`);
    const killedE2e = join(shared, "infinitary-runs", `e2e-${exited.pid}-KILLED`);
    const live = join(shared, "infinitary-runs", `e2e-${process.pid}-LIVE00`);
    mkdirSync(join(killedUnit, "infinitary-crew-abcdef"), { recursive: true });
    mkdirSync(join(killedE2e, "infinitary-home-abcdef"), { recursive: true });
    mkdirSync(live, { recursive: true });

    const run = runFixture(shared);

    expect(run.status).toBe(0);
    expect(existsSync(killedUnit)).toBe(false);
    expect(existsSync(killedE2e)).toBe(false);
    expect(readdirSync(join(shared, "infinitary-runs"))).toEqual([`e2e-${process.pid}-LIVE00`]);
  }, 120_000);
});

describe("a folder a run cannot simply remove", () => {
  // INF-18343, INF-19215: such a folder stopped every later run on the computer at its start.
  it("is opened and cleared by the next run, and nothing a link in it names changes", () => {
    const shared = scratchDir("infinitary-shut-folder-");
    const outside = scratchDir("infinitary-shut-outside-");
    chmodSync(outside, 0o755);
    leaveShutFolder(shared, outside);

    const run = runFixture(shared);

    expect(run.output).toContain("1 passed");
    expect(run.status, run.output).toBe(0);
    expect(readdirSync(shared)).toEqual([]);
    expect(statSync(outside).mode & 0o777).toBe(0o755);
  }, 120_000);

  // INF-18365: several runs started together clear the same one.
  it("is cleared by two runs started together", async () => {
    const shared = scratchDir("infinitary-shut-together-");
    leaveShutFolder(shared, scratchDir("infinitary-shut-outside-"));

    const runs = await Promise.all([startFixture(shared), startFixture(shared)]);

    for (const run of runs) {
      expect(run.output).toContain("1 passed");
      expect(run.status, run.output).toBe(0);
    }
    expect(readdirSync(shared)).toEqual([]);
  }, 120_000);

  // INF-21467: a run started while another was sweeping the same folder found that run holding
  // files there, took it for a program left behind, and ended it with its tests unfinished.
  it.each(["read", "clear"] as const)(
    "is cleared by a run held at its %s step, which a run started beside it leaves alone",
    async (step) => {
      const shared = scratchDir("infinitary-sweep-beside-");
      const removed = join(scratchDir("infinitary-sweep-outside-"), "infinitary-socket-Q3xR7a");
      const list = join(endedRoot(shared), SCRATCH_FOLDERS_FILE);
      writeFileSync(list, `${JSON.stringify(removed)}\n`);
      const held = await pausedRun(shared, step);

      const beside = await startFixture(shared);
      held.go();

      for (const run of [beside, await held.ended]) {
        expect(run.output).toContain("1 passed");
        expect(run.status, run.output).toBe(0);
      }
      expect(readdirSync(shared)).toEqual([]);
    },
    120_000,
  );

  // INF-21467: the run clearing the folder can be killed there, as the run that left it was.
  it("is cleared by the next run when the run clearing it was killed", async () => {
    const shared = scratchDir("infinitary-sweep-killed-");
    writeFileSync(join(endedRoot(shared), "left.txt"), "");
    const killed = await pausedRun(shared, "clear");
    killed.child.kill("SIGKILL");
    await killed.ended;
    expect(readdirSync(join(shared, "infinitary-runs"))).toHaveLength(1);

    const next = await startFixture(shared);

    expect(next.output).toContain("1 passed");
    expect(next.status, next.output).toBe(0);
    expect(readdirSync(shared)).toEqual([]);
  }, 120_000);

  // INF-18343: the run whose test left the folder stopped at it too, before naming the leftover.
  it("is named and cleared by the run whose own test left it", () => {
    const shared = scratchDir("infinitary-shut-stray-");

    const run = runFixture(shared, {
      INFINITARY_FIXTURE_LEAK: "infinitary-fixture-stray-",
      INFINITARY_FIXTURE_SHUT: "1",
    });

    expect(run.status).toBe(1);
    expect(run.output).toContain("The unit run left 1 temp entry behind.");
    expect(run.output).toMatch(/ {2}infinitary-fixture-stray-\w{6}\n/);
    expect(readdirSync(shared)).toEqual([]);
  }, 120_000);

  // INF-18365: whatever holds a leftover, the next run says so and runs its tests.
  it.runIf(process.platform === "darwin")(
    "is named when nothing opens it, and the run goes on",
    () => {
      const shared = scratchDir("infinitary-kept-folder-");
      const ended = endedRoot(shared);
      const held = join(ended, "held");
      writeFileSync(held, "");

      const run = runFixture(
        shared,
        {},
        config,
        "vitest",
        // By its own name: the run renames the folder around it before clearing it.
        nodeRefused('file-write-unlink (regex #"/held$")'),
      );

      expect(run.output).toContain("1 passed");
      expect(run.status, run.output).toBe(0);
      expect(run.output).toContain(
        `Could not clear ${ended} (ENOTEMPTY); kept it for the next run.`,
      );
      expect(existsSync(held)).toBe(true);
    },
    120_000,
  );

  // INF-18365: runs started together clear the same folder. The last to close takes the shared
  // folder too, while a slower one is still in its sweep, held there by a program that stays.
  it("may be gone with the shared folder before a slower run's sweep ends, and that run goes on", async () => {
    const shared = scratchDir("infinitary-gone-folder-");
    const ended = endedRoot(shared);
    const holder = await startHolder(ended, "process.on('SIGTERM', () => process.send('asked'));");
    const exited = once(holder, "exit");
    const asked = once(holder, "message");
    try {
      const run = startFixture(shared);
      await Promise.race([asked, run]);
      rmSync(ended, { recursive: true });
      rmdirSync(join(shared, "infinitary-runs"));
      holder.kill("SIGKILL");

      expect((await run).output).toContain("1 passed");
    } finally {
      holder.kill("SIGKILL");
      await exited;
    }
  }, 120_000);
});

describe("shared-code process-state guard", () => {
  const sharedConfig = join(__dirname, "fixtures", "shared-code", "vitest.config.ts");
  it("reuses the module cache across two files without leaking process state", () => {
    const run = runFixture(scratchDir("infinitary-shared-code-"), {}, sharedConfig);
    expect(run.status).toBe(0);
    expect(run.output).toContain("2 passed");
  }, 120_000);

  it.each(["env", "clock", "teardown"])(
    "refuses a %s leak instead of silently restoring it",
    (leak) => {
      const run = runFixture(
        scratchDir("infinitary-shared-code-"),
        { INFINITARY_FIXTURE_STATE_LEAK: leak },
        sharedConfig,
      );
      expect(run.status).toBe(1);
      expect(run.output).toContain("AssertionError");
      if (leak !== "clock") expect(run.output).toContain("INFINITARY_LEAK_SENTINEL");
    },
    120_000,
  );

  // INF-13412: a shared unit file that loaded electron-builder's icon converter
  // left source-map-support's stack formatter in its worker, and a later file's
  // statement census named a compiled line; the guard fails the file that loads it.
  it("refuses a file that replaces the worker's stack formatter", () => {
    const run = runFixture(
      scratchDir("infinitary-shared-code-"),
      { INFINITARY_FIXTURE_STATE_LEAK: "stack" },
      sharedConfig,
    );
    expect(run.status).toBe(1);
    expect(run.output).toContain("Error.prepareStackTrace");
  }, 120_000);

  // A shared unit file that autospied node:fs left ReadStream's open spied, and
  // later files in its worker hung on a file hash whose read stream never
  // opened (replyFiles.restart and crewSteer.pictures on Linux); the guard
  // fails the file that leaves the spies.
  it("refuses a file that leaves Vitest spies on node:fs's own objects", () => {
    const run = runFixture(
      scratchDir("infinitary-shared-code-"),
      { INFINITARY_FIXTURE_STATE_LEAK: "fs-spy" },
      sharedConfig,
    );
    expect(run.status).toBe(1);
    expect(run.output).toContain("isolatedUnit");
    expect(run.output).toContain('"fs.ReadStream.prototype.open"');
  }, 120_000);

  // A crew computer's shell already holds the value the Claude SDK writes on import
  // (INF-9787, fix 8): the guard still refuses the write there, as it does on CI.
  it("refuses the Claude SDK's directory write when the shell already holds it", () => {
    const run = runFixture(
      scratchDir("infinitary-shared-code-"),
      { INFINITARY_FIXTURE_STATE_LEAK: "sdk-cwd", NoDefaultCurrentDirectoryInExePath: "1" },
      sharedConfig,
    );
    expect(run.status).toBe(1);
    expect(run.output).toContain("NoDefaultCurrentDirectoryInExePath");
  }, 120_000);
});
