import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { plainProblem } from "@shared/plainProblem";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import * as gitCommands from "./git";
import { WorkspaceService } from "./workspaceService";

/**
 * The rule (outside issue #2624, whose folder kept half of a refused merge
 * and refused every later one): a local merge that is refused leaves the
 * project folder's branch, index and every file, the person's included, as
 * they were, and the same merge goes in once what stopped it is gone. The
 * exception: when something also stops the undo, such as a held git lock, a
 * project filter that fails on the old files too or a git older than 2.38,
 * the refusal says the folder was not put back.
 *
 * A bounded check: every way below for git to stop, before it writes, after
 * some files or after all of them, by each way to merge, with each thing of
 * the person's own standing where the change writes. The expected folder is
 * the one read before the merge, never the code's own reading.
 */

// Integration budget (docs/test-cohorts.md): real git on every case.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
afterEach(() => vi.restoreAllMocks());

const git = gitCommands.git;

function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** Every file, link and folder outside `.git`, with its content and whether it can run. */
function filesIn(root: string, at = ""): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of readdirSync(join(root, at))) {
    const path = at ? `${at}/${name}` : name;
    if (path === ".git") continue;
    const stat = lstatSync(join(root, path));
    if (stat.isDirectory()) Object.assign(found, { [`${path}/`]: "" }, filesIn(root, path));
    else if (stat.isSymbolicLink()) found[path] = `-> ${readlinkSync(join(root, path))}`;
    else
      found[path] = `${stat.mode & 0o100 ? "runs " : ""}${readFileSync(join(root, path), "utf8")}`;
  }
  return found;
}

const folderOf = async (dir: string) => ({
  files: filesIn(dir),
  index: await git(dir, ["ls-files", "--stage"]),
  branch: await git(dir, ["symbolic-ref", "HEAD"]),
  head: await git(dir, ["rev-parse", "HEAD"]),
  status: await git(dir, ["status", "--porcelain"]),
  gitFolder: readdirSync(join(dir, ".git")).filter((name) => /^MERGE_|^infinitary-/.test(name)),
});

/** What of the person's own stands where the change writes; git replaces an ignored file unasked. */
const STANDING = {
  nothing: () => {},
  "an ignored file": (dir: string) => write(dir, "keys.env", "my own key\n"),
  "an ignored file where the change adds a folder": (dir: string) =>
    write(dir, "cache", "my own cache\n"),
  "an ignored folder where the change adds a file": (dir: string) =>
    write(dir, "keys.env/local", "my own key\n"),
};

const smudge = (dir: string, script: string) => git(dir, ["config", "filter.chart.smudge", script]);
/** Fails on the change's version of a file alone, so putting the old one back still works. */
const failsOnChange = `read line; case "$line" in *new*) exit 1;; *) echo "$line";; esac`;

/** Each stops git at one point and answers what lets it go on. */
const STOPS = {
  "another program holding the index": async (dir: string) => {
    write(dir, ".git/index.lock", "");
    return () => rmSync(join(dir, ".git/index.lock"));
  },
  "a project filter that fails partway through the files": async (dir: string) => {
    await smudge(dir, failsOnChange);
    return () => smudge(dir, "cat");
  },
  "another program holding the branch once every file is written": async (dir: string) => {
    write(dir, ".git/refs/heads/main.lock", "");
    return () => rmSync(join(dir, ".git/refs/heads/main.lock"));
  },
};

/** Runs what another program or the person does just before or after git's merge command. */
function aroundMerge({ before = () => {}, after = () => {} }): void {
  vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, options) => {
    if (args[0] !== "merge" || args.length < 3) return git(repo, args, options);
    before();
    return git(repo, args, options).finally(after);
  });
}

