import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { retireClosedCopy } from "./computers/copyClose";
import { type Core, startCore } from "./index";
import { appPathsFor } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { openDatabase } from "./storage/db";
import { savedWorkPage } from "./storage/savedWork";
import { seedTask } from "./tasks/seedTask";
import { TaskService } from "./tasks/taskService";
import { TIMELINE_CAP } from "./tasks/timelineCompaction";
import { git } from "./workspace/git";
import { seedProject } from "./workspace/seedProject";
import { awayCopyRefFor, keptRefFor, OLDER_KEPT_REF_PREFIX } from "./workspace/workspaceService";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

vi.setConfig({ testTimeout: 120_000 });

let core: Core | undefined;
let userDataDir: string;
let quotaDir: string;

afterEach(async () => {
  vi.unstubAllEnvs();
  await core?.dispose();
  await catalogRefreshesSettled();
  rmSync(userDataDir, { recursive: true, force: true });
  rmSync(quotaDir, { recursive: true, force: true });
  delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
});

const refs = async (repo: string): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await git(repo, ["for-each-ref", "--format=%(refname) %(objectname)"]))
      .split("\n")
      .map((each) => each.split(" ") as [string, string]),
  );

/** A project of the home that moved, with one commit saved on each ref, the last one listed being its newest. */
async function projectWith(dir: string, saves: readonly string[]): Promise<Map<string, string[]>> {
  mkdirSync(dir, { recursive: true });
  await git(dir, ["init", "--quiet", "--initial-branch=main"]);
  await git(dir, ["config", "user.name", "Test"]);
  await git(dir, ["config", "user.email", "test@localhost"]);
  writeFileSync(join(dir, "readme"), "first\n");
  await git(dir, ["add", "readme"]);
  await git(dir, ["commit", "--quiet", "-m", "first"]);
  const commits = new Map<string, string[]>();
  for (const [index, ref] of saves.entries()) {
    const file = await git(dir, ["hash-object", "-w", "--stdin"], { input: `work ${index}\n` });
    const tree = await git(dir, ["mktree"], { input: `100644 blob ${file}\tfile\n` });
    const earlier = commits.get(ref) ?? [];
    const parents = ["HEAD", ...earlier.slice(-1)].flatMap((sha) => ["-p", sha]);
    const sha = await git(dir, ["commit-tree", tree, "-m", `save ${index}`, ...parents]);
    await git(dir, ["update-ref", ref, sha]);
    commits.set(ref, [...earlier, sha]);
  }
  return commits;
}

/** The project as a move of the first mate that carried only branches and tags left it on the new computer. */
async function movedTo(to: string, from: string): Promise<void> {
  const bundle = join(scratchDir("infinitary-saved-work-move-"), "project.bundle");
  await git(from, ["bundle", "create", bundle, "--all"]);
  await git(from, ["clone", "--quiet", bundle, to]);
  await git(to, [
    "fetch",
    "--quiet",
    "--update-head-ok",
    bundle,
    "+refs/heads/*:refs/heads/*",
    "+refs/tags/*:refs/tags/*",
  ]);
  await git(to, ["remote", "remove", "origin"]);
}

