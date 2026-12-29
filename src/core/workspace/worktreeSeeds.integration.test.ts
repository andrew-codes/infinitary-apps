import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import koffi from "koffi";
import { describe, expect, it, vi } from "vitest";
import { gitStops } from "../../../tests/helpers/gitStops";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { git } from "./git";
import { WorkspaceService } from "./workspaceService";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

let fcntl: ((fd: number, cmd: number, ...args: unknown[]) => number) | undefined;

/**
 * Where on the disk a file's first block lives (fcntl `F_LOG2PHYS`): two
 * files that answer the same place share that block, as a clone does.
 */
function firstBlock(path: string): bigint {
  fcntl ??= koffi.load("/usr/lib/libSystem.B.dylib").func("int fcntl(int fd, int cmd, ...)");
  const fd = openSync(path, "r");
  try {
    // struct log2phys, packed to 4: flags (4), contigbytes (8), devoffset (8).
    const reply = Buffer.alloc(20);
    if (fcntl(fd, 49, "void *", reply) !== 0) throw new Error(`F_LOG2PHYS failed for ${path}`);
    return reply.readBigInt64LE(12);
  } finally {
    closeSync(fd);
  }
}

/** A project with a file large enough to sit in blocks of its own, on main. */
async function project(root: string): Promise<string> {
  const repo = join(root, "project");
  mkdirSync(join(repo, "assets"), { recursive: true });
  await git(repo, ["init", "--quiet", "--initial-branch", "main"]);
  await git(repo, ["config", "user.name", "Test"]);
  await git(repo, ["config", "user.email", "test@example.com"]);
  await git(repo, ["config", "maintenance.auto", "false"]);
  writeFileSync(join(repo, "assets", "model.bin"), Buffer.alloc(256 * 1024, 3));
  writeFileSync(join(repo, "README.md"), "first\n");
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "--quiet", "-m", "first"]);
  return repo;
}

function setup(options: ConstructorParameters<typeof WorkspaceService>[1] = {}) {
  const root = realpathSync(scratchDir("infinitary-seeds-"));
  const paths = appPathsFor(join(root, "data"));
  return { root, paths, workspace: new WorkspaceService(paths, { pool: false, ...options }) };
}

async function status(dir: string): Promise<string> {
  return git(dir, ["status", "--porcelain", "--ignored", "--untracked-files=all"]);
}

function seedOf(seedsDir: string): string {
  const [key] = readdirSync(seedsDir);
  if (!key) throw new Error("no seed was kept");
  return join(seedsDir, key);
}

/** The copy's tracked file shares its blocks with the kept checkout's: it was cloned, not written. */
function expectCloned(copy: string, seedsDir: string): void {
  const file = join("assets", "model.bin");
  expect(firstBlock(join(copy, file))).toBe(firstBlock(join(seedOf(seedsDir), file)));
}

