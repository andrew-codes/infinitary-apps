import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { APP_GIT_IDENTITY, cleanupsSettled, git, holdCleanups, withWorktreeFiles } from "./git";
import { tooManyLooseObjects } from "./gitCleanup";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Who runs git's automatic cleanup after a fetch the app makes, on real
 * repositories (INF-14073: a fetch starts none inside its time limit, the app
 * runs it itself, and one that fails is not repeated at every fetch). Git's
 * own trace names each program it started and the program that started it.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const FETCH = [
  "fetch",
  "--quiet",
  "--no-tags",
  "origin",
  "+refs/heads/main:refs/remotes/origin/main",
];
let trace = "";

beforeEach(() => {
  trace = join(scratchDir("infinitary-git-trace-"), "trace.json");
  vi.stubEnv("GIT_TRACE2_EVENT", trace);
});

// A test ends only once every cleanup its fetches asked for has ended: one still
// writing in its project as the scratch folders go can leave a folder behind for
// the run's leftover scan.
afterEach(async () => {
  try {
    await cleanupsSettled();
  } finally {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  }
});

/** A fetch the app makes, which asks for a cleanup once it ends. */
const fetched = (dir: string, options?: Parameters<typeof git>[2]) => git(dir, FETCH, options);

/** Git as a person runs it, outside the app, starting no cleanup and leaving no trace. */
function byHand(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      ...["-c", "maintenance.auto=false", "-c", "user.name=Cleanup Test"],
      ...["-c", "user.email=cleanup@test", "-C", dir, ...args],
    ],
    { encoding: "utf8", env: { ...process.env, GIT_TRACE2_EVENT: "0" } },
  ).trim();
}

/**
 * A project whose last fetches each left a pack, so git's cleanup is due at the next one.
 * The strategy is pinned because git 2.54's default one fails on a stale lock only where
 * it has old history to drop, while the one before it fails at every cleanup.
 */
function projectDueForCleanup(): string {
  const root = realpathSync(scratchDir("infinitary-cleanup-"));
  const [origin, project] = [join(root, "origin"), join(root, "project")];
  byHand(root, "init", "--quiet", "--initial-branch=main", origin);
  byHand(origin, "commit", "--quiet", "--allow-empty", "-m", "first");
  byHand(root, "clone", "--quiet", origin, project);
  byHand(project, "config", "fetch.unpackLimit", "1");
  byHand(project, "config", "gc.autoPackLimit", "1");
  byHand(project, "config", "maintenance.strategy", "gc");
  for (const message of ["second", "third", "fourth"]) {
    byHand(origin, "commit", "--quiet", "--allow-empty", "-m", message);
    if (message !== "fourth") byHand(project, ...FETCH);
  }
  return project;
}

/** How many `git maintenance run` programs git's trace saw end. */
function cleanupsEnded(): number {
  if (!existsSync(trace)) return 0;
  const events = readFileSync(trace, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { event: string; sid: string; argv?: string[] });
  const cleanupSids = new Set(
    events
      .filter(({ event, argv }) => event === "start" && argv?.includes("maintenance"))
      .map(({ sid }) => sid),
  );
  return events.filter(({ event, sid }) => event === "exit" && cleanupSids.has(sid)).length;
}

const packs = (project: string) =>
  readdirSync(join(project, ".git/objects/pack")).filter((name) => name.endsWith(".pack")).length;

type Cleanup = { project: string; byTheFetch: boolean };

/** Every `git maintenance run` git's trace names, and whether a git the app ran started it. */
function cleanups(): Cleanup[] {
  if (!existsSync(trace)) return [];
  return readFileSync(trace, "utf8")
    .split("\n")
    .filter((line) => line.includes('"event":"start"'))
    .map((line) => JSON.parse(line) as { sid: string; argv: string[] })
    .filter(({ argv }) => argv.includes("maintenance"))
    .map(({ sid, argv }) => ({
      project: argv[argv.indexOf("-C") + 1] ?? "",
      byTheFetch: sid.includes("/"),
    }));
}

/** The project's git folder once for each of the two passes one cleanup runs. */
const passes = (project: string) => [join(project, ".git"), join(project, ".git")];

const cleaned = (project: string) =>
  vi.waitFor(() => expect(packs(project)).toBe(1), { interval: 50 });

