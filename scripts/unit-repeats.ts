import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changedPaths, PROBE_FILES } from "./affected-probes.ts";
import { choosingTurnFolder, takeChoosingTurn } from "./choosing-turn.ts";
import {
  mayAskLine,
  oneRunMostMib,
  ownHoldPayload,
  passHold,
  takeHeavyRunPlace,
  thisRun,
  vitestRunNeeds,
  wholeCoreFiles,
} from "./heavy-run-place.ts";
import { MAC_UNIT_FILES } from "./mac-unit-tests.ts";
import { type LimitUse, nearLimitLines } from "./near-limit.ts";
import { prRuns } from "./pr-paths.ts";
import { workingTree } from "./rebase-recheck.ts";
import {
  balanceShards,
  fileWeights,
  REACH_TIMINGS_FILE,
  readShardTimings,
  type ShardTimings,
} from "./shard-balance.ts";
import { unitFiles, VITEST_FILE } from "./unit-files.ts";
import { directUnitReach } from "./unit-reach.ts";
import { PNPM_LOCKFILE } from "./unit-reach-links.ts";
import { windowsOnlyTests } from "./windows-paths.ts";
import {
  narrowToPass,
  type RecordedPass,
  readPass,
  treeDifference,
  wholeRunFiles,
  writePass,
} from "./unit-repeats-pass.ts";

/**
 * Every edited Vitest file runs three rounds with no retries, on hosted Linux in the branch check
 * (INF-17739, the captain's pick "Repeat on GitHub, start now", which replaces his INF-2273 override for these
 * files). Only a file Linux cannot prove also keeps three local rounds: a Mac-listed one, a Windows-only one or one of
 * `LINUX_SKIPS`. An unedited direct importer or literal path reader (INF-2394 measure 3) runs once in the branch
 * check, a probe included, or once locally when it is Mac-listed; a data file counts as part of the module importing it (INF-2426), and so does served text such as the generated runbook fallback (INF-2925).
 *
 *   node scripts/unit-repeats.ts [--base <ref>] [--head <ref>] [--workers <n>] [--shard <index/count>] [--full] [--run]
 *     (what still runs locally; a full pass is kept in the working copy's git folder, and a later run, unless --full,
 *     runs only what changed since it reaches: scripts/unit-repeats-pass.ts)
 *   node scripts/unit-repeats.ts --reach [--base <ref>] [--part <index>[/<count>]] [--end-history] [--run]   (the branch check: edited
 *     test files three rounds and their unedited direct readers once, on Linux; a wide selection in parts)
 *   node scripts/unit-repeats.ts --reach [--base <ref>] --needs-part <index>   (a later part's machine: whether this
 *     version's selection has that part, as its `run` output)
 *   node scripts/unit-repeats.ts --reach [--base <ref>] --later-parts   (the code checks job: the parts past
 *     REACH_PARTS_AT_ONCE, as the job matrix that runs them)
 *   node scripts/unit-repeats.ts --reach [--base <ref>] --windows   (the journeys list job: the selected files
 *     windows.yml's tests job runs, as its `tests` output, for the branch check's Windows job)
 *   node scripts/unit-repeats.ts --owed --root <checkout> [--base <ref>] --all-parts | --part <index>/<count> [--end-history] --run
 *     (ci.yml's `edited_rounds` request, for another checkout's version: only the edited files' rounds and the
 *     unedited probes, what a branch check from before INF-17739 left to local rounds, so its branch needs no new push)
 *
 * The existing changed-path reader owns selection. Fresh rounds stop at the
 * first failure or interruption, without retries. An unreadable base fails.
 * Explicit workers bound a local batch to its caller's load declaration;
 * optional Vitest sharding divides disjoint local batches, not extra CI gates.
 */

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const MAC_LISTED: ReadonlySet<string> = new Set(MAC_UNIT_FILES);
const PROBE_LISTED: ReadonlySet<string> = new Set(PROBE_FILES);

/** INF-2259 accepted override: ordinary coverage plus two more rounds. */
export const REPEATS = 3;

export type Selection = { repeat: string[]; onMac: string[] };
export type LocalSelection = Selection & { once: string[] };
/** What a local run leaves to the branch check: the edited files' rounds, and the unedited readers' one round. */
export type LocalPick = LocalSelection & { hostedRounds: string[]; toBranchCheck: string[] };

/**
 * Test files whose every case skips on the branch check's Linux, beside the Mac-listed and the Windows-only ones, and
 * why. The hosted rounds fail an edited file that passes no case and is in none of the three lists, so a new one is
 * named here rather than counted as proved.
 */
export const LINUX_SKIPS: Readonly<Record<string, string>> = {
  "src/core/antigravity/antigravityTools.live.test.ts": "runs only when asked, on a signed-in Antigravity",
  "src/core/claude/claudeFirstmateSeat.live.test.ts": "runs only when asked, on a signed-in Claude",
  "src/core/claude/claudeIdleReattach.live.test.ts": "runs only when asked, on a signed-in Claude",
  "src/core/claude/claudeLoginProbe.test.ts": "runs only when asked, on a real Claude sign-in",
  "src/core/claude/claudeModelProbe.test.ts": "runs only when asked, on a signed-in Claude",
  "src/core/claude/claudeTimedWait.live.test.ts": "runs only when asked, on a signed-in Claude",
  "src/core/claude/claudeTurnFreed.integration.test.ts":
    "needs an installed Claude client from 2.1.354, which the branch check's machines lack",
  "src/main/host/chrome/installedBrowserPolicy.integration.test.ts":
    "needs a policy file only installed-browser-policy.yml writes",
};

