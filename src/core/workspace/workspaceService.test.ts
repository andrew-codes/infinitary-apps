import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { BATCH_BRANCH_PREFIX } from "@shared/batches";
import { said } from "@shared/i18n/said";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { giveToAnother, takeBack } from "../../../tests/helpers/anothersFolders";
import { heldProgram } from "../../../tests/helpers/heldProgram";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { emptyService, service } from "../../../tests/helpers/workspaceServices";
import { captureLoginPath, resetLoginPathForTests } from "../hostEnv";
import { writeLoginShellStub } from "../loginShellStub";
import { appPathsFor } from "../paths";
import { processRoots } from "../placed/processRoots";
import { removeAll } from "../removeWhole";
import * as gitCommands from "./git";
import { git } from "./git";
import { installSaid } from "./installText";
import { checkLocalMergeTree, LocalMergeConflict } from "./localLand";
import { branchNameRefusal, nameTaskBranch, taskBranchStem } from "./taskBranches";
import { keptRefFor, WorkspaceService } from "./workspaceService";

// Integration budget (docs/test-cohorts.md): real git, the slowest test
// 2.392 s at its fastest of three eight-worker Mac runs (pass 4).
vi.setConfig({ testTimeout: 15_000 });

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * A pnpm stand-in that logs its arguments and answers each attempt the way
 * the test asks: the offline attempt (`--offline` present) and the online
 * one exit with their own codes.
 */
function stubPnpm(dir: string, offlineExit: number, onlineExit: number) {
  const log = join(dir, "pnpm-calls.log");
  const bin = join(dir, "pnpm-stub.sh");
  writeFileSync(
    bin,
    `#!/bin/sh
echo "$PWD|$*" >> "${log}"
case "$*" in
  *--offline*) [ ${offlineExit} -eq 0 ] || echo "ERR_PNPM_NO_OFFLINE_TARBALL missing from the store" >&2; exit ${offlineExit} ;;
esac
[ ${onlineExit} -eq 0 ] || echo "ERR_PNPM_FETCH_404 not found" >&2
exit ${onlineExit}
`,
  );
  chmodSync(bin, 0o755);
  const calls = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => line.split("|"))
      : [];
  return { bin, calls };
}

