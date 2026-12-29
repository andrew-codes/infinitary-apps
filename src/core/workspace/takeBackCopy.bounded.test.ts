import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { git } from "./git";
import { WorkspaceService } from "./workspaceService";

/**
 * The rule (INF-15335, from the pool's own "fail closed"): a task's start
 * finds a copy at its own path that is not on its branch, as a quit between
 * a copy's arrival there and its branch switch leaves one, and switches it
 * to the task's branch only when the switch can lose nothing - detached, no
 * commit of its own, nothing in it but dependency trees, and no git
 * operation waiting to be finished in it. Any other copy is refused and left
 * exactly as it was.
 * A bounded check: every combination below, each copy made by git at the
 * task's path as a task's own copy is and then started through
 * `WorkspaceService.createTaskWorktree`. The expected answer is worked out
 * from what the case made, never from the code's own reading.
 * The same holds for a copy with no index (INF-19668): an app restart
 * between a seed's clone and its `git reset` (`WorktreeSeeds.addDetached`)
 * left one at a task's path, all its files read untracked, and every later
 * start of that task refused it. Such a copy, its files possibly not all
 * cloned yet, is taken back when the same rule holds against its commit.
 */

// Integration budget (docs/test-cohorts.md): real git on every case, about
// twenty-five gits a case and 128 cases in four lanes at once; the sweep is
// one test, so its budget is the whole sweep's.
vi.setConfig({ testTimeout: 35_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** A git operation stopped in the copy with its tree clean, and the file git keeps for it there. */
const OPERATIONS = {
  none: null,
  bisect: "BISECT_LOG",
  rebase: "rebase-merge",
  "cherry-pick": "CHERRY_PICK_HEAD",
} as const;

type Case = {
  /** On a branch of its own instead of detached. */
  onBranch: boolean;
  /** A commit made in the copy, which no other ref holds. */
  committed: boolean;
  edited: boolean;
  untracked: boolean;
  /** A file the project ignores that is no dependency tree, such as `.env`. */
  ignored: boolean;
  operation: keyof typeof OPERATIONS;
};

function cases(): Case[] {
  const all: Case[] = [];
  for (const onBranch of [false, true])
    for (const committed of [false, true])
      for (const edited of [false, true])
        for (const untracked of [false, true])
          for (const ignored of [false, true])
            for (const operation of Object.keys(OPERATIONS) as Case["operation"][])
              all.push({ onBranch, committed, edited, untracked, ignored, operation });
  return all;
}

function named(c: Case): string {
  return [
    c.onBranch ? "on a branch" : "detached",
    c.committed ? "own commit" : "no commit",
    c.edited ? "edit" : "no edit",
    c.untracked ? "untracked file" : "no untracked file",
    c.ignored ? "ignored file" : "no ignored file",
    `operation ${c.operation}`,
  ].join(", ");
}

/** A project with an ignore file like a real one's and one commit on main. */
async function project(): Promise<string> {
  const dir = scratchDir("infinitary-take-back-repo-");
  await git(dir, ["init", "--quiet", "--initial-branch=main"]);
  await git(dir, ["config", "user.name", "Take Back Test"]);
  await git(dir, ["config", "user.email", "take-back@test"]);
  await git(dir, ["config", "maintenance.auto", "false"]);
  writeFileSync(join(dir, ".gitignore"), "node_modules/\nout/\n.env\n");
  writeFileSync(join(dir, "README.md"), "# project\n");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "main.ts"), "export const main = 1;\n");
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "--quiet", "-m", "init"]);
  return dir;
}