const WINDOWS_ONLY: ReadonlySet<string> = new Set(windowsOnlyTests(ROOT));

/**
 * The Windows-only test files: this script's own list, and that of the version under `root`, which may add one of its
 * own. `edited_rounds` runs main's script on another version, so main's list alone refused a version's new Windows-only
 * test as skipped for no listed reason and ran none of its later rounds. An older version may have no list at all.
 */
export function windowsOnly(root = ROOT): ReadonlySet<string> {
  if (root === ROOT || !existsSync(join(root, ".github/windows-tests"))) return WINDOWS_ONLY;
  return new Set([...WINDOWS_ONLY, ...windowsOnlyTests(root)]);
}

/**
 * Why no hosted Linux round proves all of this file, or undefined when one does. The Mac and Linux lists are this
 * script's own, never those of the version under `root`, which may be older than a list; the Windows list is both.
 */
export function linuxCannotProve(file: string, root = ROOT): string | undefined {
  if (MAC_LISTED.has(file)) return "needs a Mac: scripts/mac-unit-tests.ts lists it";
  if (windowsOnly(root).has(file))
    return "its Windows cases run only on Windows: the branch check's Windows job runs them once";
  return LINUX_SKIPS[file];
}

/** The rounds the branch check's Linux cannot stand for; everything it runs is left to it and named. */
export function selectLocalUnits(
  changed: readonly string[],
  root = ROOT,
  lockfilePatch = "",
): LocalPick {
  const edited = selectRepeats(changed, (file) => existsSync(join(root, file)));
  const readers = directUnitReach(changed, unitFiles(root), root, lockfilePatch);
  const once = readers.filter((file) => MAC_LISTED.has(file));
  const repeat = edited.repeat.filter((file) => linuxCannotProve(file, root) !== undefined);
  return {
    repeat,
    once,
    onMac: [...edited.onMac, ...once].sort(),
    hostedRounds: edited.repeat.filter((file) => !repeat.includes(file)),
    toBranchCheck: readers.filter((file) => !MAC_LISTED.has(file)),
  };
}

/**
 * The branch check runs the unedited direct readers once, on
 * Linux, in the in-memory cohorts and the integration cohort: an integration
 * reader such as tests/release-workflows.test.ts was listed and never run, so
 * its break merged (INF-2478). It runs each edited Vitest file three rounds
 * there too (`runEditedRounds`), whichever kind it is. A browser file
 * runs here too, in the browser project, when the browser step skips: a
 * change to src/shared/cards.ts alone reached twelve browser tests and ran
 * none (INF-2999). Naming a project costs a round with no file of it
 * nothing, and the step before installs the Chromium the browser one draws in.
 * An unedited probe that reads a changed file runs here as well (INF-17739):
 * every change adds a release note, which tests/release-notes.test.ts reads,
 * so leaving probes to a local round kept every change in the Mac's line.
 * Two kinds of unedited reader stay with another run, listed apart with
 * where each runs: a Mac-listed one with the crewmate's local round, and a
 * browser file with the browser step when the change touches the renderer or
 * its browser tests, since that step then runs every browser file.
 */
export const REACH_PROJECTS = ["pure", "unit", "unit-isolated", "integration", "probe", "browser"];

/**
 * `windows` holds the selected files windows.yml's tests job runs (scripts/windows-paths.ts windowsOnlyTests). They
 * stay in the Linux run too, for any case they hold that runs anywhere, but their Windows cases skip on Linux, so the branch
 * check also runs them through that job on Windows: bf9c0f3b05 broke readPolicy.registry.integration.test.ts, whose
 * branch check passed with every Windows case skipped, and held a batch (INF-16142's fix 3).
 */
export type LinuxReach = {
  /** Unedited readers: once. */
  run: string[];
  /** Edited files: three rounds. */
  repeat: string[];
  elsewhere: { file: string; where: string }[];
  windows: string[];
};

export function selectLinuxReach(
  changed: readonly string[],
  root = ROOT,
  lockfilePatch = "",
): LinuxReach {
  // The paths step's own verdict on the same change (scripts/pr-paths.ts).
  // This list leaves out a rename's old path, which that step reads too, so
  // at worst a browser file runs in both steps, and never in neither.
  const browserStep = prRuns(changed).browser;
  const reach: LinuxReach = { run: [], repeat: [], elsewhere: [], windows: [] };
  const windowsListed = windowsOnly(root);
  const edited = new Set(selectRepeats(changed, (file) => existsSync(join(root, file))).repeat);
  const readers = directUnitReach(changed, unitFiles(root), root, lockfilePatch);
  for (const file of [...new Set([...edited, ...readers])].toSorted()) {
    if (windowsListed.has(file)) reach.windows.push(file);
    // Linux runs every file, a Mac-listed one's portable cases included
    // (scripts/mac-unit-tests.ts), so an edited one runs here too: #1420's
    // edited tests/run-temp-root.test.ts is Mac-listed and failed on Linux.
    if (edited.has(file)) reach.repeat.push(file);
    else if (MAC_LISTED.has(file))
      reach.elsewhere.push({ file, where: "needs a Mac: the crewmate's local round" });
    else if (file.startsWith("tests/browser/") && browserStep)
      reach.elsewhere.push({
        file,
        where: "a browser test: the browser step runs every browser test for this change",
      });
    else reach.run.push(file);
  }
  return reach;
}

