import {
  chmodSync,
  type Dirent,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProgramOutcome } from "../../src/shared/leftoverPrograms";
import { RUN_ROOT_ENV, readScratchFolders, SCRATCH_FOLDERS_FILE } from "./runScratchFolders.ts";

/**
 * One private temp root per test run (vitest and Playwright alike).
 *
 * The run points TMPDIR at it before any test process starts, so every
 * `os.tmpdir()` in a test, a fixture, a stub and the app under test lands
 * inside it rather than in the shared system temp directory. A killed or
 * crashed run cannot leak into the shared directory either: its root is the
 * one entry it leaves, and the next run's sweep removes it once its owner
 * process is gone. The root's name carries the owner pid for that sweep.
 *
 * At the end of a run the root must be empty: `closeRunTempRoot` names
 * leftover files, ends programs holding the run's folders, and reports
 * every program still running when its stop reached it, even one the end
 * request ended.
 */

/** The one shared-temp entry every run root lives under. */
const RUNS_DIR_NAME = "infinitary-runs";

/** Where Playwright keeps the JavaScript it compiles from this checkout's TypeScript. */
const PLAYWRIGHT_TRANSFORM_CACHE = join(
  import.meta.dirname,
  "..",
  "..",
  "node_modules",
  ".cache",
  "playwright-transform",
);

/**
 * Caches third-party tools keep in TMPDIR under one fixed name, reused run
 * after run rather than accumulating: Node's module compile cache (pnpm
 * turns it on). They go with the root, unreported. Playwright's transform
 * cache stays in the checkout instead (openRunTempRoot).
 */
const TOOL_CACHES = [/^node-compile-cache$/];

export type RunTempRoot = {
  /** The private root this run's TMPDIR points at. */
  root: string;
  /** TMPDIR as it was before the run replaced it (undefined = unset). */
  previousTmpdir: string | undefined;
  previousRunRoot: string | undefined;
  abandoned: RunLeaks;
};

export type RunLeaks = {
  entries: string[];
  programs: ProgramOutcome[];
  /** Each root whose holders could not be read, and which reading failed and why. */
  unreadable: { root: string; why: string }[];
};

const emptyLeaks = (): RunLeaks => ({ entries: [], programs: [], unreadable: [] });

/** Reuses the task-close reader and birth-checked stop, but a finished run owns its children too. */
async function endPrograms(root: string, excludeFolders: string[] = []): Promise<RunLeaks> {
  // Node's build scripts also import ownerAlive. Load the core only in a
  // runner, whose resolver knows the core's shared-module aliases. An e2e
  // run's teardown compiles all this reaches, so none of it reaches the
  // message catalog (src/shared/resourceReadTimeout.ts).
  const { findFolderHolders, endHolder } = await import("../../src/core/placed/folderHolders.ts");
  const leaked = emptyLeaks();
  const reading = await findFolderHolders([root, ...readScratchFolders(root)], {
    protectDescendants: false,
    excludeFolders,
  });
  if (reading.status === "unreadable") leaked.unreadable.push({ root, why: reading.why });
  if (reading.status === "checked")
    leaked.programs = await Promise.all(reading.holders.map((holder) => endHolder(holder)));
  return leaked;
}

function canRemove(leaked: RunLeaks): boolean {
  return leaked.unreadable.length === 0 && !leaked.programs.some((p) => p.outcome === "survived");
}

/** Whether a process with this pid is running, whoever owns it. */
export function ownerAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Gives every real folder under `folder` back to its owner, never following a link out of it. */
function openFolders(folder: string): void {
  let entries: Dirent[];
  try {
    chmodSync(folder, 0o700);
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return; // Another run cleared it meanwhile, or the removal after this says why it cannot.
  }
  for (const entry of entries) if (entry.isDirectory()) openFolders(join(folder, entry.name));
}

/**
 * Removes a run's root, and answers why when it cannot instead of throwing:
 * a throw here would stop every later run on the computer before its first test.
 *
 * A test that shuts a folder on purpose (mode 0500) and fails or is killed
 * before opening it again leaves a folder nobody can empty. On a Mac Node's
 * `rmSync` reports that as ENOTEMPTY on the root, not as the EACCES it met
 * inside, so any failure is answered by opening the folders and trying again.
 */
