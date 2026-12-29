import { copyFile, mkdir, rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { FOLDER_WORKTREE_REF, type FolderBundle, type FolderFacts } from "@shared/files";
import { isFolderRemote, withoutSignIn } from "@shared/forge";
import { git, isGitRepo } from "../workspace/git";

/**
 * A folder added as a project from the computer it is on (docs/fleet.md,
 * "A folder on another computer"; INF-15297's approved plan): that computer
 * reads and bundles it, the home makes the copy in its projects folder. The
 * same functions run on every computer, the home included.
 *
 * Nothing here writes into the folder, its `.git` included: git only reads
 * it, the folder's objects are fetched into a git folder kept outside it,
 * and its changed files are staged in that git folder's own index. A git
 * folder that borrowed the folder's objects instead (`objects/info/alternates`)
 * would touch them: git freshens the time of every object it finds already
 * there.
 */

/** Who the commits made for a folder's changed files name. */
const FOLDER_COMMITTER = {
  GIT_AUTHOR_NAME: "Infinitary",
  GIT_AUTHOR_EMAIL: "infinitary@localhost",
  GIT_COMMITTER_NAME: "Infinitary",
  GIT_COMMITTER_EMAIL: "infinitary@localhost",
};

/** The branch a folder without git arrives on. */
const PLAIN_FOLDER_BRANCH = "main";

/** Whether `folder` is the top of a git repository of its own, not a folder inside one. */
async function isOwnRepository(folder: string): Promise<boolean> {
  if (!(await isGitRepo(folder))) return false;
  const top = await git(folder, ["rev-parse", "--show-toplevel"]).catch(() => "");
  const here = await git(folder, ["rev-parse", "--show-prefix"]).catch(() => "x");
  return top !== "" && here === "";
}

/** A folder's facts, read with git's read-only commands. `folder` is resolved already. */
export async function lookFolder(folder: string): Promise<FolderFacts> {
  const name = basename(folder);
  if (!(await isOwnRepository(folder))) {
    if (await isGitRepo(folder))
      throw new Error(
        `${folder} is inside another git repository: add the folder at its top instead.`,
      );
    return { folder, name, git: false, branch: null, remotes: [] };
  }
  const branch = await git(folder, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "");
  const listed = await git(folder, ["remote"]).catch(() => "");
  const remotes: FolderFacts["remotes"] = [];
  for (const remote of listed.split("\n").filter(Boolean)) {
    const url = await git(folder, ["remote", "get-url", remote]).catch(() => "");
    if (url) remotes.push({ name: remote, url: withoutSignIn(url) });
  }
  return { folder, name, git: true, branch: branch || null, remotes };
}

/**
 * Bundles `folder` into `file`: its every branch and tag, and as one commit
 * on `FOLDER_WORKTREE_REF` the files git does not ignore that differ from
 * its checkout - edited, added, untracked or deleted. A folder without git
 * is that one commit on `main`, its own `.gitignore` files followed. `work`
 * is an empty folder of the app's own, outside `folder`, removed after.
 * Answers no `copy` field: the caller names the file it set aside.
 */
export async function bundleFolder(
  folder: string,
  work: string,
  file: string,
  /** Throws to refuse the folder, given every path its bundle's checkout and changed files hold. */
  holds: (paths: readonly string[]) => Promise<void> = async () => {},
): Promise<Omit<FolderBundle, "copy"> & { bundled: boolean }> {
  const facts = await lookFolder(folder);
  const gitDir = join(work, "folder.git");
  await mkdir(work, { recursive: true });
  try {
    await git(work, ["init", "--quiet", "--bare", gitDir]);
    const inside = (args: string[], env: NodeJS.ProcessEnv = {}, trim = true) =>
      git(folder, args, {
        trim,
        env: {
          GIT_DIR: gitDir,
          GIT_WORK_TREE: folder,
          GIT_INDEX_FILE: join(work, "index"),
          ...FOLDER_COMMITTER,
          ...env,
        },
      });
    let head: string | null = null;
    let branch: string | null = facts.git ? facts.branch : PLAIN_FOLDER_BRANCH;
    if (facts.git) {
      await git(gitDir, [
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-auto-maintenance",
        folder,
        "refs/heads/*:refs/heads/*",
        "refs/tags/*:refs/tags/*",
      ]);
      head =
        (await git(folder, ["rev-parse", "--quiet", "--verify", "HEAD^{commit}"]).catch(
          () => "",
        )) || null;
      // A detached checkout keeps its commit, which no branch may hold.
      if (head && !branch) await inside(["update-ref", "--no-deref", "HEAD", head]);
      else await inside(["symbolic-ref", "HEAD", `refs/heads/${branch ?? PLAIN_FOLDER_BRANCH}`]);
      // What the folder's own git ignores beside its .gitignore files.
      const exclude = join(
        resolve(folder, await git(folder, ["rev-parse", "--git-common-dir"])),
        "info",
        "exclude",
      );
      await mkdir(join(gitDir, "info"), { recursive: true });
      await copyFile(exclude, join(gitDir, "info", "exclude")).catch(() => {});
      if (head) await inside(["read-tree", head]);
    } else {
      await inside(["symbolic-ref", "HEAD", `refs/heads/${PLAIN_FOLDER_BRANCH}`]);
    }
    await inside([...(facts.git ? await ownSettings(folder) : []), "add", "--all", "--", "."]);
    await holds((await inside(["ls-files", "-z"], {}, false)).split("\0").filter(Boolean));
    const tree = await inside(["write-tree"]);
    const headTree = head ? await inside(["rev-parse", `${head}^{tree}`]) : null;
    let worktree: string | null = null;
    const changed = head ? tree !== headTree : await hasEntries(gitDir, tree);
    if (changed) {
      const commit = await inside([
        "commit-tree",
        tree,
        ...(head ? ["-p", head] : []),
        "-m",
        // i18n-exempt: a commit message in the project's own git history, which stays in one language whoever reads the app.
        facts.git ? "The folder's files that differ from its checkout" : "The folder's files",
      ]);
      if (facts.git) {
        await inside(["update-ref", FOLDER_WORKTREE_REF, commit]);
        worktree = commit;
      } else {
        await inside(["update-ref", `refs/heads/${PLAIN_FOLDER_BRANCH}`, commit]);
        head = commit;
      }
    }
    if (!facts.git && !head) branch = PLAIN_FOLDER_BRANCH;
    const refs = await git(gitDir, ["for-each-ref", "--format=%(refname)"]);
    const bundled = refs.trim() !== "";
    if (bundled) await git(gitDir, ["bundle", "create", "--quiet", file, "--all"]);
    return { facts, branch, head, worktree, bundled };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * The folder's own settings that change what `add` reads as a file and how
 * it stores one, as `-c` options, since the git folder outside it has none.
 */
const OWN_SETTINGS = [
  "core.autocrlf",
  "core.eol",
  "core.safecrlf",
  "core.excludesFile",
  "core.fileMode",
  "core.ignoreCase",
  "core.precomposeUnicode",
  "core.symlinks",
];

async function ownSettings(folder: string): Promise<string[]> {
  const options: string[] = [];
  for (const key of OWN_SETTINGS) {
    const value = await git(folder, ["config", "--local", "--get", key]).catch(() => "");
    if (value) options.push("-c", `${key}=${value}`);
  }
  return options;
}

async function hasEntries(gitDir: string, tree: string): Promise<boolean> {
  return (await git(gitDir, ["ls-tree", tree])).trim() !== "";
}

/**
 * The remotes a folder's copy at the home gets. A remote that is a folder
 * on `computer` names nothing at the home, or an unrelated folder at the
 * same path, so it is kept under `<name>-on-<computer>`: never the copy's
 * origin, and the project starts with Local merge.
 */
export function remotesForCopy(
  remotes: FolderFacts["remotes"],
  computer: string,
): FolderFacts["remotes"] {
  const slug =
    computer
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "computer";
  return remotes.map((remote) =>
    isFolderRemote(remote.url) ? { name: `${remote.name}-on-${slug}`, url: remote.url } : remote,
  );
}

/**
 * Makes `target`, a new folder, as the copy of a bundled folder: git init,
 * its branches and tags fetched from the bundle (never a clone, which would
 * keep the bundle as its origin and its other branches only as origin's),
 * its branch checked out, its changed files laid on as files that are not
 * committed, and `remotes` added (`remotesForCopy`). `file` is the bundle,
 * absent when the folder held nothing. Removes `target` again when any step
 * fails.
 */
export async function landFolder(
  target: string,
  made: Omit<FolderBundle, "copy">,
  file: string | undefined,
  remotes: FolderFacts["remotes"],
): Promise<void> {
  try {
    await git(join(target, ".."), [
      "init",
      "--quiet",
      "-b",
      made.branch ?? PLAIN_FOLDER_BRANCH,
      target,
    ]);
    if (file) {
      await git(target, [
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-auto-maintenance",
        "--update-head-ok",
        file,
        "refs/heads/*:refs/heads/*",
        "refs/tags/*:refs/tags/*",
        ...(made.worktree ? [`${FOLDER_WORKTREE_REF}:${FOLDER_WORKTREE_REF}`] : []),
      ]);
      if (made.head && made.branch) await git(target, ["reset", "--quiet", "--hard"]);
      else if (made.head)
        await git(target, [
          "-c",
          "advice.detachedHead=false",
          "checkout",
          "--quiet",
          "--detach",
          made.head,
        ]);
      if (made.worktree) {
        if (made.head) {
          // The index goes back to the checkout, so the files read as changed, not staged.
          await git(target, ["read-tree", "-m", "-u", "HEAD", made.worktree]);
          await git(target, ["reset", "--quiet"]);
        } else {
          await git(target, ["read-tree", "--reset", "-u", made.worktree]);
          await git(target, ["read-tree", "--empty"]);
        }
        await git(target, ["update-ref", "-d", FOLDER_WORKTREE_REF]);
      }
    }
    for (const remote of remotes)
      await git(target, ["remote", "add", "--", remote.name, remote.url]);
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    throw error;
  }
}