/** What a branch check from before INF-17739 left to local rounds: the edited files' rounds and the unedited probes. */
export function owedRounds({ run, repeat, windows }: LinuxReach): LinuxReach {
  return { run: run.filter((file) => PROBE_LISTED.has(file)), repeat, elsewhere: [], windows };
}

/**
 * One round, no retry, and a JSON report of the files that ran. Naming
 * reporters drops the GitHub one Vitest adds on its own inside GitHub
 * Actions, so it is named again there: a failure stays an annotation the
 * check's summary shows (docs/testing.md, "A failed check says why").
 */
export function reachArgs(
  files: readonly string[],
  reportFile: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  return [
    "exec",
    "vitest",
    "run",
    "--retry",
    "0",
    "--reporter=default",
    ...(env.GITHUB_ACTIONS === "true" ? ["--reporter=github-actions"] : []),
    "--reporter=json",
    `--outputFile.json=${reportFile}`,
    ...REACH_PROJECTS.flatMap((project) => ["--project", project]),
    ...files,
  ];
}

/** The selected files Vitest's report does not show running: the step fails on any. */
export function unreported(
  files: readonly string[],
  report: { testResults?: { name: string }[] } | undefined,
  root = ROOT,
): string[] {
  const ran = new Set((report?.testResults ?? []).map((result) => relative(root, result.name)));
  return files.filter((file) => !ran.has(file));
}

/**
 * The most selected test files one Vitest run of the reader step takes (INF-4163).
 * The pure and unit projects share one module cache per worker (isolate: false), so a worker keeps what each file
 * leaves behind - its modules, state a test kept, native memory the heap does not count - until its run ends.
 * A branch whose selection reached 454 files ran two such workers at 3.2 and 2.4 GB on the check's runner, which has
 * 7.9 GB and no swap, and the same step on a sibling branch lost its runner.
 * A wider selection runs as several runs one after another, each with fresh workers, so a worker's memory follows
 * one run's files rather than the whole selection's.
 * On that runner, every file this step can select (1,239) in runs of at most 100 took 26 minutes, its largest worker
 * held 2.4 GB, and at least 2.1 GB stayed free except while tests/checks-mode.test.ts started the quick check's
 * programs all at once; runs of at most 200 saved 89 seconds and let a worker reach 2.9 GB.
 */
export const REACH_RUN_FILES = 100;

/** The selection cut in order into the fewest runs of at most `most` files, of nearly equal size. */
export function reachRuns(files: readonly string[], most = REACH_RUN_FILES): string[][] {
  const count = Math.ceil(files.length / most);
  const size = Math.ceil(files.length / count);
  return Array.from({ length: count }, (_, run) => files.slice(run * size, (run + 1) * size));
}

/**
 * The most measured seconds of tests one part of the reader step holds (INF-5493): a measured second is one the file
 * took in main's Linux test groups (tests/helpers/shardTimings.json and reachTimings.json, scripts/shard-timings.ts).
 * The step once ran every selected file on one machine, so its time grew with the selection and with that machine's
 * pace: a change to the shared orchestrator and forge files selected 334 files holding 2,579 measured seconds, which
 * one push's run ran in 19m44s on a hosted machine, about 0.46 of a second per measured second, and the next push's
 * run reached the step's 30-minute limit with three files left, more than 0.7. A part of at most 900 measured seconds
 * takes about 7 minutes at the usual pace and about 12 at the slowest pace seen, which leaves room inside the limit
 * for a machine twice as slow again.
 */
export const REACH_PART_SECONDS = 900;

/** The seconds each test file took in main's Linux test groups: the unit groups' record and the other groups' one. */
export function reachTimings(): ShardTimings {
  return { ...readShardTimings(), ...readShardTimings(REACH_TIMINGS_FILE) };
}

/** The measured seconds this step spends on each selected file: an edited one's three rounds, a reader's one. */
export function reachSeconds(
  { run, repeat }: Pick<LinuxReach, "run" | "repeat">,
  timings: ShardTimings,
): ShardTimings {
  const once = fileWeights([...run, ...repeat], timings);
  return Object.fromEntries([
    ...run.map((file) => [file, once.get(file) ?? 0]),
    ...repeat.map((file) => [file, (once.get(file) ?? 0) * REPEATS]),
  ]);
}

/**
 * The fewest measured seconds each part holds when the first REACH_SPREAD_PARTS parts share a selection (INF-8949's
 * velocity review, the captain's pick "Split a branch check's reached tests across the four part machines it already
 * starts, with a floor per part"). Parts 2 to REACH_PARTS_AT_ONCE start beside the first on every change, so a part
 * they take costs only its own Chromium, test tools and Vitest start, about half a minute; 120 measured seconds is
 * about a minute at the usual pace, so a part this light still takes more off the first part than it adds, while a
 * lighter one would mostly start Vitest.
 */
export const REACH_PART_FLOOR = 120;

/**
 * The selection split into parts, each on a machine of its own, side by side (ci.yml's reached-tests runs the first,
 * reached-tests-parts the next ones up to REACH_PARTS_AT_ONCE, reached-tests-wide-parts any past those). A selection
 * takes as many of the first REACH_SPREAD_PARTS parts as it fills with at least `floor` measured seconds each, and never
 * fewer than the parts of at most `most` that keep each machine inside its limit, so a wider change takes more
 * machines instead of a longer step. The parts are balanced by measured time (scripts/shard-balance.ts); a count whose
 * lightest part would fall under the floor, as when one long file holds most of the time, gives way to the next lower
 * one. Every machine computes the same parts from the same version.
 */