// Issue #276: each task's working copy is cloned from one kept checkout
// instead of written again, where the disk clones (APFS on a Mac).
describe.runIf(process.platform === "darwin")("cloned working copies", () => {
  it("clones each new copy from the kept checkout, on its branch and clean", async () => {
    const { root, paths, workspace } = setup();
    const repo = await project(root);
    const main = await git(repo, ["rev-parse", "main"]);

    const one = await workspace.createTaskWorktree(
      "seedone1",
      repo,
      undefined,
      undefined,
      "inf/one",
    );
    const two = await workspace.createTaskWorktree(
      "seedtwo2",
      repo,
      undefined,
      undefined,
      "inf/two",
    );

    const seed = seedOf(paths.worktreeSeedsDir);
    for (const [copy, branch] of [
      [one.cwd, "inf/one"],
      [two.cwd, "inf/two"],
    ] as const) {
      expect(await git(copy, ["branch", "--show-current"])).toBe(branch);
      expect(await git(copy, ["rev-parse", "HEAD"])).toBe(main);
      expect(await status(copy)).toBe("");
      expectCloned(copy, paths.worktreeSeedsDir);
    }

    writeFileSync(join(one.cwd, "README.md"), "edited in one\n");
    writeFileSync(join(one.cwd, "new.txt"), "only in one\n");
    expect(readFileSync(join(two.cwd, "README.md"), "utf8")).toBe("first\n");
    expect(readFileSync(join(seed, "README.md"), "utf8")).toBe("first\n");
    expect(existsSync(join(two.cwd, "new.txt"))).toBe(false);
    expect(await status(two.cwd)).toBe("");
  });

  it("moves the kept checkout to a newer base before cloning", async () => {
    const { root, paths, workspace } = setup();
    const repo = await project(root);
    await workspace.createTaskWorktree("seedold1", repo, undefined, undefined, "inf/old");
    writeFileSync(join(repo, "README.md"), "second\n");
    await git(repo, ["commit", "--quiet", "-am", "second"]);

    const next = await workspace.createTaskWorktree(
      "seednew2",
      repo,
      undefined,
      undefined,
      "inf/new",
    );

    expect(await git(next.cwd, ["rev-parse", "HEAD"])).toBe(await git(repo, ["rev-parse", "main"]));
    expect(readFileSync(join(next.cwd, "README.md"), "utf8")).toBe("second\n");
    expect(await status(next.cwd)).toBe("");
    expectCloned(next.cwd, paths.worktreeSeedsDir);
  });

  it("clones an existing task branch at its own commit", async () => {
    const { root, paths, workspace } = setup();
    const repo = await project(root);
    // A start that did not finish left the task's branch under its default name.
    await git(repo, ["checkout", "--quiet", "-b", "fm/task-seedagn1"]);
    writeFileSync(join(repo, "README.md"), "the task's own\n");
    await git(repo, ["commit", "--quiet", "-am", "the task's own"]);
    const own = await git(repo, ["rev-parse", "HEAD"]);
    await git(repo, ["checkout", "--quiet", "main"]);

    const again = await workspace.createTaskWorktree("seedagn1", repo);

    expect(await git(again.cwd, ["branch", "--show-current"])).toBe("fm/task-seedagn1");
    expect(await git(again.cwd, ["rev-parse", "HEAD"])).toBe(own);
    expect(readFileSync(join(again.cwd, "README.md"), "utf8")).toBe("the task's own\n");
    expect(await status(again.cwd)).toBe("");
    expectCloned(again.cwd, paths.worktreeSeedsDir);
  });

  it("makes a kept checkout that is not clean again before cloning from it", async () => {
    const { root, paths, workspace } = setup();
    const repo = await project(root);
    await workspace.createTaskWorktree("seedfst1", repo, undefined, undefined, "inf/first");
    const seed = seedOf(paths.worktreeSeedsDir);
    writeFileSync(join(seed, "README.md"), "changed in the kept checkout\n");
    writeFileSync(join(seed, "stray.txt"), "stray\n");

    const next = await workspace.createTaskWorktree(
      "seedsnd2",
      repo,
      undefined,
      undefined,
      "inf/second",
    );

    expect(readFileSync(join(next.cwd, "README.md"), "utf8")).toBe("first\n");
    expect(existsSync(join(next.cwd, "stray.txt"))).toBe(false);
    expect(await status(next.cwd)).toBe("");
    expect(await status(seedOf(paths.worktreeSeedsDir))).toBe("");
    expectCloned(next.cwd, paths.worktreeSeedsDir);
  });

  it("writes the copy as git does where it cannot clone", async () => {
    const { root, paths, workspace } = setup({ seeds: { platform: "linux" } });
    const repo = await project(root);

    const copy = await workspace.createTaskWorktree(
      "seedlnx1",
      repo,
      undefined,
      undefined,
      "inf/plain",
    );

    expect(await git(copy.cwd, ["branch", "--show-current"])).toBe("inf/plain");
    expect(await status(copy.cwd)).toBe("");
    expect(existsSync(paths.worktreeSeedsDir)).toBe(false);
  });

  it("writes the copy as git does, and stops trying, where git's own checkout never reads clean", async () => {
    const deleted: string[] = [];
    const { root, paths, workspace } = setup({
      deleteTree: async (dir) => {
        deleted.push(dir);
        rmSync(dir, { recursive: true, force: true });
      },
    });
    const repo = await project(root);
    // Two paths that differ only in case land on one file on a Mac's
    // case-insensitive disk, so a fresh checkout reads one of them modified.
    const upper = await git(repo, ["hash-object", "-w", "--stdin"], { input: "upper\n" });
    const lower = await git(repo, ["hash-object", "-w", "--stdin"], { input: "lower case\n" });
    await git(repo, ["update-index", "--add", "--cacheinfo", `100644,${upper},Notes.txt`]);
    await git(repo, ["update-index", "--add", "--cacheinfo", `100644,${lower},notes.txt`]);
    await git(repo, ["commit", "--quiet", "-m", "case"]);
    const main = await git(repo, ["rev-parse", "main"]);

    const one = await workspace.createTaskWorktree(
      "seedcas1",
      repo,
      undefined,
      undefined,
      "inf/c1",
    );
    const two = await workspace.createTaskWorktree(
      "seedcas2",
      repo,
      undefined,
      undefined,
      "inf/c2",
    );
    await workspace.deletionsSettled();

    for (const [copy, branch] of [
      [one.cwd, "inf/c1"],
      [two.cwd, "inf/c2"],
    ] as const) {
      expect(await git(copy, ["branch", "--show-current"])).toBe(branch);
      expect(await git(copy, ["rev-parse", "HEAD"])).toBe(main);
    }
    expect(readdirSync(paths.worktreeSeedsDir)).toEqual([]);
    const trees = (await git(repo, ["worktree", "list", "--porcelain"]))
      .split("\n")
      .filter((line) => line.startsWith("worktree "));
    expect(trees).toHaveLength(3);
    // Only the first start made and retired a kept checkout.
    expect(deleted).toHaveLength(1);
  });

  it("retires at boot a kept checkout unused past the age limit, or whose project is gone", async () => {
    const { root, paths, workspace } = setup({ seeds: { maxIdleAgeMs: 60_000 } });
    const kept = await project(join(root, "kept"));
    const old = await project(join(root, "old"));
    const gone = await project(join(root, "gone"));
    for (const [repo, task] of [
      [kept, "seedkpt1"],
      [old, "seedold1"],
      [gone, "seedgon1"],
    ] as const)
      await workspace.createTaskWorktree(task, repo, undefined, undefined, `inf/${task}`);
    const seeds = readdirSync(paths.worktreeSeedsDir).map((key) =>
      join(paths.worktreeSeedsDir, key),
    );
    const seedOfRepo = async (repo: string) => {
      for (const seed of seeds)
        if ((await git(repo, ["worktree", "list", "--porcelain"])).includes(`worktree ${seed}\n`))
          return seed;
      throw new Error(`no seed for ${repo}`);
    };
    const keptSeed = await seedOfRepo(kept);
    const oldSeed = await seedOfRepo(old);
    const goneSeed = await seedOfRepo(gone);
    const hourAgo = new Date(Date.now() - 60 * 60_000);
    utimesSync(oldSeed, hourAgo, hourAgo);
    rmSync(gone, { recursive: true, force: true });

    workspace.sweepPool();
    await vi.waitFor(async () => {
      expect(existsSync(oldSeed)).toBe(false);
      expect(existsSync(goneSeed)).toBe(false);
      expect(await git(old, ["worktree", "list", "--porcelain"])).not.toContain(oldSeed);
    });

    expect(existsSync(keptSeed)).toBe(true);
    expect(await git(kept, ["worktree", "list", "--porcelain"])).toContain(keptSeed);
  });

  // INF-19668: an app restart here left a copy whose every file read untracked, and each later start refused it.
  const [beforeIndex] = gitStops({
    "write the clone's index": ([op, flag]) => op === "reset" && flag === "--quiet",
  }) as [ReturnType<typeof gitStops>[number]];
  it("takes back a copy whose start stopped after its clone, before its index was written", async () => {
    const { root, paths, workspace } = setup();
    const repo = await project(root);
    const start = (owner: WorkspaceService) =>
      owner.createTaskWorktree("seedcut1", repo, undefined, undefined, "inf/cut");
    await beforeIndex.stop(() => start(workspace));
    const copy = join(paths.worktreesDir, "seedcut1");
    expect(await git(copy, ["status", "--porcelain"])).toContain("?? README.md");

    const next = await start(new WorkspaceService(paths, { pool: false }));
    expect(next.cwd).toBe(copy);
    expect(next.acquired?.source).toBe("new");
    expect(await git(copy, ["branch", "--show-current"])).toBe("inf/cut");
    expect(await git(copy, ["rev-parse", "HEAD"])).toBe(await git(repo, ["rev-parse", "main"]));
    expect(await status(copy)).toBe("");
    expectCloned(copy, paths.worktreeSeedsDir);
  });
});
