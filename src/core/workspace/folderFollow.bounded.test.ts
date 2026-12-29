import {
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { REPOSITORY_GONE } from "../../../tests/helpers/repositoryGone";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { followFolder } from "./folderFollow";
import { git } from "./git";
import { WorkspaceService } from "./workspaceService";

/**
 * The rules (#1808, the approved plan's answer "They come along too, with
 * their unsaved edits"): when a project's folder moved and its working copies
 * follow it, each copy's commit, branch, index and files read as they did
 * before the move; and when one named copy's work is not in the new folder,
 * that copy is named and nothing on disk changes. And until it follows, no
 * start of its task clears a copy whose repository cannot be found.
 *
 * A bounded check: every combination listed below, over real git and real
 * folders. What a copy should read is taken from git and the disk before the
 * folder moves, and what a refusal should leave is every byte under the
 * project's holder, so neither comes from the code under test. The same file
 * runs on Windows (.github/windows-tests/folder-follow.yml), where a path has
 * a drive, back slashes and two spellings.
 */

// Integration budget (docs/test-cohorts.md): each project takes about a
// hundred gits, and a Windows git starts several times slower than a Mac's.
vi.setConfig({ testTimeout: 120_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const LINKS = ["absolute", "relative"] as const;
const MOVES = ["renamed", "copied and the old one deleted"] as const;
const HEADS = ["on its branch", "detached", "in a rebase", "in a merge"] as const;
const EDITS = ["none", "staged, unstaged, new and ignored"] as const;

type Links = (typeof LINKS)[number];

const as = ["-c", "user.name=Crew", "-c", "user.email=crew@localhost"];

async function commit(dir: string, file: string, text: string): Promise<void> {
  writeFileSync(join(dir, file), text);
  await git(dir, ["add", file]);
  await git(dir, [...as, "commit", "-q", "-m", `feat: ${text.trim()}`]);
}

/** A project in `<holder>/code/meter`, beside the folder the app keeps working copies in. */
async function project(links: Links) {
  const holder = scratchDir("infinitary-folder-follow-");
  const folder = join(holder, "code", "meter");
  const copies = join(holder, "worktrees");
  mkdirSync(folder, { recursive: true });
  mkdirSync(copies);
  await git(folder, ["init", "-q", "-b", "main"]);
  // Bytes are compared, so no system's own line endings rewrite them.
  await git(folder, ["config", "core.autocrlf", "false"]);
  if (links === "relative") await git(folder, ["config", "worktree.useRelativePaths", "true"]);
  writeFileSync(join(folder, ".gitignore"), "build/\n");
  await git(folder, ["add", "."]);
  await commit(folder, "meter.txt", "one\n");
  return { holder, folder, copies };
}

async function copyOf(folder: string, copies: string, name: string) {
  const cwd = join(copies, name);
  const branch = `inf/${name}`;
  await git(folder, ["worktree", "add", "-q", "-b", branch, cwd]);
  await commit(cwd, "meter.txt", `${name}\n`);
  return { cwd, branch };
}

/** Leaves a copy on `head` with `edit` in it; main moves on first where a rebase or merge needs a conflict. */
async function leave(
  folder: string,
  cwd: string,
  head: (typeof HEADS)[number],
  edit: (typeof EDITS)[number],
): Promise<void> {
  if (head === "detached") await git(cwd, ["checkout", "-q", "--detach"]);
  if (head === "in a rebase" || head === "in a merge") {
    await commit(folder, "meter.txt", `main past ${basename(cwd)}\n`);
    await git(cwd, [...as, head === "in a rebase" ? "rebase" : "merge", "main"]).catch(() => {});
    expect(await git(cwd, ["ls-files", "--unmerged"]), head).toContain("meter.txt");
  }
  if (edit === "none") return;
  writeFileSync(join(cwd, "staged.txt"), "staged\n");
  await git(cwd, ["add", "staged.txt"]);
  writeFileSync(join(cwd, "staged.txt"), "staged, then edited\n");
  writeFileSync(join(cwd, "new.txt"), "new\n");
  mkdirSync(join(cwd, "build"));
  writeFileSync(join(cwd, "build", "out.txt"), "ignored\n");
}

/** Moves the project's folder to a place with a space and an accent in its name. */
function move(holder: string, folder: string, how: (typeof MOVES)[number]): string {
  const moved = join(holder, "Büro 2027", "meter");
  mkdirSync(join(holder, "Büro 2027"));
  if (how === "renamed") renameSync(folder, moved);
  else {
    cpSync(folder, moved, { recursive: true });
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
  return moved;
}

/** Every file under `dir` by its path, with its bytes. */
function bytesUnder(dir: string, at = dir): Record<string, string> {
  return Object.fromEntries(
    readdirSync(at)
      .sort()
      .flatMap((name) => {
        const path = join(at, name);
        return lstatSync(path).isDirectory()
          ? Object.entries(bytesUnder(dir, path))
          : [[relative(dir, path), readFileSync(path).toString("base64")]];
      }),
  );
}

/** What git and the disk say of a copy, its own link file aside. */
async function reading(cwd: string) {
  const read = (...args: string[]) => git(cwd, ["--no-optional-locks", ...args]);
  const { ".git": _link, ...files } = bytesUnder(cwd);
  const gitDir = await read("rev-parse", "--absolute-git-dir");
  return {
    commit: await read("rev-parse", "HEAD"),
    branch: await read("rev-parse", "--symbolic-full-name", "HEAD"),
    index: readFileSync(join(gitDir, "index")).toString("base64"),
    // Its long form also says which operation waits to be finished.
    status: await read("-c", "advice.statusHints=false", "status", "--ignored"),
    files,
  };
}

describe("a moved folder's working copies follow it", () => {
  for (const links of LINKS)
    for (const how of MOVES)
      it(`keeps every copy as it was: ${links} links, folder ${how}, every head and edit`, async () => {
        const { holder, folder, copies } = await project(links);
        const made: { cwd: string; branch: string; what: string }[] = [];
        for (const head of HEADS)
          for (const edit of EDITS) {
            const copy = await copyOf(folder, copies, `t${made.length}`);
            await leave(folder, copy.cwd, head, edit);
            made.push({ ...copy, what: `${head}, edits ${edit}` });
          }
        const before = [];
        for (const { cwd } of made) before.push(await reading(cwd));

        const moved = move(holder, folder, how);
        for (const { cwd, what } of made)
          await expect(git(cwd, ["status"]), what).rejects.toThrow(REPOSITORY_GONE);
        const follow = await followFolder(moved, made);
        expect(follow.missing).toBeUndefined();

        for (const [at, { cwd, what }] of made.entries())
          expect(await reading(cwd), what).toEqual(before[at]);
        // The two are one repository again: work done in a copy is on its branch in the folder.
        const first = made[0] as (typeof made)[number];
        await commit(first.cwd, "later.txt", "after the move\n");
        expect(await git(moved, ["log", "-1", "--format=%s", first.branch])).toBe(
          "feat: after the move",
        );
      });

  const LACKS = [
    "a fresh clone",
    "no entry for the copy",
    "no branch of the copy",
    "no branch of a detached copy",
    "a copy that is another repository's now",
    "an entry that belongs to a copy somewhere else",
    "a commit that is not there",
  ] as const;
  for (const links of LINKS)
    for (const lacks of LACKS)
      it(`refuses, naming the copy, and changes no byte: ${links} links, ${lacks}, whichever copy it is`, async () => {
        for (const at of [0, 1]) {
          const { holder, folder, copies } = await project(links);
          const made = [
            await copyOf(folder, copies, "first"),
            await copyOf(folder, copies, "second"),
          ];
          const lost = made[at] as (typeof made)[number];
          const name = at === 0 ? "first" : "second";
          writeFileSync(join(lost.cwd, "new.txt"), "only here\n");
          if (lacks === "no branch of a detached copy")
            await git(lost.cwd, ["checkout", "-q", "--detach"]);
          if (lacks === "a fresh clone") await git(holder, ["clone", "-q", folder, "clone"]);
          const moved = move(holder, folder, "renamed");
          const own = join(moved, ".git");
          if (lacks === "no entry for the copy")
            rmSync(join(own, "worktrees", name), { recursive: true });
          if (lacks.startsWith("no branch"))
            await git(moved, ["update-ref", "-d", `refs/heads/${lost.branch}`]);
          if (lacks === "a commit that is not there")
            writeFileSync(join(own, "worktrees", name, "HEAD"), `${"1".repeat(40)}\n`);
          if (lacks === "a copy that is another repository's now") {
            const other = join(holder, "other");
            mkdirSync(other);
            await git(other, ["init", "-q", "-b", "main"]);
            await commit(other, "a.txt", "other\n");
            rmSync(lost.cwd, { recursive: true });
            await git(other, ["worktree", "add", "-q", "-b", lost.branch, lost.cwd]);
          }
          if (lacks === "an entry that belongs to a copy somewhere else") {
            cpSync(lost.cwd, join(holder, "elsewhere"), { recursive: true });
            writeFileSync(
              join(own, "worktrees", name, "gitdir"),
              `${join(holder, "elsewhere", ".git").replaceAll("\\", "/")}\n`,
            );
          }
          const before = bytesUnder(holder);
          const to = lacks === "a fresh clone" ? join(holder, "clone") : moved;
          expect(await followFolder(to, made), name).toEqual({
            missing: lacks === "a fresh clone" ? made.map((copy) => copy.cwd) : [lost.cwd],
          });
          expect(bytesUnder(holder), name).toEqual(before);
        }
      });

  it("brings along a copy no open task needs, and is never held by one the folder does not hold", async () => {
    for (const links of LINKS) {
      const { holder, folder, copies } = await project(links);
      const kept = await copyOf(folder, copies, "kept");
      const lost = await copyOf(folder, copies, "lost");
      for (const { cwd } of [kept, lost]) writeFileSync(join(cwd, "new.txt"), "only here\n");
      const before = await reading(kept.cwd);
      const moved = move(holder, folder, "renamed");
      rmSync(join(moved, ".git", "worktrees", "lost"), { recursive: true });
      const untouched = bytesUnder(lost.cwd);
      const follow = await followFolder(moved, [], [kept.cwd, lost.cwd]);
      expect(follow.missing, links).toBeUndefined();
      expect(await reading(kept.cwd), links).toEqual(before);
      expect(bytesUnder(lost.cwd), links).toEqual(untouched);
    }
  });

  it("puts every link back as it was when the follow is taken back", async () => {
    for (const links of LINKS) {
      const { holder, folder, copies } = await project(links);
      const made = [await copyOf(folder, copies, "first"), await copyOf(folder, copies, "second")];
      const moved = move(holder, folder, "renamed");
      const before = bytesUnder(holder);
      const follow = await followFolder(moved, made);
      if (follow.missing) throw new Error(`refused: ${follow.missing}`);
      expect(bytesUnder(holder), links).not.toEqual(before);
      await follow.undo();
      expect(bytesUnder(holder), links).toEqual(before);
    }
  });

  it("leaves a copy that became another project's with that project", async () => {
    const { holder, folder, copies } = await project("absolute");
    const kept = await copyOf(folder, copies, "kept");
    const left = await copyOf(folder, copies, "left");
    const other = join(holder, "other");
    mkdirSync(other);
    await git(other, ["init", "-q", "-b", "main"]);
    await commit(other, "a.txt", "other\n");
    // The folder's git still lists the copy when a new one takes its place.
    rmSync(left.cwd, { recursive: true });
    await git(other, ["worktree", "add", "-q", "-b", "theirs", left.cwd]);
    const theirs = await reading(left.cwd);
    const moved = move(holder, folder, "renamed");
    expect((await followFolder(moved, [kept])).missing).toBeUndefined();
    expect(await reading(left.cwd)).toEqual(theirs);
    expect(await git(other, ["log", "-1", "--format=%s", "theirs"])).toBe("feat: other");
  });

  it("takes a copy's submodules along, one named with a slash and one inside another included", async () => {
    for (const links of LINKS) {
      const { holder, folder, copies } = await project(links);
      const allow = ["-c", "protocol.file.allow=always", ...as];
      const part = async (name: string) => {
        const at = join(holder, name);
        mkdirSync(at);
        await git(at, ["init", "-q", "-b", "main"]);
        await git(at, ["config", "core.autocrlf", "false"]);
        await commit(at, "part.txt", `${name}\n`);
        return at;
      };
      const inner = await part("inner");
      const outer = await part("outer");
      await git(outer, [...allow, "submodule", "add", "-q", inner, "inner"]);
      await git(outer, [...as, "commit", "-q", "-m", "feat: hold the inner part"]);
      await git(folder, [...allow, "submodule", "add", "-q", outer, "libs/outer"]);
      await git(folder, [...as, "commit", "-q", "-m", "feat: hold the outer part"]);
      const copy = await copyOf(folder, copies, "first");
      await git(copy.cwd, [...allow, "submodule", "update", "-q", "--init", "--recursive"]);
      const nested = join(copy.cwd, "libs", "outer", "inner");
      writeFileSync(join(nested, "part.txt"), "edited\n");
      const read = async () => [
        await git(copy.cwd, ["--no-optional-locks", "status", "--porcelain"]),
        await git(nested, ["--no-optional-locks", "status", "--porcelain"]),
        await git(nested, ["rev-parse", "HEAD"]),
        await git(nested, ["rev-parse", "--show-toplevel"]),
      ];
      const before = await read();
      const moved = move(holder, folder, "renamed");
      expect((await followFolder(moved, [copy])).missing, links).toBeUndefined();
      expect(await read(), links).toEqual(before);
    }
  });
});

describe("a start finds a copy whose repository is gone", () => {
  for (const links of LINKS)
    it(`leaves every byte of it and says where the folder was: ${links} links, every head, with and without edits`, async () => {
      const { holder, folder } = await project(links);
      const paths = appPathsFor(join(holder, "app"));
      const workspace = new WorkspaceService(paths, { pool: false });
      const made: { task: string; what: string; branch: string }[] = [];
      for (const head of HEADS)
        for (const edit of EDITS) {
          const task = `task${made.length}`;
          // Started as the app starts one, which marks the branch as the task's.
          const { cwd, branch } = await workspace.createTaskWorktree(task, folder);
          await commit(cwd, "meter.txt", `${task}\n`);
          await leave(folder, cwd, head, edit);
          made.push({ task, branch, what: `${head}, edits ${edit}` });
        }
      const moved = move(holder, folder, "renamed");
      const before = bytesUnder(paths.worktreesDir);
      for (const { task, branch, what } of made)
        for (const named of [undefined, branch])
          await expect(
            workspace.createTaskWorktree(task, moved, undefined, undefined, named),
            what,
          ).rejects.toThrow(/belongs to a project folder that is no longer at/);
      expect(bytesUnder(paths.worktreesDir)).toEqual(before);
    });
});
