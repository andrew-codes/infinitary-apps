import { readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { git } from "./git";
import { gitPath, writeOver } from "./linkFiles";
import { moveCloneHome } from "./taskClone";
import { taskCloneAt, taskCloneFile } from "./taskCloneFile";
import { pathExists, repositoryOf, worktreeAdmin } from "./worktreeLink";

/**
 * Working copies follow a project's folder to where it moved (docs/fleet.md,
 * "Following a moved folder"). A copy stays where it is with everything in
 * it: its commit, branch, index and unfinished git operations are in the
 * folder's own git, which moved whole, so only the links between the two are
 * made again (`git worktree repair`). Nothing is changed until every named
 * copy has been read through its new link, and a follow that fails or is
 * taken back puts every link file back byte for byte.
 */

/** A task's working copy on this computer, and the branch its record names. */
export type FollowingCopy = { cwd: string; branch: string };

/** How a follow ended: the copies the folder does not hold, with nothing changed; or links made again. */
export type FolderFollow =
  | { missing: string[] }
  | { missing?: undefined; undo: () => Promise<void> };

/** How many copies are read at once: each reading is a git process. */
const LANES = 8;

/**
 * Links the working copies of the repository that is now at `folder` to it
 * again. Every one of `copies` must be one the folder's git still keeps, its
 * link and its branch, or none of them is touched.
 * `others` are copies that come along when they can and never stand in the
 * way, such as one kept at a close because its work could not be saved then.
 * A task's own clone has no link to make again: its note names the folder.
 */
export async function followFolder(
  folder: string,
  every: readonly FollowingCopy[],
  rest: readonly string[] = [],
): Promise<FolderFollow> {
  const [clones, copies] = partition(every, (copy) => taskCloneAt(copy.cwd) !== null);
  const [spareClones, others] = partition(rest, (cwd) => taskCloneAt(cwd) !== null);
  const common = await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const found = await inLanes(copies, (copy) => heldLink(common, copy.cwd, copy.branch));
  const held = await inLanes(clones, (copy) => holdsBranch(common, copy.branch));
  const missing = [
    ...copies.filter((_, at) => found[at] === null),
    ...clones.filter((_, at) => !held[at]),
  ].map((copy) => copy.cwd);
  if (missing.length > 0) return { missing };
  const spare = await inLanes(others, (cwd) => heldLink(common, cwd));
  const links = [...found, ...spare].filter((link): link is HeldLink => !!link);

  const files = new LinkFiles();
  const theirs = await theirOwnLinks(common, files);
  try {
    for (const link of links) await files.remember(join(link.cwd, ".git"));
    const moved = links.filter((link) => link.from !== link.to);
    // The copies are named because links written as relative paths name nothing
    // from the folder's new place. Git also repairs every absolute link it lists,
    // a copy no task names included. Its exit counts worktrees that are no
    // task's, so each copy is read below instead.
    await git(folder, ["worktree", "repair", ...moved.map((link) => link.cwd)]).catch(() => {});
    for (const link of moved) await relinkSubmodules(link, files);
    await files.restore(theirs);
    const read = await inLanes(copies, (copy) => readsFrom(common, copy.cwd));
    const unread = copies.filter((_, at) => !read[at]).map((copy) => copy.cwd);
    if (unread.length > 0) {
      await files.restore();
      return { missing: unread };
    }
    for (const cwd of [...clones.map((copy) => copy.cwd), ...spareClones]) {
      await files.remember(taskCloneFile(cwd));
      await moveCloneHome(cwd, folder);
    }
  } catch (caught) {
    await files.restore();
    throw caught;
  }
  return { undo: () => files.restore() };
}

/** A copy whose own folder in git, `to`, the project's git holds; `from` is where the copy says it is. */
type HeldLink = { cwd: string; from: string; to: string };

/**
 * The link the git at `common` keeps for the copy at `cwd`, or null when it
 * keeps none: the copy is another repository's, its entry or its branch is
 * not there, or the commit and index kept for it cannot be read. `branch` is
 * asked for only for a started task's copy.
 */
async function heldLink(common: string, cwd: string, branch?: string): Promise<HeldLink | null> {
  const from = await worktreeAdmin(cwd);
  if (!from) return null;
  const own = await pathExists(from);
  const repository = repositoryOf(from);
  if (own ? !(await samePlace(repository, common)) : await pathExists(repository)) return null;
  const to = own ? from : join(common, "worktrees", basename(from));
  if (!(await pathExists(join(to, "HEAD"))) || (await linkedElsewhere(to, cwd))) return null;
  try {
    if (branch !== undefined && !(await holdsBranch(common, branch))) return null;
    // Submodules are linked by path too, so they read only once they are made again.
    await readCopy(cwd, ["--ignore-submodules=all"], [`--git-dir=${to}`, `--work-tree=${cwd}`]);
  } catch {
    return null;
  }
  return { cwd, from, to };
}

function holdsBranch(common: string, branch: string): Promise<boolean> {
  return git(common, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]).then(
    () => true,
    () => false,
  );
}

