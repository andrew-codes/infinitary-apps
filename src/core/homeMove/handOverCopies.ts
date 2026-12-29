import { copyFileSync, cpSync, existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { kindAt, walk } from "../files/noFollow";
import { git } from "../workspace/git";
import { gitPath } from "../workspace/linkFiles";
import { localFetch } from "../workspace/localFetch";
import { OPERATION_UNDER_WAY } from "../workspace/operationUnderWay";
import { withScratchIndex } from "../workspace/scratchIndex";
import { packWork, unpackWork } from "../workspace/workMove";
import { worktreeAdmin } from "../workspace/worktreeLink";
import type { HandOverJournal } from "./handOverJournal";
import { carryNamed } from "./handOverObjects";

/**
 * A task's working copy on a computer's work service, handed to the first
 * mate arriving on the same computer (docs/devices.md, "The work already
 * there"). The copy stays where it is, at the path its conversation ran in;
 * only whose repository it belongs to changes: from the service's clone in
 * `work/repos/` to the project's folder at the same path the first mate's
 * other tasks use. What it holds is checked to read the same before and
 * after: its commit, the index's tree and the whole working tree's.
 */

/** How a copy was handed over: re-linked in place, packed and unpacked anew, or left on the service's clone. */
export type CopyHandOver = "linked" | "unpacked" | "clone";

type Reading = { head: string; branch: string; indexTree: string; workTree: string };

/**
 * Reads the copy without writing to it: `git write-tree` keeps what it
 * worked out in the index it reads, so it reads a copy of the index, and
 * the copy's own index stays byte for byte as it was, for an undo to find.
 */
async function readCopy(copy: string): Promise<Reading> {
  const head = await git(copy, ["rev-parse", "HEAD"]);
  const branch = await git(copy, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "");
  const gitDir = await git(copy, ["rev-parse", "--absolute-git-dir"]);
  const index = join(gitDir, "index");
  return withScratchIndex(copy, async (scratch) => {
    if (existsSync(index)) copyFileSync(index, scratch);
    const env = { GIT_INDEX_FILE: scratch };
    const indexTree = await git(copy, ["write-tree"], { env });
    await git(copy, ["add", "--all", "--", "."], { env });
    return { head, branch, indexTree, workTree: await git(copy, ["write-tree"], { env }) };
  });
}

function same(a: Reading, b: Reading): boolean {
  return (
    a.head === b.head &&
    a.branch === b.branch &&
    a.indexTree === b.indexTree &&
    a.workTree === b.workTree
  );
}

async function hasRef(repo: string, ref: string): Promise<string | null> {
  return git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{object}`]).catch(() => null);
}

/** The project folder's own git folder, where its worktrees and refs are kept. */
async function gitDirOf(project: string): Promise<string> {
  return git(project, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
}

/**
 * Brings what a copy reaches into the project folder: its branch, created
 * there as it is in the clone, and the objects its index names, which no
 * commit may hold yet. A temporary ref names the index's tree while it is
 * fetched and goes after. Each ref written is noted first, as a file the
 * undo removes.
 */
async function carryObjects(
  copy: string,
  project: string,
  gitDir: string,
  reading: Reading,
  task: string,
  journal: HandOverJournal,
): Promise<void> {
  if (reading.branch) {
    const ref = `refs/heads/${reading.branch}`;
    const there = await hasRef(project, ref);
    if (there !== null && there !== reading.head)
      throw new Error(`${project} already holds ${reading.branch} at another commit.`);
    if (there === null) {
      const file = join(gitDir, ...ref.split("/"));
      const log = join(gitDir, "logs", ...ref.split("/"));
      journal.folder(dirname(file));
      journal.made(file);
      if (!existsSync(log)) {
        journal.folder(dirname(log));
        journal.made(log);
      }
      await localFetch(project, copy, [`${reading.head}:${ref}`]);
    }
  }
  // git leaves the temporary refs' folder behind once they go, so it is noted as a folder made.
  journal.folder(join(gitDir, "refs", "infinitary-hand-over"));
  const temporary = `refs/infinitary-hand-over/${task}`;
  for (const [name, object] of [
    ["head", reading.head],
    ["index", reading.indexTree],
  ] as const) {
    const ref = `${temporary}-${name}`;
    if ((await hasRef(project, ref)) !== null) await git(project, ["update-ref", "-d", ref]);
    await localFetch(project, copy, [`${object}:${ref}`]);
    await git(project, ["update-ref", "-d", ref]);
  }
}

/**
 * The branch's own settings in the clone, such as its upstream and the
 * task's publication remote (`taskRemoteName`), copied into the project
 * folder where it has none of them yet. The project's config is kept for
 * the undo before git writes it.
 */
async function carrySettings(
  clone: string,
  project: string,
  gitDir: string,
  branch: string,
  journal: HandOverJournal,
): Promise<void> {
  if (!branch) return;
  const sections = [`branch.${branch}`, `remote.infinitary-${branch}`];
  const lines: [string, string][] = [];
  for (const section of sections) {
    const pattern = `^${section.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\\.`;
    const theirs = await git(clone, ["config", "--local", "--null", "--get-regexp", pattern], {
      trim: false,
    }).catch(() => "");
    const ours = await git(project, ["config", "--local", "--get-regexp", pattern]).catch(() => "");
    if (!theirs || ours) continue;
    for (const entry of theirs.split("\0").filter(Boolean)) {
      const at = entry.indexOf("\n");
      lines.push([entry.slice(0, at), entry.slice(at + 1)]);
    }
  }
  if (!lines.length) return;
  journal.touch(join(gitDir, "config"));
  for (const [key, value] of lines) await git(project, ["config", "--local", "--add", key, value]);
}

/**
 * Re-links the copy at `copy` from the service's clone to `project`, and
 * checks it reads the same; anything that fails is undone and thrown.
 */
async function relink(
  copy: string,
  project: string,
  task: string,
  before: Reading,
  journal: HandOverJournal,
): Promise<void> {
  const admin = await worktreeAdmin(copy);
  if (!admin || !existsSync(admin)) throw new Error("it is not a worktree of a clone here");
  if (OPERATION_UNDER_WAY.some((name) => existsSync(join(admin, name))))
    throw new Error("it is in the middle of a merge, rebase or similar");
  if (existsSync(join(admin, "modules")) || existsSync(join(copy, ".gitmodules")))
    throw new Error("it has submodules");
  const clone = await gitDirOf(copy);
  const gitDir = await gitDirOf(project);
  if (resolve(clone) === resolve(gitDir)) throw new Error("it already belongs to the project");
  await carryObjects(copy, project, gitDir, before, task, journal);
  await carryNamed(copy, admin, project);
  await carrySettings(clone, project, gitDir, before.branch, journal);
  let name = basename(copy);
  for (let n = 2; existsSync(join(gitDir, "worktrees", name)); n++) name = `${basename(copy)}-${n}`;
  const own = join(gitDir, "worktrees", name);
  journal.folder(dirname(own));
  journal.made(own);
  cpSync(admin, own, {
    recursive: true,
    filter: (from) => !["gitdir", "commondir", "locked"].includes(basename(from)) || from === admin,
  });
  journal.write(join(own, "gitdir"), `${gitPath(join(copy, ".git"))}\n`);
  journal.write(join(own, "commondir"), "../..\n");
  journal.write(join(copy, ".git"), `gitdir: ${gitPath(own)}\n`);
  const after = await readCopy(copy);
  if (!same(before, after)) throw new Error("it did not read the same after the re-link");
}

/**
 * The task move's way, for a copy a re-link could not carry: its work is
 * packed (`packWork`), the copy goes aside, a new worktree of the project
 * is made at the same path on the same branch, and the pack is unpacked
 * there, which checks both trees against what left.
 */
async function unpackAnew(
  copy: string,
  project: string,
  task: string,
  before: Reading,
  aside: string,
  pack: string,
  journal: HandOverJournal,
): Promise<void> {
  if (!before.branch) throw new Error("it is not on a branch of its own");
  journal.folder(dirname(pack));
  // Packing reads the index through `git write-tree`, which rewrites what it keeps in it.
  const ownIndex = join(await git(copy, ["rev-parse", "--absolute-git-dir"]), "index");
  if (existsSync(ownIndex)) journal.touch(ownIndex);
  await packWork(copy, before.branch, {}, pack);
  const gitDir = await gitDirOf(project);
  await carryObjects(copy, project, gitDir, before, task, journal);
  await carrySettings(await gitDirOf(copy), project, gitDir, before.branch, journal);
  const admin = join(gitDir, "worktrees", basename(copy));
  if (existsSync(admin)) throw new Error("the project already has a worktree of that name");
  journal.rename(copy, aside);
  journal.made(copy);
  journal.folder(dirname(admin));
  journal.made(admin);
  await git(project, ["worktree", "add", copy, before.branch]);
  await unpackWork(copy, pack, {});
  const after = await readCopy(copy);
  if (!same(before, after)) throw new Error("it did not read the same after it was unpacked");
}

/**
 * Hands one copy over: re-linked when it can be, else packed and unpacked
 * anew; when neither holds, it stays a worktree of the service's clone,
 * which stays with it, so nothing it holds is lost. Answers how.
 */
export async function handOverCopy(
  input: { copy: string; project: string; task: string; aside: string; pack: string },
  journal: HandOverJournal,
  log: (line: string) => void,
): Promise<CopyHandOver> {
  const { copy, project, task } = input;
  let before: Reading;
  try {
    before = await readCopy(copy);
  } catch (caught) {
    // i18n-exempt: a line of the work log, never shown
    log(`could not read the working copy of ${task}, so it stays as it is: ${String(caught)}`);
    return "clone";
  }
  const mark = journal.mark();
  try {
    await relink(copy, project, task, before, journal);
    return "linked";
  } catch (caught) {
    journal.undoSince(mark, log);
    log(`could not re-link the working copy of ${task}: ${String(caught)}`);
  }
  try {
    await unpackAnew(copy, project, task, before, input.aside, input.pack, journal);
    return "unpacked";
  } catch (caught) {
    // The pack goes first, so the folders made for it are empty when the undo removes them.
    await rm(input.pack, { force: true });
    journal.undoSince(mark, log);
    log(
      // i18n-exempt: a line of the work log, never shown
      `could not unpack the working copy of ${task} anew, so it keeps its clone: ${String(caught)}`,
    );
    return "clone";
  } finally {
    await rm(input.pack, { force: true });
  }
}

/** The task folders a conversation keeps that the first mate keeps under `crewmates/<task>/` too. */
export const TASK_FOLDERS = [
  "sessions",
  "cards",
  "card-bodies",
  "source-cards",
  "evidence",
  "temp",
] as const;

/**
 * Brings a task's folders on the service into the first mate's own for it.
 * A file only one side holds lands where it is; where both hold one, the
 * service's, where the conversation ran, takes the place and the first
 * mate's copy goes aside under `aside`. Nothing is written over. The walk
 * never follows a link (`walk`): a staged skill is a link (a junction on
 * Windows) into a working copy or a person's own skill folder, so a link
 * moves as a link and only two real folders are walked.
 */
export async function bringTaskFolders(
  from: string,
  to: string,
  aside: string,
  journal: HandOverJournal,
): Promise<void> {
  const folders = new Set<string>(TASK_FOLDERS);
  await walk(from, async (entry) => {
    if (!folders.has(entry.name.split("/")[0] as string)) return false;
    const at = join(to, ...entry.name.split("/"));
    const there = await kindAt(at);
    if (there === undefined) {
      journal.rename(join(from, ...entry.name.split("/")), at);
      return false;
    }
    if (entry.kind === "folder" && there === "folder") return true;
    journal.rename(at, join(aside, ...entry.name.split("/")));
    journal.rename(join(from, ...entry.name.split("/")), at);
    return false;
  });
}
