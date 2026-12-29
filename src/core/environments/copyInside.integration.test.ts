import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apartExec } from "../../../tests/helpers/apartExec";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { MemoryComputer } from "../../../tests/worker-environments/memoryRuntime";
import { ContainerDriver } from "../../../worker-environments/drivers/container/driver.ts";
import { providerFailed } from "../../../worker-environments/lib/protocol.ts";
import { configureGitRoute } from "../hostEnv";
import { appPathsFor } from "../paths";
import { APP_KEPT_PARTS, removeTaskLeftovers } from "../tasks/taskLeftovers";
import { cloneSettingsDir } from "../workspace/cloneSettings";
import { git } from "../workspace/git";
import { configureInsideCopies, forgetInside, type InsideCopy } from "../workspace/insideCopy";
import { bringTaskBranch, makeTaskClone, syncTaskClone } from "../workspace/taskClone";
import { keptRefFor } from "../workspace/workspaceRefs";
import { WorkspaceService } from "../workspace/workspaceService";
import { inProcess } from "./containerDriver";
import { DriverHost } from "./driverHost";
import { TaskEnvironments } from "./taskEnvironments";
import { TaskFiles } from "./taskFiles";

/**
 * A task whose working copy is inside its container, from open to close. The
 * approved plan's words (INF-18770, part copy-inside): "The copy lives inside
 * the environment and returns as a git commit", "those folders live inside,
 * the app reads and writes through the driver, and it copies evidence out
 * before destroy". The driver is the real one over a runtime kept in memory,
 * and its exec face is a folder of its own (`apartExec`).
 */