/** Makes the case's copy at `cwd`, as git and a crewmate would. */
async function copyFor(repo: string, cwd: string, taskId: string, c: Case): Promise<void> {
  await git(repo, ["worktree", "add", "--quiet", "--detach", cwd, "main"]);
  if (c.committed) {
    // The task's id keeps each case's commit its own, never one another case's branch holds.
    writeFileSync(join(cwd, "work.txt"), `${taskId}\n`);
    await git(cwd, ["add", "work.txt"]);
    await git(cwd, ["commit", "--quiet", "-m", "the copy's own commit"]);
  }
  if (c.onBranch) await git(cwd, ["switch", "--quiet", "-c", `side-${taskId}`]);
  if (c.operation === "bisect") await git(cwd, ["bisect", "start"]);
  // Each stops with the tree clean: the rebase at its failing step, the
  // cherry-pick of main onto itself as empty.
  if (c.operation === "rebase")
    await expect(git(cwd, ["rebase", "--exec", "false", "--root"])).rejects.toThrow();
  if (c.operation === "cherry-pick")
    await expect(git(cwd, ["cherry-pick", "main"])).rejects.toThrow();
  const marker = OPERATIONS[c.operation];
  if (marker) expect(existsSync(await gitPath(cwd, marker))).toBe(true);
  mkdirSync(join(cwd, "node_modules", "dep"), { recursive: true });
  writeFileSync(join(cwd, "node_modules", "dep", "index.js"), "module.exports = 1;\n");
  if (c.edited) writeFileSync(join(cwd, "README.md"), "# edited by the task\n");
  if (c.untracked) writeFileSync(join(cwd, "notes.txt"), "untracked\n");
  if (c.ignored) writeFileSync(join(cwd, ".env"), "SECRET=1\n");
}

/** A copy with no index: the restart's cut. */
type UnindexedCase = {
  committed: boolean;
  edited: boolean;
  untracked: boolean;
  ignored: boolean;
  /** A tracked file the clone had not reached yet. */
  missing: boolean;
  operation: "none" | "bisect";
};

function unindexedCases(): UnindexedCase[] {
  const all: UnindexedCase[] = [];
  for (const committed of [false, true])
    for (const edited of [false, true])
      for (const untracked of [false, true])
        for (const ignored of [false, true])
          for (const missing of [false, true])
            for (const operation of ["none", "bisect"] as const)
              all.push({ committed, edited, untracked, ignored, missing, operation });
  return all;
}

function unindexedNamed(c: UnindexedCase): string {
  return [
    "no index",
    c.committed ? "own commit" : "no commit",
    c.edited ? "edit" : "no edit",
    c.untracked ? "untracked file" : "no untracked file",
    c.ignored ? "ignored file" : "no ignored file",
    c.missing ? "a file not cloned yet" : "every file cloned",
    `operation ${c.operation}`,
  ].join(", ");
}

/** Makes the case's copy at `cwd` as the cut clone leaves it: detached, its files there and its index never written. */
async function unindexedCopyFor(
  repo: string,
  cwd: string,
  taskId: string,
  c: UnindexedCase,
): Promise<void> {
  await copyFor(repo, cwd, taskId, {
    onBranch: false,
    committed: c.committed,
    edited: false,
    untracked: c.untracked,
    ignored: c.ignored,
    operation: c.operation,
  });
  rmSync(await gitPath(cwd, "index"));
  if (c.missing) rmSync(join(cwd, "src", "main.ts"));
  if (c.edited) writeFileSync(join(cwd, "README.md"), "# edited by the task\n");
  expect(await git(cwd, ["status", "--porcelain"])).toContain("?? README.md");
}

async function gitPath(cwd: string, name: string): Promise<string> {
  return git(cwd, ["rev-parse", "--path-format=absolute", "--git-path", name]);
}

/** Everything a refused start must leave as it was: HEAD, every file git sees, and the operation's files. */
async function stateOf(cwd: string): Promise<string[]> {
  const status = await git(cwd, [
    "status",
    "--porcelain=v2",
    "--branch",
    "--ignored",
    "--untracked-files=all",
  ]);
  const gitDir = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-dir"]);
  const markers = Object.values(OPERATIONS).filter((marker) => marker !== null);
  return [status, ...readdirSync(gitDir).filter((entry) => markers.some((m) => m === entry))];
}

const LANES = 4;