export function reachParts(
  files: readonly string[],
  timings: ShardTimings,
  most = REACH_PART_SECONDS,
  floor = REACH_PART_FLOOR,
): string[][] {
  const weights = fileWeights(files, timings);
  const total = [...weights.values()].reduce((sum, seconds) => sum + seconds, 0);
  const fewest = Math.max(1, Math.min(files.length, Math.ceil(total / most)));
  const spread = Math.min(files.length, REACH_SPREAD_PARTS, Math.floor(total / floor));
  const held = (part: readonly string[]) =>
    part.reduce((sum, file) => sum + (weights.get(file) ?? 0), 0);
  for (let count = spread; count > fewest; count--) {
    const parts = balanceShards(files, count, timings);
    if (Math.min(...parts.map(held)) >= floor) return parts.map((part) => part.toSorted());
  }
  return balanceShards(files, fewest, timings).map((part) => part.toSorted());
}

/**
 * How many parts start beside the first, before anything counts them: ci.yml's reached-tests-parts lists parts 2 to
 * this one, and each machine counts the parts itself and ends after its install when the version needs fewer. They
 * once waited for the code checks job to count them, which started them a median 3.2 minutes after the first part in
 * 13 multi-part checks (INF-8593's velocity review); an unneeded one now costs about a minute of a hosted machine.
 * Parts 5 to 8 waited for the code checks too, a median 3.2 minutes per wide check, once refreshed test times made
 * more selections need more than four parts (INF-10719's velocity review, the captain's pick "start branch-check parts
 * 5 to 8 with 2 to 4"). The code checks still count and start any part past it (`laterParts`).
 */
export const REACH_PARTS_AT_ONCE = 8;

/**
 * The most parts the floor spreads a selection over (`reachParts`), fewer than start at once: a selection that four
 * parts of REACH_PART_SECONDS hold takes no more than four, as before parts 5 to 8 started at once, so a light change
 * adds no Chromium, test tools and Vitest start on the machines past these, which end after counting.
 */
export const REACH_SPREAD_PARTS = 4;

/**
 * The files of the part `--part <index>[/<count>]` names. The count, when given, is the one the code checks job
 * counted for the matrix that starts the parts past REACH_PARTS_AT_ONCE: a machine that counts otherwise fails rather
 * than leave a part unrun.
 */
export function reachPart(parts: readonly string[][], spec: string): string[] {
  const match = /^([1-9]\d*)(?:\/([1-9]\d*))?$/.exec(spec);
  if (!match) throw new Error(`Invalid reader step part: ${spec}`);
  const index = Number(match[1]);
  const count = match[2] === undefined ? parts.length : Number(match[2]);
  if (count !== parts.length || index > count)
    throw new Error(
      `This version's selection runs as ${parts.length} parts, so part ${spec} would leave a part unrun or run one twice.`,
    );
  return [...(parts[index - 1] ?? [])];
}

/** Whether a machine started for part `index` has a part to run: the version may need fewer parts than were started. */
export function needsPart(parts: readonly string[][], index: number): boolean {
  if (!Number.isInteger(index) || index < 1) throw new Error(`Invalid reader step part: ${index}`);
  return index <= parts.length;
}

/**
 * The code checks job's output that starts the parts past REACH_PARTS_AT_ONCE: a matrix entry for each, or nothing
 * when the parts that start at once hold them all.
 */
export function laterParts(parts: readonly string[][]): string {
  return partMatrix(parts, REACH_PARTS_AT_ONCE);
}

/** The job matrix that runs every part past the first `started`, or nothing when there is none. */
export function partMatrix(parts: readonly string[][], started = 0): string {
  if (parts.length <= started) return "";
  return JSON.stringify(
    Array.from({ length: parts.length - started }, (_, index) => ({
      part: index + started + 1,
      parts: parts.length,
    })),
  );
}

/**
 * Leave the checkout the history the swept batch's tests have, its own commit alone. The branch check's checkout holds
 * every commit but few of their files (blob:none), and git refuses to serve a copy with files missing, so a test that
 * copies the project from its checkout failed here alone (tests/task-restart-run.test.ts, INF-17128's rounds). For a
 * disposable checkout only, and only once the change's files are chosen, since its base is gone after it.
 */
export function endHistoryAtHead(root: string): void {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  writeFileSync(resolve(root, git("rev-parse", "--git-path", "shallow")), `${git("rev-parse", "HEAD")}\n`);
}

type FileReport = {
  name: string;
  assertionResults?: {
    status: string;
    fullName?: string;
    /** What our patch to `@vitest/runner` keeps of a passing test's limit; none for a test without a limit. */
    meta?: { infinitaryLimitUse?: { usedMs: number; limitMs: number } };
  }[];
};
type ReachRun = (args: string[], reportFile: string) => number | null;

/**
 * Run the selected files once, in runs of at most REACH_RUN_FILES one after another. Every run goes, so one push
 * shows each failing file; a failed run, an interrupted one, which ends the step there, or a file no run's report
 * shows fails it.
 */