// INF-13489, for INF-13480's finding: after a move of the first mate that
// carried only branches and tags, a task could not start from a closed task's
// work, though its commit was there. A launch makes those refs again.
it("makes the saved-work refs a move left behind again at launch, and never moves one that is there", async () => {
  const before = scratchDir("infinitary-saved-work-before-");
  const here = scratchDir("infinitary-saved-work-here-");
  userDataDir = scratchDir("infinitary-saved-work-");
  quotaDir = quotaFixture("infinitary-saved-work-quota-");
  process.env.PI_OFFLINE = "1";
  const older = `${OLDER_KEPT_REF_PREFIX}older`;
  const away = awayCopyRefFor("twice", 7);
  const shopSaves = await projectWith(join(before, "shop"), [
    keptRefFor("twice"),
    older,
    keptRefFor("twice"),
    away,
  ]);
  const aloneSaves = await projectWith(join(before, "own"), [keptRefFor("alone")]);
  const shop = join(here, "shop");
  const own = appPathsFor(userDataDir).defaultWorkspaceDir;
  await movedTo(shop, join(before, "shop"));
  await movedTo(own, join(before, "own"));
  const moved = await refs(shop);
  expect(Object.keys(moved)).toEqual(["refs/heads/main"]);
  const newest = (saves: Map<string, string[]>, ref: string): string => {
    const sha = saves.get(ref)?.at(-1);
    if (!sha) throw new Error(`nothing saved on ${ref}`);
    return sha;
  };

  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db });
  seedProject(db, { id: "shop", name: "shop", path: shop });
  seedProject(db, { id: "gone", name: "gone", path: join(here, "gone") });
  const close = async (id: string, ref: string, shas: readonly string[], repoId?: string) => {
    seedTask(tasks, { id, title: `Work ${id}`, status: "idle", ...(repoId ? { repoId } : {}) });
    for (const sha of shas)
      await retireClosedCopy(tasks, id, async () => ({
        outcome: "removed",
        kept: { ref, sha, dirty: false, unlandedCommits: 1 },
      }));
  };
  await close("twice", keptRefFor("twice"), shopSaves.get(keptRefFor("twice")) ?? [], "shop");
  await close("older", older, shopSaves.get(older) ?? [], "shop");
  await close("folderless", keptRefFor("folderless"), [newest(shopSaves, older)], "gone");
  await close("alone", keptRefFor("alone"), aloneSaves.get(keptRefFor("alone")) ?? []);
  tasks.placement.setAwayCopies("twice", [
    {
      from: "laptop",
      head: moved["refs/heads/main"] ?? "",
      at: 7,
      kept: { at: 8, ref: away, sha: newest(shopSaves, away) },
    },
  ]);
  // The first launch after the update: the read's index is not built yet.
  db.exec("DROP INDEX task_events_saved_work");
  db.close();

  const wanted = {
    ...moved,
    [keptRefFor("twice")]: newest(shopSaves, keptRefFor("twice")),
    [older]: newest(shopSaves, older),
    [away]: newest(shopSaves, away),
  };
  core = await startCore(fakeHost(userDataDir).host);
  await vi.waitFor(async () => expect(await refs(shop)).toEqual(wanted), {
    timeout: 20_000,
    interval: 50,
  });
  await vi.waitFor(
    async () =>
      expect((await refs(own))[keptRefFor("alone")]).toBe(newest(aloneSaves, keptRefFor("alone"))),
    { timeout: 20_000, interval: 50 },
  );
  await core.dispose();

  // Another program moved one ref and another is gone again: the next launch
  // makes the one that is gone and leaves the one that moved.
  const elsewhere = moved["refs/heads/main"] ?? "";
  await git(shop, ["update-ref", keptRefFor("twice"), elsewhere]);
  await git(shop, ["update-ref", "-d", older]);
  core = await startCore(fakeHost(userDataDir).host);
  await vi.waitFor(
    async () => expect(await refs(shop)).toEqual({ ...wanted, [keptRefFor("twice")]: elsewhere }),
    { timeout: 20_000, interval: 50 },
  );
});

// The captain's ask of Dec 25, 2026 (#1784's follow-up): an earlier version
// folded the note naming where a long task's work was saved, so nothing could
// start from it, though its ref was there. A launch puts the note back.
it("finds a lost save again by its ref at launch, and only one its close made", async () => {
  userDataDir = scratchDir("infinitary-lost-save-");
  quotaDir = quotaFixture("infinitary-lost-save-quota-");
  process.env.PI_OFFLINE = "1";
  const shop = join(scratchDir("infinitary-lost-save-shop-"), "shop");
  const saves = await projectWith(shop, ["lost", "earlier", "whole", "later"].map(keptRefFor));
  const db = openDatabase(userDataDir);
  let now = Date.now() - 60_000;
  const tasks = new TaskService({ db, now: () => now });
  seedProject(db, { id: "shop", name: "shop", path: shop });
  const close = (service: TaskService, id: string) => {
    service.close(id, { status: "dropped", reason: "discarded", actor: "captain" });
    service.placement.markWorkspaceRemoved(id);
  };
  // "later" stays open for the first launch.
  for (const id of ["lost", "earlier", "gone", "whole", "later"]) {
    seedTask(tasks, { id, title: `Work ${id}`, status: "idle", repoId: "shop" });
    // Only a folded history can have lost a line.
    if (id !== "whole")
      for (let line = 0; line <= TIMELINE_CAP; line += 1) tasks.noteProgress(id, `Step ${line}.`);
    // "earlier" closed after the commit on its ref was made: not that close's save.
    now = id === "earlier" ? Date.now() + 60_000 : Date.now() - 60_000;
    if (id !== "later") close(tasks, id);
  }
  db.close();

  const named = () => {
    const read = openDatabase(userDataDir);
    try {
      return savedWorkPage(read, 0, 10).saves.map(({ ref, sha }) => [ref, sha]);
    } finally {
      read.close();
    }
  };
  const saveOf = (id: string) => [keptRefFor(id), saves.get(keptRefFor(id))?.[0]];
  expect(named()).toEqual([]);
  const wanted = [saveOf("lost")];
  core = await startCore(fakeHost(userDataDir).host);
  await vi.waitFor(() => expect(named()).toEqual(wanted), { timeout: 20_000, interval: 50 });
  await core.dispose();
  // The next launch finds the one lost since, and names the first no second time.
  const reopened = openDatabase(userDataDir);
  close(new TaskService({ db: reopened, now: () => now }), "later");
  reopened.close();
  core = await startCore(fakeHost(userDataDir).host);
  await vi.waitFor(() => expect(named()).toContainEqual(saveOf("later")), {
    timeout: 20_000,
    interval: 50,
  });
  await core.dispose();
  expect(named()).toEqual([saveOf("lost"), saveOf("later")]);
});

