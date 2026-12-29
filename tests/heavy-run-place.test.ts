import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  checkChangedLanes,
  checkChangedNeeds,
  ciJourneyWorkers,
  FEW_LINT_FILES,
  HEAVY_RUN_NEEDS,
  heavyRunWords,
  journeyRunNeeds,
  LOCAL_RUN_MAX_PROCESSORS,
  localMacJourneyNeeds,
  oneRunMostMib,
  takeHeavyRunPlace,
  vitestRunNeeds,
  wholeCoreFiles,
} from "../scripts/heavy-run-place";
import { jobCores, jobMemory } from "../scripts/job-cores";
import { recordProof, workingTree } from "../scripts/rebase-recheck";
import { vitestArgsSize } from "../scripts/vitest-run";
import { AXI_ADDRESS_ENV, AXI_KEY_ENV, AXI_VERSION_ENV } from "../src/core/axi/channel";
import { crewCeiling } from "../src/core/crewGroups";
import { hostEnv } from "../src/core/hostEnv";
import { loadGroupExists } from "../src/core/placed/loadLine";
import { emptyCapacity } from "../src/core/placed/resourceCapacity";
import { LOAD_COMMAND } from "../src/shared/load";
import type { ResourceObservation } from "../src/shared/resources";
import { E2E_MAX_WORKERS } from "./e2e/lanes";
import { MIC_PREFLIGHT } from "./e2e/micPreflight";
import { axiBin, computerLines, declared, repoRoot, start } from "./helpers/heavyRunLine";
import { withoutLoadLine } from "./helpers/noLoadLine";
import { processTable } from "./helpers/processTable";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * INF-1621 piece 3 (INF-1664): a local heavy run - `pnpm test:phone` or a
 * local Playwright journey run - declares its needs in the load line of the
 * computer it runs on and holds them until it ends. INF-2137, the captain's
 * "completely remove fm-placer and any fallback logic now": where the shell
 * has no line the run starts at once, asking nothing else, and says so.
 * Fixture: the real task channel, command processes and native wrappers over
 * a disposable line, admitted by the ordinary-use Mac reading SCR-380 recorded.
 * Failure: a gate that skips the line, declares other needs, starts its tests
 * before admission, keeps its place after it ends, asks a line its shell
 * does not have, or waits for anything where its shell has no line fails
 * here. The order the line saw is the assertion. The phone gate's own case
 * needs a Mac, so it is `heavy-run-place-phone.test.ts`, on the Mac lane's list.
 */
// The wrappers ask again on the line's two-second cadence and the line looks
// for ended groups on it; the budget covers those boundaries and the channel's start.
vi.setConfig({ testTimeout: 25_000 });
/**
 * The local vitest run starts a whole vitest from cold inside those
 * boundaries - the repository's config, its global setup and a worker, twice,
 * since the first start only sizes the run and waits - so it has its own
 * budget. Its fastest run on the Linux check is 19.5 s; the budget stays the
 * 90 s an earlier 17.8 s gave (docs/test-cohorts.md, "Budgets"). Beside the
 * integration group's other workers that start outgrows the file's budget.
 */
const COLD_VITEST_BUDGET_MS = 90_000;

// The ordinary-use Mac reading recorded by SCR-380 (src/core/placed/loadLine.integration.test.ts).
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0.77 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};
const execFileAsync = promisify(execFile);
const module = pathToFileURL(join(repoRoot, "scripts", "heavy-run-place.ts")).href;
const computerLine = computerLines();

// INF-2165: exercise the actual config through Playwright discovery, without
// launching apps. The fixture below separately witnesses the resolved demand.
// The worker count is the config's own, so each listing loads the config alone:
// `--no-deps` leaves out the lanes a spec's lane depends on, and a filter that
// names no spec loads none. Listing one spec compiled every spec of those lanes
// and all they import, about a thousand files through a cold transform cache,
// work that grows with the suite and outgrew this file's budget on a loaded
// Linux runner.
const NO_SPEC = "no-spec-has-this-name";
it.each([
  { label: "local default", ci: "", args: [], workers: 2 },
  { label: "local override", ci: "", args: ["--workers=4"], workers: 4 },
  {
    label: "CI default",
    ci: "true",
    args: [],
    workers: ciJourneyWorkers({
      cores: jobCores(),
      memoryBytes: jobMemory(),
      most: E2E_MAX_WORKERS,
    }),
  },
])("journey discovery keeps the $label worker count", async ({ ci, args, workers }) => {
  const run = start(
    process.execPath,
    [
      "node_modules/@playwright/test/cli.js",
      "test",
      NO_SPEC,
      "--no-deps",
      "--pass-with-no-tests",
      "--list",
      "--reporter=json",
      ...args,
    ],
    { ...hostEnv(), CI: ci },
  );
  expect(await run.exited).toBe(0);
  expect(JSON.parse(run.output()).config.workers).toBe(workers);
});

/**
 * A local Playwright run of the fixture config through the e2e global setup,
 * from a task shell: its held spec logs when it starts, then waits for the
 * release file.
 */
function journeyRun(shellEnv: NodeJS.ProcessEnv, args: string[] = []) {
  const fixtures = join(__dirname, "fixtures", "run-evidence");
  const log = join(scratchDir("infinitary-heavy-journey-"), "started.log");
  writeFileSync(log, "");
  const release = join(scratchDir("infinitary-heavy-release-"), "go");
  const env: NodeJS.ProcessEnv = {
    ...shellEnv,
    TMPDIR: scratchDir("infinitary-heavy-tmp-"),
    INFINITARY_FIXTURE_LOG: log,
    INFINITARY_FIXTURE_RELEASE: release,
    // Its specs open no microphone (tests/run-evidence-playwright.test.ts).
    [MIC_PREFLIGHT]: "0",
  };
  delete env.INFINITARY_UNIT_TEMP_ROOT_OWNED;
  delete env.INFINITARY_E2E_RUN;
  delete env.PLAYWRIGHT_LAST_RUN_OUTPUT_FILE;
  const cli = join(repoRoot, "node_modules", "@playwright", "test", "cli.js");
  const run = start(
    process.execPath,
    [cli, "test", "--config", join(fixtures, "playwright.config.ts"), "held.spec.ts", ...args],
    env,
  );
  return {
    ...run,
    started: () => readFileSync(log, "utf8"),
    release: () => writeFileSync(release, "go"),
    /** Only this run's own evidence: another file's fixture runs may still be writing theirs. */
    dispose: () => {
      run.child.kill("SIGKILL");
      const printed = /This run's evidence: (.+)\/\n/.exec(run.output())?.[1];
      if (printed) rmSync(join(repoRoot, printed), { recursive: true, force: true });
    },
  };
}