function reachOnce(
  files: readonly string[],
  run: ReachRun,
  report: (lines: string[]) => void,
  root: string,
): { status: number; ran: FileReport[] } {
  const ran: FileReport[] = [];
  if (files.length === 0) return { status: 0, ran };
  const runs = reachRuns(files);
  if (runs.length > 1)
    report([
      `The ${files.length} selected files run as ${runs.length} Vitest runs of at most ${REACH_RUN_FILES} files, one after another, each with fresh workers.`,
    ]);
  const dir = mkdtempSync(join(tmpdir(), "unit-reach-"));
  try {
    let failed = 0;
    for (const [index, part] of runs.entries()) {
      const file = join(dir, `report-${index + 1}.json`);
      const status = run(reachArgs(part, file), file);
      if (status === null) return { status: failed || 1, ran };
      if (status !== 0) {
        failed ||= status;
        continue;
      }
      if (existsSync(file)) ran.push(...(JSON.parse(readFileSync(file, "utf8")).testResults ?? []));
    }
    if (failed !== 0) return { status: failed, ran };
    const missing = unreported(files, { testResults: ran }, root);
    if (missing.length === 0) return { status: 0, ran };
    report([
      `These selected test files did not run in ${REACH_PROJECTS.join(", ")}:`,
      ...missing.map((path) => `- \`${path}\``),
    ]);
    return { status: 1, ran };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The unedited readers' one round. */
export function runLinuxReach(
  files: readonly string[],
  run: ReachRun,
  report: (lines: string[]) => void,
  root = ROOT,
): number {
  return reachOnce(files, run, report, root).status;
}

/**
 * The edited files' three rounds on Linux: fresh Vitest runs, never a retry, ending at the first failed or
 * interrupted round. A file with no passing case proved nothing here, so it is named, and fails the step unless a
 * list says why and so keeps its local rounds (`linuxCannotProve`). Once every round passed, a test whose slowest
 * run came too near its time limit still fails the step (`nearLimitLines`).
 */
export function runEditedRounds(
  files: readonly string[],
  run: ReachRun,
  report: (lines: string[]) => void,
  root = ROOT,
): number {
  if (files.length === 0) return 0;
  const uses: LimitUse[] = [];
  for (let round = 1; round <= REPEATS; round++) {
    report([`Edited test files, round ${round} of ${REPEATS}`]);
    const { status, ran } = reachOnce(files, run, report, root);
    if (status !== 0) {
      report([`Round ${round} of ${REPEATS} failed; later rounds did not run.`]);
      return status;
    }
    uses.push(...limitUses(ran, root));
    if (round > 1) continue;
    const proved = new Set(
      ran
        .filter(({ assertionResults }) => assertionResults?.some((test) => test.status === "passed"))
        .map(({ name }) => relative(root, name)),
    );
    const skipped = files.filter((file) => !proved.has(file));
    const unlisted = skipped.filter((file) => linuxCannotProve(file, root) === undefined);
    if (skipped.length > 0)
      report([
        "No case of these edited files passed on Linux, so these rounds do not prove them:",
        ...skipped.map((file) => `- \`${file}\` (${linuxCannotProve(file, root) ?? "no list says why"})`),
      ]);
    if (unlisted.length > 0) {
      report([
        "A file that needs a Mac belongs in scripts/mac-unit-tests.ts, and any other in LINUX_SKIPS (scripts/unit-repeats.ts); either keeps its three local rounds. Later rounds did not run.",
      ]);
      return 1;
    }
  }
  report([`All ${REPEATS} rounds of the edited test files passed.`]);
  const near = nearLimitLines(uses);
  if (near.length === 0) return 0;
  report(near);
  return 1;
}

/** What each passing case of a round used of its time limit. */
function limitUses(ran: readonly FileReport[], root: string): LimitUse[] {
  return ran.flatMap(({ name, assertionResults = [] }) =>
    assertionResults.flatMap(({ status, fullName, meta }) =>
      status === "passed" && meta?.infinitaryLimitUse
        ? [{ test: `\`${relative(root, name)}\`, ${fullName}`, ...meta.infinitaryLimitUse }]
        : [],
    ),
  );
}

/** Every edited surviving Vitest file, and the Mac-listed ones among them. */
export function selectRepeats(
  changed: readonly string[],
  exists: (path: string) => boolean = (path) => existsSync(join(ROOT, path)),
): Selection {
  const files = changed.filter((path) => VITEST_FILE.test(path) && exists(path)).toSorted();
  const mac = new Set<string>(MAC_UNIT_FILES);
  return {
    repeat: files,
    onMac: files.filter((path) => mac.has(path)),
  };
}

/** Keep every round on Vitest's own shard, with the complete candidate set. */
export function repetitionArgs(
  files: readonly string[],
  shard?: string,
  workers?: string,
): string[] | undefined {
  if (workers !== undefined && !/^[1-9]\d*$/.test(workers))
    throw new Error(`Invalid worker count: ${workers}`);
  let split: string[] = [];
  if (shard !== undefined) {
    const parts = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard);
    const index = Number(parts?.[1]);
    const total = Number(parts?.[2]);
    if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index > total)
      throw new Error(`Invalid repetition shard: ${shard}`);
    // Vitest refuses more shards than files. Empty shards own no work; the
    // others use the available file count, without passWithNoTests hiding a
    // real selection error in a nonempty shard.
    const count = Math.min(total, files.length);
    if (index > count) return undefined;
    if (count > 1) split = ["--shard", `${index}/${count}`];
  }
  return [
    "exec",
    "vitest",
    "run",
    "--retry",
    "0",
    ...(workers === undefined ? [] : ["--maxWorkers", workers]),
    ...split,
    ...files,
  ];
}

