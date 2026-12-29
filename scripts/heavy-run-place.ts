import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import type { Socket } from "node:net";
import { availableParallelism, totalmem } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { emptyCapacity } from "../src/core/placed/resourceCapacity.ts";
import { LOAD_COMMAND } from "../src/shared/loadCommand.ts";
import { PHONE_LANE_NEEDS } from "./phone-test-plan.ts";

/** INF-1621 piece 3 (INF-1664): a local heavy run declares its needs in the
 * load line of the computer it runs on (docs/heavy-runs.md) and holds them
 * until it ends. A shell whose app has no line starts the run at once, with
 * no other place to ask (INF-2137). The run says which path it took.
 */
export type HeavyRunNeeds = { processors: number; memoryMib: number };

export type HeavyRunPlace = {
  close(): void;
  /** The load-line hold this run owns or rides, when admitted to the line. */
  hold?: string;
  /** The needs granted by the line; undefined in CI, BORROWED_PLACE, no line, or when riding an outer hold. */
  needs?: HeavyRunNeeds;
};

export type HeavyRunKind =
  | "phone"
  | "journeys"
  | "check-changed"
  | "unit-repeats"
  | "vitest"
  | "typecheck"
  | "build";
export type CheckChangedScope = "none" | "typecheck" | "full";

/** INF-9271 captain choice (`run_size = up-to-four`): local repo checks ask at most 4 processors. */
export const LOCAL_RUN_MAX_PROCESSORS = 4;

/** INF-10863 captain choice (`vitest-two`): a busy shared load line starts 2-processor asks far sooner than 4. */
export const VITEST_RUN_MAX_PROCESSORS = 2;

/**
 * What a local Vitest run measured on the 14-core Mac mini since each start runs `vitest.config.ts` once, while
 * the line still counted summed resident memory there (INF-17803), of files that start no whole core: 2 to 4.3 GiB
 * for one file on one worker, and 4.8 GiB for one whose worker alone holds 3.3; 3.9 to 6 GiB for 8 to 33 files on one;
 * and on two, 2.3 to 6.1 GiB for 3 to 12 files, 3.9 to 5.7 for 32 to 41, 6.7 for 128 and 6 for 320 quick ones. A round
 * of `pnpm test:repeats` is one such run, so the same figures size both. Vitest's own process and the esbuild service
 * its projects' Vite servers share hold most of a small run. The figures lean to the heavier runs, since a run past its
 * declaration lets the line admit other runs beside it.
 */
const VITEST_RUNNER_MIB = 3072;
/** A worker's share after one file, */
const VITEST_WORKER_MIB = 1024;
/** what each doubling of the files it runs adds, */
const VITEST_WORKER_DOUBLING_MIB = 256;
/** and the most it reaches, after 64 files: the run of 320 measured no more than the one of 128. */
const VITEST_WORKER_MOST_MIB = 2560;

/**
 * What a worker holds while it runs a test file that starts the whole core: the core, and the esbuild service of the
 * record process it starts, together 3.5 to 4.4 GiB at the peak of a run. On the Mac mini one such file alone measured
 * 2.7 to 6.2 GiB, and runs with two at once up to 9.8 and 10.5 GiB, so each worker's is counted in full (INF-17598).
 */
const WHOLE_CORE_WORKER_MIB = 4096;

