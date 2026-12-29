import { execFileSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "../helper/placedTasks";
import { hostEnv } from "../hostEnv";
import { appPathsFor } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { git } from "../workspace/git";
import { unsharedBytes } from "../workspace/macFiles";
import { cleanFiles, shareFiles } from "../workspace/sharedFiles";
import { WorkspaceService } from "../workspace/workspaceService";
import { homeLastWorked, homeRestingTasks } from "./homeTaskFiles";
import { REST_MS, RestingTaskFiles, type RestingTaskFilesOptions } from "./restingTaskFiles";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const KIB = 1024;

/** The file written out again, as a branch switch or a second checkout writes it. */
function rewrite(file: string): void {
  const bytes = readFileSync(file);
  writeFileSync(file, bytes);
}

/** What someone reading or listing the file sees. */
function seen(file: string) {
  const { mode, mtimeMs, size } = lstatSync(file);
  return { mode, mtimeMs, size, bytes: readFileSync(file).toString("base64") };
}

/** Answers these in turn, and the last from then on. */
function nth<T>(answers: [T, ...T[]]): () => T {
  let asked = 0;
  return () => answers[Math.min(asked++, answers.length - 1)] as T;
}

const TAG = "Signature: 8a477f597d28d172789f06886806bc55\n# made by a build tool\n";
const NOW = 1_800_000_000_000;

function write(file: string, text = "x"): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** A tool's cache at `dir`: its mark and one built file. */
function cache(dir: string, tag = TAG): string {
  write(join(dir, "CACHEDIR.TAG"), tag);
  write(join(dir, "debug", "app.o"));
  return dir;
}

const commit = (work: string) =>
  git(work, [
    ...["-c", "user.name=Test", "-c", "user.email=test@example.com"],
    ...["commit", "--quiet", "-m", "saved"],
  ]);

async function setup(options: Partial<RestingTaskFilesOptions>) {
  const root = realpathSync(scratchDir("infinitary-resting-"));
  const work = join(root, "worktrees", "task-1");
  const temp = join(root, "crewmates", "task-1", "temp");
  mkdirSync(temp, { recursive: true });
  mkdirSync(work, { recursive: true });
  await git(work, ["init", "--quiet", "--initial-branch", "main"]);
  write(join(work, ".gitignore"), "/target/\nnode_modules/\n");
  write(join(work, "src", "main.rs"), "fn main() {}\n");
  await git(work, ["add", "-A"]);
  await commit(work);
  const trashDir = join(root, "trash");
  const files = new RestingTaskFiles({
    tasks: () => [{ id: "task-1", work, temp }],
    lastWorked: () => NOW - REST_MS,
    working: () => false,
    cleanCheckout: async () => null,
    trashDir,
    deleteInBackground: (dir) => rmSync(dir, { recursive: true }),
    now: () => NOW,
    holders: async () => ({ status: "checked", holders: [] }),
    ...options,
  });
  return { work, temp, trashDir, files };
}

describe("a resting task's marked caches", () => {
  it("clears what tools mark in the working copy and the temporary folder, and nothing else", async () => {
    const { work, temp, trashDir, files } = await setup({});
    const gone = [
      cache(join(work, "target")),
      cache(join(temp, "swift-build")),
      cache(join(temp, "before", ".build")),
    ];
    write(join(work, "node_modules", ".cache", "transform", "a.js"));
    gone.push(join(work, "node_modules", ".cache"));
    const kept = [
      write(join(work, "node_modules", "left-pad", "index.js")),
      write(join(work, "notes.txt"), "not committed\n"),
      write(join(temp, "results", "run.log")),
      write(join(temp, "build", "app.o")),
    ];
    writeFileSync(join(work, "src", "main.rs"), "fn main() { edited() }\n");

    await files.sweep();

    expect(gone.filter((dir) => existsSync(dir))).toEqual([]);
    expect(kept.filter((file) => !existsSync(file))).toEqual([]);
    expect(readFileSync(join(work, "src", "main.rs"), "utf8")).toContain("edited()");
    expect(readdirSync(trashDir)).toEqual([]);
  });

  it("keeps a marked folder that holds work", async () => {
    const { work, temp, files } = await setup({});
    // Git shows its files: nobody ignored them, so they may be someone's work.
    const shown = cache(join(work, "out"));
    // A committed file sits in the ignored folder, which git status does not show.
    const tracked = cache(join(work, "target"));
    await git(work, ["add", "--force", "target/debug/app.o"]);
    await commit(work);
    // A linked working copy sits in an ignored cache.
    const shared = join(work, "node_modules", ".cache");
    mkdirSync(shared, { recursive: true });
    await git(work, ["worktree", "add", "--quiet", "--detach", join(shared, "before"), "HEAD"]);
    // An installed Python environment, which nothing makes again by itself.
    const environment = cache(join(temp, ".venv"));
    write(join(environment, "pyvenv.cfg"));
    // The name alone, without the standard first line.
    const unsigned = cache(join(temp, "cache"), "a note of my own\n");

    await files.sweep();

    const dirs = [shown, tracked, shared, environment, unsigned];
    expect(dirs.filter((dir) => !existsSync(dir))).toEqual([]);
  });

  it("never follows a link out of the task's folders", async () => {
    const { temp, files } = await setup({});
    const outside = join(dirname(dirname(dirname(temp))), "someone-elses");
    const built = cache(join(outside, "build"));
    symlinkSync(outside, join(temp, "linked"));
    await files.sweep();
    expect(existsSync(join(built, "debug", "app.o"))).toBe(true);
  });
});

describe("when a task's files may be freed", () => {
  const holder = { pid: 7, started: "", name: "node" };
  it.each<[string, Parameters<typeof setup>[0]]>([
    ["worked less than two hours ago", { lastWorked: () => NOW - REST_MS + 1 }],
    ["has no record of when it worked", { lastWorked: () => null }],
    ["is working", { working: () => true }],
    [
      "has a program in its folders",
      { holders: async () => ({ status: "checked", holders: [holder] }) },
    ],
    [
      "cannot be checked for programs",
      { holders: async () => ({ status: "unreadable", why: "lsof exited 1" }) },
    ],
  ])("leaves a task that %s", async (_, options) => {
    const { temp, files } = await setup(options);
    const built = cache(join(temp, "swift-build"));
    await files.sweep();
    expect(existsSync(built)).toBe(true);
  });

  it.each<[string, Partial<RestingTaskFilesOptions>]>([
    // At rest when the pass starts and at its first cache, and no longer at the second.
    ["wakes", { working: nth([false, false, true]) }],
    ["worked again meanwhile", { lastWorked: nth([0, 0, NOW]) }],
  ])("stops at the next cache when the task %s", async (_, options) => {
    const { temp, files } = await setup(options);
    cache(join(temp, "one"));
    cache(join(temp, "two"));
    await files.sweep();
    expect(readdirSync(temp)).toHaveLength(1);
  });

  it("keeps the caches when a program came to the folders while they were being found", async () => {
    const reading = (holders: (typeof holder)[]) =>
      Promise.resolve({ status: "checked" as const, holders });
    const { temp, files } = await setup({ holders: nth([reading([]), reading([holder])]) });
    const built = cache(join(temp, "swift-build"));
    await files.sweep();
    expect(existsSync(built)).toBe(true);
  });

  /** A computer with these tasks, each with a cache in its temporary folder, and which still have theirs. */
  async function several(ids: string[], options: Partial<RestingTaskFilesOptions>) {
    const root = realpathSync(scratchDir("infinitary-resting-several-"));
    const temp = (id: string) => join(root, "crewmates", id, "temp");
    for (const id of ids) cache(join(temp(id), "swift-build"));
    const { files } = await setup({
      tasks: () => ids.map((id) => ({ id, work: null, temp: temp(id) })),
      ...options,
    });
    const left = () => ids.filter((id) => existsSync(join(temp(id), "swift-build")));
    return { files, left };
  }

  it("goes on past the tasks that cannot be freed, in the same pass", async () => {
    const held = Array.from({ length: 12 }, (_, index) => `held-${index}`);
    const { files, left } = await several(["failing", ...held, "free"], {
      holders: async ([dir = ""]) => {
        if (dir.includes("failing")) throw new Error("the list of programs could not be read");
        return { status: "checked", holders: dir.includes("held") ? [holder] : [] };
      },
    });
    await files.sweep();
    expect(left()).toEqual(["failing", ...held]);
  });

  it("reads when a task last worked at its own turn, not when the pass began", async () => {
    let second = NOW - REST_MS;
    const { files, left } = await several(["first", "second"], {
      lastWorked: (id) => (id === "first" ? 0 : second),
      holders: async ([dir = ""]) => {
        // A turn of the second task begins and ends while the pass is at the first.
        if (dir.includes("first")) second = NOW;
        return { status: "checked", holders: [] };
      },
    });
    await files.sweep();
    expect(left()).toEqual(["second"]);
  });

  it("looks again only once the task has worked since", async () => {
    let worked = NOW - REST_MS;
    const { temp, files } = await setup({ lastWorked: () => worked });
    await files.sweep();
    const built = cache(join(temp, "swift-build"));
    await files.sweep();
    expect(existsSync(built)).toBe(true);
    worked -= 1;
    await files.sweep();
    expect(existsSync(built)).toBe(false);
  });
});

describe("which tasks a computer lists for the pass", () => {
  it("lists the home's open tasks with only the copies the app made, and when each last worked", () => {
    const paths = appPathsFor(scratchDir("infinitary-resting-home-"));
    let now = NOW;
    const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => now, strict: true });
    const work = join(paths.worktreesDir, "copy");
    const own = scratchDir("infinitary-resting-own-folder-");
    seedTask(tasks, { id: "copy", title: "copy", status: "idle", worktreeDir: work });
    seedTask(tasks, { id: "in-place", title: "in place", status: "idle", worktreeDir: own });
    seedTask(tasks, { id: "closed", title: "closed", status: "cancelled" });
    const turn = (file: string) =>
      tasks.turns.setSessionFile("copy", join(paths.crewmatesDir, "copy", "sessions", file), {
        file: join(paths.crewmatesDir, "copy", "sessions", file),
        computer: "here",
        device_id: null,
        provider: null,
        model: null,
        account_id: null,
        began: "start",
      });
    turn("one.jsonl");
    now += 5_000;
    turn("two.jsonl");

    expect(homeRestingTasks(tasks, paths)).toEqual([
      { id: "copy", work, temp: join(paths.crewmatesDir, "copy", "temp") },
      { id: "in-place", work: null, temp: join(paths.crewmatesDir, "in-place", "temp") },
    ]);
    expect(homeLastWorked(tasks, "copy")).toBe(NOW + 5_000);
    expect(homeLastWorked(tasks, "in-place")).toBeNull();
  });

  it("knows when a task here for another computer's home last worked", async () => {
    const root = scratchDir("infinitary-resting-placed-");
    const tasks = new PlacedTasks(join(root, "work"), join(root, "worktrees"));
    expect(await tasks.lastWorked("placed-1")).toBeNull();
    tasks.writeState("placed-1", { turn: 1, seq: 0, kept: 0, closed: false });
    utimesSync(join(tasks.folders("placed-1").root, "state.json"), NOW / 1000, NOW / 1000);
    expect(await tasks.lastWorked("placed-1")).toBe(NOW);
  });
});