function partition<T>(items: readonly T[], isFirst: (item: T) => boolean): [T[], T[]] {
  return [items.filter(isFirst), items.filter((item) => !isFirst(item))];
}

/** Whether the entry `admin` belongs to a copy that is still somewhere else than `cwd`. */
async function linkedElsewhere(admin: string, cwd: string): Promise<boolean> {
  const file = await entryTarget(admin);
  return file !== null && (await pathExists(file)) && !(await samePlace(file, join(cwd, ".git")));
}

/** The `.git` file a worktree's entry in its repository names; null when the entry names none. */
async function entryTarget(admin: string): Promise<string | null> {
  try {
    const line = (await readFile(join(admin, "gitdir"), "utf8")).trim();
    return line ? resolve(admin, line) : null;
  } catch {
    return null;
  }
}

/** Throws unless git reads the copy's commit and index; it writes nothing, the index's own refresh included. */
async function readCopy(cwd: string, status: string[] = [], through: string[] = []): Promise<void> {
  const reading = ["--no-optional-locks", ...through];
  await git(cwd, [...reading, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  await git(cwd, [...reading, "status", "--porcelain", "--untracked-files=no", ...status]);
}

/** Whether git, started in the copy itself, reads it as a working copy of the git at `common`. */
async function readsFrom(common: string, cwd: string): Promise<boolean> {
  try {
    const at = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (!(await samePlace(at, common))) return false;
    await readCopy(cwd);
    return true;
  } catch {
    return false;
  }
}

/**
 * Git repairs every worktree the repository lists, a copy that has since
 * become another repository's included. Every link is remembered, and the
 * answer names those copies' links, to be put back after the repair.
 */
async function theirOwnLinks(common: string, files: LinkFiles): Promise<string[]> {
  const theirs: string[] = [];
  for (const entry of await foldersIn(join(common, "worktrees"))) {
    const admin = join(common, "worktrees", entry);
    const listed = join(admin, "gitdir");
    await files.remember(listed);
    const file = await entryTarget(admin);
    const link = file && (await worktreeAdmin(dirname(file)));
    if (!link) continue;
    await files.remember(file);
    if ((await pathExists(link)) && !(await samePlace(link, admin))) theirs.push(file, listed);
  }
  return theirs;
}

/**
 * A copy's submodules keep their git folders inside the copy's own entry,
 * each linked with its checkout by a path, which `git worktree repair` leaves
 * alone. Both ends are written whole, so they hold wherever the copy is.
 */
async function relinkSubmodules(link: HeldLink, files: LinkFiles): Promise<void> {
  for (const module of await moduleFolders(join(link.to, "modules"))) {
    const config = join(module, "config");
    const tree = await git(link.to, ["config", "--file", config, "core.worktree"]).catch(() => "");
    if (!tree) continue;
    // The path was written from where the module's folder was before the move.
    const checkout = resolve(link.from, relative(link.to, module), tree);
    const file = join(checkout, ".git");
    if (!(await worktreeAdmin(checkout))) continue;
    await files.remember(config);
    await files.remember(file);
    writeOver(file, Buffer.from(`gitdir: ${gitPath(module)}\n`));
    await git(link.to, ["config", "--file", config, "core.worktree", gitPath(checkout)]);
  }
}

/** Each submodule's git folder under `modules`; a submodule's own submodules sit in a `modules` of its. */
async function moduleFolders(modules: string): Promise<string[]> {
  const found: string[] = [];
  for (const name of await foldersIn(modules)) {
    const at = join(modules, name);
    // A submodule named with a slash, such as libs/meter, sits a folder deeper.
    if (!(await pathExists(join(at, "HEAD")))) found.push(...(await moduleFolders(at)));
    else found.push(at, ...(await moduleFolders(join(at, "modules"))));
  }
  return found;
}

async function foldersIn(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** The link files a follow may change, each with the bytes it had. */
class LinkFiles {
  private readonly before = new Map<string, Buffer>();

  async remember(file: string): Promise<void> {
    if (!this.before.has(file) && (await pathExists(file)))
      this.before.set(file, await readFile(file));
  }

  async restore(files: Iterable<string> = this.before.keys()): Promise<void> {
    for (const file of files) {
      const bytes = this.before.get(file);
      const now = await readFile(file).catch(() => null);
      if (bytes && !now?.equals(bytes)) writeOver(file, bytes);
    }
  }
}

async function samePlace(a: string, b: string): Promise<boolean> {
  return (await realPlace(a)) === (await realPlace(b));
}

/** One spelling for a place, links and Windows' short names followed. */
function realPlace(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path));
}

async function inLanes<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const at = next++;
      done[at] = await run(items[at] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LANES, items.length) }, lane));
  return done;
}