const repoRoot = resolve(import.meta.dirname, "..");
/** A value import of the core's own start; `import type`, `type startCore` and a shell's stand-in start none. */
const STARTS_WHOLE_CORE = /^import\s*\{(?:[^}]*,)?\s*startCore\s*(?:[,}]|as\s)/m;
/** A value import from a test helper, such as `tests/helpers/phoneHome.ts`, which starts the core for its tests. */
const FROM_HELPER = /^import\s+(?!type\s)[^;"]*?\sfrom\s+"(\.[^"]*\/helpers\/[^"]+)"/gm;

/**
 * How many of the test files start the whole core, known by their own import of its `startCore` or that of a helper
 * they import, so a new one is counted as it is written. Paths are absolute or in the repository; one that cannot be
 * read starts none. The count ends at the workers a run can have, which more files cannot raise: reading all 3,700 test
 * files takes most of a second.
 */
export function wholeCoreFiles(paths: Iterable<string>): number {
  let count = 0;
  for (const path of paths) {
    if (startsWholeCore(resolve(repoRoot, path))) count++;
    if (count === VITEST_RUN_MAX_PROCESSORS) break;
  }
  return count;
}

function startsWholeCore(file: string): boolean {
  const source = sourceOf(file);
  if (STARTS_WHOLE_CORE.test(source)) return true;
  return [...source.matchAll(FROM_HELPER)].some(([, helper = ""]) =>
    STARTS_WHOLE_CORE.test(sourceOf(`${resolve(dirname(file), helper)}.ts`)),
  );
}

function sourceOf(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * The most files a full `check:changed` lints and still asks the small place.
 * Lint time barely grows with the files (the adherence lint took 1.5 s on 1
 * renderer file and 2.2 s on 150 on the Mac mini; Biome 1.0 s on 200), so the
 * bound keeps the large place for wide changes, whose incremental typecheck
 * re-checks more. 40 holds about three changes in four on main (INF-10790).
 */
export const FEW_LINT_FILES = 40;

/**
 * What `pnpm check:changed` measured on the 14-core Mac mini from 16 to 20 December 2026, as the line's end line
 * named it (summed resident memory of the run's processes) in 430 crew runs: a rebase's typecheck alone a median
 * 3.5 GiB and at most 4 GiB over 22 runs, a full check in one lane a median 3 GiB, 3.7 GiB in 19 runs of 20 and
 * 4 GiB in 99 of 100 over 373, and a full check in two lanes a median 3.9 GiB and at most 4.6 GiB over 35. The
 * typecheck holds most of it, so one lane needs about what the typecheck alone does, and a second lane adds the
 * step it runs beside the typecheck, about 0.9 GiB at the median. A check past its declaration lets the line admit
 * other runs into memory it already uses, as 2 GiB for one lane did beside a check of 3.5 GiB (INF-16200), so the
 * figures below lean to the high end: one lane asks what 99 checks in 100 stayed within, and two lanes the most.
 */
const CHECK_CHANGED_ONE_LANE_MIB = 4096;
const CHECK_CHANGED_SECOND_LANE_MIB = 1024;
const CHECK_CHANGED_TWO_LANES: HeavyRunNeeds = {
  processors: LOCAL_RUN_MAX_PROCESSORS,
  memoryMib: CHECK_CHANGED_ONE_LANE_MIB + CHECK_CHANGED_SECOND_LANE_MIB,
};

/**
 * Needs for `scripts/check-changed.ts` after choosing its scope (INF-9271 part 1), memory as measured above:
 * - `none`: nothing runs, asks nothing.
 * - `typecheck`: warm incremental `tsrs -b` (measured 0.71 s at 1.38 avg processors on the Mac mini), 1 lane.
 * - `full` linting at most `FEW_LINT_FILES` files: 1 lane in 2 processors (INF-10790). Four idle
 *   processors were rarely free beside the runs a batch merge starts, so such a check waited a
 *   median 3.9 minutes in the Mac mini's line for a run of under a minute.
 * - `full` linting more: 2 lanes within 4 processors (measured 30.75 s at 2.86 avg processors on
 *   the Mac mini, 19.6 s at 3.8 on the MacBook Pro).
 */
export function checkChangedNeeds(scope: CheckChangedScope, lintFiles: number): HeavyRunNeeds | undefined {
  if (scope === "none") return undefined;
  if (scope === "typecheck" || lintFiles <= FEW_LINT_FILES)
    return { processors: 2, memoryMib: CHECK_CHANGED_ONE_LANE_MIB };
  return { ...CHECK_CHANGED_TWO_LANES };
}

/** Each `check:changed` lane uses ~2 processors; derive lane count from the granted place, not `jobCores()`. */
export function checkChangedLanes(needs: HeavyRunNeeds): number {
  return Math.max(1, Math.floor(needs.processors / 2));
}

/**
 * Worker count and load-line needs for a local Vitest run of `files` test files: its workers bounded to the file
 * count, any caller limit and `VITEST_RUN_MAX_PROCESSORS`, and memory close to what such a run measured, by its files
 * and how many of them start the whole core (`wholeCoreFiles`), but never more than `mostMib`, the most this computer's
 * line gives one run (`oneRunMostMib`), since the line refuses a run that asks more as one that could never start.
 * `measuredMib` names what such a run asks where it fits.
 */
export function vitestRunNeeds(
  files: number,
  maxWorkers?: number,
  mostMib = Number.POSITIVE_INFINITY,
  wholeCores = 0,
): { workers: number; needs: HeavyRunNeeds; measuredMib?: number } {
  const limit =
    maxWorkers !== undefined && maxWorkers > 0
      ? Math.min(maxWorkers, VITEST_RUN_MAX_PROCESSORS)
      : VITEST_RUN_MAX_PROCESSORS;
  const workers = Math.max(1, Math.min(Math.max(1, files), limit));
  const doublings = Math.log2(Math.max(1, files / workers));
  const worker = Math.min(VITEST_WORKER_MOST_MIB, VITEST_WORKER_MIB + VITEST_WORKER_DOUBLING_MIB * doublings);
  // A run whose files are not known, `files` infinite, can hold a whole core on every worker.
  const cores = Number.isFinite(files) ? Math.min(workers, wholeCores) : workers;
  const held = VITEST_RUNNER_MIB + cores * Math.max(worker, WHOLE_CORE_WORKER_MIB) + (workers - cores) * worker;
  // Whole 256 MiB steps, so the line's words name a round figure.
  const memoryMib = Math.ceil(held / 256) * 256;
  if (memoryMib <= mostMib) return { workers, needs: { processors: workers, memoryMib } };
  return { workers, needs: { processors: workers, memoryMib: mostMib }, measuredMib: memoryMib };
}

const MIB = 1024 ** 2;

function readOrNothing(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The lowest memory limit (`memory.max`) on Linux's control groups from the root down to this process's own, or
 * undefined where there is none, as off Linux. Where task programs run in groups of their own, that is the crew
 * slice's limit, the memory ceiling every task's programs share (`crewCeiling`, src/core/crewGroups.ts). Node's
 * `process.constrainedMemory()` reads only the process's own group, a task's scope, which carries no limit.
 */
export function cgroupMemoryLimitBytes(read: (path: string) => string | undefined = readOrNothing): number | undefined {
  const own = read("/proc/self/cgroup")
    ?.split("\n")
    .find((line) => line.startsWith("0::"))
    ?.slice(3)
    .trim();
  if (!own) return undefined;
  const parts = own.split("/").filter(Boolean);
  let lowest: number | undefined;
  for (let depth = 0; depth <= parts.length; depth++) {
    // "max" where a group sets no limit, and no file at the root.
    const limit = Number(read(join("/sys/fs/cgroup", ...parts.slice(0, depth), "memory.max"))?.trim());
    if (Number.isFinite(limit) && limit > 0) lowest = Math.min(lowest ?? limit, limit);
  }
  return lowest;
}

/**
 * The most memory this computer's load line gives one run, in whole 256 MiB steps below it: installed memory less the
 * line's margin (`emptyCapacity`), and no more than a control group's limit above this process
 * (`cgroupMemoryLimitBytes`), as the line keeps runs within the crew's ceiling (docs/heavy-runs.md, "Capacity and
 * pressure").
 */
export function oneRunMostMib(totalBytes = totalmem(), limitBytes = cgroupMemoryLimitBytes()): number {
  const installed = emptyCapacity(availableParallelism(), totalBytes).memoryBytes;
  const most = Math.min(installed, limitBytes ?? Number.POSITIVE_INFINITY);
  return Math.floor(most / MIB / 256) * 256;
}

/** INF-2165: local journeys default to two workers; CLI overrides are resolved by Playwright. */
export const LOCAL_JOURNEY_WORKERS = 2;

/** INF-2165's measured basis: 1.5 GiB per journey worker, its app included, */
const JOURNEY_WORKER_MIB = 1536;
/** and 0.5 GiB for the runner. */
const JOURNEY_RUNNER_MIB = 512;

export function journeyRunNeeds(workers: number) {
  return { processors: workers, memoryMib: workers * JOURNEY_WORKER_MIB + JOURNEY_RUNNER_MIB };
}

/**
 * How many journey workers a CI job starts: one per core, at most `most` and
 * always one, and no more than the job's memory holds at the measured share
 * beside the runner (`journeyRunNeeds`, INF-5216). The share is an estimate,
 * not a bound on what a journey can use (docs/testing.md).
 */
export function ciJourneyWorkers({
  cores,
  memoryBytes,
  most,
}: {
  cores: number;
  memoryBytes: number;
  most: number;
}): number {
  const byMemory = Math.floor((memoryBytes / 1024 ** 2 - JOURNEY_RUNNER_MIB) / JOURNEY_WORKER_MIB);
  return Math.max(1, Math.min(most, cores, byMemory));
}

/** INF-4241 piece 3: a phone gate holds 4 processors and 8 GiB with one simulated device, and 4 processors and
 * 4 GiB more for each further one it runs at once (`PHONE_LANE_NEEDS`), so one simulated device asks what it did. */
export function phoneRunNeeds(simulators: number) {
  const { processors, memoryMib } = PHONE_LANE_NEEDS;
  return { processors: processors * simulators, memoryMib: memoryMib * simulators + 4096 };
}

/**
 * `pnpm typecheck` (`scripts/typecheck.ts`): the same warm incremental `tsrs -b` that
 * `check:changed` asks 2 processors for (measured 1.38 avg processors on the Mac mini).
 * A wrapper declaring 4 waited a median 7.7 minutes in the line for a run of 0.1 minutes.
 * Its memory is one `check:changed` lane's, whose typecheck it is: 15 bare runs in crew sessions on the Mac mini
 * from 16 to 20 December 2026 measured a median 2.5 GiB and at most 3.4 GiB of resident memory, where 2 GiB
 * let the line admit other runs beside it, and the same typecheck after a rebase up to 4 GiB (INF-16200).
 */
export const TYPECHECK_NEEDS: HeavyRunNeeds = { processors: 2, memoryMib: CHECK_CHANGED_ONE_LANE_MIB };

/**
 * `pnpm build` (`scripts/build.ts`): a warm build measured 1.41 avg processors (83 s of CPU in 59 s) and a
 * peak of 8095 MiB summed over its processes on a 48 GiB MacBook Pro, under its 6 GiB heap bound. A computer whose
 * line gives one run less asks that most, since the line refuses a larger ask as one that could never start; there
 * the build has been measured on Macs with 7 and 8 GiB, which compress what does not fit.
 */
export const BUILD_NEEDS: HeavyRunNeeds = { processors: 2, memoryMib: Math.min(8192, oneRunMostMib()) };

/**
 * `scripts/local-mac-journeys.ts` runs `pnpm build` and then the journeys, one after the other, under one hold,
 * so it asks the larger of each step's needs: the build's 8 GiB, not the journeys' 3.5 GiB. One such run of seven
 * files declaring only the journeys' needs peaked at 7837 MiB on a 48 GiB Mac (INF-17773).
 */
export function localMacJourneyNeeds(workers: number): HeavyRunNeeds {
  const journeys = journeyRunNeeds(workers);
  return {
    processors: Math.max(BUILD_NEEDS.processors, journeys.processors),
    memoryMib: Math.max(BUILD_NEEDS.memoryMib, journeys.memoryMib),
  };
}

/** Default needs per kind; journeys, phone, check-changed, unit-repeats and vitest size to their actual scope/workers. */
export const HEAVY_RUN_NEEDS: Record<HeavyRunKind, HeavyRunNeeds> = {
  phone: phoneRunNeeds(1),
  journeys: journeyRunNeeds(LOCAL_JOURNEY_WORKERS),
  "check-changed": CHECK_CHANGED_TWO_LANES,
  "unit-repeats": vitestRunNeeds(Number.POSITIVE_INFINITY).needs,
  vitest: vitestRunNeeds(VITEST_RUN_MAX_PROCESSORS).needs,
  typecheck: TYPECHECK_NEEDS,
  build: BUILD_NEEDS,
};

/** How a person starts each run that takes its own place, for the line it prints when it finds itself wrapped. */
const SELF_PLACING_COMMAND: Record<Exclude<HeavyRunKind, "phone" | "journeys">, string> = {
  "check-changed": "pnpm check:changed",
  "unit-repeats": "pnpm test:repeats",
  vitest: "pnpm test",
  typecheck: "pnpm typecheck",
  build: "pnpm build",
};

/**
 * Set beside INFINITARY_LOAD_HOLD when a self-placing run passes its hold on to
 * its own child commands, so a child riding it knows its parent already took
 * the place and only an outside wrapper's hold draws the wrapped line.
 */
export const PASSED_HOLD_ENV = "INFINITARY_HEAVY_RUN_PASSED_HOLD";

/**
 * Set on the program a self-placing run starts as its own hold's payload: the
 * kind and the needs it asked, as `kind:processors:memoryMib`. The payload then
 * knows the hold around it is its own and runs its work there, where the line
 * measures it, instead of beside a hold that keeps only a place-keeping program.
 */
export const OWN_HOLD_ENV = "INFINITARY_HEAVY_RUN_OWN_HOLD";

/** True in the program a self-placing run started as its own hold's payload, which already said what it found before it waited. */
export function ownHoldPayload(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env[OWN_HOLD_ENV] && env.INFINITARY_LOAD_HOLD && env[PASSED_HOLD_ENV] !== env.INFINITARY_LOAD_HOLD);
}

/** This script started again with the same Node options and arguments: the payload of its own hold. */
export function thisRun(): string[] {
  return [process.execPath, ...process.execArgv, ...process.argv.slice(1)];
}

/** The environment a self-placing run gives its child commands to ride its hold. */
export function passHold(hold: string): NodeJS.ProcessEnv {
  return { INFINITARY_LOAD_HOLD: hold, [PASSED_HOLD_ENV]: hold };
}

export const heavyRunWords = {
  asking: (kind: HeavyRunKind, needs = HEAVY_RUN_NEEDS[kind]) =>
    `Asking this computer's load line for ${needs.processors} processors and ${needs.memoryMib} MiB (${LOAD_COMMAND}).`,
  admitted: (kind: HeavyRunKind, needs = HEAVY_RUN_NEEDS[kind]) =>
    `Admitted by this computer's load line; holding ${needs.processors} processors and ${needs.memoryMib} MiB until this run ends.`,
  held: (hold: string) => `This run rides load hold ${hold}; not asking the load line.`,
  wrapped: (kind: keyof typeof SELF_PLACING_COMMAND, needs = HEAVY_RUN_NEEDS[kind]) =>
    `${SELF_PLACING_COMMAND[kind]} takes its own place in this computer's load line (${needs.processors} processors and ${needs.memoryMib} MiB at most); run it directly, without ${LOAD_COMMAND} run, whose hold it rides now and which declares more than it needs.`,
  borrowed: (place: string) => `This run rides borrowed place ${place}; not asking the load line.`,
  noLine: `${LOAD_COMMAND} is not available in this shell; starting at once.`,
};

/** Runs the load command and outlives the gate. However the gate ends, even
 * stopped with its whole process group, its end closes this input and hangs up
 * the place's group: a run still waiting then leaves the line instead of
 * holding its place until admitted, and an admitted hold ends without stopping
 * the gate, which it does only for a cancel's TERM or INT.
 */
// A POSIX shell may replace a background list's stdin with /dev/null before
// applying its redirects. Keep the gate's pipe on fd 3 so dash can restore it.
const SUPERVISE = `exec 3<&0
"$@" <&3 3<&- &
run=$!
(cat; for group in $(pgrep -P "$run"); do kill -HUP "-$group"; done) <&3 3<&- >/dev/null 2>&1 &
watch=$!
exec 3<&-
wait "$run"
status=$?
kill "$watch" 2>/dev/null
exit "$status"`;

/** The admitted program: it names its hold, then lives until the gate's input
 * closes. Given the gate's process number, it stops the gate and the programs
 * under it before a cancelled place goes, since none of them is in its group.
 */
const HOLD = fileURLToPath(new URL("./heavy-run-hold.sh", import.meta.url));

function onPath(env: NodeJS.ProcessEnv): string | undefined {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const command = join(dir, LOAD_COMMAND);
    try {
      accessSync(command, constants.X_OK);
      return command;
    } catch {}
  }
  return undefined;
}

/** The task's line answers a bare read of its declared runs. Like the command's
 * own wrapper, the short request answers itself rather than wait as a shell's job.
 */
function lineAnswers(command: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  return new Promise((done) => {
    const child = spawn(command, [], {
      env: {
        ...env,
        INFINITARY_SHELL_CAP_MS: "",
        FM3000_SHELL_CAP_MS: "", // the older name still reads as this limit
        INFINITARY_SHELL_ID: "",
      },
      stdio: "ignore",
    });
    child.once("error", () => done(false));
    child.once("exit", (code) => done(code === 0));
  });
}

function takeLine(
  command: string,
  kind: HeavyRunKind,
  needs: { processors: number; memoryMib: number },
  env: NodeJS.ProcessEnv,
  log: (line: string) => void,
): Promise<HeavyRunPlace> {
  const { processors, memoryMib } = needs;
  log(heavyRunWords.asking(kind, needs));
  // Inside a run the caller already declared, the hold stays in that run's
  // group, where the app checks the outer declaration covers this one and a
  // cancel of that run stops the whole group.
  const detached = !env.INFINITARY_LOAD_HOLD;
  const child = spawn(
    "/bin/sh",
    ["-c", SUPERVISE, "sh", command, "run", "--processors", `${processors}`, "--memory-mib", `${memoryMib}`, "--", "/bin/sh", HOLD, ...(detached ? [`${process.pid}`] : [])],
    { env, stdio: ["pipe", "pipe", "pipe"], detached },
  );
  // The command prints where the run stands in line on its error output.
  let told = "";
  createInterface({ input: child.stderr }).on("line", (line) => {
    // The held group runs only the place-keeping program, never the run's own
    // work, so the peak its end line names is not this run's.
    if (line.startsWith("peak memory ")) return;
    told += `${line}\n`;
    log(line);
  });
  return new Promise((done, reject) => {
    child.once("error", reject);
    createInterface({ input: child.stdout }).once("line", (line) => {
      log(heavyRunWords.admitted(kind, needs));
      // From here the gate's own work keeps it alive, and its end ends the hold.
      child.unref();
      for (const stream of [child.stdin, child.stdout, child.stderr]) (stream as unknown as Socket).unref();
      done({ close: () => child.stdin.destroy(), hold: line.trim() || undefined, needs });
    });
    child.once("close", (code) => {
      child.stdin.destroy();
      reject(new Error(`This computer's load line did not admit this run (exit ${code}).\n${told.trimEnd()}`));
    });
  });
}

/**
 * Asks the line with `payload` as the hold's own program, so the run's work is in
 * the held process group: the line measures that work's memory and reserves only
 * what its declaration holds beyond it, rather than the whole declaration beside
 * work it already reads as used. A cancel stops that group, the work itself. The gate's
 * end closes the supervisor's input as in `takeLine`, which hangs up the payload's group,
 * waiting or running, and ends it. A signal to
 * this process ends the payload that way too, so the payload's own last words
 * and the wrapper's peak line still print before this process exits with its status.
 */
function runAsHold(
  command: string,
  kind: HeavyRunKind,
  needs: HeavyRunNeeds,
  payload: string[],
  env: NodeJS.ProcessEnv,
  log: (line: string) => void,
): Promise<number> {
  const { processors, memoryMib } = needs;
  log(heavyRunWords.asking(kind, needs));
  const child = spawn(
    "/bin/sh",
    ["-c", SUPERVISE, "sh", command, "run", "--processors", `${processors}`, "--memory-mib", `${memoryMib}`, "--", ...payload],
    {
      env: { ...env, [OWN_HOLD_ENV]: `${kind}:${processors}:${memoryMib}` },
      stdio: ["pipe", "inherit", "inherit"],
      detached: true,
    },
  );
  const end = () => child.stdin.destroy();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, end);
  return new Promise((done, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      for (const signal of signals) process.off(signal, end);
      done(code ?? 1);
    });
  });
}

