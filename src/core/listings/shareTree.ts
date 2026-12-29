import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SharedFile } from "@shared/listingShare";
import { git } from "../workspace/git";

/**
 * A share's git work (docs/listing-share.md, "What is kept"): the files a
 * person reads on the card become one commit in a folder of the app's own,
 * before anything is sent. The listing names that commit, so the bytes shown,
 * the bytes pushed and the bytes others add are one thing by git's own hash.
 */

/** Who a public commit is by: the account it goes under and that account's private commit address. */
export type ShareAuthor = { id: number; login: string };

/** A push or fetch may carry a whole share, at most 8 MB, on a slow line. */
const SHARE_REMOTE_TIMEOUT_MS = 120_000;

const ADDRESS = "https://github.com/";
export const repositoryAddress = (fullName: string) => `${ADDRESS}${fullName}`;
const gitAddress = (fullName: string) => `${ADDRESS}${fullName}.git`;

/** Git's own hash of a file's bytes. */
export function blobOf(bytes: Buffer): string {
  // i18n-exempt: git's own object header
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** An empty repository of the app's own, with none of the person's git settings or hooks in it. */
export async function makeRepository(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await git(dir, ["init", "--quiet", "--bare", "--template=", "."]);
}

/** Every branch of a repository on GitHub and the commit it names now. */
export async function remoteBranches(dir: string, fullName: string): Promise<Map<string, string>> {
  const said = await git(dir, ["ls-remote", "--heads", gitAddress(fullName)], {
    timeoutMs: SHARE_REMOTE_TIMEOUT_MS,
  });
  const lines = said.split("\n").filter(Boolean);
  return new Map(
    lines.map((line) => {
      const [commit = "", ref = ""] = line.split("\t");
      return [ref.replace("refs/heads/", ""), commit];
    }),
  );
}

/** Fetches one branch, and no tag or other branch, and answers its commit. */
export async function fetchBranch(dir: string, fullName: string, branch: string): Promise<string> {
  const kept = `refs/share/${fullName}/${branch}`;
  await git(
    dir,
    [
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-auto-maintenance",
      gitAddress(fullName),
      `+refs/heads/${branch}:${kept}`,
    ],
    { timeoutMs: SHARE_REMOTE_TIMEOUT_MS },
  );
  return git(dir, ["rev-parse", kept]);
}

/**
 * Pushes one commit to one branch. `expects` is what the branch must still
 * name, or "" for one that must not exist yet, so nobody's newer work is replaced.
 */
export async function pushCommit(
  dir: string,
  fullName: string,
  commit: string,
  branch: string,
  expects: string,
): Promise<void> {
  const ref = `refs/heads/${branch}`;
  await git(
    dir,
    [
      "push",
      "--quiet",
      "--no-verify",
      `--force-with-lease=${ref}:${expects}`,
      gitAddress(fullName),
      `${commit}:${ref}`,
    ],
    { timeoutMs: SHARE_REMOTE_TIMEOUT_MS },
  );
}

/** Every file of a commit under `folder`, by its path there, with its blob. */
export async function filesAt(
  dir: string,
  commit: string,
  folder?: string,
): Promise<Map<string, string>> {
  const said = await git(dir, ["ls-tree", "-r", "-z", commit]);
  const prefix = folder ? `${folder}/` : "";
  const files = new Map<string, string>();
  for (const entry of said.split("\0")) {
    const [facts, path] = entry.split("\t");
    if (!facts || !path?.startsWith(prefix)) continue;
    files.set(path.slice(prefix.length), facts.split(" ")[2] as string);
  }
  return files;
}

/** The bytes of one text file at a commit, or undefined where it holds none. */
export async function textAt(
  dir: string,
  commit: string,
  path: string,
): Promise<string | undefined> {
  const blob = (await filesAt(dir, commit)).get(path);
  return blob === undefined ? undefined : git(dir, ["cat-file", "blob", blob], { trim: false });
}

export type TreeChange = {
  /** The commit it builds on; absent for a repository's first. */
  parent?: string;
  /** The folder whose whole contents become `files`; every other file of the parent stays. */
  folder?: string;
  /** `files` join the parent's or replace the same path, and nothing goes. */
  keep?: true;
  files: readonly { path: string; bytes: Buffer }[];
};

/**
 * Makes the commit and answers it. The bytes are written as they are, past
 * any line-ending or attribute setting, and the commit carries no name, time
 * zone or address of the person's but their account's private one. A tree
 * that changes nothing makes no commit: the parent already holds it.
 */
export async function commitTree(
  dir: string,
  change: TreeChange,
  message: string,
  author: ShareAuthor,
  at: number,
): Promise<string> {
  const env = { GIT_INDEX_FILE: join(dir, "share-index") };
  const { parent, folder } = change;
  await git(dir, ["read-tree", ...(parent ? [parent] : ["--empty"])], { env });
  const prefix = folder ? `${folder}/` : "";
  const gone = parent && !change.keep ? [...(await filesAt(dir, parent, folder)).keys()] : [];
  const entries = gone.map((path) => `0 ${"0".repeat(40)}\t${prefix}${path}`);
  for (const { path, bytes } of change.files)
    entries.push(await blobEntry(dir, prefix + path, bytes));
  await git(dir, ["update-index", "-z", "--index-info"], {
    env,
    input: entries.map((entry) => `${entry}\0`).join(""),
  });
  const tree = await git(dir, ["write-tree"], { env });
  if (parent && tree === (await git(dir, ["rev-parse", `${parent}^{tree}`]))) return parent;
  const identity = {
    GIT_AUTHOR_NAME: author.login,
    GIT_AUTHOR_EMAIL: `${author.id}+${author.login}@users.noreply.github.com`,
    GIT_AUTHOR_DATE: `${Math.floor(at / 1000)} +0000`,
  };
  const commit = await git(
    dir,
    [
      "-c",
      "commit.gpgSign=false",
      "commit-tree",
      tree,
      ...(parent ? ["-p", parent] : []),
      "-m",
      message,
    ],
    {
      env: {
        ...identity,
        GIT_COMMITTER_NAME: identity.GIT_AUTHOR_NAME,
        GIT_COMMITTER_EMAIL: identity.GIT_AUTHOR_EMAIL,
        GIT_COMMITTER_DATE: identity.GIT_AUTHOR_DATE,
      },
    },
  );
  // A name for the commit, so a clone of this folder holds it.
  await git(dir, ["update-ref", `refs/heads/share-${commit}`, commit]);
  return commit;
}

async function blobEntry(dir: string, path: string, bytes: Buffer): Promise<string> {
  const blob = blobOf(bytes);
  const file = join(dir, "share-blob");
  await writeFile(file, bytes);
  try {
    const written = await git(dir, ["hash-object", "-w", "--no-filters", "--", file]);
    if (written !== blob) throw new Error(`git kept ${path} as other bytes than it holds`);
  } finally {
    await rm(file, { force: true });
  }
  return `100644 ${blob}\t${path}`;
}

/** What each file is beside the last version: new, changed or the same, and the ones left out. */
export function sharedFiles(
  files: readonly { path: string; bytes: Buffer }[],
  before: ReadonlyMap<string, string>,
): { files: SharedFile[]; removed: string[] } {
  const shared = files.map(({ path, bytes }): SharedFile => {
    const blob = blobOf(bytes);
    const was = before.get(path);
    return {
      path,
      blob,
      bytes: bytes.length,
      change: was === undefined ? "new" : was === blob ? "same" : "changed",
    };
  });
  const kept = new Set(files.map((file) => file.path));
  return { files: shared, removed: [...before.keys()].filter((path) => !kept.has(path)) };
}