/** The arguments of each git started so far, in order, as git's own trace names them. */
const gitStarts = (trace: string): string[][] =>
  readFileSync(trace, "utf8")
    .split("\n")
    .filter((line) => line.includes('"event":"start"'))
    .map((line) => (JSON.parse(line) as { argv: string[] }).argv);

/**
 * The lock files git holds in `repo` while it cleans up there: its gc's, and
 * its maintenance's around any gc that maintenance starts.
 */
const cleaningUp = async (repo: string): Promise<string[]> =>
  (
    await git(repo, [
      "rev-parse",
      "--path-format=absolute",
      ...["--git-path", "gc.pid", "--git-path", "objects/maintenance.lock"],
    ])
  )
    .split("\n")
    .filter((lock) => existsSync(lock));

// INF-13489: a launch fetches and fast-forwards a project's folder and commits
// files of its own, git cleans up after each, and a cleanup deletes what no ref
// named for two weeks. The launch starts none until the saves are named again.
it("names a moved project's old saves before any cleanup its launch would start", async () => {
  const root = scratchDir("infinitary-saved-work-due-");
  userDataDir = scratchDir("infinitary-saved-work-");
  quotaDir = quotaFixture("infinitary-saved-work-quota-");
  process.env.PI_OFFLINE = "1";
  const before = join(root, "before");
  const shop = join(root, "shop");
  const origin = join(root, "origin");
  const ref = keptRefFor("old");
  const sha = (await projectWith(before, [ref])).get(ref)?.[0] ?? "";
  await movedTo(shop, before);
  await git(root, ["clone", "--quiet", shop, origin]);
  for (const [name, value] of [
    ["remote.origin.url", origin],
    ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"],
    ["fetch.unpackLimit", "1"],
    ["gc.autoPackLimit", "1"],
    // Git 2.54's default one drops old history on a schedule of its own.
    ["maintenance.strategy", "gc"],
    // Git's own cleanup after a command the app runs here, such as the
    // launch's fast-forward, stays inside that command: one that detaches
    // drops its maintenance lock (git 2.53) before its gc takes `gc.pid`, so
    // for a moment no lock says a gc is about to start (INF-14733).
    ["gc.autoDetach", "false"],
  ] as const)
    await git(shop, ["config", name, value]);
  await git(shop, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  const packs = join(shop, ".git", "objects", "pack");
  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  for (const name of readdirSync(packs)) utimesSync(join(packs, name), monthAgo, monthAgo);
  /** Another person's commit, which the next fetch brings in a pack of its own. */
  const pushed = async (message: string): Promise<string> => {
    await git(origin, [
      ...["-c", "user.name=Test", "-c", "user.email=test@localhost"],
      ...["commit", "--quiet", "--allow-empty", "-m", message],
    ]);
    return git(origin, ["rev-parse", "HEAD"]);
  };
  const atLaunch = await pushed("second");

  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db });
  seedProject(db, { id: "shop", name: "shop", path: shop, origin });
  seedTask(tasks, { id: "old", title: "Work old", status: "idle", repoId: "shop" });
  await retireClosedCopy(tasks, "old", async () => ({
    outcome: "removed",
    kept: { ref, sha, dirty: false, unlandedCommits: 1 },
  }));
  db.exec("DROP INDEX task_events_saved_work");
  db.close();

  const trace = join(root, "trace.json");
  vi.stubEnv("GIT_TRACE2_EVENT", trace);
  core = await startCore(fakeHost(userDataDir).host);
  await vi.waitFor(
    async () => expect(await refs(shop)).toMatchObject({ [ref]: sha, "refs/heads/main": atLaunch }),
    { timeout: 20_000, interval: 50 },
  );
  const starts = gitStarts(trace);
  const naming = starts.findIndex((argv) => argv.includes("update-ref") && argv.includes(shop));
  expect(naming).toBeGreaterThan(0);
  expect(starts.slice(0, naming).filter((argv) => argv.includes("maintenance"))).toEqual([]);

  // A later fetch's cleanup is held no more, and keeps the save it finds named.
  await pushed("third");
  await vi.waitFor(
    async () => {
      // One asked for while the launch's own still runs is let go, so each look fetches.
      await git(shop, ["fetch", "--quiet", "origin"]);
      expect(readdirSync(packs).filter((name) => name.endsWith(".pack"))).toHaveLength(1);
    },
    { timeout: 20_000, interval: 250 },
  );
  // One pack is the cleanup's repack done, not the cleanup: it keeps its lock
  // through the prune after, and the test's own gc refuses to start beside it
  // (INF-14733). Nothing from here adds a pack, so a cleanup that starts later
  // finds nothing to do and takes no lock the gc needs.
  await vi.waitFor(async () => expect(await cleaningUp(shop)).toEqual([]), {
    timeout: 20_000,
    interval: 50,
  });
  expect(await git(shop, ["log", "-1", "--format=%s", ref])).toBe("save 0");
  await git(shop, ["gc", "--quiet"]);
});