/** The needs a payload's own hold was asked for, when `OWN_HOLD_ENV` names this kind. */
function ownHoldNeeds(kind: HeavyRunKind, env: NodeJS.ProcessEnv): HeavyRunNeeds | undefined {
  const [ownKind, processors, memoryMib] = (env[OWN_HOLD_ENV] ?? "").split(":");
  if (ownKind !== kind || !ownHoldPayload(env)) return undefined;
  return { processors: Number(processors), memoryMib: Number(memoryMib) };
}

/** Whether a run in this shell would ask the line for a place of its own: no borrowed place, CI, hold around
 * it or own hold, and the load command on its path. The line may still not answer (`takeHeavyRunPlace`). */
export function mayAskLine(env: NodeJS.ProcessEnv = process.env): boolean {
  return !env.BORROWED_PLACE && !env.CI && !env.INFINITARY_LOAD_HOLD && !env[OWN_HOLD_ENV] && onPath(env) !== undefined;
}

/** Waits for a place for a local heavy run and holds it until close() or this
 * process ends. In CI the job already holds its runner's place and asks nothing;
 * a shell with no line asks nothing either and starts at once.
 */
export async function takeHeavyRunPlace(
  kind: HeavyRunKind,
  options: {
    env?: NodeJS.ProcessEnv;
    log?: (line: string) => void;
    workers?: number;
    simulators?: number;
    needs?: HeavyRunNeeds;
    /**
     * The program to start as this run's own hold's payload, usually `thisRun()`. Where this
     * shell's line answers, the payload does the run's work inside the hold and this process
     * exits with its status once it ends, never resolving; elsewhere the run goes on here.
     */
    rerun?: string[];
  } = {},
): Promise<HeavyRunPlace> {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  if (env.BORROWED_PLACE) {
    log(heavyRunWords.borrowed(env.BORROWED_PLACE));
    return { close() {} };
  }
  if (env.CI) return { close() {} };
  const own = ownHoldNeeds(kind, env);
  if (own) {
    // Read once: a later run this one starts, such as a test's script under another line,
    // asks for its own place rather than take this hold for its own.
    delete env[OWN_HOLD_ENV];
    log(heavyRunWords.admitted(kind, own));
    return { close() {}, hold: env.INFINITARY_LOAD_HOLD, needs: own };
  }
  // Local repo check/test runs ride an already-held load place without asking again,
  // including child processes spawned under a sidecar hold from an outer repo script.
  // Phone and journey gates still verify against the line when nested.
  if (env.INFINITARY_LOAD_HOLD && kind !== "phone" && kind !== "journeys") {
    log(
      env[PASSED_HOLD_ENV] === env.INFINITARY_LOAD_HOLD
        ? heavyRunWords.held(env.INFINITARY_LOAD_HOLD)
        : heavyRunWords.wrapped(kind, options.needs),
    );
    return { close() {}, hold: env.INFINITARY_LOAD_HOLD };
  }
  const command = onPath(env);
  if (command && (await lineAnswers(command, env))) {
    const needs =
      options.needs ??
      (kind === "journeys" && options.workers !== undefined
        ? journeyRunNeeds(options.workers)
        : kind === "phone" && options.simulators !== undefined
          ? phoneRunNeeds(options.simulators)
          : HEAVY_RUN_NEEDS[kind]);
    // A payload its line started with no hold, as a listed command, keeps a place beside
    // itself rather than start itself again.
    if (options.rerun && !env[OWN_HOLD_ENV]) {
      if (!options.env && process.execve) await waitLean(command, kind, needs, options.rerun);
      process.exit(await runAsHold(command, kind, needs, options.rerun, env, log));
    }
    return takeLine(command, kind, needs, env, log);
  }
  log(heavyRunWords.noLine);
  return { close() {} };
}