it("cleans up after a fetch, in a program the fetch did not start", async () => {
  const project = projectDueForCleanup();
  await fetched(project, { timeoutMs: 30_000 });
  await cleaned(project);
  // One pass outside the queue worktree commands take, one inside it (`WITHOUT_WORKTREE_PRUNING`).
  expect(cleanups()).toEqual(
    passes(project).map((folder) => ({ project: folder, byTheFetch: false })),
  );
});

// INF-18497: a test file that removed its projects while a fetch's cleanup still ran
// there got that cleanup's warning after the file ended, which failed its whole run.
it("has ended every fetch's cleanup once the cleanups are settled", async () => {
  const project = projectDueForCleanup();
  await fetched(project);
  await cleanupsSettled();
  expect(cleanupsEnded()).toBe(2);
  expect(packs(project)).toBe(1);
});

it("starts none where the repository or the fetch asks for none", async () => {
  const settled = projectDueForCleanup();
  byHand(settled, "config", "maintenance.auto", "false");
  await fetched(settled);
  const handedOver = projectDueForCleanup();
  await git(handedOver, [
    "-c",
    "protocol.version=2",
    ...FETCH.toSpliced(1, 0, "--no-auto-maintenance"),
  ]);
  const later = projectDueForCleanup();
  await fetched(later);
  await cleaned(later);
  expect(cleanups().map(({ project }) => project)).toEqual(passes(later));
});

// INF-17856: git 2.54's default cleanup deleted the folder `git worktree add`
// had just made under .git/worktrees, before the lock that marks it as being
// made, and the add failed.
it("leaves the folder of a working copy git is still making while a fetch's cleanup runs", async () => {
  const project = projectDueForCleanup();
  // The strategy git 2.54 makes the default, which prunes such a folder on git 2.53 as well.
  byHand(project, "config", "maintenance.strategy", "geometric");
  const starting = join(project, ".git/worktrees/starting");
  await withWorktreeFiles(project, async () => {
    mkdirSync(starting, { recursive: true });
    await fetched(project);
    // The pass outside the queue ends while the add still holds it; the other waits for the add.
    await vi.waitFor(() => expect(cleanupsEnded()).toBe(1), { interval: 50 });
    expect(existsSync(starting)).toBe(true);
    expect(cleanupsEnded()).toBe(1);
    // As the add does next, which keeps a later prune from taking the folder.
    writeFileSync(join(starting, "locked"), "initializing");
  });
  await vi.waitFor(() => expect(cleanupsEnded()).toBe(2), { interval: 50 });
  expect(existsSync(starting)).toBe(true);
});

// INF-13489: a launch holds the cleanups while it names saved work again, which
// one would delete, and brings a folder that is behind up to date meanwhile.
it("starts none from any command while the cleanups are held", async () => {
  const project = projectDueForCleanup();
  const commit = [...APP_GIT_IDENTITY, "commit", "--quiet", "--allow-empty", "-m"];
  const release = holdCleanups();
  onTestFinished(release);
  await fetched(project);
  await git(project, ["merge", "--quiet", "--ff-only", "refs/remotes/origin/main"]);
  await git(project, ["switch", "--quiet", "--create", "side"]);
  await git(project, [...commit, "beside"]);
  await git(project, ["switch", "--quiet", "main"]);
  await git(project, [...APP_GIT_IDENTITY, "merge", "--quiet", "--no-ff", "-m", "both", "side"]);
  expect(cleanups()).toEqual([]);
  release();
  // Git's own cleanup after a commit runs in the background unless told not to;
  // told, as the app tells its own, it ends before the commit does.
  await git(project, ["-c", "gc.autoDetach=false", ...commit, "later"]);
  expect(cleanups()).toHaveLength(1);
  await cleaned(project);
});

it("does not start a cleanup that failed over at the next fetch, whichever working copy fetches", async () => {
  const said = vi.spyOn(console, "warn").mockImplementation(() => {});
  const project = projectDueForCleanup();
  const copy = join(dirname(project), "copy");
  byHand(project, "worktree", "add", "--quiet", "-b", "task", copy);
  // What a stopped cleanup left in a real project: an empty lock beside a ref with a history.
  mkdirSync(join(project, ".git/refs/remotes/pr"), { recursive: true });
  byHand(project, "update-ref", "--create-reflog", "refs/remotes/pr/320", "HEAD");
  writeFileSync(join(project, ".git/refs/remotes/pr/320.lock"), "");
  await fetched(project);
  await vi.waitFor(() => expect(said).toHaveBeenCalled(), { interval: 50 });
  await fetched(project);
  await fetched(copy);
  const later = projectDueForCleanup();
  await fetched(later);
  await cleaned(later);
  expect(cleanups().map(({ project: folder }) => folder)).toEqual([
    ...passes(project),
    ...passes(later),
  ]);
});