/** Three fresh invocations (ordinary coverage plus two), never a retry; any failed or interrupted round ends this shard. */
export function runRepetitions(
  files: readonly string[],
  shard: string | undefined,
  run: (args: string[]) => number | null,
  report: (lines: string[]) => void,
  workers?: string,
): number {
  if (files.length === 0) return 0;
  const command = repetitionArgs(files, shard, workers);
  if (command === undefined) {
    report([`Shard ${shard} owns no selected test files.`]);
    return 0;
  }
  for (let round = 1; round <= REPEATS; round++) {
    report([`Round ${round} of ${REPEATS}`]);
    const status = run(command);
    if (status !== 0) {
      report([`Round ${round} of ${REPEATS} failed; later rounds did not run.`]);
      return status ?? 1;
    }
  }
  report([`All ${REPEATS} rounds passed.`]);
  return 0;
}

/** Run affected readers once before the edited-file rounds, stopping on any failure. */
export function runLocalUnits(
  selection: LocalSelection,
  shard: string | undefined,
  run: (args: string[]) => number | null,
  report: (lines: string[]) => void,
  workers?: string,
): number {
  const command =
    selection.once.length > 0 ? repetitionArgs(selection.once, shard, workers) : undefined;
  if (command) {
    report(["Direct importers and path readers: one local round."]);
    const status = run(command);
    if (status !== 0) {
      report(["Direct importers and path readers failed; later rounds did not run."]);
      return status ?? 1;
    }
    report(["Direct importers and path readers passed."]);
  }
  return runRepetitions(selection.repeat, shard, run, report, workers);
}

/**
 * The one place every local round of `runLocalUnits` runs in, within `mostMib`: the workers of its widest round and the
 * memory of the round that asks the most, which one holding a file that starts the whole core can do while narrower.
 */
export function localRunNeeds(
  selection: LocalSelection,
  workers?: number,
  mostMib?: number,
): ReturnType<typeof vitestRunNeeds> {
  const rounds = [selection.repeat, selection.once].map((files) =>
    vitestRunNeeds(files.length, workers, mostMib, wholeCoreFiles(files)),
  );
  const asks = (round: ReturnType<typeof vitestRunNeeds>) => round.measuredMib ?? round.needs.memoryMib;
  const most = rounds.reduce((held, round) => (asks(round) > asks(held) ? round : held));
  const widest = Math.max(...rounds.map((round) => round.workers));
  return { ...most, workers: widest, needs: { ...most.needs, processors: widest } };
}

/**
 * The local rounds, then `keep` the pass only when every round passed and the run was not one shard of several, which
 * proves only its own part: a failed, stopped or interrupted run keeps nothing, so the next run still measures from
 * the last whole pass.
 */
export function runKeepingPass(
  selection: LocalSelection,
  shard: string | undefined,
  run: (args: string[]) => number | null,
  report: (lines: string[]) => void,
  keep: () => void,
  workers?: string,
): number {
  const status = runLocalUnits(selection, shard, run, report, workers);
  if (status === 0 && shard === undefined) keep();
  return status;
}

export function summaryLines(
  base: string,
  selection: LocalPick,
  shard?: string,
  whole?: LocalPick,
): string[] {
  if (whole && whole !== selection) return sincePassLines(selection, whole);
  const { repeat, once, onMac } = selection;
  const lines =
    repeat.length === 0
      ? [`No surviving Vitest file this change adds or edits since ${base} needs local rounds.`]
      : [
          shard === undefined
            ? `Hosted Linux cannot prove these edited files, so they run ${REPEATS} total local rounds (ordinary coverage included), since ${base}:`
            : `Local Vitest shard ${shard} runs ${REPEATS} total rounds from these candidates, since ${base}; together the shards cover every file:`,
          ...repeat.map((file) => `- \`${file}\` (${linuxCannotProve(file)})`),
        ];
  lines.push(
    "",
    "Unedited direct importers and literal path readers that need a Mac run once locally (no transitive reach):",
    ...once.map((file) => `- \`${file}\``),
  );
  if (onMac.length > 0)
    lines.push(
      "",
      "These included files need a Mac (scripts/mac-unit-tests.ts); they are not excluded from local rounds:",
      ...onMac.map((file) => `- \`${file}\``),
    );
  return [...lines, ...branchCheckLines(selection)];
}

/** What this run leaves to the branch check, so a crewmate waits for that check and not for a local place. */
function branchCheckLines({ hostedRounds, toBranchCheck }: LocalPick): string[] {
  const list = (files: readonly string[]) => files.map((file) => `- \`${file}\``);
  return [
    ...(hostedRounds.length === 0
      ? []
      : [
          "",
          `The branch check runs these edited files ${REPEATS} rounds on hosted Linux once the branch is pushed, so they run none here:`,
          ...list(hostedRounds),
        ]),
    ...(toBranchCheck.length === 0
      ? []
      : ["", "The branch check also runs these unedited readers once, so they do not run here:", ...list(toBranchCheck)]),
  ];
}