describe("a local heavy run in this computer's load line", () => {
  // INF-2165 approved piece 2: default two workers and an explicit count each
  // declare N processors and 1.5 GiB per worker plus 0.5 GiB before work starts.
  it.each([
    { label: "default two", args: [], workers: 2, memoryMib: 3584 },
    { label: "explicit four", args: ["--workers=4"], workers: 4, memoryMib: 6656 },
  ])(
    "a $label worker journey run holds its resolved declaration until it ends",
    async ({ args, workers, memoryMib }) => {
      const { line, shell, runs, groupExists } = await computerLine();
      const run = journeyRun(shell("journeys"), args);
      const needs = journeyRunNeeds(workers);
      expect(needs).toEqual({ processors: workers, memoryMib });
      const demand = { cpu: workers, memoryBytes: memoryMib * 1024 ** 2 };
      try {
        // No reading yet: the line keeps the run waiting, and its global setup every test.
        await expect.poll(runs).toEqual([{ taskId: "journeys", state: "waiting", demand }]);
        expect(run.started()).toBe("");
        line.observe(reading, null);
        await expect.poll(run.started).toBe("held\n");
        // INF-1700: dash ended the hold at admission. A stale snapshot could pass
        // until the line checked the group, so witness that real check while the
        // journey is still waiting for its release file, even on an idle host.
        groupExists.mockClear();
        await expect
          .poll(() => runs().length === 0 || groupExists.mock.calls.length > 0)
          .toBe(true);
        expect(runs()).toEqual([{ taskId: "journeys", state: "running", demand }]);
        expect(groupExists.mock.results.every(({ value }) => value === true)).toBe(true);
        run.release();
        expect(await run.exited).toBe(0);
        await expect.poll(runs).toEqual([]);
        expect(run.output()).toContain(heavyRunWords.asking("journeys", needs));
        expect(run.output()).toContain(heavyRunWords.admitted("journeys", needs));
        expect(run.output()).not.toContain(heavyRunWords.noLine);
      } finally {
        run.dispose();
      }
    },
  );

  // INF-1700: the dash watcher must keep the input pipe and terminate the
  // waiting process group when its gate dies, before admission can happen.
  it("a local heavy gate stopped while waiting gives its place back without admission", async () => {
    const { shell, runs } = await computerLine();
    const gate = start(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
import { passHold, takeHeavyRunPlace } from ${JSON.stringify(module)};
await takeHeavyRunPlace("journeys");
setInterval(() => {}, 60000);
`,
      ],
      shell("journeys"),
    );
    try {
      await expect
        .poll(runs)
        .toEqual([{ taskId: "journeys", state: "waiting", demand: declared("journeys") }]);
      gate.child.kill("SIGKILL");
      await gate.exited;
      await expect.poll(runs).toEqual([]);
      expect(gate.output()).not.toContain(heavyRunWords.admitted("journeys"));
    } finally {
      gate.child.kill("SIGKILL");
    }
  });

  it("a run that dies while it holds its place gives the place back", async () => {
    const { line, shell, runs } = await computerLine();
    line.observe(reading, null);
    const run = start(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
import { passHold, takeHeavyRunPlace } from ${JSON.stringify(module)};
await takeHeavyRunPlace("journeys", { log: (line) => console.log(line) });
setInterval(() => {}, 60000);
`,
      ],
      shell("journeys"),
    );
    try {
      await expect.poll(run.output).toContain(heavyRunWords.admitted("journeys"));
      expect(runs()).toEqual([
        { taskId: "journeys", state: "running", demand: declared("journeys") },
      ]);
      run.child.kill("SIGKILL");
      await run.exited;
      await expect.poll(runs).toEqual([]);
    } finally {
      run.child.kill("SIGKILL");
    }
  });

  it("a gate inside a run that declared its needs rides that run's hold, and fails when the run declared less", async () => {
    const { line, shell, runs } = await computerLine();
    line.observe(reading, null);
    const program = `
import { passHold, takeHeavyRunPlace } from ${JSON.stringify(module)};
const quiet = { log: () => {} };
const journeys = await takeHeavyRunPlace("journeys", quiet);
const phone = await takeHeavyRunPlace("phone", quiet).then(() => "admitted", (error) => error.message);
console.log(JSON.stringify({ journeys: "admitted", phone }));
process.stdin.resume();
process.stdin.once("end", () => journeys.close());
`;
    const { processors, memoryMib } = HEAVY_RUN_NEEDS.journeys;
    // The person declared the journeys' needs for the whole run.
    const outer = start(
      join(axiBin, LOAD_COMMAND),
      [
        "run",
        "--processors",
        `${processors}`,
        "--memory-mib",
        `${memoryMib}`,
        "--",
        process.execPath,
        "--input-type=module",
        "-e",
        program,
      ],
      shell("outer"),
    );
    try {
      await expect.poll(outer.output).toContain('"phone"');
      const answer = JSON.parse(outer.output().trim().split("\n").at(-1) as string);
      expect(answer.journeys).toBe("admitted");
      expect(answer.phone).toContain("outer run declared less");
      // The gate inside added no place of its own.
      expect(runs()).toEqual([{ taskId: "outer", state: "running", demand: declared("journeys") }]);
      outer.child.stdin.end();
      expect(await outer.exited).toBe(0);
      await expect.poll(runs).toEqual([]);
    } finally {
      outer.child.kill("SIGKILL");
    }
  });
});

describe("a local heavy run whose shell has no load line", () => {
  it("starts at once and says so, asking no line, for each way a shell has none", async () => {
    const { shell, runs } = await computerLine();
    const commandOnly = { ...withoutLoadLine(hostEnv()) };
    commandOnly.PATH = [axiBin, commandOnly.PATH].join(delimiter);
    for (const name of [AXI_ADDRESS_ENV, AXI_KEY_ENV, AXI_VERSION_ENV]) delete commandOnly[name];
    const shells: Record<string, NodeJS.ProcessEnv> = {
      "no load command": withoutLoadLine(hostEnv()),
      "the command with no task channel": commandOnly,
      "a task the app gives no line": shell("plain", false),
    };
    for (const env of Object.values(shells)) {
      delete env.CI;
      for (const kind of ["phone", "journeys"] as const) {
        const told: string[] = [];
        const place = await takeHeavyRunPlace(kind, { env, log: (line) => told.push(line) });
        place.close();
        expect(told).toEqual([heavyRunWords.noLine]);
      }
    }
    expect(runs()).toEqual([]);
  });

  it("a local journey run from a task the app gives no line starts its tests at once", async () => {
    const { shell, runs } = await computerLine();
    const run = journeyRun(shell("plain", false));
    try {
      // The line never sees the run, and nothing else holds it back.
      await expect.poll(run.started).toBe("held\n");
      expect(runs()).toEqual([]);
      run.release();
      expect(await run.exited).toBe(0);
      expect(run.output()).toContain(heavyRunWords.noLine);
      expect(run.output()).not.toContain(heavyRunWords.asking("journeys"));
    } finally {
      run.dispose();
    }
  });

  // INF-1823: the placement line already owns the borrowed VM's share.
  it.each(["phone", "journeys"] as const)(
    "%s rides a borrowed place without asking the line",
    async (kind) => {
      const { shell, runs } = await computerLine();
      const told: string[] = [];
      const place = await takeHeavyRunPlace(kind, {
        env: { ...shell(kind), CI: "", BORROWED_PLACE: "mini-vm2" },
        log: (line) => told.push(line),
      });
      place.close();
      expect(told).toEqual([heavyRunWords.borrowed("mini-vm2")]);
      expect(runs()).toEqual([]);
    },
  );

  it("asks no line in CI", async () => {
    const { shell, runs } = await computerLine();
    const told: string[] = [];
    const place = await takeHeavyRunPlace("phone", {
      env: { ...shell("phone"), CI: "true" },
      log: (line) => told.push(line),
    });
    place.close();
    expect(told).toEqual([]);
    expect(runs()).toEqual([]);
  });
});