function removeRoot(root: string): Error | undefined {
  try {
    rmSync(root, { recursive: true, force: true });
    return undefined;
  } catch {
    openFolders(root);
  }
  try {
    rmSync(root, { recursive: true, force: true });
    return undefined;
  } catch (error) {
    return error as Error;
  }
}

function warnKept(root: string, error: unknown): void {
  const why = (error as NodeJS.ErrnoException).code ?? String(error);
  console.warn(`Could not clear ${root} (${why}); kept it for the next run.`);
}

/** What a run puts before an ended run's folder name to take it: this word and its own process number. */
const TAKEN = /^swept-\d+-/;

/**
 * Clears an ended run's root under a name of this run's own.
 *
 * Several runs started together sweep the same root, and each asks whatever
 * holds a file open there to end. A run part-way through a removal holds the
 * folders it is emptying, so it takes the root by renaming it first: the
 * system lists its open files by the new name, which no other run reads while
 * this process lives. One rename wins; the others find the root gone. A run
 * killed part-way leaves a name with its own ended number for the next sweep.
 */
function clearAbandoned(runsDir: string, name: string): void {
  const root = join(runsDir, name);
  const taken = join(runsDir, `swept-${process.pid}-${name.replace(TAKEN, "")}`);
  try {
    renameSync(root, taken);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return;
  }
  const failed = removeRoot(taken);
  if (!failed) return;
  renameSync(taken, root);
  warnKept(root, failed);
}

/** Removes run roots whose owning process no longer exists. */
async function sweepAbandonedRoots(runsDir: string): Promise<RunLeaks> {
  const leaked = emptyLeaks();
  let names: string[];
  try {
    names = readdirSync(runsDir);
  } catch {
    return leaked;
  }
  for (const name of names) {
    const pid = Number(/^[a-z0-9]+-(\d+)-/.exec(name)?.[1]);
    if (!Number.isInteger(pid) || pid <= 0 || ownerAlive(pid)) continue;
    const root = join(runsDir, name);
    try {
      // Another run sweeping this root holds its list of outside folders open
      // for the length of one read, before it takes the root. Nothing else
      // keeps that file open, so a program found by it alone is such a run.
      const found = await endPrograms(root, [join(root, SCRATCH_FOLDERS_FILE)]);
      leaked.programs.push(...found.programs);
      leaked.unreadable.push(...found.unreadable);
      if (canRemove(found)) clearAbandoned(runsDir, name);
    } catch (error) {
      warnKept(root, error);
    }
  }
  return leaked;
}

/**
 * Makes this run's root. A run that closes takes the shared folder with it
 * once that is empty (`closeRunTempRoot`), at any moment, so a folder gone
 * between the two calls is made again; a Mac answers EINVAL when it goes
 * during the second. The tries are counted because a TMPDIR that is a dead
 * link answers ENOENT every time.
 */
function makeRoot(runsDir: string, kind: string): string {
  for (let tries = 1; ; tries++) {
    try {
      mkdirSync(runsDir, { recursive: true });
      return mkdtempSync(join(runsDir, `${kind}-${process.pid}-`));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!["ENOENT", "EINVAL"].includes(code) || tries === 100) throw error;
    }
  }
}

/**
 * Creates this run's root under the shared temp directory and points TMPDIR
 * at it, so child processes started from here on inherit it. `kind` is a
 * short label (`unit`, `e2e`) that shows up in the root's name.
 */
export async function openRunTempRoot(kind: string): Promise<RunTempRoot> {
  const previousTmpdir = process.env.TMPDIR;
  const runsDir = join(tmpdir(), RUNS_DIR_NAME);
  const abandoned = await sweepAbandonedRoots(runsDir);
  const root = makeRoot(runsDir, kind);
  // Each Playwright process picks its transform cache as it loads. Every one
  // this run starts gets the checkout's own, the folder our Playwright patch
  // defaults to, so none keeps a cache in this root, even under an install
  // that left the patch out (scripts/apply-skipped-patches.ts).
  process.env.PWTEST_CACHE_DIR ??= PLAYWRIGHT_TRANSFORM_CACHE;
  const previousRunRoot = process.env[RUN_ROOT_ENV];
  process.env[RUN_ROOT_ENV] = root;
  process.env.TMPDIR = root;
  return { root, previousTmpdir, previousRunRoot, abandoned };
}