/** A run narrowed to a kept pass, in words that say why each file runs again. */
function sincePassLines({ repeat, once, onMac }: LocalSelection, whole: LocalPick): string[] {
  const list = (files: readonly string[]) => files.map((file) => `- \`${file}\``);
  const edited = once.filter((file) => whole.repeat.includes(file));
  const readers = once.filter((file) => !whole.repeat.includes(file));
  const lines = [
    ...(repeat.length === 0
      ? ["No edited test file changed since the kept pass or is new to its three-round files, so none runs its rounds again."]
      : [
          `These edited files changed since the kept pass or are new to its three-round files, so they run ${REPEATS} total local rounds:`,
          ...list(repeat),
        ]),
    "",
    ...(edited.length === 0
      ? []
      : [
          "These edited files are as their rounds passed but read a file that changed since, so they run once:",
          ...list(edited),
          "",
        ]),
    "These unedited readers changed, read a file that changed since the kept pass, or are new to its selection, so they run once:",
    ...list(readers),
  ];
  if (onMac.length > 0)
    lines.push(
      "",
      "These included files need a Mac (scripts/mac-unit-tests.ts); they are not excluded from local rounds:",
      ...list(onMac),
    );
  return [...lines, ...branchCheckLines(whole)];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const value = (flag: string, fallback: string) => {
    const at = args.indexOf(flag);
    return at >= 0 ? (args[at + 1] ?? "") : fallback;
  };
  const base = value("--base", "origin/main");
  const report = (lines: string[]) => {
    console.log(lines.join("\n"));
    if (args.includes("--run") && process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        ["### Unit-file repeats", "", ...lines, ""].join("\n"),
      );
  };
  const comparedHead = value("--head", "HEAD");
  const root = resolve(value("--root", ROOT));
  const changed = changedPaths(base, comparedHead, root);
  if (changed === undefined) {
    console.error(
      `The change's base ${base} cannot be read, so its edited test files are unknown.`,
    );
    process.exitCode = 1;
    return;
  }
  const lockfilePatch = changed.includes(PNPM_LOCKFILE)
    ? execFileSync(
        "git",
        [
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          "-U0",
          `${base}...${comparedHead}`,
          "--",
          PNPM_LOCKFILE,
        ],
        { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      )
    : "";
  const owed = args.includes("--owed");
  if (owed || args.includes("--reach")) {
    const whole = selectLinuxReach(changed, root, lockfilePatch);
    const reach = owed ? owedRounds(whole) : whole;
    const { run, repeat, elsewhere, windows } = reach;
    if (args.includes("--windows")) {
      console.log(
        windows.length > 0
          ? `The change reaches ${windows.length} Windows-only test file${windows.length === 1 ? "" : "s"}, which run on Windows beside this check: ${windows.join(" ")}`
          : "The change reaches no Windows-only test file.",
      );
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tests=${windows.join(" ")}\n`);
      return;
    }
    const selected = [...run, ...repeat];
    const timings = reachSeconds(reach, reachTimings());
    const parts = reachParts(selected, timings);
    const seconds = (files: readonly string[]) =>
      Math.round(files.reduce((sum, file) => sum + (timings[file] ?? 0), 0));
    if (args.includes("--all-parts")) {
      const matrix = selected.length > 0 ? partMatrix(parts) : "";
      console.log(
        `The ${selected.length} selected files hold about ${seconds(selected)} measured seconds: ${matrix || "nothing to run"}`,
      );
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `parts=${matrix}\n`);
      return;
    }
    if (args.includes("--needs-part")) {
      const index = Number(value("--needs-part", ""));
      let needed: boolean;
      try {
        needed = needsPart(parts, index);
      } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
        return;
      }
      console.log(
        `The ${selected.length} selected files hold about ${seconds(selected)} measured seconds, so they run as ${parts.length} part${parts.length === 1 ? "" : "s"}; ${needed ? `this machine runs part ${index}.` : `part ${index} has nothing to run, so this machine ends here.`}`,
      );
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${needed}\n`);
      return;
    }
    if (args.includes("--later-parts")) {
      const later = laterParts(parts);
      console.log(
        later
          ? `The ${selected.length} selected files hold about ${seconds(selected)} measured seconds, so they run as ${parts.length} parts; the code checks start parts ${REACH_PARTS_AT_ONCE + 1} to ${parts.length}: ${later}`
          : `The ${selected.length} selected files hold about ${seconds(selected)} measured seconds, ${parts.length} part${parts.length === 1 ? "" : "s"}, which start without waiting for this count.`,
      );
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `later=${later}\n`);
      return;
    }
    let mine: string[];
    try {
      mine = args.includes("--part") ? reachPart(parts, value("--part", "")) : selected;
    } catch (error) {
      console.error((error as Error).message);
      process.exitCode = 1;
      return;
    }
    const lines = [
      `Edited test files since ${base}, ${REPEATS} rounds in CI:`,
      ...repeat.map((file) => {
        const why = linuxCannotProve(file, root);
        return `- \`${file}\`${why ? ` (keeps its local rounds too: ${why})` : ""}`;
      }),
    ];
    if (run.length > 0)
      lines.push(
        "",
        "Unedited direct importers and literal path readers, one round in CI:",
        ...run.map((file) => `- \`${file}\``),
      );
    if (elsewhere.length > 0)
      lines.push(
        "",
        "Test files this round leaves to another run:",
        ...elsewhere.map(({ file, where }) => `- \`${file}\` (${where})`),
      );
    if (windows.length > 0)
      lines.push(
        "",
        "Windows-only test files, whose Windows cases skip here and run in the branch check's Windows job:",
        ...windows.map((file) => `- \`${file}\``),
      );
    if (parts.length > 1)
      lines.push(
        "",
        `These files hold about ${seconds(selected)} measured seconds, so they run as ${parts.length} parts on as many machines side by side: a part holds at least ${REACH_PART_FLOOR} and at most ${REACH_PART_SECONDS}, give or take one file.`,
        ...(mine === selected
          ? []
          : [
              `This step runs part ${value("--part", "")}, about ${seconds(mine)} measured seconds:`,
              ...mine.map((file) => `- \`${file}\``),
            ]),
      );
    report(lines);
    if (!args.includes("--run")) return;
    if (args.includes("--end-history")) endHistoryAtHead(root);
    const vitest = (command: string[]) =>
      spawnSync("pnpm", command, { cwd: root, stdio: "inherit" }).status;
    const edited = new Set(repeat);
    // Both go, so one push shows a failing reader and a failing round.
    const readers = runLinuxReach(mine.filter((file) => !edited.has(file)), vitest, report, root);
    const rounds = runEditedRounds(mine.filter((file) => edited.has(file)), vitest, report, root);
    process.exitCode = readers || rounds;
    return;
  }
  // A run about to wait in line chooses in turn; its hold's payload chooses again inside the memory the line gave it.
  // The turn lasts until `takeHeavyRunPlace` replaces this process, which frees what choosing loaded and drops the
  // turn's lock together. Without `process.execve` (Windows) a waiting run keeps both, so it takes no turn.
  const turn =
    args.includes("--run") && !ownHoldPayload() && mayAskLine() && process.execve
      ? await takeChoosingTurn(choosingTurnFolder(ROOT))
      : undefined;
  const whole = selectLocalUnits(changed, ROOT, lockfilePatch);
  const shard = args.includes("--shard") ? value("--shard", "") : undefined;
  const workers = args.includes("--workers") ? value("--workers", "") : undefined;
  // The tree as the run starts: an edit made while it runs differs from it, so the next run runs what that edit reaches.
  const tree = workingTree(ROOT);
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const kept = args.includes("--full") ? undefined : readPass(ROOT);
  const { selection, lines: keptLines } = kept ? sinceKeptPass(whole, kept, tree) : { selection: whole, lines: [] };
  // Its own hold's payload is this script started again, after the summary was already said.
  if (!ownHoldPayload()) report([...keptLines, ...summaryLines(base, selection, shard, whole)]);
  if (!args.includes("--run")) return;
  const keep = () => {
    if (shard !== undefined || whole.repeat.length + whole.once.length === 0) return;
    writePass({ head, tree, at: new Date().toISOString(), repeat: whole.repeat, once: whole.once }, ROOT);
    report([`Kept this pass in the working copy's git folder: a later run runs only what changes since reach.`]);
  };
  if (selection.repeat.length + selection.once.length === 0) {
    keep();
    return;
  }
  if (process.platform !== "darwin" && selection.onMac.length > 0)
    throw new Error(
      "This selected local batch includes native files that need a Mac; do not count skipped native cases as proof.",
    );
  const requestedWorkers = workers !== undefined ? Number(workers) : undefined;
  if (requestedWorkers !== undefined && (!Number.isInteger(requestedWorkers) || requestedWorkers < 1))
    throw new Error(`Invalid worker count: ${workers}`);
  const sized = localRunNeeds(selection, requestedWorkers, oneRunMostMib());
  if (sized.measuredMib !== undefined && !ownHoldPayload() && mayAskLine())
    report([
      `This computer's load line gives one run at most ${sized.needs.memoryMib} MiB, so this run asks that, below the ${sized.measuredMib} MiB a round this wide asks where it fits; it may use more than it declares.`,
    ]);
  const place = await takeHeavyRunPlace("unit-repeats", { needs: sized.needs, rerun: thisRun() });
  // The line did not answer, so this process goes on to its rounds.
  turn?.end();
  try {
    const effectiveWorkers = place.needs || place.hold ? String(sized.workers) : workers;
    const childEnv = place.hold
      ? { ...process.env, ...passHold(place.hold) }
      : process.env;
    process.exitCode = runKeepingPass(
      selection,
      shard,
      (command) => spawnSync("pnpm", command, { cwd: ROOT, stdio: "inherit", env: childEnv }).status,
      report,
      keep,
      effectiveWorkers,
    );
  } finally {
    place.close();
  }
}