/** Scratch git repository shaped for `scripts/check-changed.ts` scope tests (none, typecheck, full). */
function checkChangedRepo() {
  const dir = scratchDir("infinitary-heavy-check-changed-");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const commit = (message: string) => {
    git("add", "--all");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  write("package.json", JSON.stringify({ scripts: { check: "" } }));
  // check:changed sizes its place from the files this configuration has Biome read.
  write("biome.json", readFileSync("biome.json", "utf8"));
  write("src/other.ts", "export const a = 1;\n");
  write("src/branch.ts", "export const b = 1;\n");
  const start = commit("chore: start");
  git("checkout", "-q", "-b", "work");
  write("src/branch.ts", "export const b = 2;\n");
  commit("fix: branch edit");
  recordProof(start, workingTree(dir), dir);
  return { dir, git, write, commit };
}

// INF-9271 part 1 (captain choice `run_size = up-to-four`): repo check and test commands
// ask the load line themselves within 4 processors, Vitest runs within 2 (INF-10863,
// captain choice `vitest-two`), ride an outer hold without asking,
// and leave CI, BORROWED_PLACE and no-line shells unchanged.
/** Whether the process `pid` is now the bare waiter `takeHeavyRunPlace` becomes, and whether an esbuild service runs under it. */
function waitingProcess(pid: number): { waiter: boolean; esbuild: boolean } {
  const rows = processTable();
  const tree = new Set([pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows)
      if (tree.has(row.ppid) && !tree.has(row.pid)) {
        tree.add(row.pid);
        grew = true;
      }
  }
  const own = rows.find((row) => row.pid === pid)?.command ?? "";
  return {
    waiter: own.includes(join("scripts", "heavy-run-place.ts")) && own.includes("--wait-as-hold"),
    esbuild: rows.some(
      (row) => tree.has(row.pid) && /[/\\]esbuild(\.exe)? --service/.test(row.command),
    ),
  };
}

/**
 * Counts the times a Vitest start runs vitest.config.ts: Vite imports each run's bundled copy, a new
 * `vitest.config.ts.timestamp-*` file. The options go in the environment, which each start inherits.
 */
function configRunCounter() {
  const dir = scratchDir("infinitary-heavy-config-runs-");
  const log = join(dir, "runs.log");
  writeFileSync(log, "");
  const hook = join(dir, "count.mjs");
  writeFileSync(
    hook,
    `import { appendFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  load(url, context, next) {
    if (/\\/vitest\\.config\\.ts\\.timestamp-/.test(url)) appendFileSync(${JSON.stringify(log)}, "run\\n");
    return next(url, context);
  },
});
`,
  );
  return {
    NODE_OPTIONS: `--import=${pathToFileURL(hook).href}`,
    runs: () => readFileSync(log, "utf8").split("\n").filter(Boolean).length,
  };
}

describe("repo checks and local Vitest runs in this computer's load line", () => {
  // INF-16200: check:changed asked 2048 MiB for one lane while a full check of a 4-file change measured 3557 MiB,
  // so the line admitted other runs into memory the check already used; pnpm typecheck asked the same 2048 MiB.
  describe("the memory check:changed and pnpm typecheck ask", () => {
    // Peaks the line's end line named for bare runs in crew sessions on the Mac mini from 16 to 20 December 2026
    // (INF-16200): what 19 runs in 20 of each place stayed within.
    const measured = [
      {
        run: "a typecheck-only check:changed",
        needs: checkChangedNeeds("typecheck", 0),
        runs: 22,
        p95Mib: 3899,
      },
      {
        run: "a full check:changed linting 4 files",
        needs: checkChangedNeeds("full", 4),
        runs: 373,
        p95Mib: 3824,
      },
      {
        run: "a full check:changed linting 100 files",
        needs: checkChangedNeeds("full", 100),
        runs: 35,
        p95Mib: 4398,
      },
      { run: "pnpm typecheck", needs: HEAVY_RUN_NEEDS.typecheck, runs: 15, p95Mib: 3510 },
    ];

    it.each(measured)(
      "$run asks what 19 in 20 of $runs such runs used, within half again that",
      ({ needs, p95Mib }) => {
        expect(needs?.memoryMib).toBeGreaterThanOrEqual(p95Mib);
        expect(needs?.memoryMib).toBeLessThanOrEqual(p95Mib * 1.5);
      },
    );
  });

  it("sizes check:changed scopes within 4 processors and Vitest workers within 2", () => {
    expect(LOCAL_RUN_MAX_PROCESSORS).toBe(4);
    expect(checkChangedNeeds("none", 0)).toBeUndefined();
    expect(checkChangedNeeds("typecheck", 0)).toEqual({ processors: 2, memoryMib: 4096 });
    // INF-10790 (INF-10719 fix 1): a full check linting few files asks one lane's place, so it
    // fits beside the runs a batch merge starts; a wide change keeps the 2-lane place.
    expect(FEW_LINT_FILES).toBe(40);
    expect(checkChangedNeeds("full", 1)).toEqual({ processors: 2, memoryMib: 4096 });
    expect(checkChangedNeeds("full", 40)).toEqual({ processors: 2, memoryMib: 4096 });
    expect(checkChangedNeeds("full", 41)).toEqual({ processors: 4, memoryMib: 5120 });
    expect(checkChangedLanes({ processors: 2, memoryMib: 2048 })).toBe(1);
    expect(checkChangedLanes({ processors: 4, memoryMib: 4096 })).toBe(2);
    expect(vitestRunNeeds(1)).toEqual({
      workers: 1,
      needs: { processors: 1, memoryMib: 4096 },
    });
    expect(vitestRunNeeds(2)).toEqual({
      workers: 2,
      needs: { processors: 2, memoryMib: 5120 },
    });
    expect(vitestRunNeeds(3)).toEqual({
      workers: 2,
      needs: { processors: 2, memoryMib: 5632 },
    });
    expect(vitestRunNeeds(12)).toEqual({
      workers: 2,
      needs: { processors: 2, memoryMib: 6656 },
    });
    expect(vitestRunNeeds(12, 1)).toEqual({
      workers: 1,
      needs: { processors: 1, memoryMib: 5120 },
    });
    expect(vitestRunNeeds(12, 8)).toEqual({
      workers: 2,
      needs: { processors: 2, memoryMib: 6656 },
    });
  });

  // INF-16170: pnpm test declared 1 GiB per worker and 1 GiB more, 3 GiB for two workers, while a run of
  // 33 files on two measured 7850 MiB, so the line admitted other runs beside it. The figures here were taken while the
  // line still counted resident memory on a Mac.
  describe("a local Vitest run's memory", () => {
    // Peaks on the Mac mini since each start runs the test config once, of files that start no whole core, as the line's end
    // line named them on Dec 24 or a sampler read the same way: other tasks' runs, a browser file and one with a 3.3 GiB
    // worker among the single files, and INF-17803's runs of 8, 32, 32 and 128 files drawn at random and of 320 quick ones.
    // The lightest runs stay out of the band, which leans to the heavier ones: 2,024 MiB for one file, 2,369 for 3 and
    // 4,034 for 41 small unit files.
    const measured = [
      { files: 1, workers: 1, peakMib: 2304 },
      { files: 1, workers: 1, peakMib: 2681 },
      { files: 1, workers: 1, peakMib: 2903 },
      { files: 1, workers: 1, peakMib: 3212 },
      { files: 1, workers: 1, peakMib: 3228 },
      { files: 1, workers: 1, peakMib: 3772 },
      { files: 1, workers: 1, peakMib: 3999 },
      { files: 1, workers: 1, peakMib: 4006 },
      { files: 1, workers: 1, peakMib: 4353 },
      { files: 1, workers: 1, peakMib: 4961 },
      { files: 3, workers: 2, peakMib: 4920 },
      { files: 5, workers: 2, peakMib: 6263 },
      { files: 6, workers: 2, peakMib: 5148 },
      { files: 7, workers: 2, peakMib: 3627 },
      { files: 8, workers: 1, peakMib: 5308 },
      { files: 8, workers: 2, peakMib: 3923 },
      { files: 12, workers: 2, peakMib: 4849 },
      { files: 32, workers: 2, peakMib: 5612 },
      { files: 32, workers: 2, peakMib: 5869 },
      { files: 35, workers: 2, peakMib: 4746 },
      { files: 128, workers: 2, peakMib: 6895 },
      { files: 320, workers: 2, peakMib: 6141 },
    ];

    it.each(measured)(
      "declares close to the $peakMib MiB a run of $files files on $workers workers measured",
      ({ files, workers, peakMib }) => {
        const { needs } = vitestRunNeeds(files, workers);
        expect(needs.processors).toBe(workers);
        // Runs of one file measured 2 to 4.8 GiB and runs of 3 to 12 files 2.3 to 6.1 GiB by which files ran; the
        // declaration leans to the heavier runs without asking every run's highest.
        expect(needs.memoryMib).toBeGreaterThanOrEqual(peakMib * 0.65);
        expect(needs.memoryMib).toBeLessThanOrEqual(peakMib * 1.8);
      },
    );

    it("grows with the files, within 2 processors and what a 16 GiB computer gives one run", () => {
      const most = vitestRunNeeds(Number.POSITIVE_INFINITY).needs;
      expect(most.processors).toBe(2);
      for (const workers of [1, 2, 8]) {
        let last = 0;
        for (let count = 1; count <= 2000; count++) {
          const { needs } = vitestRunNeeds(count, workers);
          expect(needs.memoryMib).toBeGreaterThanOrEqual(last);
          expect(needs.processors).toBeLessThanOrEqual(most.processors);
          expect(needs.memoryMib).toBeLessThanOrEqual(most.memoryMib);
          last = needs.memoryMib;
        }
      }
      // The line refuses a declaration past installed memory less its margin, so pnpm test would never start there.
      expect(most.memoryMib * 1024 ** 2).toBeLessThanOrEqual(
        emptyCapacity(8, 16 * 1024 ** 3).memoryBytes,
      );
    });

    // INF-17598: a run holding core.boot.test.ts or worktreeSeeds.integration.test.ts asks at least what it measures. The
    // highest peak of each run on the Mac mini on Dec 24, each file passing; the last is a run of INF-17716's, and the two
    // of its six files that start the whole core.
    const BOOT = "src/core/core.boot.test.ts";
    const WIRING = "src/core/core.wiring.test.ts";
    const SEEDS = "src/core/workspace/worktreeSeeds.integration.test.ts";
    const wholeCoreRuns = [
      { files: 1, workers: 1, held: [BOOT], peakMib: 6298 },
      { files: 1, workers: 1, held: [WIRING], peakMib: 6154 },
      { files: 2, workers: 1, held: [BOOT, SEEDS], peakMib: 6197 },
      {
        files: 6,
        workers: 2,
        held: [
          "src/core/core.lineWait.test.ts",
          "src/core/core.loadSchedulerOff.integration.test.ts",
        ],
        peakMib: 9993,
      },
    ];

    it.each(wholeCoreRuns)(
      "asks at least the $peakMib MiB a run of $files files on $workers workers holding $held measured",
      ({ files, workers, held, peakMib }) => {
        const { needs } = vitestRunNeeds(files, workers, undefined, wholeCoreFiles(held));
        expect(needs.processors).toBe(workers);
        expect(needs.memoryMib).toBeGreaterThanOrEqual(peakMib);
        expect(needs.memoryMib).toBeLessThanOrEqual(peakMib * 1.8);
        // A folder or a name filter can match the same files, so it asks no less.
        const folder = vitestArgsSize(["src/core", `--maxWorkers=${workers}`], repoRoot);
        expect(
          vitestRunNeeds(folder.files, folder.maxWorkers, undefined, folder.wholeCores).needs
            .memoryMib,
        ).toBeGreaterThanOrEqual(peakMib);
      },
    );

    // INF-17598: new test files that start the whole core arrive with other changes (INF-17229's among them), so the
    // sizing has to pick one up without being edited.
    it("counts a new test file that starts the whole core, itself or through its helper, and none that only names its type or stands in for it", () => {
      const folder = scratchDir("infinitary-heavy-vitest-file-");
      const sourceOf = (path: string) => readFileSync(join(repoRoot, path), "utf8");
      const counted = (like: string, named: string, form: string) => {
        const source = sourceOf(like);
        expect(source.split(named)).toHaveLength(2);
        const file = join(folder, "new.test.ts");
        writeFileSync(file, source.replace(named, form));
        return wholeCoreFiles([file]);
      };
      const own = 'import { type Core, startCore } from "./index";';
      for (const form of [
        own,
        'import { startCore } from "@core/index";',
        'import {\n  type Core,\n  startCore,\n  type StartOptions,\n} from "./index";',
        'import { startCore as start } from "./index";',
      ])
        expect(counted(WIRING, own, form), form).toBe(1);
      for (const form of [
        'import type { startCore } from "./index";',
        'import { type Core, type startCore } from "./index";',
        "const startCore = vi.fn();",
      ])
        expect(counted(WIRING, own, form), form).toBe(0);

      const phone = "tests/phone-control-answer.test.ts";
      const helped = 'import { startPhoneHome } from "./helpers/phoneHome";';
      mkdirSync(join(folder, "helpers"));
      writeFileSync(
        join(folder, "helpers", "phoneHome.ts"),
        sourceOf("tests/helpers/phoneHome.ts"),
      );
      expect(counted(phone, helped, helped)).toBe(1);
      expect(counted(phone, helped, helped.replace("import", "import type"))).toBe(0);
      expect(wholeCoreFiles(["src/main/shell.beside.test.ts", "tests/no-such.test.ts"])).toBe(0);
    });

    // Formal verification, bounded check: every file count up to 2000 on one and two workers, none, one or two of the
    // files starting the whole core, and a run whose files are not known, on computers of 8 to 64 GiB, each with no crew
    // ceiling, the crew's ceiling for a small app and for an app at its largest share.
    it("never asks past what the line gives one run, and asks its whole measure wherever it fits", () => {
      const MIB = 1024 ** 2;
      const widest = vitestRunNeeds(Number.POSITIVE_INFINITY).needs.memoryMib;
      const counts = [...Array.from({ length: 2000 }, (_, at) => at + 1), Number.POSITIVE_INFINITY];
      const wrong: string[] = [];
      for (const gib of [8, 12, 16, 24, 32, 64]) {
        const total = gib * 1024 ** 3;
        for (const ceiling of [
          undefined,
          crewCeiling(total).ceilingBytes,
          crewCeiling(total, total).ceilingBytes,
        ]) {
          const mostMib = oneRunMostMib(total, ceiling);
          const most = Math.min(
            emptyCapacity(8, total).memoryBytes,
            ceiling ?? Number.POSITIVE_INFINITY,
          );
          for (const cores of [0, 1, 2]) {
            for (const workers of [1, 2]) {
              for (const count of counts) {
                if (cores > count) continue;
                const fewer = Math.max(0, cores - 1);
                const less = vitestRunNeeds(count, workers, undefined, fewer).needs.memoryMib;
                const whole = vitestRunNeeds(count, workers, undefined, cores).needs.memoryMib;
                // The second worker's whole core counts as much as the first's, to the step the ask is rounded to.
                const none = vitestRunNeeds(count, workers).needs.memoryMib;
                const inFull =
                  cores < 2 || workers < 2 || Math.abs(whole - less - (less - none)) <= 256;
                const sized = vitestRunNeeds(count, workers, mostMib, cores);
                const fits = whole * MIB <= most;
                const asks = sized.needs.memoryMib;
                // The line's words name whole 256 MiB steps.
                const stepsBelow = Math.floor(most / MIB / 256) * 256;
                if (
                  whole < less ||
                  !inFull ||
                  whole > widest ||
                  asks * MIB > most ||
                  asks !== (fits ? whole : stepsBelow) ||
                  sized.measuredMib !== (fits ? undefined : whole)
                )
                  wrong.push(
                    `${count} files on ${workers} workers holding ${cores} whole cores, ${gib} GiB, ceiling ${ceiling}: asks ${asks} MiB of ${whole}`,
                  );
              }
            }
          }
        }
      }
      expect(wrong).toEqual([]);
    });
  });

  it("check:changed asks nothing when its scope is none", async () => {
    const { shell, runs } = await computerLine();
    const repo = checkChangedRepo();
    const run = start(
      process.execPath,
      [join(repoRoot, "scripts", "check-changed.ts")],
      shell("check-none"),
      false,
      repo.dir,
    );
    expect(await run.exited).toBe(0);
    expect(runs()).toEqual([]);
    expect(run.output()).toContain("nothing changed since");
    expect(run.output()).not.toContain("Asking this computer's load line");
  });

  it("check:changed asks its small typecheck place after a non-overlapping rebase", async () => {
    const { shell, runs } = await computerLine();
    const repo = checkChangedRepo();
    repo.git("checkout", "-q", "main");
    repo.write("src/other.ts", "export const a = 2;\n");
    repo.commit("chore: main moves");
    repo.git("checkout", "-q", "work");
    repo.git("rebase", "-q", "main");
    const needs = checkChangedNeeds("typecheck", 0);
    const run = start(
      process.execPath,
      [join(repoRoot, "scripts", "check-changed.ts")],
      shell("check-typecheck"),
      false,
      repo.dir,
    );
    try {
      await expect
        .poll(runs)
        .toEqual([
          { taskId: "check-typecheck", state: "waiting", demand: declared("check-changed", needs) },
        ]);
      expect(run.output()).toContain("only the typecheck runs");
      expect(run.output()).toContain(heavyRunWords.asking("check-changed", needs));
      run.child.kill("SIGKILL");
      await run.exited;
      await expect.poll(runs).toEqual([]);
    } finally {
      run.child.kill("SIGKILL");
    }
  });

  // INF-11058 fix 4 (captain: "wrapping never delays a command placing itself"): build and
  // typecheck take their own place, so a wrapper around either adds no wait of its own.
  it.each([
    { kind: "typecheck" as const, script: "typecheck.ts", args: ["--pretty"] },
    { kind: "build" as const, script: "build.ts", args: [] },
  ])(
    "$script asks the line for its own size before any work and leaves the line when stopped",
    async ({ kind, script, args }) => {
      const { shell, runs } = await computerLine();
      const run = start(
        process.execPath,
        [join(repoRoot, "scripts", script), ...args],
        shell(`own-${kind}`),
      );
      try {
        await expect.poll(runs).toEqual([
          {
            taskId: `own-${kind}`,
            state: "waiting",
            demand: declared(kind, HEAVY_RUN_NEEDS[kind]),
          },
        ]);
        expect(run.output()).toContain(heavyRunWords.asking(kind));
        run.child.kill("SIGKILL");
        await run.exited;
        await expect.poll(runs).toEqual([]);
      } finally {
        run.child.kill("SIGKILL");
      }
    },
  );

  // INF-10790 (INF-10719 fix 1): the place follows the files the check lints, counted by the script.
  it.each([
    { branchFiles: 1, needs: checkChangedNeeds("full", 1) },
    { branchFiles: 41, needs: checkChangedNeeds("full", 41) },
  ])(
    "check:changed --full linting $branchFiles file(s) asks $needs.processors processors and leaves the line when stopped",
    async ({ branchFiles, needs }) => {
      const { shell, runs } = await computerLine();
      const repo = checkChangedRepo();
      for (let file = 1; file < branchFiles; file++)
        repo.write(`src/wide${file}.ts`, `export const w = ${file};\n`);
      if (branchFiles > 1) repo.commit("feat: wide change");
      const run = start(
        process.execPath,
        [join(repoRoot, "scripts", "check-changed.ts"), "--full"],
        shell("check-full"),
        false,
        repo.dir,
      );
      try {
        await expect
          .poll(runs)
          .toEqual([
            { taskId: "check-full", state: "waiting", demand: declared("check-changed", needs) },
          ]);
        expect(run.output()).toContain(`check:changed: ${branchFiles} changed file(s)`);
        expect(run.output()).toContain(heavyRunWords.asking("check-changed", needs));
        run.child.kill("SIGKILL");
        await run.exited;
        await expect.poll(runs).toEqual([]);
      } finally {
        run.child.kill("SIGKILL");
      }
    },
  );

  it("a local vitest run asks the line sized to its files before workers start and releases on exit", {
    timeout: COLD_VITEST_BUDGET_MS,
  }, async () => {
    const { line, shell, runs } = await computerLine();
    const needs = vitestRunNeeds(1).needs;
    const configRuns = configRunCounter();
    const env: NodeJS.ProcessEnv = {
      ...shell("vitest-one"),
      TMPDIR: scratchDir("infinitary-heavy-vitest-tmp-"),
      NODE_OPTIONS: configRuns.NODE_OPTIONS,
    };
    delete env.INFINITARY_UNIT_TEMP_ROOT_OWNED;
    const run = start(
      process.execPath,
      [join(repoRoot, "node_modules", "vitest", "vitest.mjs"), "run", "tests/job-cores.test.ts"],
      env,
    );
    try {
      await expect
        .poll(runs)
        .toEqual([{ taskId: "vitest-one", state: "waiting", demand: declared("vitest", needs) }]);
      // INF-16298: waiting, the run holds no Vitest runner or esbuild service, only the bare waiter.
      await expect
        .poll(() => waitingProcess(run.child.pid as number))
        .toEqual({ waiter: true, esbuild: false });
      // INF-17470: every project ran the whole config again, seven runs a start that each compiled
      // every language's catalog, so this case outgrew its limit as the languages grew.
      expect(configRuns.runs()).toBe(1);
      line.observe(reading, null);
      expect(await run.exited).toBe(0);
      await expect.poll(runs).toEqual([]);
      expect(configRuns.runs()).toBe(2);
      expect(run.output()).toContain(heavyRunWords.asking("vitest", needs));
      expect(run.output()).toContain(heavyRunWords.admitted("vitest", needs));
    } finally {
      run.child.kill("SIGKILL");
    }
  });

  // INF-17598: either way to start it, a run of two files that start the whole core asks at least the 9993 MiB two of
  // them at once measured, or the most this computer's line gives one run.
  it.each([
    { name: "pnpm test", program: join("scripts", "vitest-run.ts"), args: [] },
    {
      name: "a direct vitest run",
      program: join("node_modules", "vitest", "vitest.mjs"),
      args: ["run"],
    },
  ])(
    "$name of two files that start the whole core asks the line for at least the memory two measured",
    {
      timeout: COLD_VITEST_BUDGET_MS,
    },
    async ({ program, args }) => {
      const { shell, runs } = await computerLine();
      const env: NodeJS.ProcessEnv = {
        ...shell("whole-cores"),
        TMPDIR: scratchDir("infinitary-heavy-vitest-tmp-"),
      };
      delete env.INFINITARY_UNIT_TEMP_ROOT_OWNED;
      const run = start(
        process.execPath,
        [
          join(repoRoot, program),
          ...args,
          "src/core/core.lineWait.test.ts",
          "src/core/core.loadSchedulerOff.integration.test.ts",
        ],
        env,
      );
      try {
        // The line is given no reading, so the run waits and starts none of the file's cores.
        await expect.poll(runs).toHaveLength(1);
        const [asked] = runs();
        expect(asked).toMatchObject({ taskId: "whole-cores", state: "waiting" });
        expect(asked?.demand.memoryBytes).toBeGreaterThanOrEqual(
          Math.min(9993, oneRunMostMib()) * 1024 ** 2,
        );
      } finally {
        run.child.kill("SIGKILL");
        await run.exited;
      }
    },
  );

  // INF-11500: a self-placing run held its place with a group that ran only `cat`, so the line
  // measured about 3 MB there and reserved the whole declaration beside work it already read as
  // used. The run's own work is now the hold's program, in the group the line measures.
  it("a self-placing run does its work as its own hold's program, in the held process group", async () => {
    const { line, shell, runs } = await computerLine();
    line.observe(reading, null);
    const program = `
import { execFileSync } from "node:child_process";
import { takeHeavyRunPlace, thisRun } from ${JSON.stringify(module)};
const place = await takeHeavyRunPlace("build", { rerun: thisRun(), log: (line) => console.log(line) });
const group = execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }).trim();
console.log(JSON.stringify({ hold: place.hold, needs: place.needs, group: Number(group) }));
process.stdin.resume();
`;
    const run = start(process.execPath, ["--input-type=module", "-e", program], shell("own-build"));
    try {
      await expect.poll(run.output).toContain('"group"');
      const answer = JSON.parse(
        run
          .output()
          .split("\n")
          .find((text) => text.startsWith("{")) as string,
      );
      const [held] = line.forTask("own-build").groups();
      expect(held?.state).toBe("running");
      expect(answer).toEqual({ hold: held?.id, needs: HEAVY_RUN_NEEDS.build, group: held?.pid });
      expect(runs()).toEqual([
        { taskId: "own-build", state: "running", demand: declared("build") },
      ]);
      // The asking process and its payload each say their part once.
      expect(run.output().split(heavyRunWords.asking("build")).length).toBe(2);
      expect(run.output().split(heavyRunWords.admitted("build")).length).toBe(2);
      // Stopping the asking process ends the payload and gives the place back.
      run.child.kill("SIGKILL");
      await run.exited;
      await expect.poll(runs).toEqual([]);
    } finally {
      run.child.kill("SIGKILL");
    }
  });

  // INF-16298: unit-repeats waited in line holding the 1.69 GB its test selection took, so with
  // over 100 runs waiting that memory kept the line held for pressure while nothing ran.
  it("a self-placing run waiting in line holds none of the memory it sized itself with", async () => {
    const { line, shell, runs } = await computerLine();
    const needs = { processors: 2, memoryMib: 15_360 };
    const sizingMib = 512;
    const program = `
import { takeHeavyRunPlace, thisRun } from ${JSON.stringify(module)};
const selection = Buffer.alloc(${sizingMib} * 1024 ** 2, 1);
await takeHeavyRunPlace("unit-repeats", { needs: ${JSON.stringify(needs)}, rerun: thisRun() });
console.log("ran with", selection.length);
`;
    const run = start(process.execPath, ["--input-type=module", "-e", program], shell("lean-wait"));
    try {
      await expect
        .poll(runs)
        .toEqual([
          { taskId: "lean-wait", state: "waiting", demand: declared("unit-repeats", needs) },
        ]);
      const pid = run.child.pid as number;
      expect(waitingProcess(pid).waiter).toBe(true);
      const rssMib =
        Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" })) / 1024;
      expect(rssMib).toBeLessThan(sizingMib / 2);
      // Admitted, the run starts again inside its hold with the same program and declaration.
      line.observe(reading, null);
      expect(await run.exited).toBe(0);
      await expect.poll(runs).toEqual([]);
      expect(run.output()).toContain(`ran with ${sizingMib * 1024 ** 2}`);
      expect(run.output().split(heavyRunWords.asking("unit-repeats", needs)).length).toBe(2);
      expect(run.output()).toContain(heavyRunWords.admitted("unit-repeats", needs));
    } finally {
      run.child.kill("SIGKILL");
    }
  });

  it("pnpm test asks the line before Vitest starts and runs Vitest as its hold's program", {
    timeout: COLD_VITEST_BUDGET_MS,
  }, async () => {
    const { line, shell, runs } = await computerLine();
    const needs = vitestRunNeeds(1).needs;
    const env: NodeJS.ProcessEnv = {
      ...shell("pnpm-test"),
      TMPDIR: scratchDir("infinitary-heavy-vitest-tmp-"),
    };
    delete env.INFINITARY_UNIT_TEMP_ROOT_OWNED;
    const vitestIn = (group: number) =>
      processTable().some(
        (row) =>
          row.pgid === group &&
          row.command.startsWith(`${process.execPath} `) &&
          row.command.includes("vitest.mjs run"),
      );
    const run = start(
      process.execPath,
      [join(repoRoot, "scripts", "vitest-run.ts"), "tests/job-cores.test.ts"],
      env,
    );
    try {
      await expect
        .poll(runs)
        .toEqual([{ taskId: "pnpm-test", state: "waiting", demand: declared("vitest", needs) }]);
      const [waiting] = line.forTask("pnpm-test").groups();
      // Waiting, the run holds no Vitest: its group has only the waiting wrapper.
      expect(vitestIn(waiting?.pid as number)).toBe(false);
      expect(run.output()).toContain(heavyRunWords.asking("vitest", needs));
      line.observe(reading, null);
      let seen = false;
      await expect
        .poll(
          () => {
            const [held] = line.forTask("pnpm-test").groups();
            seen ||= held !== undefined && vitestIn(held.pid);
            return seen || runs().length === 0;
          },
          { interval: 50 },
        )
        .toBe(true);
      expect(await run.exited).toBe(0);
      expect(seen).toBe(true);
      await expect.poll(runs).toEqual([]);
      expect(run.output()).toContain(heavyRunWords.admitted("vitest", needs));
    } finally {
      run.child.kill("SIGKILL");
    }
  });

  it("pnpm test sizes its place from the test files its arguments name", () => {
    expect(vitestArgsSize(["tests/job-cores.test.ts"], repoRoot)).toEqual({ files: 1 });
    expect(
      vitestArgsSize(
        [
          "tests/job-cores.test.ts",
          "-t",
          "a name",
          "--project=unit",
          "tests/heavy-run-place.test.ts",
        ],
        repoRoot,
      ),
    ).toEqual({ files: 2 });
    // A directory, a name filter or no filter can match any number of files.
    expect(vitestArgsSize(["tests"], repoRoot).files).toBe(Number.POSITIVE_INFINITY);
    expect(vitestArgsSize(["job-cores"], repoRoot).files).toBe(Number.POSITIVE_INFINITY);
    expect(vitestArgsSize(["--project", "unit"], repoRoot).files).toBe(Number.POSITIVE_INFINITY);
    expect(vitestArgsSize(["--maxWorkers", "1"], repoRoot)).toEqual({
      files: Number.POSITIVE_INFINITY,
      maxWorkers: 1,
    });
    expect(vitestArgsSize(["--maxWorkers=50%"], repoRoot).maxWorkers).toBeUndefined();
    // INF-17598: a file that starts the whole core is known from any folder and beside others.
    expect(vitestArgsSize(["core.boot.test.ts"], join(repoRoot, "src", "core"))).toEqual({
      files: 1,
      wholeCores: 1,
    });
    expect(
      vitestArgsSize(["tests/job-cores.test.ts", "src/core/core.boot.test.ts"], repoRoot),
    ).toEqual({ files: 2, wholeCores: 1 });
  });

  it("a nested repo check or vitest run rides INFINITARY_LOAD_HOLD without asking the line, saying when an outside wrapper holds it", async () => {
    const { line, shell, runs } = await computerLine();
    line.observe(reading, null);
    const program = `
import { passHold, takeHeavyRunPlace } from ${JSON.stringify(module)};
const told = [];
const log = (line) => told.push(line);
const check = await takeHeavyRunPlace("check-changed", { log });
const repeats = await takeHeavyRunPlace("unit-repeats", { log });
const vitest = await takeHeavyRunPlace("vitest", { log });
Object.assign(process.env, passHold(process.env.INFINITARY_LOAD_HOLD));
const passed = await takeHeavyRunPlace("vitest", { log });
passed.close();
console.log(JSON.stringify({
  hold: process.env.INFINITARY_LOAD_HOLD,
  holds: [check.hold, repeats.hold, vitest.hold],
  needs: [check.needs ?? null, repeats.needs ?? null, vitest.needs ?? null],
  told,
}));
check.close();
repeats.close();
vitest.close();
`;
    const outer = start(
      join(axiBin, LOAD_COMMAND),
      [
        "run",
        "--processors",
        "4",
        "--memory-mib",
        "4096",
        "--",
        process.execPath,
        "--input-type=module",
        "-e",
        program,
      ],
      shell("outer"),
    );
    try {
      expect(await outer.exited).toBe(0);
      // The wrapper's peak line follows the program's answer on standard error.
      const answer = JSON.parse(
        outer
          .output()
          .split("\n")
          .findLast((line) => line.startsWith("{")) as string,
      );
      expect(answer.hold).toBeTruthy();
      expect(answer.holds).toEqual([answer.hold, answer.hold, answer.hold]);
      expect(answer.needs).toEqual([null, null, null]);
      expect(answer.told).toEqual([
        heavyRunWords.wrapped("check-changed"),
        heavyRunWords.wrapped("unit-repeats"),
        heavyRunWords.wrapped("vitest"),
        heavyRunWords.held(answer.hold),
      ]);
      await expect.poll(runs).toEqual([]);
    } finally {
      outer.child.kill("SIGKILL");
    }
  });
  // INF-9323's approved plan, part repo-checks-unwrapped: a crewmate who wraps
  // check:changed in a larger declaration sees in its output that the check
  // takes its own, smaller place.
  it("a check:changed wrapped in infinitary-load-axi run says it takes its own place and names its size", async () => {
    const { line, shell, runs } = await computerLine();
    line.observe(reading, null);
    const repo = checkChangedRepo();
    repo.git("checkout", "-q", "main");
    repo.write("src/other.ts", "export const a = 2;\n");
    repo.commit("chore: main moves");
    repo.git("checkout", "-q", "work");
    repo.git("rebase", "-q", "main");
    const run = start(
      join(axiBin, LOAD_COMMAND),
      [
        "run",
        "--processors",
        "6",
        "--memory-mib",
        "8192",
        "--",
        process.execPath,
        join(repoRoot, "scripts", "check-changed.ts"),
      ],
      shell("wrapped-check"),
      false,
      repo.dir,
    );
    try {
      await run.exited;
      expect(run.output()).toContain("only the typecheck runs");
      const said = run
        .output()
        .split("\n")
        .filter((text) => text.includes("takes its own place"));
      expect(said).toEqual([
        `pnpm check:changed takes its own place in this computer's load line (2 processors and ${checkChangedNeeds("typecheck", 0)?.memoryMib} MiB at most); ` +
          `run it directly, without ${LOAD_COMMAND} run, whose hold it rides now and which declares more than it needs.`,
      ]);
      expect(run.output()).not.toContain("Asking this computer's load line");
      await expect.poll(runs).toEqual([]);
    } finally {
      run.child.kill("SIGKILL");
    }
  });
});

/** Whether a process is still running: a zombie waiting for its parent to read its status has ended. */
function running(pid: number): boolean {
  const state = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], {
    encoding: "utf8",
  }).stdout.trim();
  return state !== "" && !state.startsWith("Z");
}