/** A project on main and a task's change that adds, edits, removes, relinks and swaps files with folders. */
async function project(mainMoved: boolean, heldLockWaitMs?: number) {
  const dir = scratchDir("infinitary-land-refused-");
  const workspace = new WorkspaceService(
    appPathsFor(scratchDir("infinitary-land-refused-data-")),
    heldLockWaitMs === undefined ? {} : { heldLockWaitMs },
  );
  const commit = async (message: string) => {
    await git(dir, ["add", "--all"]);
    await git(dir, ["commit", "--quiet", "-m", message]);
  };
  await git(dir, ["init", "--quiet", "--initial-branch=main"]);
  for (const [key, value] of [
    ["user.name", "Test"],
    ["user.email", "test@localhost"],
    ["maintenance.auto", "false"],
    ["filter.chart.clean", "cat"],
    ["filter.chart.smudge", "cat"],
    ["filter.chart.required", "true"],
  ] as const)
    await git(dir, ["config", key, value]);
  write(dir, ".gitattributes", "*.chart filter=chart\n");
  write(dir, ".gitignore", "*.env\ncache\nnotes.log\n");
  write(dir, "a edited.md", "old\n");
  write(dir, "gone/only.md", "old\n");
  write(dir, "file-to-folder", "old\n");
  write(dir, "folder-to-file/inside.md", "old\n");
  write(dir, "middle.chart", "old\n");
  write(dir, "run.sh", "old\n");
  symlinkSync("run.sh", join(dir, "link"));
  write(dir, "z edited.md", "old\n");
  await commit("docs: first charts");

  await git(dir, ["checkout", "--quiet", "-b", "task"]);
  write(dir, "a edited.md", "new\n");
  for (const path of ["gone", "file-to-folder", "folder-to-file", "link"])
    rmSync(join(dir, path), { recursive: true });
  write(dir, "file-to-folder/inside.md", "new\n");
  write(dir, "folder-to-file", "new\n");
  write(dir, "added/deep/new.md", "new\n");
  write(dir, "keys.env", "new\n");
  write(dir, "cache/new.md", "new\n");
  write(dir, "middle.chart", "new\n");
  chmodSync(join(dir, "run.sh"), 0o755);
  symlinkSync("a edited.md", join(dir, "link"));
  write(dir, "z edited.md", "new\n");
  await git(dir, ["add", "--all", "--force"]);
  await git(dir, ["commit", "--quiet", "-m", "docs: new charts"]);
  const head = await git(dir, ["rev-parse", "HEAD"]);
  await git(dir, ["checkout", "--quiet", "main"]);
  if (mainMoved) {
    write(dir, "main-moved.md", "moved\n");
    await commit("docs: main moved");
  }
  write(dir, "my draft.md", "half written\n");
  write(dir, "notes.log", "my own log\n");
  const land = () =>
    workspace.landTaskWork({ taskId: "task1234", cwd: dir, branch: "task", repoDir: dir });
  return { dir, head, land };
}

const isIn = (dir: string, head: string) =>
  git(dir, ["merge-base", "--is-ancestor", head, "main"]).then(
    () => true,
    () => false,
  );