// Clones and the clean checkout they come from exist on a Mac's APFS only.
describe.runIf(process.platform === "darwin")("a resting task's files on a Mac", () => {
  it("clears the folders Xcode's build system marks and keeps the test results beside them", async () => {
    const { temp, files } = await setup({});
    const results = write(join(temp, "derived", "Logs", "Test", "run.xcresult", "Info.plist"));
    const products = dirname(write(join(temp, "derived", "Build", "Products", "App.o")));
    execFileSync(
      "/usr/bin/xattr",
      ["-w", "com.apple.xcode.CreatedByBuildSystem", "true", products],
      { env: hostEnv() },
    );
    await files.sweep();
    expect([products, results].map((path) => existsSync(path))).toEqual([false, true]);
  });

  it("shares unchanged files with the clean checkout again and leaves edits as they are", async () => {
    const root = realpathSync(scratchDir("infinitary-resting-mac-"));
    const repo = join(root, "project");
    const names = ["model.bin", "voice.bin", "edited.bin"];
    mkdirSync(join(repo, "assets"), { recursive: true });
    await git(repo, ["init", "--quiet", "--initial-branch", "main"]);
    await git(repo, ["config", "user.name", "Test"]);
    await git(repo, ["config", "user.email", "test@example.com"]);
    for (const [index, name] of names.entries())
      writeFileSync(join(repo, "assets", name), Buffer.alloc(256 * KIB, index + 1));
    await git(repo, ["add", "-A"]);
    await git(repo, ["commit", "--quiet", "-m", "first"]);

    const paths = appPathsFor(join(root, "data"));
    const workspace = new WorkspaceService(paths, { pool: false });
    const { cwd: work } = await workspace.createTaskWorktree(
      "resting1",
      repo,
      undefined,
      undefined,
      "inf/resting",
    );
    const temp = join(paths.crewmatesDir, "resting1", "temp");
    mkdirSync(temp, { recursive: true });
    const second = join(temp, "before");
    await git(work, ["worktree", "add", "--quiet", "--detach", second, "HEAD"]);

    const model = join(work, "assets", "model.bin");
    rewrite(model);
    chmodSync(model, 0o755);
    utimesSync(model, 1_700_000_000, 1_700_000_000);
    rewrite(join(work, "assets", "voice.bin"));
    const edited = join(work, "assets", "edited.bin");
    writeFileSync(edited, Buffer.alloc(256 * KIB, 9));
    // Reached only through a link, so it is not the task's.
    const outside = write(join(root, "someone-elses", "model.bin"));
    writeFileSync(outside, readFileSync(model));
    symlinkSync(dirname(outside), join(temp, "linked"));
    const copies = [model, join(work, "assets", "voice.bin")].concat(
      names.map((name) => join(second, "assets", name)),
    );
    const own = () => Promise.all(copies.map((file) => unsharedBytes(file)));
    expect(await own()).toEqual(copies.map(() => 256 * KIB));
    const before = [...copies, edited].map(seen);
    const status = await git(work, ["status", "--porcelain"]);

    const files = new RestingTaskFiles({
      tasks: () => [{ id: "resting1", work, temp }],
      lastWorked: () => 0,
      working: () => false,
      cleanCheckout: (dir) => workspace.cleanCheckout(dir),
      trashDir: paths.worktreeTrashDir,
      deleteInBackground: (dir) => workspace.deleteInBackground(dir),
      now: () => REST_MS,
      holders: async () => ({ status: "checked", holders: [] }),
    });
    await files.sweep();

    expect(await own()).toEqual(copies.map(() => 0));
    expect(await unsharedBytes(outside)).toBe(256 * KIB);
    expect([...copies, edited].map(seen)).toEqual(before);
    expect(await git(work, ["status", "--porcelain"])).toBe(status);
    expect(await git(second, ["status", "--porcelain"])).toBe("");
    expect(readdirSync(join(paths.crewmatesDir, "resting1"))).toEqual(["temp"]);
  });

  it("puts back at the app's next start what could not go back before it quit", async () => {
    const { work, temp, files } = await setup({ working: () => true });
    const bytes = Buffer.alloc(32 * KIB, 1);
    const clean = realpathSync(scratchDir("infinitary-resting-clean-"));
    for (const dir of [clean, work])
      for (const name of ["one", "two"]) {
        mkdirSync(join(dir, name));
        writeFileSync(join(dir, name, `${name}.bin`), bytes);
      }
    // In the order the pass meets them.
    const first = join(work, readdirSync(work).find((name) => ["one", "two"].includes(name)) ?? "");
    const file = join(first, `${basename(first)}.bin`);
    const open = openSync(file, "r+");
    let asked = 0;
    await shareFiles(work, await cleanFiles(clean), {
      scratch: join(dirname(temp), "set-aside"),
      goOn: () => {
        if (++asked === 2) {
          writeSync(open, "written late", 0);
          // Out of the way for a moment, as a folder being replaced is.
          renameSync(first, `${first}.away`);
        }
        return true;
      },
    });
    closeSync(open);
    renameSync(`${first}.away`, first);
    expect(readFileSync(file).equals(bytes)).toBe(true);

    await files.settle();

    expect(readFileSync(file, "utf8").startsWith("written late")).toBe(true);
    expect(readdirSync(first)).toHaveLength(1);
    expect(readdirSync(dirname(temp))).toEqual(["temp"]);
  });
});