it("removes an empty lock a stopped git left days ago, so the cleanup drops old history again", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const project = projectDueForCleanup();
  const [first, newest] = ["main", "origin/main"].map((name) => byHand(project, "rev-parse", name));
  const ref = "refs/remotes/pr/320";
  // A branch with history older than the 90 days git's cleanup keeps (gc.reflogExpire).
  const daysAgo = (days: number) => Math.floor((Date.now() - days * DAY_MS) / 1000);
  execFileSync(
    "git",
    [
      ...["-c", "user.name=Cleanup Test", "-c", "user.email=cleanup@test", "-C", project],
      ...["update-ref", "--create-reflog", ref, first ?? ""],
    ],
    {
      env: { ...process.env, GIT_TRACE2_EVENT: "0", GIT_COMMITTER_DATE: `@${daysAgo(100)} +0000` },
    },
  );
  byHand(project, "update-ref", ref, newest ?? "");
  const history = () => byHand(project, "log", "--walk-reflogs", "--format=%H", ref).split("\n");
  expect(history()).toEqual([newest, first]);
  // What a stopped git left beside it, as old as the two locks INF-14069 found.
  const lock = join(project, ".git", `${ref}.lock`);
  writeFileSync(lock, "");
  utimesSync(lock, daysAgo(3), daysAgo(3));
  await fetched(project);
  await vi.waitFor(() => expect(existsSync(lock)).toBe(false), { interval: 50 });
  expect(byHand(project, "rev-parse", ref)).toBe(newest);
  // The failed cleanup still packed the fetched objects, so the next one due is the one that drops history.
  byHand(join(dirname(project), "origin"), "commit", "--quiet", "--allow-empty", "-m", "fifth");
  await vi.waitFor(
    async () => {
      await fetched(project);
      expect(history()).toEqual([newest]);
    },
    { interval: 50 },
  );
});

// INF-17710: a project with more unnamed loose objects than git's limit was
// cleaned up again at every fetch, each time to no effect, for hours.
it("does not clean up again at the next fetch when only objects nothing names are left loose", async () => {
  const root = realpathSync(scratchDir("infinitary-cleanup-"));
  const [origin, project] = [join(root, "origin"), join(root, "project")];
  byHand(root, "init", "--quiet", "--initial-branch=main", origin);
  byHand(origin, "commit", "--quiet", "--allow-empty", "-m", "first");
  byHand(root, "clone", "--quiet", origin, project);
  byHand(project, "config", "maintenance.strategy", "gc");
  byHand(project, "config", "gc.auto", "256");
  // What an amended commit or a dropped stash leaves: 1,500 file versions nothing names.
  const files = Array.from({ length: 1_500 }, (_, at) => join(root, `version-${at}`));
  for (const [at, file] of files.entries()) writeFileSync(file, `unnamed ${at}`);
  const versions = execFileSync("git", ["-C", project, "hash-object", "-w", "--stdin-paths"], {
    encoding: "utf8",
    input: files.join("\n"),
    env: { ...process.env, GIT_TRACE2_EVENT: "0" },
  })
    .trim()
    .split("\n");
  expect(await tooManyLooseObjects(join(project, ".git"), 256)).toBe(true);

  await fetched(project);
  await cleanupsSettled();
  const collected = () =>
    readFileSync(trace, "utf8")
      .split("\n")
      .filter((line) => line.includes('"event":"start"') && /"gc","--auto"/.test(line)).length;
  expect(collected()).toBe(1);

  await fetched(project);
  await cleanupsSettled();
  expect(collected()).toBe(1);
  expect(byHand(project, "cat-file", "-p", versions[0] ?? "")).toBe("unnamed 0");
  expect(byHand(project, "cat-file", "-p", versions[1_499] ?? "")).toBe("unnamed 1499");
});