describe.each([
  ["a fast-forward", false],
  ["a merge commit", true],
] as const)("%s that is refused", (_way, mainMoved) => {
  const cases = (Object.keys(STOPS) as (keyof typeof STOPS)[]).flatMap((stop) =>
    (Object.keys(STANDING) as (keyof typeof STANDING)[]).map((standing) => ({ stop, standing })),
  );
  it.each(cases)(
    "leaves the folder as it was: $stop, with $standing in the way",
    async ({ stop, standing }) => {
      const { dir, head, land } = await project(mainMoved, 0);
      STANDING[standing](dir);
      const before = await folderOf(dir);
      const letGo = await STOPS[stop](dir);

      await expect(land()).rejects.toThrow();
      expect(await folderOf(dir)).toEqual(before);

      await letGo();
      await land();
      expect(await isIn(dir, head)).toBe(true);
      expect(await git(dir, ["status", "--porcelain"])).toBe('?? "my draft.md"');
    },
  );

  it.each([
    "a project filter that fails partway through the files",
    "another program holding the branch once every file is written",
  ] as const)("keeps an edit the person made while it ran: %s", async (stop) => {
    const { dir, land } = await project(mainMoved, 0);
    const before = await folderOf(dir);
    const letGo = await STOPS[stop](dir);
    aroundMerge({ after: () => write(dir, "a edited.md", "mine\n") });

    await expect(land()).rejects.toThrow();
    await letGo();
    expect(await folderOf(dir)).toEqual({
      ...before,
      files: { ...before.files, "a edited.md": "mine\n" },
      status: 'M "a edited.md"\n?? "my draft.md"',
    });
  });

  it("leaves the folder as it was when the held branch is itself named index", async () => {
    const { dir, land } = await project(mainMoved, 0);
    await git(dir, ["branch", "--move", "main", "team/index"]);
    const before = await folderOf(dir);
    write(dir, ".git/refs/heads/team/index.lock", "");

    await expect(land()).rejects.toThrow("Another program is using git");
    expect(await folderOf(dir)).toEqual(before);
  });

  it("says the folder was not put back when the project's filter fails on the old files too", async () => {
    const { dir, land } = await project(mainMoved, 0);
    await smudge(dir, "exit 1");

    await expect(land()).rejects.toThrow("could not be put back as it was");
  });

  it("refuses a project filter that fails with git's own reason, never a conflict", async () => {
    const { dir, land } = await project(mainMoved, 0);
    await smudge(dir, failsOnChange);

    const refused = await land().then(
      () => "",
      (caught: Error) => caught.message,
    );
    // Git versions name the failure by the filter's name or by its command; either is its own reason.
    expect(refused).toMatch(/: (fatal|error): .*filter .*failed/);
    expect(refused).not.toMatch(/conflict/i);
    expect(plainProblem(refused)).toBe(
      "git could not merge it into your project, which was left as it was - your first mate has git's reason",
    );
  });

  it.each([
    ["holds the index", true],
    ["has let the index go", false],
  ])("keeps the same change another program wrote, which %s", async (_when, holds) => {
    const { dir, land } = await project(mainMoved, 0);
    const before = await folderOf(dir);
    aroundMerge({
      before: () => {
        if (holds) write(dir, ".git/index.lock", "");
        write(dir, "a edited.md", "new\n");
        rmSync(join(dir, "gone"), { recursive: true });
      },
    });

    await expect(land()).rejects.toThrow();
    const { "gone/": _folder, "gone/only.md": _file, ...rest } = before.files;
    expect(filesIn(dir)).toEqual({ ...rest, "a edited.md": "new\n" });
  });
});

it("goes in though its scratch copy cannot be removed", async () => {
  const { dir, head, land } = await project(false);
  STANDING["an ignored file"](dir);
  const kept = () =>
    readdirSync(join(dir, ".git"))
      .filter((name) => name.startsWith("infinitary-merge-"))
      .map((name) => join(dir, ".git", name, "ignored"));
  aroundMerge({
    after: () => {
      for (const path of kept()) chmodSync(path, 0o555);
    },
  });
  // Left read-only by a failure, it would stop the next run's sweep of old scratch folders.
  onTestFinished(() => {
    for (const path of kept()) chmodSync(path, 0o755);
  });
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});

  expect(await land()).toMatchObject({ landed: { sha: head } });
  expect(kept()).toHaveLength(1);
  expect(warned).toHaveBeenCalledOnce();
});

it("says the folder was not put back, never a conflict, on a git that cannot read a merge's tree", async () => {
  const { dir, land } = await project(true);
  await smudge(dir, failsOnChange);
  vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, options) =>
    // An option git does not know exits 129, as `merge-tree --write-tree` does before 2.38.
    git(repo, args[0] === "merge-tree" ? ["merge-tree", "--not-an-option"] : args, options),
  );

  const refused = await land().then(
    () => "",
    (caught: Error) => caught.message,
  );
  expect(refused).toContain("could not be put back as it was");
  expect(refused).toContain("older than 2.38");
  expect(refused).not.toContain("conflict");
});