describe("dependency install at commission (interaction P0, WI-7)", () => {
  async function worktreeWithLockfile(pnpm: string) {
    const userData = scratchDir("infinitary-ws-");
    const workspace = new WorkspaceService(appPathsFor(userData), { pnpm });
    const ws = await workspace.createTaskWorktree("abcd1234");
    writeFileSync(join(ws.cwd, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    return { workspace, ws };
  }

  it("installs from the shared store offline with a frozen lockfile, in the worktree", async () => {
    const stub = stubPnpm(scratchDir("infinitary-pnpm-"), 0, 0);
    const { workspace, ws } = await worktreeWithLockfile(stub.bin);
    const result = await workspace.installDependencies(ws.cwd);
    expect(result.outcome).toBe("offline");
    expect(stub.calls()).toEqual([[realpathSync(ws.cwd), "install --frozen-lockfile --offline"]]);
  });

  function directoryWithLockfile(pnpm: string) {
    const { paths } = emptyService();
    const workspace = new WorkspaceService(paths, { pnpm });
    const cwd = scratchDir("infinitary-install-policy-");
    writeFileSync(join(cwd, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    return { workspace, cwd };
  }

  // INF-18541's approved plan never ends a program the app runs for itself, which this mark names.
  it("marks a running install as the app's own work until it ends", async () => {
    const pnpm = join(scratchDir("infinitary-pnpm-"), "pnpm-held.sh");
    const held = heldProgram(pnpm);
    const { workspace, cwd } = directoryWithLockfile(pnpm);
    const installing = workspace.installDependencies(cwd);
    const pid = await held.started();
    expect([...processRoots.readOwnWork()]).toEqual([pid]);
    await held.release();
    expect((await installing).outcome).toBe("offline");
    expect([...processRoots.readOwnWork()]).toEqual([]);
  });

  it("falls back to an online frozen install when the store misses a package", async () => {
    const stub = stubPnpm(scratchDir("infinitary-pnpm-"), 1, 0);
    const { workspace, cwd } = directoryWithLockfile(stub.bin);
    const result = await workspace.installDependencies(cwd);
    expect(result.outcome).toBe("online");
    expect(stub.calls().map(([, args]) => args)).toEqual([
      "install --frozen-lockfile --offline",
      "install --frozen-lockfile",
    ]);
  });

  it("reports a failed install with the reason instead of throwing", async () => {
    const stub = stubPnpm(scratchDir("infinitary-pnpm-"), 1, 1);
    const { workspace, cwd } = directoryWithLockfile(stub.bin);
    const result = await workspace.installDependencies(cwd);
    expect(result).toMatchObject({ outcome: "failed", error: "ERR_PNPM_FETCH_404 not found" });
  });

  it("finds the pnpm the person's shell puts on the path, though the app's own path is the system folders", async () => {
    const saved = { PATH: process.env.PATH, SHELL: process.env.SHELL };
    const dir = scratchDir("infinitary-pnpm-path-");
    const nvm = join(dir, "nvm", "bin");
    const stub = stubPnpm(dir, 0, 0);
    // The planted program is named pnpm and lives only on the shell's path.
    mkdirSync(nvm, { recursive: true });
    writeFileSync(join(nvm, "pnpm"), `#!/bin/sh\nexec '${stub.bin}' "$@"\n`);
    chmodSync(join(nvm, "pnpm"), 0o755);
    try {
      process.env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
      process.env.SHELL = writeLoginShellStub(join(dir, "shell"), {
        interactive: `PATH='${nvm}':"$PATH"`,
      }).shell;
      resetLoginPathForTests();
      await captureLoginPath();
      const userData = scratchDir("infinitary-ws-");
      const workspace = new WorkspaceService(appPathsFor(userData));
      const cwd = scratchDir("infinitary-install-path-");
      writeFileSync(join(cwd, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
      expect(await workspace.installDependencies(cwd)).toMatchObject({ outcome: "offline" });
      expect(stub.calls()).toEqual([[realpathSync(cwd), "install --frozen-lockfile --offline"]]);
    } finally {
      resetLoginPathForTests();
      process.env.PATH = saved.PATH;
      process.env.SHELL = saved.SHELL;
    }
  });

  // The bug fixed: a Node with corepack and no pnpm on the path failed every
  // install with `taskpolicy: posix_spawn: No such file or directory`.
  it("installs through corepack when the search path holds corepack and no pnpm, leaving package.json alone", async () => {
    const dir = scratchDir("infinitary-corepack-");
    const stub = stubPnpm(dir, 0, 0);
    const node = join(dir, "node", "bin");
    mkdirSync(node, { recursive: true });
    // corepack passes on what it was asked, and whether it may pin `packageManager`.
    writeFileSync(
      join(node, "corepack"),
      `#!/bin/sh\necho "$COREPACK_ENABLE_AUTO_PIN" > '${join(dir, "auto-pin")}'\nexec '${stub.bin}' "$@"\n`,
    );
    chmodSync(join(node, "corepack"), 0o755);
    const workspace = new WorkspaceService(appPathsFor(scratchDir("infinitary-ws-")), {
      searchPath: node,
    });
    const cwd = scratchDir("infinitary-install-corepack-");
    writeFileSync(join(cwd, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    // The app's own environment says nothing about pinning, as a Dock launch's does not.
    const saved = process.env.COREPACK_ENABLE_AUTO_PIN;
    delete process.env.COREPACK_ENABLE_AUTO_PIN;
    try {
      expect(await workspace.installDependencies(cwd)).toMatchObject({ outcome: "offline" });
    } finally {
      if (saved !== undefined) process.env.COREPACK_ENABLE_AUTO_PIN = saved;
    }
    expect(stub.calls()).toEqual([[realpathSync(cwd), "pnpm install --frozen-lockfile --offline"]]);
    expect(readFileSync(join(dir, "auto-pin"), "utf8")).toBe("0\n");
  });

  it("says pnpm is not found when the search path holds neither pnpm nor corepack", async () => {
    const workspace = new WorkspaceService(appPathsFor(scratchDir("infinitary-ws-")), {
      searchPath: scratchDir("infinitary-empty-bin-"),
    });
    const cwd = scratchDir("infinitary-install-none-");
    writeFileSync(join(cwd, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    expect(await workspace.installDependencies(cwd)).toMatchObject({
      outcome: "failed",
      error: "pnpm not found",
    });
  });

  it("skips a directory with no pnpm lockfile without running anything", async () => {
    const stub = stubPnpm(scratchDir("infinitary-pnpm-"), 0, 0);
    const userData = scratchDir("infinitary-ws-");
    const workspace = new WorkspaceService(appPathsFor(userData), { pnpm: stub.bin });
    const cwd = scratchDir("infinitary-no-lockfile-");
    expect(await workspace.installDependencies(cwd)).toEqual({ outcome: "skipped" });
    expect(stub.calls()).toEqual([]);
  });

  // The ask: no install the app runs in a working copy writes to or deletes
  // from another folder. A copy a task brings along can hold its own link.
  it.each(["node_modules", "packages/web/node_modules", "node_modules/.pnpm"])(
    "runs nothing through a %s that links outside the working copy, and says why",
    async (place) => {
      const stub = stubPnpm(scratchDir("infinitary-pnpm-"), 0, 0);
      const { workspace, cwd } = directoryWithLockfile(stub.bin);
      mkdirSync(dirname(join(cwd, place)), { recursive: true });
      symlinkSync(scratchDir("infinitary-others-modules-"), join(cwd, place));
      const install = await workspace.installDependencies(cwd);
      expect(stub.calls()).toEqual([]);
      if (install.outcome === "skipped") throw new Error("the refusal left no line to read");
      // Not the failed install's line, which tells the crewmate to run it itself.
      expect(installSaid(install)).toEqual(said("recordNoteCrewDependenciesLeadOut"));
    },
  );

  it("lists every fm/task-* branch with the task id it names, and nothing else", async () => {
    const { paths, workspace } = await service();
    await workspace.createTaskWorktree("aaaa1111");
    await workspace.createTaskWorktree("bbbb2222");
    await git(paths.defaultWorkspaceDir, ["branch", "feature/other"]);
    expect(await workspace.listTaskBranches(paths.defaultWorkspaceDir)).toEqual([
      { branch: "fm/task-aaaa1111", taskId: "aaaa1111" },
      { branch: "fm/task-bbbb2222", taskId: "bbbb2222" },
    ]);
    expect(await workspace.listTaskBranches(join(paths.userData, "not-a-repo"))).toEqual([]);
  });

  // INF-4195's plan: a task's branch takes the name its record holds, and
  // cleanup still tells the app's branches apart from the person's own.
  it("knows a task branch of any name by its mark, through a rename and until it is deleted", async () => {
    const { paths, workspace } = await service();
    const repo = paths.defaultWorkspaceDir;
    const made = await workspace.createTaskWorktree(
      "cccc3333",
      undefined,
      undefined,
      undefined,
      "inf/tidy-docs",
    );
    expect(made.branch).toBe("inf/tidy-docs");
    expect(await git(made.cwd, ["symbolic-ref", "--short", "HEAD"])).toBe("inf/tidy-docs");
    await git(repo, ["branch", "inf/someone-elses"]);
    expect(await workspace.listTaskBranches(repo)).toEqual([
      { branch: "inf/tidy-docs", taskId: "cccc3333" },
    ]);
    expect((await workspace.workspaceAt("cccc3333"))?.branch).toBe("inf/tidy-docs");

    await git(made.cwd, ["branch", "-m", "inf/tidy-docs-renamed"]);
    expect(await workspace.listTaskBranches(repo)).toEqual([
      { branch: "inf/tidy-docs-renamed", taskId: "cccc3333" },
    ]);

    await workspace.removeTaskWorktree({ ...made, branch: "inf/tidy-docs-renamed" });
    expect(await workspace.listTaskBranches(repo)).toEqual([]);
    expect(await git(repo, ["config", "--get-regexp", "infinitarytask"]).catch(() => "")).toBe("");
  });
});

describe("a new task's branch name (INF-4195's plan, piece 2)", () => {
  const ID = "4ab0c9d1";
  /** Names as the start does, reading the repository's branches and the other tasks' saved ones. */
  const named = (repoDir: string, stem: string, saved: string[] = []) =>
    nameTaskBranch({
      taskId: ID,
      stem,
      repoDir,
      savedByAnother: (branch) => saved.includes(branch),
    });

  it("takes the exact written name, or inf/ and the title's words with the task's code", async () => {
    const { paths } = await service();
    const repo = paths.defaultWorkspaceDir;
    const task = {
      id: ID,
      key: "INF-4200",
      title: "Build branch names from the naming runbook's words",
    };
    expect(
      await nameTaskBranch({
        taskId: ID,
        repoDir: repo,
        name: "work/APP-42",
        savedByAnother: () => false,
      }),
    ).toBe("work/APP-42");
    // The title's slug stops at a hyphen before it passes 48 characters.
    expect(await named(repo, taskBranchStem(task))).toBe(
      "inf/build-branch-names-from-the-naming-runbooks-4ab0",
    );
    expect(await named(repo, taskBranchStem({ ...task, title: "Réparer l'écran d'accueil" }))).toBe(
      "inf/reparer-lecran-daccueil-4ab0",
    );
    // A title with no Latin letters or digits takes the task's key.
    expect(await named(repo, taskBranchStem({ ...task, title: "修复登录超时" }))).toBe(
      "inf/inf-4200-4ab0",
    );
  });

  // Outside request #755: an exact project name is never silently suffixed or borrowed.
  it("uses an exact name only when every source of ownership leaves it free", async () => {
    const { paths } = await service();
    const repoDir = paths.defaultWorkspaceDir;
    for (let mask = 0; mask < 8; mask++) {
      const name = `work/APP-${42 + mask}`;
      if (mask & 1) await git(repoDir, ["branch", name]);
      if (mask & 2) await git(repoDir, ["update-ref", `refs/remotes/origin/${name}`, "HEAD"]);
      const result = nameTaskBranch({
        taskId: ID,
        repoDir,
        name,
        savedByAnother: (candidate) => Boolean(mask & 4) && candidate === name,
      });
      if (mask === 0) await expect(result).resolves.toBe(name);
      else await expect(result).rejects.toThrow(`The branch ${name} is taken.`);
    }
  });

  it("grows the code while the name is a branch, a remote-tracking branch or another task's saved branch", async () => {
    const { paths } = await service();
    const repo = paths.defaultWorkspaceDir;
    const stem = "inf/branch-names-runbook";
    await git(repo, ["branch", `${stem}-4ab0`]);
    await git(repo, ["update-ref", `refs/remotes/origin/${stem}-4ab0c`, "HEAD"]);
    // A branch under a folder of the name holds it as well.
    await git(repo, ["branch", `${stem}-4ab0c9/older`]);
    expect(await named(repo, stem, [`${stem}-4ab0c9d`])).toBe(`${stem}-4ab0c9d1`);
    await git(repo, ["branch", `${stem}-4ab0c9d1`]);
    await expect(named(repo, stem, [`${stem}-4ab0c9d`])).rejects.toThrow(
      `Every branch name from ${stem} for this task is taken in this project.`,
    );
    await expect(named(repo, "inf/branch-names-runbook-4ab0/deeper")).rejects.toThrow(
      `The branch ${stem}-4ab0 blocks inf/branch-names-runbook-4ab0/deeper-4ab0`,
    );
  });

  it("keeps the name a start that did not finish chose, by the repository's mark", async () => {
    const { workspace } = await service();
    const made = await workspace.createTaskWorktree(
      ID,
      undefined,
      undefined,
      undefined,
      "inf/first-try-4ab0",
    );
    expect(await named(made.repoDir, "inf/second-try")).toBe("inf/first-try-4ab0");
    // Sent a name worked out anew, as a computer that runs work is asked
    // again after a lost answer or a changed title, it answers that copy.
    const again = await workspace.createTaskWorktree(
      ID,
      undefined,
      undefined,
      undefined,
      "inf/second-try-4ab0",
    );
    expect(again).toMatchObject({ cwd: made.cwd, branch: "inf/first-try-4ab0" });
  });

  it("refuses in words exactly the names git refuses, and the app's batch branches", async () => {
    const { paths } = await service();
    const repo = paths.defaultWorkspaceDir;
    const names = [
      "inf/ok-name",
      "été",
      "a/@",
      "@",
      "x/HEAD",
      "a{b",
      "a@b",
      "HEAD",
      "-x",
      "a b",
      "a..b",
      "a@{b",
      "a/",
      "/a",
      "a//b",
      "a.",
      "a/.b",
      "a.lock",
      "a/b.lock/c",
      "a~b",
      "a^b",
      "a:b",
      "a?b",
      "a*b",
      "a[b",
      "a\\b",
      "tab\there",
    ];
    for (const name of names) {
      const gitTakes = await git(repo, ["check-ref-format", "--branch", name]).then(
        () => true,
        () => false,
      );
      expect({ name, refused: branchNameRefusal(name) !== undefined }).toEqual({
        name,
        refused: !gitTakes,
      });
    }
    expect(branchNameRefusal("a b")).toBe(
      'The branch name "a b" has a space or a control character; git takes no such branch name.',
    );
    expect(branchNameRefusal(`${BATCH_BRANCH_PREFIX}mine`)).toBe(
      `The branch name "${BATCH_BRANCH_PREFIX}mine" starts with ${BATCH_BRANCH_PREFIX}, which the app keeps for its batches.`,
    );
  });
});

describe("the copied repository fixture", () => {
  it("keeps files, config, refs and worktree registrations private, including future copies", async () => {
    const first = await service();
    const second = await service();
    const a = first.paths.defaultWorkspaceDir;
    const b = second.paths.defaultWorkspaceDir;
    expect(await git(a, ["rev-parse", "HEAD"])).toBe(await git(b, ["rev-parse", "HEAD"]));
    expect(await git(b, ["status", "--porcelain"])).toBe("");
    await git(a, ["config", "fixture.private", "first"]);
    writeFileSync(join(a, "private.txt"), "only first\n");
    await git(a, ["add", "private.txt"]);
    await git(a, ["commit", "-m", "test: private fixture write"]);
    const task = await first.workspace.createTaskWorktree("fixture1111");
    const third = await service();
    for (const { paths, workspace } of [second, third]) {
      const repo = paths.defaultWorkspaceDir;
      expect(existsSync(join(repo, "private.txt"))).toBe(false);
      expect(await git(repo, ["config", "--get", "fixture.private"]).catch(() => "")).toBe("");
      expect(await git(repo, ["branch", "--list", task.branch])).toBe("");
      expect(await git(repo, ["worktree", "list", "--porcelain"])).not.toContain("fixture1111");
      const own = await workspace.createTaskWorktree("fixture1111");
      expect(realpathSync(own.repoDir)).toBe(realpathSync(repo));
      expect(await git(own.cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).toBe(
        join(realpathSync(repo), ".git"),
      );
    }
  });
});

describe("WorkspaceService", () => {
  it("initializes the default repo lazily with an initial commit", async () => {
    const { paths, workspace } = emptyService();
    expect(existsSync(paths.defaultWorkspaceDir)).toBe(false);
    const repo = await workspace.ensureDefaultRepo();
    expect(repo).toBe(paths.defaultWorkspaceDir);
    expect(await git(repo, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("main");
    expect(await git(repo, ["log", "--oneline"])).toContain("initialize default workspace");
    await workspace.ensureDefaultRepo();
    expect((await git(repo, ["log", "--oneline"])).split("\n")).toHaveLength(1);
  });

  // INF-3060's starts run behind the first mate's answer, so two spawns in a
  // fresh default workspace start at once; before they shared one creation,
  // the second git init failed on the first one's locked config.
  it("makes the default repo once when two starts ask for it at once", async () => {
    const { workspace } = emptyService();
    const [first, second] = await Promise.all([
      workspace.ensureDefaultRepo(),
      workspace.ensureDefaultRepo(),
    ]);
    expect(second).toBe(first);
    expect((await git(first, ["log", "--oneline"])).split("\n")).toHaveLength(1);
  });

  // INF-3307 audit: "A half-made default repository stops every task with no project from
  // starting". A launch stopped between the default repository's `git init` and its first
  // commit leaves a `.git` with no commit; every later start must still find a usable one.
  it("finishes a default repo a stopped launch left with no first commit, and starts a task in it", async () => {
    const { paths, workspace } = emptyService();
    const repo = paths.defaultWorkspaceDir;
    mkdirSync(repo, { recursive: true });
    await git(repo, ["init", "--initial-branch=main"]);
    writeFileSync(join(repo, "README.md"), "# Infinitary workspace\n");
    const ws = await workspace.createTaskWorktree("cccc3333");
    expect(await git(ws.cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("fm/task-cccc3333");
    expect(await git(repo, ["log", "--oneline"])).toContain("initialize default workspace");
    expect(await workspace.ensureDefaultRepo()).toBe(repo);
    expect((await git(repo, ["log", "--oneline"])).split("\n")).toHaveLength(1);
  });

  it("creates one worktree per task on its own branch", async () => {
    const { paths, workspace } = await service();
    const a = await workspace.createTaskWorktree("aaaa1111");
    const b = await workspace.createTaskWorktree("bbbb2222");
    expect(a.cwd).toBe(join(paths.worktreesDir, "aaaa1111"));
    expect(a.branch).toBe("fm/task-aaaa1111");
    expect(await git(a.cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("fm/task-aaaa1111");
    expect(await git(b.cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("fm/task-bbbb2222");
    const list = await git(paths.defaultWorkspaceDir, ["worktree", "list"]);
    expect(list).toContain("aaaa1111");
    expect(list).toContain("bbbb2222");
  });

  it("answers a task branch's head, and null for a branch that is gone", async () => {
    // The reviewed tier reads the builder's branch BEFORE any PR exists
    // (captain ruling, 2026-09-19): this is the head the review brief
    // names and the per-head round counter keys on.
    const { workspace } = await service();
    const ws = await workspace.createTaskWorktree("cccc3333");
    const head = await workspace.branchHead(ws.repoDir, ws.branch);
    expect(head).toBe(await git(ws.cwd, ["rev-parse", "HEAD"]));
    expect(await workspace.branchHead(ws.repoDir, "fm/task-never-was")).toBeNull();
  });

  it("lists every committed changed path at the review head, including spaces and leading whitespace", async () => {
    const { workspace } = await service();
    const ws = await workspace.createTaskWorktree("cccc4444");
    writeFileSync(join(ws.cwd, " leading space.txt"), "one\n");
    writeFileSync(join(ws.cwd, "second file.txt"), "two\n");
    await git(ws.cwd, ["add", "-A"]);
    await git(ws.cwd, [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.test",
      "commit",
      "-m",
      "Add files",
    ]);
    const head = await git(ws.cwd, ["rev-parse", "HEAD"]);
    expect(await workspace.reviewChangedFiles(ws.repoDir, "1".repeat(40))).toBeNull();
    expect(await workspace.reviewChangedFiles(ws.repoDir, head)).toEqual([
      " leading space.txt",
      "second file.txt",
    ]);
    writeFileSync(join(ws.cwd, "uncommitted.txt"), "not at this head\n");
    expect(await workspace.reviewChangedFiles(ws.repoDir, head)).toEqual([
      " leading space.txt",
      "second file.txt",
    ]);
  });

  // INF-11899's plan, part b: a reviewer that read an earlier head is handed the commits and
  // paths since it, and a rewritten branch is said as rewritten.
  it("reads the commits and paths since an earlier head, and a rewritten branch as no ancestor", async () => {
    const { workspace } = await service();
    const ws = await workspace.createTaskWorktree("dddd5555");
    const commit = async (file: string, message: string) => {
      writeFileSync(join(ws.cwd, file), `${message}\n`);
      await git(ws.cwd, ["add", "-A"]);
      await git(ws.cwd, [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.test",
        "commit",
        "-m",
        message,
      ]);
      return git(ws.cwd, ["rev-parse", "HEAD"]);
    };
    const read = await commit("meter.ts", "fix: await the flush");
    const second = await commit("meter test.ts", "test: run the meter ten times");
    const third = await commit("meter.ts", "fix: name the flush");
    expect(await workspace.sinceRead(ws.repoDir, read, third)).toEqual({
      from: read,
      ancestor: true,
      commits: [
        { sha: third, subject: "fix: name the flush" },
        { sha: second, subject: "test: run the meter ten times" },
      ],
      commitCount: 2,
      paths: ["meter test.ts", "meter.ts"],
      pathCount: 2,
    });
    await git(ws.cwd, ["reset", "--hard", "--quiet", read]);
    const rewritten = await commit("meter.ts", "fix: await the flush once");
    expect(await workspace.sinceRead(ws.repoDir, third, rewritten)).toEqual({
      from: third,
      ancestor: false,
      commits: [],
      commitCount: 0,
      paths: [],
      pathCount: 0,
    });
    expect(await workspace.sinceRead(ws.repoDir, "1".repeat(40), rewritten)).toBeNull();
  });

  it("keeps one change reading across a pure update, and not across an edited conflict or an indentation change", async () => {
    // INF-148, the captain's words: a passed review should not start over
    // only because main moved, when the change itself is the same.
    const { workspace } = await service();
    const repo = await workspace.ensureDefaultRepo();
    const commit = async (file: string, body: string, message: string) => {
      writeFileSync(join(repo, file), body);
      await git(repo, ["add", file]);
      await git(repo, ["commit", "-m", message]);
      return git(repo, ["rev-parse", "HEAD"]);
    };
    const lines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    const base = `${lines.join("\n")}\n`;
    const changed = `${lines.map((line) => (line === "line 20" ? "line 20 changed" : line)).join("\n")}\n`;
    await commit("a.txt", base, "chore: base lines");
    await git(repo, ["checkout", "-b", "work"]);
    const reviewed = await commit("a.txt", changed, "feat: change line 20");
    const reviewedReading = await workspace.reviewChangeReading(repo, reviewed);
    expect(reviewedReading).toMatch(/^[0-9a-f]{64}$/);
    expect(await workspace.reviewChangeReading(repo, "1".repeat(40))).toBeNull();

    await git(repo, ["checkout", "main"]);
    await commit(
      "a.txt",
      `${base.replace("line 1\n", "line 1 main\n")}`,
      "chore: main edits a nearby line",
    );
    await git(repo, ["checkout", "work"]);
    await git(repo, ["rebase", "main"]);
    const updated = await git(repo, ["rev-parse", "HEAD"]);
    expect(updated).not.toBe(reviewed);
    expect(await workspace.reviewChangeReading(repo, updated)).toBe(reviewedReading);

    const indented = await commit(
      "a.txt",
      `${base.replace("line 1\n", "line 1 main\n").replace("line 20\n", "  line 20 changed\n")}`,
      "style: indent the changed line",
    );
    expect(await workspace.reviewChangeReading(repo, indented)).not.toBe(reviewedReading);

    await git(repo, ["checkout", "main"]);
    await commit(
      "a.txt",
      `${base.replace("line 1\n", "line 1 main\n").replace("line 20\n", "line 20 from main\n")}`,
      "chore: main edits the same line",
    );
    await git(repo, ["checkout", "-B", "conflict", reviewed]);
    await expect(git(repo, ["rebase", "main"])).rejects.toThrow();
    writeFileSync(
      join(repo, "a.txt"),
      `${base.replace("line 1\n", "line 1 main\n").replace("line 20\n", "line 20 changed and main\n")}`,
    );
    await git(repo, ["add", "a.txt"]);
    // GIT_EDITOR outranks core.editor, so a shell that sets GIT_EDITOR=false
    // would fail the commit message step `rebase --continue` opens.
    await git(repo, ["rebase", "--continue"], { env: { GIT_EDITOR: "true" } });
    const edited = await git(repo, ["rev-parse", "HEAD"]);
    expect(await workspace.reviewChangeReading(repo, edited)).not.toBe(reviewedReading);
  });

  // INF-4517 piece 3 and the independent review's findings on it: a part built on an earlier
  // part's approved version reads its own difference from there while its version builds on
  // it, even after the earlier part merged as a squash commit, and from the default branch
  // once it took that branch in.
  it("reads a part's own difference from the approved version it was built on until it takes in the default branch", async () => {
    const { workspace } = await service();
    const repo = await workspace.ensureDefaultRepo();
    const commit = async (message: string) => {
      await git(repo, ["add", "-A"]);
      await git(repo, ["commit", "-m", message]);
      return git(repo, ["rev-parse", "HEAD"]);
    };
    writeFileSync(join(repo, "meter.ts"), "export const meter = 1;\n");
    await commit("chore: start the meter");
    await git(repo, ["checkout", "-b", "earlier"]);
    writeFileSync(join(repo, "export.ts"), "export const csv = true;\n");
    const approved = await commit("feat: add the export");
    await git(repo, ["checkout", "-b", "later"]);
    writeFileSync(join(repo, "panel.ts"), "export const panel = true;\n");
    const later = await commit("feat: show the export in the panel");
    expect(await workspace.builtOnAt(repo, approved, later)).toBe(approved);

    // The earlier part merges as one squash commit: the approved version is not on main.
    await git(repo, ["checkout", "main"]);
    await git(repo, ["merge", "--squash", "earlier"]);
    await commit("feat: add the export (squashed)");
    expect(await workspace.builtOnAt(repo, approved, later)).toBe(approved);
    expect(await workspace.reviewChangedFiles(repo, later, approved)).toEqual(["panel.ts"]);
    expect(await workspace.changeLines(repo, later, approved)).toMatchObject({
      base: approved,
      added: 1,
      deleted: 0,
    });

    // The part takes in the default branch: it reads from there, as any change does.
    await git(repo, ["checkout", "later"]);
    await git(repo, ["merge", "--no-edit", "main"]);
    const updated = await git(repo, ["rev-parse", "HEAD"]);
    expect(await workspace.builtOnAt(repo, approved, updated)).toBeUndefined();
    expect(await workspace.reviewChangedFiles(repo, updated, approved)).toEqual(["panel.ts"]);
  });

  it("counts the lines the whole offered change adds and deletes: every commit, a rename's edit alone, no binary lines, and no reading for a commit it cannot see (INF-820)", async () => {
    // INF-820, the captain's words: "add line added/deleted stats to merge
    // completion card". The card's Lines cell shows this reading.
    const { workspace } = await service();
    const repo = await workspace.ensureDefaultRepo();
    const commit = async (message: string) => {
      await git(repo, ["add", "-A"]);
      await git(repo, ["commit", "-m", message]);
      return git(repo, ["rev-parse", "HEAD"]);
    };
    const lines = (count: number, tag: string) =>
      Array.from({ length: count }, (_, index) => `${tag} line ${index + 1}`).join("\n") + "\n";
    writeFileSync(join(repo, "meter.ts"), lines(30, "meter"));
    writeFileSync(join(repo, "old-name.ts"), lines(40, "kept"));
    writeFileSync(join(repo, "gone.ts"), lines(5, "gone"));
    const mainAt = await commit("chore: base files");
    await git(repo, ["checkout", "-b", "work"]);

    // First commit: three lines edited (3 added, 3 deleted), one file of
    // twelve new lines, and one five-line file deleted.
    writeFileSync(
      join(repo, "meter.ts"),
      lines(30, "meter").replace(/meter line (1|2|3)\n/g, "meter line $1 changed\n"),
    );
    writeFileSync(join(repo, "added.ts"), lines(12, "added"));
    rmSync(join(repo, "gone.ts"));
    const first = await commit("feat: edit, add and delete");
    expect(await workspace.changeLines(repo, first)).toEqual({
      base: mainAt,
      added: 15,
      deleted: 8,
    });

    // Second commit: a rename with one line edited counts that edit alone,
    // and a binary file adds no text lines. The reading covers both commits.
    rmSync(join(repo, "old-name.ts"));
    writeFileSync(
      join(repo, "new-name.ts"),
      lines(40, "kept").replace("kept line 40\n", "kept line 40 edited\n"),
    );
    writeFileSync(join(repo, "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 0, 3]));
    const second = await commit("feat: rename and add a picture");
    expect(await workspace.changeLines(repo, second)).toEqual({
      base: mainAt,
      added: 16,
      deleted: 9,
    });
    // INF-4517 piece 3: a part built on another part's approved version counts only its own
    // difference against that version, as its review reads it.
    expect(await workspace.changeLines(repo, second, first)).toEqual({
      base: first,
      added: 1,
      deleted: 1,
    });
    expect(await workspace.reviewChangedFiles(repo, second, first)).toEqual([
      "icon.png",
      "new-name.ts",
    ]);
    // The independent review's finding: that version counts only while the version read builds on it.
    expect(await workspace.builtOnAt(repo, first, second)).toBe(first);
    expect(await workspace.builtOnAt(repo, second, first)).toBeUndefined();

    // A change of only a binary file reads as zero lines, a real reading.
    await git(repo, ["checkout", "-b", "picture-only", "main"]);
    writeFileSync(join(repo, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 8, 0, 7]));
    const binaryOnly = await commit("feat: add a logo");
    expect(await workspace.changeLines(repo, binaryOnly)).toEqual({
      base: mainAt,
      added: 0,
      deleted: 0,
    });

    await git(repo, ["checkout", "main"]);
    writeFileSync(join(repo, "unrelated.ts"), lines(50, "main"));
    await commit("chore: main grows");
    expect(await workspace.changeLines(repo, second)).toEqual({
      base: mainAt,
      added: 16,
      deleted: 9,
    });

    // A commit this repository does not hold has no reading, never a zero.
    expect(await workspace.changeLines(repo, "1".repeat(40))).toBeNull();
  });

  it("treats a moved guard as a different change once the file is already on main", async () => {
    // Review finding R1. Both functions are on main first, so the change is
    // only the inserted guard. With no context the two placements read the
    // same; one neighboring line makes a move an edit.
    const { workspace } = await service();
    const repo = await workspace.ensureDefaultRepo();
    const source = [
      "function a() {",
      "  return 1;",
      "}",
      "function b() {",
      "  return 2;",
      "}",
      "",
    ].join("\n");
    writeFileSync(join(repo, "guard.ts"), source);
    await git(repo, ["add", "guard.ts"]);
    await git(repo, ["commit", "-m", "chore: two functions"]);
    await git(repo, ["checkout", "-b", "moved"]);
    const place = async (fn: "a" | "b", message: string) => {
      const body = source.replace(
        `function ${fn}() {\n`,
        `function ${fn}() {\n  if (!ok) return;\n`,
      );
      writeFileSync(join(repo, "guard.ts"), body);
      await git(repo, ["add", "guard.ts"]);
      await git(repo, ["commit", "-m", message]);
      return git(repo, ["rev-parse", "HEAD"]);
    };
    const inserted = await place("a", "feat: guard function a");
    const moved = await place("b", "fix: move the guard to function b");
    expect(await workspace.reviewChangeReading(repo, moved)).not.toBe(
      await workspace.reviewChangeReading(repo, inserted),
    );
  });

  it("reuses an existing matching worktree on a second create", async () => {
    const { workspace } = await service();
    const first = await workspace.createTaskWorktree("dddd4444");
    writeFileSync(join(first.cwd, "keep.txt"), "stayed\n");
    const second = await workspace.createTaskWorktree("dddd4444");
    // The same tree, and nothing acquired this time: it was already there.
    const { acquired, ...tree } = first;
    expect(acquired?.source).toBe("new");
    expect(second).toEqual(tree);
    expect(existsSync(join(first.cwd, "keep.txt"))).toBe(true);
    expect(await git(first.cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("fm/task-dddd4444");
  });

  it("checks out an existing leftover branch without failing add -b", async () => {
    const { paths, workspace } = await service();
    const first = await workspace.createTaskWorktree("eeee5555");
    await git(first.repoDir, ["worktree", "remove", first.cwd]);
    expect(existsSync(first.cwd)).toBe(false);
    expect(
      await git(paths.defaultWorkspaceDir, ["branch", "--list", "fm/task-eeee5555"]),
    ).toContain("fm/task-eeee5555");
    const second = await workspace.createTaskWorktree("eeee5555");
    expect(second.branch).toBe("fm/task-eeee5555");
    expect(await git(second.cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("fm/task-eeee5555");
  });

  it("replaces a stale empty worktree path left by a failed add", async () => {
    const { paths, workspace } = await service();
    mkdirSync(join(paths.worktreesDir, "ffff6666"), { recursive: true });
    const created = await workspace.createTaskWorktree("ffff6666");
    expect(await git(created.cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("fm/task-ffff6666");
  });
});

// The delete path: what every removal did before the warm pool, and what a
// removal still does when the pool is off or cannot take the tree.
describe("worktree deletion off the settle path (character-jank scout)", () => {
  /** A deleteTree the test releases, so the order of events is observable. */
  function heldDeletion() {
    const started: string[] = [];
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deleteTree = async (dir: string) => {
      started.push(dir);
      await released;
      rmSync(dir, { recursive: true, force: true });
    };
    return { deleteTree, started, release };
  }

  it("returns before the tree is deleted, with the worktree and branch already gone", async () => {
    const userData = scratchDir("infinitary-ws-");
    const paths = appPathsFor(userData);
    const held = heldDeletion();
    const workspace = new WorkspaceService(paths, { deleteTree: held.deleteTree, pool: false });
    const ws = await workspace.createTaskWorktree("dddd4444");
    mkdirSync(join(ws.cwd, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(ws.cwd, "node_modules", "pkg", "index.js"), "module.exports = 1;\n");

    await workspace.removeTaskWorktree(ws);

    // The settle has its answer while the tree is still being deleted.
    expect(held.started).toHaveLength(1);
    const trashed = held.started[0] as string;
    expect(existsSync(join(trashed, "node_modules", "pkg", "index.js"))).toBe(true);
    expect(existsSync(ws.cwd)).toBe(false);
    // git lists realpaths, so match the task id rather than the path.
    expect(await git(paths.defaultWorkspaceDir, ["worktree", "list"])).not.toContain("dddd4444");
    expect(await git(paths.defaultWorkspaceDir, ["branch", "--list", ws.branch])).toBe("");

    held.release();
    await workspace.deletionsSettled();
    expect(existsSync(trashed)).toBe(false);
  });

  it("deletes the tree for real in the background and leaves the trash empty", async () => {
    const paths = appPathsFor(scratchDir("infinitary-ws-"));
    const workspace = new WorkspaceService(paths, { pool: false });
    const ws = await workspace.createTaskWorktree("eeee5555");
    writeFileSync(join(ws.cwd, "big.txt"), "x".repeat(100_000));
    await workspace.removeTaskWorktree(ws);
    await workspace.deletionsSettled();
    expect(readdirSync(paths.worktreeTrashDir)).toEqual([]);
    const again = await workspace.createTaskWorktree("eeee5555");
    expect(existsSync(again.cwd)).toBe(true);
  });

  it("finishes at boot what a quit left half-deleted", async () => {
    const userData = scratchDir("infinitary-ws-");
    const paths = appPathsFor(userData);
    mkdirSync(join(paths.worktreeTrashDir, "ffff6666-left", "node_modules"), { recursive: true });
    writeFileSync(join(paths.worktreeTrashDir, "ffff6666-left", "node_modules", "a.js"), "1");
    const workspace = new WorkspaceService(paths, { pool: false });
    workspace.sweepTrash();
    await workspace.deletionsSettled();
    expect(readdirSync(paths.worktreeTrashDir)).toEqual([]);
    // No trash dir at all is nothing to do.
    new WorkspaceService(appPathsFor(scratchDir("infinitary-ws-"))).sweepTrash();
  });

  // INF-18986, and #1368 from outside: a working copy holding a folder left read-only, as Go
  // leaves its module cache, stayed in the trash for good, at every later start too.
  it.each([
    { left: "a read-only folder in it", readOnly: ["go", "rivet@v1.2.0"] },
    { left: "its own folder read-only", readOnly: [] },
  ])("deletes a retired copy whole with $left", async ({ readOnly }) => {
    const paths = appPathsFor(scratchDir("infinitary-ws-"));
    onTestFinished(() => void removeAll(paths.userData));
    const workspace = new WorkspaceService(paths, { pool: false });
    const ws = await workspace.createTaskWorktree("baba9999");
    mkdirSync(join(ws.cwd, "go", "rivet@v1.2.0"), { recursive: true });
    writeFileSync(join(ws.cwd, "go", "rivet@v1.2.0", "rivet.go"), "package rivet\n");
    chmodSync(join(ws.cwd, ...readOnly), 0o555);

    await workspace.removeTaskWorktree(ws);
    await workspace.deletionsSettled();

    expect(existsSync(ws.cwd)).toBe(false);
    expect(readdirSync(paths.worktreeTrashDir)).toEqual([]);
  });

  // INF-18986: a purge reads this answer to say what stayed where the person asked for the delete.
  it("empties the trash of what an earlier version left there, and answers what another account owns", async () => {
    const paths = appPathsFor(scratchDir("infinitary-ws-"));
    onTestFinished(() => void removeAll(paths.userData));
    onTestFinished(() => takeBack(paths.userData));
    const left = (copy: string) => {
      const cache = join(paths.worktreeTrashDir, copy, "go", "rivet@v1.2.0");
      mkdirSync(cache, { recursive: true });
      writeFileSync(join(cache, "rivet.go"), "package rivet\n");
      return cache;
    };
    chmodSync(left("copy-1-0a1b2c3d"), 0o555);
    giveToAnother(left("copy-2-4e5f6a7b"));
    const workspace = new WorkspaceService(paths, { pool: false });

    const refusals = await workspace.emptyTrash();

    expect(readdirSync(paths.worktreeTrashDir)).toEqual(["copy-2-4e5f6a7b"]);
    expect(refusals.map((refusal) => (refusal as Error).message)).toEqual([
      expect.stringContaining(
        join(paths.worktreeTrashDir, "copy-2-4e5f6a7b", "go", "rivet@v1.2.0", "rivet.go"),
      ),
    ]);

    takeBack(paths.userData);
    chmodSync(join(paths.worktreeTrashDir, "copy-2-4e5f6a7b", "go", "rivet@v1.2.0"), 0o555);
    workspace.sweepTrash();
    await workspace.deletionsSettled();
    expect(readdirSync(paths.worktreeTrashDir)).toEqual([]);
  });

  it("never moves aside a tree outside the app's worktrees area", async () => {
    const userData = scratchDir("infinitary-ws-");
    const paths = appPathsFor(userData);
    const held = heldDeletion();
    const workspace = new WorkspaceService(paths, { deleteTree: held.deleteTree, pool: false });
    await workspace.createTaskWorktree("cdcd8888");
    // A record pointing at the repo's own checkout: git refuses to remove a
    // main worktree, and nothing is moved into the trash.
    await workspace
      .removeTaskWorktree({
        taskId: "cdcd8888",
        cwd: paths.defaultWorkspaceDir,
        branch: "fm/task-cdcd8888",
        repoDir: paths.defaultWorkspaceDir,
      })
      .catch(() => {});
    expect(held.started).toEqual([]);
    expect(existsSync(paths.worktreeTrashDir)).toBe(false);
  });

  it("removes a tree it cannot move aside in place, as before", async () => {
    const userData = scratchDir("infinitary-ws-");
    const paths = appPathsFor(userData);
    const held = heldDeletion();
    const workspace = new WorkspaceService(paths, { deleteTree: held.deleteTree, pool: false });
    const ws = await workspace.createTaskWorktree("abab7777");
    writeFileSync(paths.worktreeTrashDir, "not a directory");
    await workspace.removeTaskWorktree(ws);
    expect(held.started).toEqual([]);
    expect(existsSync(ws.cwd)).toBe(false);
    expect(await git(paths.defaultWorkspaceDir, ["branch", "--list", ws.branch])).toBe("");
  });
});

describe("taskWorkStatus (P1: what a discard would destroy)", () => {
  async function serviceWithRemote() {
    const result = await service();
    await result.workspace.ensureDefaultRepo();
    const remote = scratchDir("infinitary-remote-");
    await git(remote, ["init", "--bare", "--initial-branch=main"]);
    await git(result.paths.defaultWorkspaceDir, ["remote", "add", "origin", remote]);
    await git(result.paths.defaultWorkspaceDir, ["push", "--set-upstream", "origin", "main"]);
    await git(result.paths.defaultWorkspaceDir, ["remote", "set-head", "origin", "main"]);
    return result;
  }

  it("counts unlanded commits and sees uncommitted edits", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("stat2222");
    writeFileSync(join(task.cwd, "a.txt"), "one\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: one"]);
    writeFileSync(join(task.cwd, "b.txt"), "wip\n");
    expect(await workspace.taskWorkStatus(task)).toEqual({ dirty: true, unlandedCommits: 1 });
  });

  it("treats landed commits as safe again", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("stat3333");
    writeFileSync(join(task.cwd, "a.txt"), "one\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: one"]);
    await workspace.landTaskWork(task);
    expect(await workspace.taskWorkStatus(task)).toEqual({ dirty: false, unlandedCommits: 0 });
  });

  it("treats task commits on the tracked remote integration branch as landed", async () => {
    const { paths, workspace } = await serviceWithRemote();
    const task = await workspace.createTaskWorktree("statremote1");
    writeFileSync(join(task.cwd, "remote.txt"), "merged\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: merged remotely"]);

    await git(task.cwd, ["push", "origin", `${task.branch}:main`]);
    await git(paths.defaultWorkspaceDir, ["fetch", "origin", "main"]);

    expect(await git(paths.defaultWorkspaceDir, ["rev-parse", "HEAD"])).not.toBe(
      await git(paths.defaultWorkspaceDir, ["rev-parse", "origin/main"]),
    );
    expect(await workspace.taskWorkStatus(task)).toEqual({ dirty: false, unlandedCommits: 0 });
  });

  // INF-3169 piece 2: a done close naming a commit reads whether it is on the main branch.
  it("reads a commit as on the main branch once it merged there, remotely too, and null for one it cannot find", async () => {
    const { paths, workspace } = await serviceWithRemote();
    const task = await workspace.createTaskWorktree("onmain1");
    writeFileSync(join(task.cwd, "meter.txt"), "fixed meter\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "fix: the meter"]);
    const commit = await git(task.cwd, ["rev-parse", "HEAD"]);
    const repo = paths.defaultWorkspaceDir;
    expect(await workspace.commitOnMain(repo, commit)).toBe(false);
    await git(task.cwd, ["push", "origin", `${task.branch}:main`]);
    await git(repo, ["fetch", "origin", "main"]);
    expect(await workspace.commitOnMain(repo, commit)).toBe(true);
    expect(await workspace.commitOnMain(repo, commit.slice(0, 12))).toBe(true);
    expect(await workspace.commitOnMain(repo, "0".repeat(40))).toBeNull();
  });

  it("keeps commits protected when they exist only on the task's remote branch", async () => {
    const { workspace } = await serviceWithRemote();
    const task = await workspace.createTaskWorktree("statremote2");
    writeFileSync(join(task.cwd, "remote.txt"), "pushed only\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: pushed but unmerged"]);

    await git(task.cwd, ["push", "--set-upstream", "origin", task.branch]);

    expect(await workspace.taskWorkStatus(task)).toEqual({ dirty: false, unlandedCommits: 1 });
  });

  it("uses a valid remote default when the checked-out upstream is stale", async () => {
    const { paths, workspace } = await serviceWithRemote();
    const task = await workspace.createTaskWorktree("statremote3");
    writeFileSync(join(task.cwd, "remote.txt"), "merged\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: merged on default"]);
    await git(task.cwd, ["push", "origin", `${task.branch}:main`]);
    await git(paths.defaultWorkspaceDir, ["fetch", "origin", "main"]);
    await git(paths.defaultWorkspaceDir, ["config", "branch.main.merge", "refs/heads/missing"]);

    expect(await workspace.taskWorkStatus(task)).toEqual({ dirty: false, unlandedCommits: 0 });
  });

  it("reports nothing to lose when the worktree is already gone", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("stat4444");
    await workspace.removeTaskWorktree(task);
    expect(await workspace.taskWorkStatus(task)).toEqual({ dirty: false, unlandedCommits: 0 });
  });
});

// R4: optional Git bookkeeping cannot retain a saved task tree when its project disappears.
describe("retiring a task after its project folder disappears", () => {
  it.each([false, true])("removes the task tree with a prepared remote: %s", async (bound) => {
    const { workspace, paths } = await service();
    const repo = await workspace.ensureDefaultRepo();
    const origin = join(dirname(repo), "disposable-origin.git");
    await git(repo, ["clone", "--quiet", "--bare", repo, origin]);
    const task = await workspace.createTaskWorktree(
      "missing-project",
      repo,
      undefined,
      bound ? { origin } : undefined,
    );
    await workspace.poolSettled();
    rmSync(repo, { recursive: true, force: true });
    await workspace.removeTaskWorktree(task);
    await workspace.deletionsSettled();
    expect(existsSync(task.cwd)).toBe(false);
    expect(existsSync(paths.defaultWorkspaceDir)).toBe(false);
  });
});

describe("retireTaskWorktree (always clean, work saved first)", () => {
  it("saves nothing for landed work and still removes the tree and branch", async () => {
    const { workspace, paths } = await service();
    const task = await workspace.createTaskWorktree("keep1111");
    writeFileSync(join(task.cwd, "a.txt"), "one\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: one"]);
    await workspace.landTaskWork(task);

    expect(await workspace.retireTaskWorktree(task)).toEqual({ outcome: "removed", kept: null });
    expect(existsSync(task.cwd)).toBe(false);
    expect(await git(paths.defaultWorkspaceDir, ["for-each-ref", "refs/infinitary"])).toBe("");
    expect(await workspace.branchHead(paths.defaultWorkspaceDir, task.branch)).toBeNull();
  });

  it("saves even landed work when asked to always keep, so a named ref exists", async () => {
    const { workspace, paths } = await service();
    const task = await workspace.createTaskWorktree("keep2222");
    const retired = await workspace.retireTaskWorktree(task, { keepAlways: true });
    expect(retired).toMatchObject({
      outcome: "removed",
      kept: { ref: keptRefFor("keep2222"), dirty: false, unlandedCommits: 0 },
    });
    expect(
      await git(paths.defaultWorkspaceDir, ["rev-parse", `${keptRefFor("keep2222")}^{commit}`]),
    ).toBe(retired.outcome === "removed" ? retired.kept?.sha : "");
  });

  it("keeps an earlier save as a parent when the same task is saved again", async () => {
    const { workspace, paths } = await service();
    const repo = paths.defaultWorkspaceDir;
    const first = await workspace.createTaskWorktree("keep3333");
    writeFileSync(join(first.cwd, "first.txt"), "first\n");
    await workspace.retireTaskWorktree(first);
    const again = await workspace.createTaskWorktree("keep3333");
    writeFileSync(join(again.cwd, "second.txt"), "second\n");
    await workspace.retireTaskWorktree(again);

    const ref = keptRefFor("keep3333");
    expect(await git(repo, ["show", `${ref}:second.txt`])).toBe("second");
    expect(await git(repo, ["show", `${ref}^2:first.txt`])).toBe("first");
  });

  it("never reads an enclosing repository as the tree's own: a plain directory is refused, not removed", async () => {
    const { paths } = emptyService();
    // The worktrees area itself sits inside a repository.
    await git(paths.userData, ["init", "--initial-branch=main"]);
    const workspace = new WorkspaceService(paths);
    const dir = join(paths.worktreesDir, "plain1111");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "notes.txt"), "not a checkout\n");

    expect(await workspace.workspaceAt("plain1111")).toBeNull();
    expect(await workspace.removeEmptyWorktreeDir("plain1111")).toBe(false);
    const retired = await workspace.retireTaskWorktree({
      taskId: "plain1111",
      cwd: dir,
      branch: "",
      repoDir: paths.userData,
    });
    expect(retired).toMatchObject({ outcome: "kept" });
    expect(readFileSync(join(dir, "notes.txt"), "utf8")).toBe("not a checkout\n");
  });

  it("finds the repository and task branch of a tree whose record is gone", async () => {
    const { workspace, paths } = await service();
    const task = await workspace.createTaskWorktree("orph1111");
    expect(await workspace.workspaceAt("orph1111")).toEqual({
      taskId: "orph1111",
      cwd: task.cwd,
      branch: "fm/task-orph1111",
      repoDir: realpathSync(paths.defaultWorkspaceDir),
    });
    expect(workspace.listWorktreeDirs()).toEqual(["orph1111"]);
  });
});

// INF-3060 finding 6: a leftover task branch's card deletes it on the
// captain's click, the branch's commits saved first; one still checked out
// stays and says why.
describe("retireTaskBranch (a leftover branch, work saved first)", () => {
  it("saves a leftover branch's unlanded commit on the kept ref, then deletes the branch", async () => {
    const { workspace, paths } = await service();
    const repo = paths.defaultWorkspaceDir;
    const task = await workspace.createTaskWorktree("left1111");
    writeFileSync(join(task.cwd, "draft.txt"), "draft\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: draft"]);
    const tip = await git(task.cwd, ["rev-parse", "HEAD"]);
    // The working copy goes the way a crash leaves it: only the branch stays.
    await git(repo, ["worktree", "remove", "--force", task.cwd]);

    expect(await workspace.retireTaskBranch(repo, task.branch, "left1111")).toEqual({
      outcome: "removed",
    });
    expect(await workspace.branchHead(repo, task.branch)).toBeNull();
    expect(await git(repo, ["show", `${keptRefFor("left1111")}:draft.txt`])).toBe("draft");
    expect(await git(repo, ["merge-base", "--is-ancestor", tip, keptRefFor("left1111")])).toBe("");
  });

  // INF-4195's plan: start-up cleanup finds a leftover branch named from a
  // task by its mark, as it finds an fm/task-* one by its name.
  it("finds and retires a leftover inf/ branch by its mark, its work saved first", async () => {
    const { workspace, paths } = await service();
    const repo = paths.defaultWorkspaceDir;
    const task = await workspace.createTaskWorktree("left3333", undefined, undefined, undefined, {
      stem: "inf/draft-notes",
      savedByAnother: () => false,
    });
    expect(task.branch).toBe("inf/draft-notes-left");
    writeFileSync(join(task.cwd, "draft.txt"), "draft\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: draft"]);
    await git(repo, ["worktree", "remove", "--force", task.cwd]);
    expect(await workspace.listTaskBranches(repo)).toEqual([
      { branch: "inf/draft-notes-left", taskId: "left3333" },
    ]);

    expect(await workspace.retireTaskBranch(repo, task.branch, "left3333")).toEqual({
      outcome: "removed",
    });
    expect(await workspace.listTaskBranches(repo)).toEqual([]);
    expect(await git(repo, ["show", `${keptRefFor("left3333")}:draft.txt`])).toBe("draft");
  });

  it("keeps a branch still checked out in a working copy and says why", async () => {
    const { workspace, paths } = await service();
    const repo = paths.defaultWorkspaceDir;
    const task = await workspace.createTaskWorktree("left2222");

    const outcome = await workspace.retireTaskBranch(repo, task.branch, "left2222");
    expect(outcome.outcome).toBe("kept");
    expect(await workspace.branchHead(repo, task.branch)).not.toBeNull();
  });
});

// #1316: an older system Git cannot read an advisory merge tree. Its usage
// error must not prevent an offer, but a real conflict must still stop one.
it("skips fast-forward reads and hands back in-folder conflicts even without merge-tree support", async () => {
  const { workspace } = await service();
  const task = await workspace.createTaskWorktree("meter129");
  const { repoDir, cwd } = task;
  const base = await git(repoDir, ["rev-parse", "main"]);
  for (const [dir, words] of [
    [cwd, "Task meter"],
    [repoDir, "Main meter"],
  ] as const) {
    writeFileSync(join(dir, "README.md"), words);
    await git(dir, ["commit", "-am", words]);
  }
  const head = await git(cwd, ["rev-parse", "HEAD"]);
  const target = await git(repoDir, ["rev-parse", "main"]);
  const run = git;
  const commands = vi.spyOn(gitCommands, "git").mockImplementation((dir, args, options) =>
    // An unknown option gets exit 129 through the real Git process adapter.
    run(dir, args[0] === "merge-tree" ? [...args, "--unsupported-option"] : args, options),
  );
  try {
    await checkLocalMergeTree(repoDir, "main", base, head);
    expect(commands.mock.calls.some(([, args]) => args[0] === "merge-tree")).toBe(false);
    await expect(checkLocalMergeTree(repoDir, "main", target, head)).resolves.toBeUndefined();
    expect(commands.mock.calls.some(([, args]) => args[0] === "merge-tree")).toBe(true);
    await expect(workspace.landTaskWork(task)).rejects.toMatchObject({
      clash: { into: "main", target, head, files: ["README.md"] },
    });
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(target);
    expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
    expect(readFileSync(join(repoDir, "README.md"), "utf8")).toBe("Main meter");
  } finally {
    commands.mockRestore();
  }
  await expect(checkLocalMergeTree(repoDir, "main", target, head)).rejects.toBeInstanceOf(
    LocalMergeConflict,
  );
});

// INF-14971: each land names the commits it brought onto the default
// branch, from where that branch stood to where it left it, so a project
// file change the captain's click landed counts as the captain's merge.
describe("landTaskWork (forge-agnostic local landing)", () => {
  it("fast-forwards a clean branch and reports the mode and the commits it brought", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("land1111");
    const before = await git(task.repoDir, ["rev-parse", "main"]);
    writeFileSync(join(task.cwd, "feature.txt"), "done\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: land me"]);
    await git(task.cwd, ["commit", "--allow-empty", "-m", "feat: land me too"]);
    const head = await git(task.cwd, ["rev-parse", "HEAD"]);

    const result = await workspace.landTaskWork(task);
    expect(result).toEqual({
      mode: "fast-forward",
      into: "main",
      landed: { sha: head, from: before },
    });
    expect(await git(task.repoDir, ["log", "--format=%s", `${before}..main`])).toBe(
      "feat: land me too\nfeat: land me",
    );

    await workspace.removeTaskWorktree(task);
    expect(existsSync(task.cwd)).toBe(false);
  });

  it.each([
    [false, "main"],
    [true, "main"],
    [false, "chapter-1"],
    [true, "chapter-1"],
  ] as const)(
    "rechecks live permission before the %s fallback merge without moving main, the folder on %s",
    async (fallback, folder) => {
      const { workspace } = await service();
      const id = `live${fallback ? "2" : "1"}${folder === "main" ? "a" : "b"}11`;
      const task = await workspace.createTaskWorktree(id);
      await git(task.cwd, ["commit", "--allow-empty", "-m", "feat: branch work"]);
      if (fallback)
        await git(task.repoDir, ["commit", "--allow-empty", "-m", "chore: main advanced"]);
      if (folder !== "main") await git(task.repoDir, ["checkout", "--quiet", "-b", folder]);
      const main = await git(task.repoDir, ["rev-parse", "main"]);
      const before = await git(task.repoDir, ["rev-parse", "HEAD"]);
      let calls = 0;
      const guard = () => {
        calls++;
        return fallback && calls === 1 ? undefined : "The task now asks before merging";
      };
      await expect(workspace.landTaskWork(task, guard)).rejects.toThrow("asks before merging");
      expect(calls).toBe(fallback ? 2 : 1);
      expect(await git(task.repoDir, ["rev-parse", "main"])).toBe(main);
      expect(await git(task.repoDir, ["rev-parse", "HEAD"])).toBe(before);
      expect(await git(task.repoDir, ["symbolic-ref", "--short", "HEAD"])).toBe(folder);
      expect(await git(task.repoDir, ["status", "--porcelain"])).toBe("");
    },
  );

  it("lands an incoming plain subject unchanged on the checked-out project", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("plain123");
    await git(task.cwd, ["commit", "--allow-empty", "-m", "Plain save point"]);
    const head = await git(task.cwd, ["rev-parse", "HEAD"]);
    expect((await workspace.landTaskWork(task)).mode).toBe("fast-forward");
    expect(await git(task.repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(await git(task.repoDir, ["log", "-1", "--format=%s"])).toBe("Plain save point");
  });

  it("falls back to a merge commit when main moved on", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("land2222");
    writeFileSync(join(task.cwd, "feature.txt"), "done\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: branch work"]);
    writeFileSync(join(task.repoDir, "elsewhere.txt"), "moved\n");
    await git(task.repoDir, ["add", "-A"]);
    await git(task.repoDir, ["commit", "-m", "chore: mainline moved"]);
    const moved = await git(task.repoDir, ["rev-parse", "main"]);

    const result = await workspace.landTaskWork(task);
    expect(result).toEqual({
      mode: "merge",
      into: "main",
      landed: { sha: await git(task.repoDir, ["rev-parse", "main"]), from: moved },
    });
    const subjects = (await git(task.repoDir, ["log", "--format=%s", "-3"])).split("\n");
    expect(subjects[0]).toBe("integrate task work");
    expect(subjects).toContain("feat: branch work");
    expect(subjects).toContain("chore: mainline moved");
  });

  it("refuses a conflict and leaves the repo exactly as found", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("land3333");
    writeFileSync(join(task.cwd, "README.md"), "branch version\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: branch readme"]);
    writeFileSync(join(task.repoDir, "README.md"), "main version\n");
    await git(task.repoDir, ["add", "-A"]);
    await git(task.repoDir, ["commit", "-m", "chore: main readme"]);
    const headBefore = await git(task.repoDir, ["rev-parse", "HEAD"]);

    // #1316: the checked-out landing branch must name the same paths as a merge beside it.
    await expect(workspace.landTaskWork(task)).rejects.toMatchObject({
      message: expect.stringContaining("conflict"),
      clash: {
        into: "main",
        target: headBefore,
        head: await git(task.cwd, ["rev-parse", "HEAD"]),
        files: ["README.md"],
      },
    });
    expect(await git(task.repoDir, ["rev-parse", "HEAD"])).toBe(headBefore);
    expect(await git(task.repoDir, ["status", "--porcelain"])).toBe("");
  });

  it("refuses a tracked edit in the repository before touching anything", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("land4444");
    await git(task.cwd, ["commit", "--allow-empty", "-m", "feat: branch work"]);
    const before = await git(task.repoDir, ["rev-parse", "HEAD"]);
    writeFileSync(join(task.repoDir, "README.md"), "edited, not committed\n");
    await expect(workspace.landTaskWork(task)).rejects.toThrow(/uncommitted changes/);
    expect(await git(task.repoDir, ["rev-parse", "HEAD"])).toBe(before);
  });

  // Outside issue #1135: an untracked file the branch does not add stays
  // where it is and the merge goes ahead, as git's own merge leaves it.
  it("lands past an untracked file the branch does not add and leaves it in place", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("land5555");
    writeFileSync(join(task.cwd, "feature.txt"), "done\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: land me"]);
    const head = await git(task.cwd, ["rev-parse", "HEAD"]);
    const before = await git(task.repoDir, ["rev-parse", "main"]);
    writeFileSync(join(task.repoDir, "scratch-notes.txt"), "my own notes\n");

    expect(await workspace.landTaskWork(task)).toEqual({
      mode: "fast-forward",
      into: "main",
      landed: { sha: head, from: before },
    });
    expect(await git(task.repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(readFileSync(join(task.repoDir, "scratch-notes.txt"), "utf8")).toBe("my own notes\n");
    expect(await git(task.repoDir, ["status", "--porcelain"])).toBe("?? scratch-notes.txt");
  });

  // #1135: an untracked file where the branch adds one would be lost, so the
  // merge refuses, names it and moves nothing.
  it.each([
    ["at the path the branch adds", "clsh1111", "feature.txt", "feature.txt", false],
    ["where the branch adds a folder", "clsh2222", "feature", "feature/notes.txt", false],
    [
      "in a folder named as a file the branch adds",
      "clsh3333",
      "feature/notes.txt",
      "feature",
      false,
    ],
    [
      "spelled in another case in a folder that ignores case",
      "clsh4444",
      "Feature.txt",
      "feature.txt",
      true,
    ],
  ] as const)(
    "refuses an untracked file %s, naming it, and moves nothing",
    async (_where, id, untracked, added, ignoresCase) => {
      const { workspace } = await service();
      const task = await workspace.createTaskWorktree(id);
      mkdirSync(dirname(join(task.cwd, added)), { recursive: true });
      writeFileSync(join(task.cwd, added), "branch file\n");
      await git(task.cwd, ["add", "-A"]);
      await git(task.cwd, ["commit", "-m", "feat: add the file"]);
      if (ignoresCase) await git(task.repoDir, ["config", "core.ignorecase", "true"]);
      mkdirSync(dirname(join(task.repoDir, untracked)), { recursive: true });
      writeFileSync(join(task.repoDir, untracked), "my own notes\n");
      const before = await git(task.repoDir, ["rev-parse", "HEAD"]);

      await expect(workspace.landTaskWork(task)).rejects.toThrow(
        `The repository has uncommitted changes: the merge would overwrite untracked ${untracked}; move or commit them first.`,
      );
      expect(await git(task.repoDir, ["rev-parse", "HEAD"])).toBe(before);
      expect(readFileSync(join(task.repoDir, untracked), "utf8")).toBe("my own notes\n");
    },
  );

  // Outside issue #1074: a branch someone merged into main by hand lands
  // with nothing to write, whatever the folder holds.
  it("lands a branch already merged by hand with no write, past a tracked edit", async () => {
    const { workspace } = await service();
    const task = await workspace.createTaskWorktree("hand1111");
    writeFileSync(join(task.cwd, "feature.txt"), "done\n");
    await git(task.cwd, ["add", "-A"]);
    await git(task.cwd, ["commit", "-m", "feat: land me"]);
    await git(task.repoDir, ["merge", "--quiet", "--ff-only", task.branch]);
    const main = await git(task.repoDir, ["rev-parse", "main"]);
    writeFileSync(join(task.repoDir, "README.md"), "edited, not committed\n");

    expect(await workspace.landTaskWork(task)).toEqual({ mode: "fast-forward", into: "main" });
    expect(await git(task.repoDir, ["rev-parse", "main"])).toBe(main);
    expect(await git(task.repoDir, ["status", "--porcelain"])).toBe("M README.md");
  });

  // INF-7250's finding 4: a local merge goes into the default branch the task
  // started from, whichever branch the folder is on, and leaves the folder's
  // files alone.
  describe("with the folder on another branch", () => {
    async function onChapter(id: string) {
      const { workspace } = await service();
      const task = await workspace.createTaskWorktree(id);
      expect(task.acquired?.base.ref).toBe("main");
      await git(task.repoDir, ["checkout", "--quiet", "-b", "chapter-1"]);
      writeFileSync(join(task.repoDir, "chapter.txt"), "chapter one\n");
      await git(task.repoDir, ["add", "-A"]);
      await git(task.repoDir, ["commit", "--quiet", "-m", "docs: chapter one"]);
      const chapter = await git(task.repoDir, ["rev-parse", "chapter-1"]);
      // An edit the person has not committed yet, on their own branch.
      writeFileSync(join(task.repoDir, "draft.txt"), "half written\n");
      return { workspace, task, chapter };
    }

    async function folderUnchanged(repoDir: string, chapter: string) {
      expect(await git(repoDir, ["symbolic-ref", "--short", "HEAD"])).toBe("chapter-1");
      expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(chapter);
      expect(await git(repoDir, ["status", "--porcelain"])).toBe("?? draft.txt");
      expect(existsSync(join(repoDir, "feature.txt"))).toBe(false);
    }

    it("fast-forwards main and counts the work as merged", async () => {
      const { workspace, task, chapter } = await onChapter("away1111");
      writeFileSync(join(task.cwd, "feature.txt"), "done\n");
      await git(task.cwd, ["add", "-A"]);
      await git(task.cwd, ["commit", "-m", "feat: land me"]);
      const head = await git(task.cwd, ["rev-parse", "HEAD"]);
      const before = await git(task.repoDir, ["rev-parse", "main"]);

      expect(await workspace.landTaskWork(task)).toEqual({
        mode: "fast-forward",
        into: "main",
        landed: { sha: head, from: before },
      });
      expect(await git(task.repoDir, ["rev-parse", "main"])).toBe(head);
      await folderUnchanged(task.repoDir, chapter);
      expect((await workspace.taskWorkStatus(task)).unlandedCommits).toBe(0);
    });

    it("writes a merge commit on main when main moved on", async () => {
      const { workspace, task, chapter } = await onChapter("away2222");
      writeFileSync(join(task.cwd, "feature.txt"), "done\n");
      await git(task.cwd, ["add", "-A"]);
      await git(task.cwd, ["commit", "-m", "feat: branch work"]);
      const head = await git(task.cwd, ["rev-parse", "HEAD"]);
      const other = await workspace.createTaskWorktree("away2223");
      writeFileSync(join(other.cwd, "elsewhere.txt"), "moved\n");
      await git(other.cwd, ["add", "-A"]);
      await git(other.cwd, ["commit", "-m", "chore: mainline moved"]);
      await workspace.landTaskWork(other);
      const moved = await git(task.repoDir, ["rev-parse", "main"]);

      expect(await workspace.landTaskWork(task)).toEqual({
        mode: "merge",
        into: "main",
        landed: { sha: await git(task.repoDir, ["rev-parse", "main"]), from: moved },
      });
      expect(await git(task.repoDir, ["log", "-1", "--format=%s", "main"])).toBe(
        "integrate task work",
      );
      expect(await git(task.repoDir, ["log", "-1", "--format=%P", "main"])).toBe(
        `${moved} ${head}`,
      );
      expect(await git(task.repoDir, ["show", "main:feature.txt"])).toBe("done");
      expect(await git(task.repoDir, ["show", "main:elsewhere.txt"])).toBe("moved");
      await folderUnchanged(task.repoDir, chapter);
    });

    it("refuses a conflict naming main and moves nothing", async () => {
      const { workspace, task, chapter } = await onChapter("away3333");
      writeFileSync(join(task.cwd, "README.md"), "branch version\n");
      await git(task.cwd, ["add", "-A"]);
      await git(task.cwd, ["commit", "-m", "feat: branch readme"]);
      const other = await workspace.createTaskWorktree("away3334");
      writeFileSync(join(other.cwd, "README.md"), "main version\n");
      await git(other.cwd, ["add", "-A"]);
      await git(other.cwd, ["commit", "-m", "chore: main readme"]);
      await workspace.landTaskWork(other);
      const main = await git(task.repoDir, ["rev-parse", "main"]);

      await expect(workspace.landTaskWork(task)).rejects.toMatchObject({
        message: expect.stringContaining('Local merge conflict with main in ["README.md"]'),
        clash: {
          into: "main",
          target: main,
          head: await git(task.cwd, ["rev-parse", "HEAD"]),
          files: ["README.md"],
        },
      });
      expect(await git(task.repoDir, ["rev-parse", "main"])).toBe(main);
      await folderUnchanged(task.repoDir, chapter);
    });

    // #1074: a branch merged into main by hand, with main moved on since,
    // gets no empty merge commit.
    it("writes nothing on main for a branch already in it", async () => {
      const { workspace, task, chapter } = await onChapter("away5555");
      writeFileSync(join(task.cwd, "feature.txt"), "done\n");
      await git(task.cwd, ["add", "-A"]);
      await git(task.cwd, ["commit", "-m", "feat: land me"]);
      await git(task.repoDir, ["branch", "--force", "main", task.branch]);
      const other = await workspace.createTaskWorktree("away5556");
      await git(other.cwd, ["commit", "--allow-empty", "-m", "chore: mainline moved"]);
      await workspace.landTaskWork(other);
      const main = await git(task.repoDir, ["rev-parse", "main"]);

      expect(await workspace.landTaskWork(task)).toEqual({ mode: "fast-forward", into: "main" });
      expect(await git(task.repoDir, ["rev-parse", "main"])).toBe(main);
      await folderUnchanged(task.repoDir, chapter);
    });

    it("refuses while another working copy has main checked out", async () => {
      const { workspace, task } = await onChapter("away4444");
      await git(task.cwd, ["commit", "--allow-empty", "-m", "feat: branch work"]);
      const holder = join(dirname(task.repoDir), "holder");
      await git(task.repoDir, ["worktree", "add", "--quiet", holder, "main"]);
      const main = await git(task.repoDir, ["rev-parse", "main"]);

      await expect(workspace.landTaskWork(task)).rejects.toThrow(
        `main is checked out at ${realpathSync(holder)}; switch that folder to another branch first.`,
      );
      expect(await git(task.repoDir, ["rev-parse", "main"])).toBe(main);
    });
  });
});