/**
 * A self-placed run's program as `pnpm test:repeats` has it: the runner takes its
 * place, then waits blocked in `spawnSync` on a child that starts a child of its
 * own, as the repeat script waits on Vitest and Vitest on its workers. Each says
 * its process number when it starts.
 */
function selfPlacedRun() {
  const grandchild = "console.log('grandchild ' + process.pid); setInterval(() => {}, 60000)";
  const child = `console.log('child ' + process.pid); require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'inherit' }); setInterval(() => {}, 60000)`;
  return `
import { spawnSync } from "node:child_process";
import { takeHeavyRunPlace } from ${JSON.stringify(module)};
const place = await takeHeavyRunPlace("unit-repeats", { log: (line) => console.log(line) });
console.log("runner " + process.pid);
spawnSync(process.execPath, ["-e", ${JSON.stringify(child)}], { stdio: "inherit" });
place.close();
console.log("runner went on");
`;
}

const pidsOf = (output: string) =>
  ["runner", "child", "grandchild"].map((name) =>
    Number(new RegExp(`^${name} (\\d+)$`, "m").exec(output)?.[1]),
  );

/**
 * INF-11464: a cancelled `pnpm test:repeats` left its repeat script and Vitest
 * running and writing results after the line had let its place go, since the
 * place-keeping program it held was all the cancel stopped.
 * Fixture: the real task channel, native wrappers and supervisor over a
 * disposable line, a runner blocked on a child with a child of its own, and
 * the crewmate's own `infinitary-load-axi cancel`.
 * Failure: a runner, child or grandchild still running when the line finds the
 * place's group ended, a cancel needing the kill, or a place closed by its run
 * stopping the run that closed it.
 */