describe("a git lock another program holds", () => {
  it("is waited out while that program is still writing the folder's files", async () => {
    const { dir, head, land } = await project(false);
    write(dir, ".git/index.lock", "");
    write(dir, "z edited.md", "half writ");
    vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, options) => {
      const said = await git(repo, args, options);
      // The other program ends once the folder check has read its half-written file.
      if (args[0] === "status" && existsSync(join(dir, ".git/index.lock"))) {
        write(dir, "z edited.md", "old\n");
        rmSync(join(dir, ".git/index.lock"));
      }
      return said;
    });

    expect(await land()).toMatchObject({ landed: { sha: head } });
    expect(await git(dir, ["status", "--porcelain"])).toBe('?? "my draft.md"');
  });

  it("leaves the refusal over the person's own edit its words when it stays held", async () => {
    const { dir, land } = await project(false, 0);
    write(dir, ".git/index.lock", "");
    write(dir, "z edited.md", "mine\n");

    await expect(land()).rejects.toThrow(/^The repository has uncommitted changes/);
  });

  it("is waited out by a merge that took longer than the wait to meet it", async () => {
    const waitMs = 500;
    const { dir, head, land } = await project(false, waitMs);
    write(dir, ".git/refs/heads/main.lock", "");
    let slow = true;
    vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, options) => {
      if (args[0] !== "merge" || !slow) return git(repo, args, options);
      slow = false;
      await delay(waitMs * 2);
      return git(repo, args, options).finally(() => rmSync(join(dir, ".git/refs/heads/main.lock")));
    });

    expect(await land()).toMatchObject({ landed: { sha: head } });
  });

  it.each([".git/index.lock", ".git/refs/heads/main.lock"])(
    "is waited out by the one merge: %s",
    async (lock) => {
      const { dir, head, land } = await project(false);
      write(dir, lock, "");
      vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, options) => {
        try {
          return await git(repo, args, options);
        } finally {
          // The other program ends once the merge has met its lock.
          if (args[0] === "merge") rmSync(join(dir, lock), { force: true });
        }
      });

      expect(await land()).toMatchObject({ mode: "fast-forward", landed: { sha: head } });
      expect(await git(dir, ["rev-parse", "main"])).toBe(head);
    },
  );

  it("merges on one press when that program also moved the branch", async () => {
    const { dir, head, land } = await project(false);
    const { tree, from } = {
      tree: await git(dir, ["rev-parse", "main^{tree}"]),
      from: await git(dir, ["rev-parse", "main"]),
    };
    const theirs = await git(dir, ["commit-tree", tree, "-p", from, "-m", "docs: their own"]);
    // Moves the branch once, while git is writing the merge's files.
    await smudge(dir, `git update-ref refs/heads/main ${theirs} ${from} 2>/dev/null; cat`);

    expect(await land()).toMatchObject({ mode: "merge", landed: { from: theirs } });
    expect(await isIn(dir, head)).toBe(true);
    expect(await git(dir, ["status", "--porcelain"])).toBe('?? "my draft.md"');
  });

  it("is named, never called a conflict, when it stays held", async () => {
    const { dir, land } = await project(false, 0);
    write(dir, ".git/index.lock", "");

    const refused = await land().then(
      () => "",
      (caught: Error) => caught.message,
    );
    expect(refused).toContain("Another program is using git");
    expect(refused).toContain("index.lock");
    expect(refused).not.toContain("conflict");
    expect(plainProblem(refused)).toBe("something went wrong - try again");
  });

  it("says so, and where the person's own file is kept, when it stops the folder being put back", async () => {
    const { dir, land } = await project(false);
    STANDING["an ignored file"](dir);
    write(dir, ".git/refs/heads/main.lock", "");
    vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, options) => {
      try {
        return await git(repo, args, options);
      } finally {
        if (args[0] === "merge") write(dir, ".git/index.lock", "");
      }
    });

    const refused = await land().then(
      () => "",
      (caught: Error) => caught.message,
    );
    expect(refused).toContain("could not be put back as it was");
    const kept = /are kept in (.+)\. The merge had failed/.exec(refused)?.[1] ?? "";
    expect(readFileSync(join(kept, "ignored", "keys.env"), "utf8")).toBe("my own key\n");
  });
});