const WAIT_AS_HOLD = "--wait-as-hold";

/**
 * Replaces this process, keeping its process number, with a bare Node running only `runAsHold`, so a
 * run waiting in line holds none of the memory its sizing took: a test selection, or a Vitest runner and
 * its esbuild service (INF-16298 measured 1.4 to 1.7 GB and 1 to 2.8 GB held while waiting). Each child process
 * this one started ends with the pipes it reads, which close on exec. Windows has no `process.execve`,
 * so a run there still waits in the process that sized it.
 */
async function waitLean(command: string, kind: HeavyRunKind, needs: HeavyRunNeeds, payload: string[]) {
  // Output to a pipe is asynchronous on macOS; what is not yet written would be lost with the process image.
  for (const stream of [process.stdout, process.stderr])
    await new Promise<void>((done) => stream.write("", () => done()));
  const self = fileURLToPath(import.meta.url);
  const args = [WAIT_AS_HOLD, command, kind, `${needs.processors}`, `${needs.memoryMib}`, ...payload];
  process.execve?.(process.execPath, [process.execPath, self, ...args], process.env as Record<string, string>);
}

if (process.argv[2] === WAIT_AS_HOLD && process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, kind, processors, memoryMib, ...payload] = process.argv.slice(3) as [string, HeavyRunKind, string, string];
  const needs = { processors: Number(processors), memoryMib: Number(memoryMib) };
  process.exit(await runAsHold(command, kind, needs, payload, process.env, (line) => console.error(line)));
}