// Integration budget (docs/test-cohorts.md): real git over a real stream, some hundred processes a test.
vi.setConfig({ testTimeout: 60_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const ME = ["-c", "user.name=Crew", "-c", "user.email=crew@example.test"];
const TASK = "t1";

let root: string;
let computer: MemoryComputer;
let insideOf: (id: string, path: string) => string;
let opened: TaskEnvironments[];
let ends: Promise<unknown>[];
/** Makes the runtime refuse everything, as one that was quit does. */
let quit: boolean;

beforeEach(async () => {
  root = join(realpathSync(scratchDir("copy-inside-")), "a folder");
  computer = new MemoryComputer();
  opened = [];
  ends = [];
  quit = false;
  mkdirSync(join(root, "scripts/drivers/container"), { recursive: true });
  // The driver keeps its record here, by which a sweep knows the runtime was used.
  mkdirSync(join(root, "state/docker"), { recursive: true });
  symlinkSync(resolve("worker-environments/helpers"), join(root, "scripts/helpers"));
  insideOf = apartExec(join(root, "scripts/drivers/container/exec.sh"), join(root, "tasks"));
  writeFileSync(join(root, "key"), "the-tasks-key\n");
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  await new Promise((done) => server.close(done));
  configureGitRoute({
    endpoint: `http://127.0.0.1:${port}`,
    helper: "/unused",
    hosts: () => ["github.com"],
    resetHosts: () => ["github.com"],
    taskKey: () => join(root, "key"),
    fetchKey: () => join(root, "key"),
    operationKey: () => ({ file: "", done: () => {} }),
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const one of opened) one.dispose();
  // An exec removes its own folder once it ends, which this process has to live to see.
  await Promise.all(ends);
  configureInsideCopies(undefined);
  configureGitRoute(undefined);
});

function environments({ copyInside = true } = {}): TaskEnvironments {
  const stateDir = join(root, "state");
  const made = new TaskEnvironments({
    stateDir,
    scriptsDir: join(root, "scripts"),
    owner: "this-app",
    folderOf: (taskId) => join(root, "tasks", taskId),
    runsInside: () => true,
    copyInside,
    hostOf: () => {
      const step = async () => {
        if (quit) throw providerFailed("the runtime does not answer", true);
      };
      const driver = new ContainerDriver(computer.runtime("app", step), computer.ledger());
      const exec = join(root, "scripts/drivers/container/exec.sh");
      const host = new DriverHost({
        driver: { command: "/bin/sh", args: [exec, "docker", join(stateDir, "docker")] },
        owner: "this-app",
        connect: () => inProcess(driver),
      });
      const start = host.exec.bind(host);
      host.exec = async (...asked) => {
        const started = await start(...asked);
        ends.push(started.ended);
        return started;
      };
      return host;
    },
  });
  opened.push(made);
  configureInsideCopies((taskId) => made.copyInside(taskId));
  return made;
}

/** A project, and a task's clone of it with the folders the app keeps beside it. */
async function project() {
  const repo = join(root, "website");
  mkdirSync(repo);
  await git(repo, ["init", "--quiet", "-b", "main"]);
  writeFileSync(join(repo, "page.html"), "<p>Before</p>\n");
  writeFileSync(join(repo, ".gitignore"), "build/\n");
  await git(repo, ["add", "-A"]);
  await git(repo, [...ME, "commit", "--quiet", "-m", "base"]);
  await git(repo, ["branch", "inf/task"]);
  const folder = join(root, "tasks", TASK);
  const cwd = join(folder, "copy");
  mkdirSync(folder, { recursive: true });
  await makeTaskClone({ cwd, repoDir: repo, branch: "inf/task", taskId: TASK });
  const evidence = join(folder, "evidence");
  const temp = join(folder, "temp");
  for (const one of [evidence, temp]) mkdirSync(one);
  const task = {
    taskId: TASK,
    runtime: "docker" as const,
    cwd,
    folders: [evidence, temp],
    lent: [temp],
  };
  return { repo, base: await git(repo, ["rev-parse", "main"]), task, cwd, evidence, temp };
}

/** The environment's id, which names its folder here. */
const idNow = () =>
  (
    JSON.parse(readFileSync(join(root, "tasks", TASK, "environment.json"), "utf8")) as {
      id: string;
    }
  ).id;

async function run(enter: string, command: string, cwd: string): Promise<string> {
  const child = spawn(enter, ["-c", `{ ${command}\n} 2>&1`], {
    cwd,
    env: {
      PATH: process.env.PATH,
      GIT_AUTHOR_NAME: "Crew",
      GIT_AUTHOR_EMAIL: "crew@example.test",
      GIT_COMMITTER_NAME: "Crew",
      GIT_COMMITTER_EMAIL: "crew@example.test",
    },
  });
  const ended = new Promise((done) => child.once("close", done));
  const out = await text(child.stdout);
  expect(await ended, out).toBe(0);
  return out;
}

const neverFailed = (caught: unknown) => {
  throw caught;
};

describe.skipIf(process.platform === "win32")("a working copy inside its container", () => {
  it("shares no folder, and an edit made inside comes back as a commit on the task's base", async () => {
    const { repo, base, task, cwd } = await project();
    const { enter } = await environments().open(task);
    expect([...computer.containers.values()].map(({ mounts }) => mounts)).toEqual([[]]);
    await run(
      enter,
      "echo '<p>After</p>' >page.html; git commit -qam inside; echo note >note.txt",
      cwd,
    );
    expect(readFileSync(join(cwd, "page.html"), "utf8")).toBe("<p>Before</p>\n");

    await syncTaskClone(cwd);

    expect(await git(repo, ["log", "--format=%s", `${base}..inf/task`])).toBe("inside");
    expect(await git(repo, ["show", "inf/task:page.html"])).toBe("<p>After</p>");
    expect(await git(repo, ["rev-parse", "inf/task~1"])).toBe(base);
    // What is not committed is read in the clone here, as any task's is.
    expect(await git(cwd, ["status", "--porcelain"])).toBe("?? note.txt");
  });

  it("gives an app command the files it names, and gives back what it writes", async () => {
    const { task, cwd, evidence, temp } = await project();
    const { enter, inside } = await environments().open(task);
    const card = join(temp, "card.html");
    const picture = join(cwd, "build/page.png");
    await run(
      enter,
      `mkdir build; printf 'png' >build/page.png; printf 'shot' >'${evidence}/shot.png'; echo '<img src="${picture}">' >'${card}'; echo big >'${temp}/unnamed'`,
      cwd,
    );
    // Linux stamps a file from a clock some milliseconds behind this one.
    const now = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => now() + 50);
    const answer = await inside?.files.around(
      JSON.stringify({ command: `infinitary-card-axi emit --body-file "${card}"` }),
      async () => {
        const read = [card, picture, join(evidence, "shot.png")].map((path) =>
          readFileSync(path, "utf8"),
        );
        mkdirSync(join(cwd, "saved"));
        writeFileSync(join(cwd, "saved/log.txt"), "a log");
        // A copy can keep the time its source was written.
        writeFileSync(join(cwd, "saved/copy.txt"), "a copy");
        utimesSync(join(cwd, "saved/copy.txt"), 1, 1);
        writeFileSync(join(evidence, "from-app.txt"), "kept");
        const saved = ["log.txt", "copy.txt"].map((name) => join(cwd, "saved", name));
        return { read, said: `Saved to ${saved.join(" and ")}.` };
      },
      ({ said }) => said,
      neverFailed,
    );
    expect(answer?.read).toEqual([`<img src="${picture}">\n`, "png", "shot"]);
    expect(existsSync(join(temp, "unnamed"))).toBe(false);
    expect(
      await run(enter, `cat saved/log.txt saved/copy.txt '${evidence}/from-app.txt'`, cwd),
    ).toBe("a loga copykept");
  });

  it("lets nothing inside lead a file of the app's elsewhere", async () => {
    const { task, cwd, evidence } = await project();
    const { enter, inside } = await environments().open(task);
    const other = join(root, "other");
    mkdirSync(other);
    symlinkSync(other, join(evidence, "out"));
    await run(
      enter,
      `mkdir -p '${evidence}/out' '${evidence}/.git'; echo x | tee '${evidence}/out/planted' >'${evidence}/.git/config'; echo y >'${evidence}/fine'`,
      cwd,
    );
    await inside?.files.bringKept();
    expect(readFileSync(join(evidence, "fine"), "utf8")).toBe("y\n");
    expect(existsSync(join(other, "planted"))).toBe(false);
    expect(existsSync(join(evidence, ".git"))).toBe(false);
  });

  it("takes no path a listing inside made up, and reads no named file through a link", async () => {
    const { task, cwd, evidence, temp } = await project();
    const { enter, inside } = await environments().open(task);
    const files = inside?.files as TaskFiles;
    const other = join(root, "other");
    mkdirSync(other);
    // The image's own cksum is a command's to replace, and answers with any path.
    const planted = `${evidence}/a/../../planted`;
    await run(
      enter,
      `mkdir -p bin '${evidence}/a'; echo x | tee '${evidence}/fine' >'${planted}'
       { echo '#!/bin/sh'; echo '/usr/bin/cksum "$@"'; echo "echo '1 2 ${planted}'"; } >bin/cksum; chmod +x bin/cksum`,
      cwd,
    );
    const { start } = (await environments().copyInside(TASK)) as InsideCopy;
    const lying: InsideCopy["start"] = (command) =>
      start(["/usr/bin/env", `PATH=${cwd}/bin:/usr/bin:/bin`, ...command]);
    const lied = new TaskFiles({
      id: "lied",
      start: lying,
      cwd,
      kept: [evidence],
      lent: [temp],
      note: join(root, "lied.json"),
    });
    await lied.bringKept();
    expect(readFileSync(join(evidence, "fine"), "utf8")).toBe("x\n");
    expect(existsSync(join(root, "tasks", TASK, "planted"))).toBe(false);

    // A link here leads to a file of the person's, which names a file of the task's.
    const secret = join(temp, "from-secret.txt");
    writeFileSync(join(other, "private.txt"), secret);
    symlinkSync(join(other, "private.txt"), join(temp, "card.txt"));
    await run(enter, `echo inside | tee '${temp}/card.txt' >'${secret}'`, cwd);
    await files.around(
      join(temp, "card.txt"),
      async () => {},
      () => "",
      neverFailed,
    );
    expect(existsSync(secret)).toBe(false);
    expect(readFileSync(join(other, "private.txt"), "utf8")).toBe(secret);
  });

  it("brings work out after a remote's default branch moved, beside what is staged and past a lock a reading left", async () => {
    const { task, cwd } = await project();
    const { enter } = await environments().open(task);
    // A fetch inside moves the remote's main, and the branch its HEAD names with it.
    const fetched =
      "git update-ref refs/remotes/up/main HEAD; git symbolic-ref refs/remotes/up/HEAD refs/remotes/up/main";
    await run(enter, fetched, cwd);
    await syncTaskClone(cwd);
    await git(cwd, ["symbolic-ref", "refs/remotes/up/HEAD", "refs/remotes/up/main"]);

    await run(
      enter,
      `git commit -q --allow-empty -m moved; ${fetched}
       echo staged >staged.txt; git add staged.txt; echo loose >loose.txt
       touch .git/infinitary-out.lock .git/refs/infinitary/out/tree.lock`,
      cwd,
    );
    for (const lock of [
      join(cwd, ".git/index.lock"),
      join(cloneSettingsDir(cwd), "mirror-index.lock"),
    ])
      writeFileSync(lock, "");
    await syncTaskClone(cwd);

    expect(await git(cwd, ["log", "-1", "--format=%s", "refs/remotes/up/main"])).toBe("moved");
    expect(readFileSync(join(cwd, "loose.txt"), "utf8")).toBe("loose\n");
    expect(await run(enter, "git status --porcelain", cwd)).toBe("A  staged.txt\n?? loose.txt\n");
  });

  it.skipIf(process.getuid?.() === 0)(
    "keeps a container that holds a file git cannot read, and names it",
    async () => {
      const { repo, task, cwd } = await project();
      const here = environments();
      const { enter } = await here.open(task);
      // An empty repository made inside is no such file: the page says it does not come back.
      await run(
        enter,
        `git commit -q --allow-empty -m last; git init -q nested; mkdir shut; echo a >shut/a; echo b >closed.txt; chmod 000 shut closed.txt`,
        cwd,
      );
      await expect(here.close(TASK)).rejects.toThrow("cannot read closed.txt, shut/, so");
      expect(computer.containers.size).toBe(1);
      expect(await git(repo, ["log", "-1", "--format=%s", "inf/task"])).toBe("last");
      const shut = insideOf(idNow(), cwd);
      chmodSync(join(shut, "shut"), 0o700);
      chmodSync(join(shut, "closed.txt"), 0o600);
      await here.close(TASK);
      expect(computer.containers.size).toBe(0);
      expect(readFileSync(join(cwd, "shut/a"), "utf8")).toBe("a\n");
    },
  );

  it.skipIf(process.getuid?.() === 0)(
    "keeps an unread file past the task's close, a restart and a week, until the task is discarded",
    async () => {
      const { repo, task, cwd } = await project();
      const here = environments();
      const { enter } = await here.open(task);
      await run(
        enter,
        "git commit -q --allow-empty -m last; echo b >closed.txt; echo edit >open.txt; chmod 000 closed.txt",
        cwd,
      );
      const id = idNow();
      const named = "cannot read closed.txt, so";
      const workspace = new WorkspaceService(appPathsFor(join(root, "app")), { pool: false });
      const copy = { cwd, repoDir: repo, branch: "inf/task", taskId: TASK };

      // A move takes the work elsewhere and then removes this copy.
      await expect(bringTaskBranch(cwd, { whole: true })).rejects.toThrow(named);
      await expect(here.close(TASK)).rejects.toThrow(named);
      expect(await workspace.retireTaskWorktree(copy)).toEqual({
        outcome: "kept",
        reason: expect.stringContaining(named),
      });
      // What git can read is saved all the same, as each close saves it.
      const ref = keptRefFor(TASK);
      expect(await git(repo, ["show", `${ref}:open.txt`])).toBe("edit");
      expect(await git(repo, ["log", "-1", "--format=%s", `${ref}^`])).toBe("last");
      expect(await workspace.taskWorkStatus(copy)).toMatchObject({ dirty: true });
      const folder = join(root, "tasks", TASK);
      await removeTaskLeftovers(
        folder,
        join(root, "trash"),
        TASK,
        new Set([...APP_KEPT_PARTS, "copy", "copy.clone.json"]),
        () => {},
      );
      forgetInside(id);
      const later = environments();
      expect(await later.sweep(() => false)).toEqual(["docker"]);
      expect([...computer.containers.keys()]).toHaveLength(1);
      expect(readFileSync(join(cwd, "page.html"), "utf8")).toBe("<p>Before</p>\n");

      await workspace.removeTaskWorktree(copy);
      expect(await later.sweep(() => false)).toEqual([]);
      expect(computer.containers.size).toBe(0);
      expect(existsSync(join(folder, "environment.json"))).toBe(false);
    },
  );

  it("brings the work and the evidence home before its container goes", async () => {
    const { repo, task, cwd, evidence } = await project();
    const here = environments();
    const { enter } = await here.open(task);
    const id = idNow();
    await run(
      enter,
      `git commit -q --allow-empty -m last; echo late >late.txt; echo proof >'${evidence}/proof.txt'`,
      cwd,
    );
    const closing = await here.closing(TASK);
    // What its stops write last is brought too.
    await run(closing?.enter as string, `echo stopped >'${evidence}/stopped.txt'`, cwd);
    await closing?.close();
    expect(computer.containers.size).toBe(0);
    expect(await git(repo, ["log", "-1", "--format=%s", "inf/task"])).toBe("last");
    expect(readFileSync(join(cwd, "late.txt"), "utf8")).toBe("late\n");
    expect(readFileSync(join(evidence, "proof.txt"), "utf8")).toBe("proof\n");
    expect(readFileSync(join(evidence, "stopped.txt"), "utf8")).toBe("stopped\n");
    // The clone here is the copy that counts again.
    rmSync(insideOf(id, dirname(cwd)), { recursive: true });
    await syncTaskClone(cwd);
  });

  it("keeps a container whose work cannot be read, and closes it once it can", async () => {
    const { repo, task, cwd } = await project();
    const here = environments();
    const { enter } = await here.open(task);
    await run(enter, "git commit -q --allow-empty -m last", cwd);
    const kept = join(insideOf(idNow(), cwd), ".git");
    await run(enter, "mv .git .git-away", cwd);
    await expect(here.close(TASK)).rejects.toThrow();
    expect(await here.sweep(() => false)).toEqual(["docker"]);
    expect(computer.containers.size).toBe(1);
    await run(await enterAgain(here), "mv .git-away .git", cwd);
    expect(existsSync(kept)).toBe(true);
    await here.sweep(() => false);
    expect(computer.containers.size).toBe(0);
    expect(await git(repo, ["log", "-1", "--format=%s", "inf/task"])).toBe("last");
  });

  it("starts a stopped container again with its work, and makes a new one only once it is gone", async () => {
    const { task, cwd } = await project();
    const first = await environments().open(task);
    await run(first.enter, "echo unsaved >draft.txt", cwd);
    const id = idNow();
    for (const one of computer.containers.values()) one.running = false;

    // A runtime that does not answer says nothing of the container, so nothing is made beside it.
    quit = true;
    await expect(environments().open(task)).rejects.toThrow("does not answer");
    await expect(syncTaskClone(cwd)).rejects.toThrow("does not answer");
    quit = false;
    const again = await environments().open(task);
    expect(idNow()).toBe(id);
    expect(await run(again.enter, "cat draft.txt", cwd)).toBe("unsaved\n");

    await syncTaskClone(cwd);
    computer.containers.clear();
    const anew = await environments().open(task);
    expect(idNow()).not.toBe(id);
    expect(await run(anew.enter, "cat draft.txt; git status --porcelain", cwd)).toBe(
      "unsaved\n?? draft.txt\n",
    );
  });

  it("moves the work out for a session whose tools need it on the computer", async () => {
    const { task, cwd, evidence } = await project();
    const here = environments();
    const { enter } = await here.open(task);
    await run(enter, `echo unsaved >draft.txt; echo proof >'${evidence}/proof.txt'`, cwd);
    const shared = await here.open({ ...task, needsShared: true });
    expect(shared.inside).toBeUndefined();
    expect([...computer.containers.values()].map(({ mounts }) => mounts[0]?.path)).toEqual([cwd]);
    expect(readFileSync(join(cwd, "draft.txt"), "utf8")).toBe("unsaved\n");
    expect(readFileSync(join(evidence, "proof.txt"), "utf8")).toBe("proof\n");
  });
});

const enterAgain = async (here: TaskEnvironments) => (await here.closing(TASK))?.enter as string;
