import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { relinkCopy, serviceCopy, WORK } from "../../../tests/helpers/handedOverCopy";
import { destination, finished, move, oldHome, sh } from "../../../tests/helpers/homeMoveHarness";
import { formats, refsOf, repositoryTrip } from "../../../tests/helpers/repositoryTrip";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { APP_GIT_IDENTITY, git } from "../workspace/git";
import { packWork } from "../workspace/workMove";
import {
  awayCopyRefFor,
  checkedOutRefFor,
  keptRefFor,
  OLDER_KEPT_REF_PREFIX,
  OLDER_SEEDED_REF,
  SEEDED_REF,
  sourceRefFor,
} from "../workspace/workspaceService";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git for both repositories' bundles and clones and SQLite backups crossing
// between two folders: five times the fastest measured run (1.4 s), rounded up
// (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

/**
 * One ref of each name the home keeps outside branches and tags, each naming
 * a commit no branch holds, as a closed task's saved work does.
 */
function keepRefs(repo: string): void {
  const names = [
    keptRefFor("task-1"),
    `${OLDER_KEPT_REF_PREFIX}task-0`,
    checkedOutRefFor("task-1"),
    awayCopyRefFor("task-1", 1_765_600_000_000),
    sourceRefFor("task-2", "task-1", true),
    sourceRefFor("task-2", "task-0", false),
    SEEDED_REF,
    OLDER_SEEDED_REF,
  ];
  for (const name of names) {
    const commit = sh(repo, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", `kept as ${name}`);
    sh(repo, "update-ref", name, commit);
  }
}

// INF-13480: a closed task's saved work lives only on these refs, so a move
// that leaves them behind leaves a task built on that work unable to start
// (docs/devices.md, "What crosses").
describe("the refs the app keeps in a project, after a move", () => {
  it("restores every bundled ref, remote HEAD and the format of a repository with no refs", async () => {
    const old = oldHome();
    const own = join(old.userData, "default-workspace");
    mkdirSync(own, { recursive: true });
    sh(own, "init", "-q", "-b", "main", "--object-format=sha256");
    sh(own, "config", "user.email", "test@example.com");
    sh(own, "config", "user.name", "Test");
    writeFileSync(join(own, "notes.md"), "notes\n");
    sh(own, "add", ".");
    sh(own, "commit", "-q", "-m", "notes");
    const empty = join(old.userData, "empty");
    mkdirSync(empty);
    sh(empty, "init", "-q", "--object-format=sha256");
    const projects = [old.project, own] as const;
    const expected = await Promise.all(
      projects.map(async (repo) => {
        keepRefs(repo);
        if (repo === own) sh(repo, "remote", "add", "origin", "https://example.com/acme/notes.git");
        return repositoryTrip(repo);
      }),
    );
    const to = destination();
    const { outgoing, progress } = move(old, to, {
      projects: () => [
        { id: "empty", path: empty },
        { id: "r1", path: old.project },
        { id: "default-workspace", path: own },
      ],
    });

    await outgoing.start("mini");

    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const arrived = [
      join(to.homeData, "fleet", "website"),
      join(to.homeData, "default-workspace"),
    ] as const;
    for (const i of [0, 1] as const) {
      const repo = arrived[i];
      const trip = expected[i];
      if (!trip) throw new Error("Missing project fixture");
      expect.soft(await refsOf(repo)).toBe(trip.refs);
      expect(sh(repo, "rev-parse", "--show-object-format")).toBe(trip.format);
      expect(sh(repo, "config", "remote.origin.url")).toBe(
        sh(projects[i], "config", "remote.origin.url"),
      );
      // A bundle includes refs, not the history of their previous tips.
      await expect(git(repo, ["cat-file", "-e", trip.dropped])).rejects.toThrow();
    }
    expect(sh(join(to.homeData, "empty"), "rev-parse", "--show-object-format")).toBe("sha256");
  });
});

// The work already there (docs/devices.md): the task keeps its own upstream, push destination and staged bytes.
it.each(formats)(
  "hands a %s copy over without replacing project refs or losing task settings",
  async (format) => {
    const root = realpathSync(scratchDir("infinitary-copy-trip-"));
    const { project, copy } = await serviceCopy(root, 1, format);
    const trip = await repositoryTrip(project);
    const settings = {
      "branch.inf/fix-title.infinitaryTask": "t1",
      "branch.inf/fix-title.remote": "infinitary-inf/fix-title",
      "branch.inf/fix-title.merge": "refs/heads/inf/fix-title",
      "remote.infinitary-inf/fix-title.url": "https://example.com/acme/project.git",
      "remote.infinitary-inf/fix-title.pushurl": "https://example.com/fork/project.git",
    };
    for (const [key, value] of Object.entries(settings)) await git(copy, ["config", key, value]);
    await WORK.stage(copy, "draft");
    writeFileSync(join(copy, "page.html"), "later edit\n");
    expect(await relinkCopy(root)).toBe("linked");
    expect(await git(copy, ["show", ":page.html"])).toBe("draft staged");
    for (const [key, value] of Object.entries(settings))
      expect(await git(project, ["config", key])).toBe(value);
    expect(await refsOf(project)).toBe(
      [`refs/heads/inf/fix-title ${trip.main} `, ...trip.refs.split("\n")].sort().join("\n"),
    );
  },
);

// The shared operation guard must also protect the gap between two picks (docs/devices.md, The work already there).
it("keeps a task on its clone while the next cherry-pick is still pending", async () => {
  const root = realpathSync(scratchDir("infinitary-pending-pick-"));
  const { copy } = await serviceCopy(root, 1);
  await git(copy, ["checkout", "-qb", "edits"]);
  await WORK.commit(copy, "first edit");
  await WORK.commit(copy, "second edit");
  await git(copy, ["checkout", "-q", "inf/fix-title"]);
  await WORK.commit(copy, "task edit");
  await expect(
    git(copy, [...APP_GIT_IDENTITY, "cherry-pick", "edits~1", "edits"]),
  ).rejects.toThrow();
  await WORK.commit(copy, "resolved first edit");
  const admin = await git(copy, ["rev-parse", "--absolute-git-dir"]);
  const todo = join(admin, "sequencer", "todo");
  const pending = readFileSync(todo, "utf8");
  expect(pending).toContain(`pick ${await git(copy, ["rev-parse", "--short", "edits"])} `);
  await expect(packWork(copy, "inf/fix-title", {}, join(root, "task.pack"))).rejects.toThrow(
    "in the middle of a merge, rebase or similar",
  );
  expect((await relinkCopy(root)).split("\n")[0]).toBe("clone");
  expect(await git(copy, ["rev-parse", "--absolute-git-dir"])).toBe(admin);
  expect(readFileSync(todo, "utf8")).toBe(pending);
});