function remaining(root: string): string[] {
  try {
    return readdirSync(root)
      .filter(
        (name) => name !== SCRATCH_FOLDERS_FILE && !TOOL_CACHES.some((cache) => cache.test(name)),
      )
      .sort();
  } catch {
    return []; // Already gone: nothing is left in it.
  }
}

/**
 * Ends holders before removing the run's root, restores the environment,
 * and returns leftover entries, programs and unreadable checks. A survivor
 * or an unreadable check keeps the root for the next sweep. An unreadable
 * check is printed here and fails no run: a busy computer can cause it, and
 * the sweep still ends and names a program left in the kept root. The shared
 * `infinitary-runs` directory goes once no other run is using it.
 *
 * `graceMs` is how long entries may still be disappearing: Playwright runs
 * the global teardown while its last workers are still exiting, and a
 * worker removes its scratch directories as it exits.
 */
export async function closeRunTempRoot(
  { root, previousTmpdir, previousRunRoot, abandoned }: RunTempRoot,
  graceMs = 0,
  ignoredEntries: readonly RegExp[] = [],
): Promise<RunLeaks> {
  const deadline = Date.now() + graceMs;
  let leaked = remaining(root);
  while (leaked.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    leaked = remaining(root);
  }
  try {
    // Vitest's browser closes after global teardown. Its known profiles and
    // artifacts still have a live owner; no other scratch folder is exempt.
    const ignored = leaked.filter((name) => ignoredEntries.some((pattern) => pattern.test(name)));
    const found = await endPrograms(
      root,
      ignored.map((name) => join(root, name)),
    );
    const failed = canRemove(found) ? removeRoot(root) : undefined;
    if (failed) warnKept(root, failed);
    const unreadable = [...abandoned.unreadable, ...found.unreadable];
    for (const { root: kept, why } of unreadable)
      console.warn(`Could not check programs holding ${kept} (${why}); kept it for the next run.`);
    return {
      entries: leaked.filter((name) => !ignored.includes(name)),
      programs: [...abandoned.programs, ...found.programs],
      unreadable,
    };
  } finally {
    if (previousTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previousTmpdir;
    if (previousRunRoot === undefined) delete process.env[RUN_ROOT_ENV];
    else process.env[RUN_ROOT_ENV] = previousRunRoot;
    try {
      rmdirSync(join(tmpdir(), RUNS_DIR_NAME));
    } catch {
      // Another run still holds a root there, or it is already gone.
    }
  }
}

/**
 * The failure message for a run that left entries or programs behind: every
 * entry is named, grouped by its prefix (the name without mkdtemp's random
 * suffix) so the creator is easy to find.
 */
export function leakReport(kind: string, leaks: RunLeaks): string {
  const leaked = leaks.entries;
  // A program that had ended on its own before its stop reached it was not left
  // running: whether the scan listed it at all turned only on when the scan read.
  const programs = leaks.programs.filter((program) => program.outcome !== "gone");
  const groups = new Map<string, string[]>();
  for (const name of leaked) {
    const prefix = name.replace(/[A-Za-z0-9]{6}$/, "");
    groups.set(prefix, [...(groups.get(prefix) ?? []), name]);
  }
  const lines = [...groups].map(([prefix, names]) =>
    names.length === 1 ? `  ${names[0]}` : `  ${prefix}* x${names.length}: ${names.join(", ")}`,
  );
  return [
    ...(leaked.length
      ? [
          `The ${kind} run left ${leaked.length} temp ${leaked.length === 1 ? "entry" : "entries"} behind.`,
          "Whatever creates these must remove them (afterEach/afterAll, or tests/helpers/scratchDirs.ts):",
          ...lines,
        ]
      : []),
    ...(programs.length
      ? [
          `The ${kind} run left ${programs.length} program(s) behind. Stop and await each child before its test finishes:`,
          ...programs.map((p) => `  ${p.name} (pid ${p.pid}): ${p.outcome}`),
        ]
      : []),
  ].join("\n");
}
