import { rm } from "node:fs/promises";
import { dirname } from "node:path";
import { git } from "./git";
import { initRepository } from "./objectFormat";

/** Git never waits on a terminal nobody sees. */
export const NO_PROMPT = { GIT_TERMINAL_PROMPT: "0" } as const;

/**
 * What a clone found where the project lives: `empty` when it holds no
 * branch at all, which each caller answers in its own stated way (the home
 * seeds a first commit, a computer that runs work refuses in words).
 */
export type Cloned = { empty: boolean };

/**
 * Whether `origin` answers this computer's git now, read the way a clone
 * first reads it and changing nothing: throws as that read would.
 */
export async function originAnswers(origin: string, cwd: string, timeoutMs: number): Promise<void> {
  await git(cwd, ["ls-remote", "--symref", "--", origin, "HEAD"], { timeoutMs, env: NO_PROMPT });
}

/**
 * The one clone of a project from where it lives, on every computer
 * (docs/helper.md, "Its working copies"): a repository made at `dir` that
 * knows `origin`, its default branch read as origin declares it and
 * fetched, every remote step bound by `timeoutMs` with no terminal prompt.
 *
 * `bare` makes a repository with no checkout holding only the default
 * branch, as a computer that runs work keeps one; otherwise every branch
 * and tag arrives and the default branch is checked out and tracks origin,
 * as the home keeps a project's folder. A remote with no branch at all
 * answers `empty: true` with nothing fetched; one with branches but no
 * default branch is refused. A clone that fails removes `dir`.
 */
export async function cloneProject(
  origin: string,
  dir: string,
  options: { bare: boolean; timeoutMs: number },
): Promise<Cloned> {
  const remote = { timeoutMs: options.timeoutMs, env: NO_PROMPT };
  try {
    if (!options.bare) return await cloneWhole(origin, dir, remote);
    // Read before the repository is made: git fetches only between
    // repositories of one object format, which `init` fixes for good. An
    // origin with no commit to read is answered empty or refused below,
    // before anything is fetched. "--" so an origin starting with "-" can
    // never be read as a git option.
    const head = await git(dirname(dir), ["ls-remote", "--symref", "--", origin, "HEAD"], remote);
    const format = objectFormatOf(/^([0-9a-f]+)\s+HEAD$/m.exec(head)?.[1]);
    // Stated either way, so a git that makes SHA-256 repositories by default
    // still clones a SHA-1 project.
    await initRepository(dir, format, "bare");
    await git(dir, ["remote", "add", "--", "origin", origin]);
    const name = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head)?.[1];
    if (!name) {
      if ((await git(dir, ["ls-remote", "--heads", "origin"], remote)) === "")
        return { empty: true };
      throw noDefaultBranch();
    }
    // No cleanup after this fetch: one started behind it keeps `dir` as its
    // working folder, and Windows refuses to rename or remove a folder a
    // running process works in, so the caller's move of a finished clone into
    // place failed with EBUSY. A fresh clone holds only what this one fetch
    // brought and needs no cleanup.
    await git(
      dir,
      [
        "fetch",
        "--quiet",
        "--no-auto-maintenance",
        "--no-tags",
        "origin",
        `+refs/heads/${name}:refs/remotes/origin/${name}`,
      ],
      remote,
    );
    await git(dir, ["symbolic-ref", "HEAD", `refs/heads/${name}`]);
    await git(dir, ["update-ref", `refs/heads/${name}`, `refs/remotes/origin/${name}`]);
    await git(dir, ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${name}`]);
    return { empty: false };
  } catch (caught) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw caught;
  }
}

/** The object format a commit id is written in: 64 hex digits for SHA-256, 40 for SHA-1. */
export function objectFormatOf(commit: string | undefined): "sha1" | "sha256" {
  return commit?.length === 64 ? "sha256" : "sha1";
}

function noDefaultBranch(): Error {
  return new Error("The project's origin declares no default branch.");
}

/**
 * The home's whole clone is git's own: only `git clone` reads an empty
 * origin's unborn default branch, so the first commit seeded there lands
 * on the branch origin names, already tracking it (`ls-remote` prints
 * nothing for an unborn HEAD).
 */
async function cloneWhole(
  origin: string,
  dir: string,
  remote: { timeoutMs: number; env: typeof NO_PROMPT },
): Promise<Cloned> {
  // "--" so an origin starting with "-" can never be read as a git option.
  await git(dirname(dir), ["clone", "--quiet", "--", origin, dir], remote);
  if (await hasCommit(dir)) return { empty: false };
  // No checkout: either nothing at all, or branches with no default to check out.
  if ((await git(dir, ["for-each-ref", "refs/remotes/origin"])) !== "") throw noDefaultBranch();
  return { empty: true };
}

async function hasCommit(dir: string): Promise<boolean> {
  try {
    await git(dir, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    return true;
  } catch {
    return false;
  }
}
