import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FmEvent } from "@shared/events";
import { feedLineFrom } from "@shared/feed";
import * as m from "@shared/i18n/messages.generated";
import { englishOf, said } from "@shared/i18n/said";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../../tests/helpers/bootedCore";
import { REPOSITORY_GONE } from "../../../tests/helpers/repositoryGone";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type Core, startCore } from "../index";
import { catalogRefreshesSettled } from "../pi/modelRuntime";
import { seedTask, type TaskSeed } from "../tasks/seedTask";
import { git } from "../workspace/git";
import { saveFollowingFolder } from "./projectFolder";

/**
 * Intent (#1808): changing a project's folder in Settings was refused until
 * every task was finished or dropped, so a project whose folder moved could
 * not follow it. The approved plan: open tasks come along, the ones with no
 * working copy on this computer never stand in the way, a started one whose
 * work is not in the new folder is refused by name with nothing changed, and
 * the missing folder's own repair closes itself.
 *
 * Through the booted core's own `inf:repos:configure`, over its real record
 * and real git. What the links between a copy and the folder do in every
 * case is `workspace/folderFollow.bounded.test.ts`'s.
 */

// Integration budget (docs/test-cohorts.md): a core boot, then real git for about ten small projects.
vi.setConfig({ testTimeout: 60_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("a project whose folder moved, told where it is", () => {
  let userDataDir: string;
  let core: Core;
  const events: FmEvent[] = [];

  beforeAll(async () => {
    userDataDir = scratchDir("infinitary-project-folder-");
    process.env.PI_OFFLINE = "1";
    quotaFixture("infinitary-project-folder-quota-");
    core = await startCore(fakeHost(userDataDir).host);
    core.events.subscribe((channel, event) => {
      if (channel === "inf:event") events.push(event as FmEvent);
    });
  }, 60_000);

  afterAll(async () => {
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
  });

  /** What Activity draws of the events since they were last cleared. */
  const linesSaid = () => events.map((event) => feedLineFrom(event)).filter((line) => !!line);

  async function project(name: string) {
    const holder = scratchDir(`infinitary-moving-${name}-`);
    mkdirSync(join(holder, name));
    writeFileSync(join(holder, name, "reading.txt"), "one\n");
    await git(join(holder, name), ["init", "-q", "-b", "main"]);
    await git(join(holder, name), ["add", "."]);
    await git(join(holder, name), [
      ...["-c", "user.name=T", "-c", "user.email=t@l"],
      ...["commit", "-q", "-m", "docs: start"],
    ]);
    const { repo } = await core.dispatch("inf:repos:setup", [
      { kind: "adopt", path: join(holder, name) },
    ]);
    const add = (id: string, seed: Partial<TaskSeed>) =>
      seedTask(core.services.tasks, {
        id,
        title: `Task ${id}`,
        status: "queued",
        repoId: repo.id,
        ...seed,
      });
    /** A task in a working copy of its own, with an edit it has not committed. */
    const start = async (id: string, seed: Partial<TaskSeed> = {}) => {
      const copy = await core.services.workspace.createTaskWorktree(id, repo.path);
      writeFileSync(join(copy.cwd, "reading.txt"), "two\n");
      add(id, {
        status: "idle",
        repoDir: repo.path,
        worktreeDir: copy.cwd,
        branch: copy.branch,
        ...seed,
      });
      return copy;
    };
    const move = () => {
      const moved = join(holder, "moved", name);
      mkdirSync(join(holder, "moved"));
      renameSync(repo.path, moved);
      return moved;
    };
    const follow = (path: string) => core.dispatch("inf:repos:configure", [repo.id, { path }]);
    const rows = () =>
      core.services.tasks
        .list()
        .filter((row) => row.repoId === repo.id)
        .map((row) => core.services.tasks.get(row.id));
    const saved = () => ({ project: core.services.repos.get(repo.id), rows: rows() });
    return { repo, holder, add, start, move, follow, saved };
  }

  const folderOf = (id: string) => core.services.tasks.get(id)?.repoDir;

  it("keeps a new name saved in the same press on a line of its own", async () => {
    const p = await project("eta");
    p.add("eta00001", {});
    const moved = p.move();
    events.length = 0;
    await core.dispatch("inf:repos:configure", [p.repo.id, { path: moved, name: "theta" }]);
    const line = said("projectsFolderFollowed", { project: "theta", count: 1 });
    expect(linesSaid().map((each) => each.text)).toEqual([
      englishOf(line),
      "Changed theta: name to theta.",
    ]);
  });

  it("names the new folder on the project and every task of it, open and closed, and says it once", async () => {
    const p = await project("alpha");
    const copy = await p.start("alpha001");
    p.add("alpha002", {});
    p.add("alpha003", { status: "completed", repoDir: p.repo.path });
    p.add("alpha004", { status: "cancelled", repoDir: p.repo.path });
    const moved = p.move();
    events.length = 0;

    const now = await p.follow(moved);

    const at = core.services.repos.get(p.repo.id)?.path;
    expect(now.path).toBe(at);
    expect(await git(at as string, ["rev-parse", "--show-toplevel"])).toBe(at);
    expect(["alpha001", "alpha003", "alpha004"].map(folderOf)).toEqual([at, at, at]);
    expect(core.services.tasks.get("alpha001")?.worktreeDir).toBe(copy.cwd);
    expect(await git(copy.cwd, ["status", "--porcelain"])).toBe("M reading.txt");
    // Three are open: the started one, the one that waits and the one at rest.
    const line = said("projectsFolderFollowed", { project: "alpha", count: 3 });
    expect(linesSaid()).toEqual([{ kind: "info", text: englishOf(line), said: line }]);
  });

  it("asks for the folder to be moved first, before anything about its tasks", async () => {
    const p = await project("beta");
    await p.start("beta0001");
    const before = p.saved();
    await expect(p.follow(p.holder)).rejects.toThrow(m.projectsFolderMoveFirst());
    expect(p.saved()).toEqual(before);
  });

  it("is not held by a task that has no working copy here: one that waits, one whose copy is gone and one on another computer", async () => {
    const p = await project("gamma");
    p.add("gamma001", {});
    const gone = await p.start("gamma002");
    rmSync(gone.cwd, { recursive: true });
    // The other computer keeps its copy at a path that also names something on this one.
    const elsewhere = scratchDir("infinitary-moving-elsewhere-");
    p.add("gamma003", {
      status: "idle",
      repoDir: p.repo.path,
      worktreeDir: elsewhere,
      branch: "inf/gamma003",
      deviceId: "device-elsewhere",
    });
    const at = (await p.follow(p.move())).path;
    expect(["gamma002", "gamma003"].map(folderOf)).toEqual([at, at]);
  });

  it("names the task whose work the folder does not hold, and changes no row", async () => {
    const p = await project("delta");
    const copy = await p.start("delta001", { title: "Read the meter" });
    p.add("delta002", {});
    await git(p.holder, ["clone", "-q", p.repo.path, "clone"]);
    p.move();
    const before = p.saved();
    events.length = 0;
    const key = core.services.tasks.get("delta001")?.key;
    const refusal = m.projectsFolderLacksWork({ tasks: `${key} "Read the meter"` });
    await expect(p.follow(join(p.holder, "clone"))).rejects.toThrow(refusal);
    expect(p.saved()).toEqual(before);
    // Activity says the refusal, as it does for any settings change, and no task moved.
    expect(linesSaid().map((line) => line.text)).toEqual([expect.stringContaining(refusal)]);
    await expect(git(copy.cwd, ["status"])).rejects.toThrow(REPOSITORY_GONE);
  });

  it("puts the copies' links and every row back when the project's own row cannot be saved", async () => {
    const p = await project("epsilon");
    const copy = await p.start("epsilon1");
    const moved = p.move();
    const before = p.saved();
    const db = new Database(join(userDataDir, "firstmate.db"));
    try {
      db.exec(
        "CREATE TRIGGER disk_full BEFORE UPDATE ON repos BEGIN SELECT RAISE(ABORT, 'disk full'); END",
      );
      await expect(p.follow(moved)).rejects.toThrow(/disk full/);
      expect(p.saved()).toEqual(before);
      await expect(git(copy.cwd, ["status"])).rejects.toThrow(REPOSITORY_GONE);
    } finally {
      db.exec("DROP TRIGGER disk_full");
      db.close();
    }
    // The same press once the disk has room does it whole.
    const at = (await p.follow(moved)).path;
    expect(folderOf("epsilon1")).toBe(at);
    expect(await git(copy.cwd, ["status", "--porcelain"])).toBe("M reading.txt");
  });

  it("is not held by the repair for its missing folder, which closes itself", async () => {
    const p = await project("zeta");
    const moved = p.move();
    const work = core.services.supervisor.inPlaceWork;
    work.folderMissing(p.repo.id, "start");
    const repair = core.services.tasks.listLive().find((row) => row.repoId === p.repo.id);
    if (!repair) throw new Error("the missing folder filed no repair");
    await p.follow(moved);
    await vi.waitFor(
      async () => {
        await work.closeCurrentFolders();
        expect(core.services.tasks.get(repair.id)?.status).toBe("done");
      },
      { timeout: 20_000, interval: 100 },
    );
  });

  // The approved plan: "Closed tasks' records follow too, so a working copy kept at close can still be saved."
  it("lets the copy a closed task still keeps be saved, with only a task that waits open", async () => {
    const p = await project("iota");
    const copy = await p.start("iota0001");
    p.add("iota0002", {});
    const moved = p.move();
    const { closing } = core.services.supervisor.settling;
    await closing.closeTask("iota0001", {
      status: "dropped",
      reason: "discarded",
      actor: "captain",
    });
    // Nothing could be saved while the folder was gone, so the close kept the copy.
    expect(await closing.retireWorkspace("iota0001", { noteKept: false })).toBe("kept");
    expect(readFileSync(join(copy.cwd, "reading.txt"), "utf8")).toBe("two\n");

    await p.follow(moved);

    expect(await closing.retireWorkspace("iota0001", { noteKept: false })).toBe("removed");
    const saved = (await git(moved, ["for-each-ref", "--format=%(refname)"]))
      .split("\n")
      .filter((ref) => ref.startsWith("refs/infinitary") && ref.includes("iota0001"));
    expect(saved).toHaveLength(1);
    expect(await git(moved, ["show", `${saved[0]}:reading.txt`])).toBe("two");
  });

  it("lets a start that was cut short before its record named its copy go on in it", async () => {
    const p = await project("kappa");
    p.add("kappa001", {});
    const copy = await core.services.workspace.createTaskWorktree("kappa001", p.repo.path);
    writeFileSync(join(copy.cwd, "reading.txt"), "two\n");
    const at = (await p.follow(p.move())).path;
    const again = await core.services.workspace.createTaskWorktree("kappa001", at);
    expect(again.cwd).toBe(copy.cwd);
    expect(readFileSync(join(copy.cwd, "reading.txt"), "utf8")).toBe("two\n");
  });

  // The registry and Node's other reading of a real path can spell one folder two ways, as in another
  // letter case. The check of a project's details refuses that spelling on a Mac before this is reached,
  // so the save is asked directly. A disk that tells case apart has one spelling, and nothing to check.
  it.runIf(existsSync(join(process.cwd(), "PACKAGE.JSON")))(
    "gives the tasks the project's own spelling of the folder, so the next move finds them",
    async () => {
      const p = await project("lambda");
      await p.start("lambda01");
      p.add("lambda02", { status: "cancelled", repoDir: p.repo.path });
      p.move();
      const path = join(p.holder, "MOVED", "lambda");
      await saveFollowingFolder(core.services, p.repo.id, { path }, () =>
        core.services.repos.configure(p.repo.id, { path }),
      );
      const first = core.services.repos.get(p.repo.id)?.path as string;
      expect(["lambda01", "lambda02"].map(folderOf)).toEqual([first, first]);
      const next = join(p.holder, "lambda");
      renameSync(first, next);
      const second = (await p.follow(next)).path;
      expect(["lambda01", "lambda02"].map(folderOf)).toEqual([second, second]);
    },
  );
});