describe("a start takes back a copy at its task's path only when switching it loses nothing", () => {
  it("holds for every combination of branch, own commit, edit, untracked and ignored file, and operation under way", async () => {
    const all = cases();
    expect(all).toHaveLength(128);
    const template = await project();
    await Promise.all(
      Array.from({ length: LANES }, async (_, lane) => {
        const repo = scratchDir("infinitary-take-back-lane-");
        cpSync(template, repo, { recursive: true });
        const main = await git(repo, ["rev-parse", "main"]);
        const paths = appPathsFor(scratchDir("infinitary-take-back-home-"));
        const workspace = new WorkspaceService(paths, { pool: false });
        const lanes = all.filter((_, at) => at % LANES === lane);
        for (const [n, c] of lanes.entries()) {
          const taskId = `tb${lane}x${String(n).padStart(3, "0")}`;
          const cwd = join(paths.worktreesDir, taskId);
          await copyFor(repo, cwd, taskId, c);
          const takesBack =
            !c.onBranch &&
            !c.committed &&
            !c.edited &&
            !c.untracked &&
            !c.ignored &&
            c.operation === "none";
          const before = await stateOf(cwd);
          const start = workspace.createTaskWorktree(taskId, repo);
          if (takesBack) {
            const ws = await start;
            expect(ws.cwd, named(c)).toBe(cwd);
            expect(ws.acquired?.source, named(c)).toBe("new");
            expect(await git(cwd, ["symbolic-ref", "--short", "HEAD"]), named(c)).toBe(
              `fm/task-${taskId}`,
            );
            expect(await git(cwd, ["rev-parse", "HEAD"]), named(c)).toBe(main);
            expect(await git(cwd, ["status", "--porcelain", "--ignored"]), named(c)).toBe(
              "!! node_modules/",
            );
          } else {
            await expect(start, named(c)).rejects.toThrow("refuse to reuse it");
            expect(await stateOf(cwd), named(c)).toEqual(before);
          }
        }
      }),
    );
  });

  it("holds for a copy with no index, for every combination of own commit, edit, untracked, ignored and missing file, and operation under way", async () => {
    const all = unindexedCases();
    expect(all).toHaveLength(64);
    const template = await project();
    await Promise.all(
      Array.from({ length: LANES }, async (_, lane) => {
        const repo = scratchDir("infinitary-take-back-lane-");
        cpSync(template, repo, { recursive: true });
        const main = await git(repo, ["rev-parse", "main"]);
        const paths = appPathsFor(scratchDir("infinitary-take-back-home-"));
        const workspace = new WorkspaceService(paths, { pool: false });
        const lanes = all.filter((_, at) => at % LANES === lane);
        for (const [n, c] of lanes.entries()) {
          const taskId = `ni${lane}x${String(n).padStart(3, "0")}`;
          const cwd = join(paths.worktreesDir, taskId);
          await unindexedCopyFor(repo, cwd, taskId, c);
          const takesBack =
            !c.committed && !c.edited && !c.untracked && !c.ignored && c.operation === "none";
          const before = await stateOf(cwd);
          const start = workspace.createTaskWorktree(taskId, repo);
          if (takesBack) {
            const ws = await start;
            expect(ws.cwd, unindexedNamed(c)).toBe(cwd);
            expect(ws.acquired?.source, unindexedNamed(c)).toBe("new");
            expect(await git(cwd, ["symbolic-ref", "--short", "HEAD"]), unindexedNamed(c)).toBe(
              `fm/task-${taskId}`,
            );
            expect(await git(cwd, ["rev-parse", "HEAD"]), unindexedNamed(c)).toBe(main);
            expect(await git(cwd, ["status", "--porcelain", "--ignored"]), unindexedNamed(c)).toBe(
              "!! node_modules/",
            );
          } else {
            await expect(start, unindexedNamed(c)).rejects.toThrow("refuse to reuse it");
            expect(await stateOf(cwd), unindexedNamed(c)).toEqual(before);
            expect(existsSync(await gitPath(cwd, "index")), unindexedNamed(c)).toBe(false);
          }
        }
      }),
    );
  });
});