/** What still runs beside a kept pass, and the lines that name the pass and what it leaves to run. */
function sinceKeptPass(
  whole: LocalPick,
  kept: RecordedPass,
  tree: string,
): { selection: LocalPick; lines: string[] } {
  const named = `The pass kept at ${kept.head.slice(0, 12)} (${kept.at})`;
  const since = treeDifference(kept.tree, tree, ROOT);
  const narrowed =
    since === undefined
      ? ({ kind: "whole", reason: "the working copy it tested can no longer be read" } as const)
      : narrowToPass(
          whole,
          kept,
          since,
          (paths) => directUnitReach(paths, unitFiles(ROOT), ROOT),
          wholeRunFiles(ROOT),
        );
  if (narrowed.kind === "whole")
    return {
      selection: whole,
      lines: [`${named} does not stand: ${narrowed.reason}. Every selected file runs.`, ""],
    };
  const shown = since ?? [];
  return {
    selection: { repeat: narrowed.repeat, once: narrowed.once, onMac: narrowed.onMac, hostedRounds: whole.hostedRounds, toBranchCheck: whole.toBranchCheck },
    lines: [
      `${named} stands for ${narrowed.reused.length} of the ${whole.repeat.length + whole.once.length} selected files, which nothing changed since reaches.`,
      shown.length === 0
        ? "Nothing changed since it."
        : `Changed since it (${shown.length}):`,
      ...shown.slice(0, 20).map((path) => `- \`${path}\``),
      ...(shown.length > 20 ? [`- and ${shown.length - 20} more`] : []),
      "Only what those changes reach runs below; `--full` runs every selected file.",
      "",
    ],
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