describe("a self-placed run's place in this computer's load line", () => {
  it("a cancel stops the runner and the programs under it before the line lets the place go", async () => {
    const { line, shell, runs, groupExists } = await computerLine();
    line.observe(reading, null);
    const env = shell("repeats");
    const run = start(process.execPath, ["--input-type=module", "-e", selfPlacedRun()], env);
    try {
      // Admission and three program starts, on a computer that may be busy.
      await expect.poll(run.output, { timeout: 10_000 }).toMatch(/^grandchild \d+$/m);
      const pids = pidsOf(run.output());
      expect(pids.every(running)).toBe(true);
      const [held] = line.forTask("repeats").groups();
      if (!held) throw new Error("the run holds a place");
      // The line lets a place go once it finds the place's group ended.
      let stillRunning: number[] | undefined;
      groupExists.mockImplementation((group) => {
        const exists = loadGroupExists(group);
        if (!exists && group === held.pid) stillRunning ??= pids.filter(running);
        return exists;
      });
      const cancelled = await execFileAsync(join(axiBin, LOAD_COMMAND), ["cancel", held.id], {
        env,
        encoding: "utf8",
      });
      expect(cancelled.stdout).toContain(`cancelled: ${held.id}\nwas: running\nsignal: TERM`);
      expect(stillRunning).toEqual([]);
      expect(runs()).toEqual([]);
      expect(await run.exited).not.toBe(0);
      expect(run.output()).not.toContain("runner went on");
      expect(pids.filter(running)).toEqual([]);
    } finally {
      for (const pid of pidsOf(run.output())) if (pid && running(pid)) process.kill(pid, "SIGKILL");
    }
  });

  it("a run that lets its place go itself goes on", async () => {
    const { line, shell, runs } = await computerLine();
    line.observe(reading, null);
    const run = start(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
import { takeHeavyRunPlace } from ${JSON.stringify(module)};
const place = await takeHeavyRunPlace("unit-repeats", { log: (line) => console.log(line) });
place.close();
console.log("closed");
process.stdin.once("data", () => console.log("runner went on"));
`,
      ],
      shell("repeats"),
    );
    try {
      await expect.poll(run.output, { timeout: 10_000 }).toContain("closed");
      await expect.poll(runs, { timeout: 10_000 }).toEqual([]);
      run.child.stdin.end("go\n");
      expect(await run.exited).toBe(0);
      expect(run.output()).toContain("runner went on");
    } finally {
      run.child.kill("SIGKILL");
    }
  });
});

// INF-17773: the selected Mac journeys build the app inside their hold, so the hold
// must cover the build's needs, not only the journeys' that follow it.
it("sizes a selected Mac journey run to the larger of its build and its journeys", () => {
  const build = HEAVY_RUN_NEEDS.build;
  for (const workers of [1, 2, 4, 8]) {
    const journeys = journeyRunNeeds(workers);
    const needs = localMacJourneyNeeds(workers);
    expect(needs.memoryMib).toBe(Math.max(build.memoryMib, journeys.memoryMib));
    expect(needs.processors).toBe(Math.max(build.processors, journeys.processors));
  }
});
