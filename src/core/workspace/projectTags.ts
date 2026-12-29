import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { git, REMOTE_TIMEOUT_MS } from "./git";

/** A project's tag, by name, with the commit it tags (an annotated tag peeled to its commit). */
export type ProjectTag = { name: string; commit: string };

const NO_PROMPT = { GIT_TERMINAL_PROMPT: "0" };
const NO_LAZY_FETCH = { GIT_NO_LAZY_FETCH: "1" };

/**
 * The tags a project's origin holds now, read with `git ls-remote` without
 * changing the folder (docs/task-record.md, "A tag wait"); a folder with no
 * origin reads its own tags. The folder's own fetches skip tags
 * (`--no-tags`), so its local tags say nothing of origin's. Throws when
 * origin cannot be read.
 */
export async function projectTags(
  repoDir: string,
  timeoutMs = REMOTE_TIMEOUT_MS,
): Promise<ProjectTag[]> {
  const remotes = await git(repoDir, ["remote"]);
  const listed = remotes.split("\n").some((remote) => remote.trim() === "origin")
    ? await git(repoDir, ["ls-remote", "--tags", "--", "origin"], { timeoutMs, env: NO_PROMPT })
    : await git(repoDir, [
        "for-each-ref",
        "refs/tags",
        // i18n-exempt: git's format string
        "--format=%(objectname) %(refname)%0a%(*objectname) %(refname)^{}",
      ]);
  // An annotated tag lists its tag object, then `^{}` with the commit it tags.
  const tags = new Map<string, string>();
  for (const line of listed.split("\n")) {
    const [commit, ref] = line.trim().split(/\s+/);
    if (!commit || !ref?.startsWith("refs/tags/")) continue;
    const peeled = ref.endsWith("^{}");
    const name = ref.slice("refs/tags/".length, peeled ? -3 : undefined);
    if (peeled || !tags.has(name)) tags.set(name, commit);
  }
  return [...tags].map(([name, commit]) => ({ name, commit }));
}

/**
 * Each commit of `commits` the folder holds, keyed by the id as asked, with
 * git's full id and its committer time in seconds; a commit the folder
 * lacks is left out. An id may be short, as a close can save one, and git's
 * full id is the only one ancestry listings and tag listings name. Read
 * with no lazy fetch, so a partial clone's missing object stays missing
 * rather than being asked of its remote.
 */
export async function heldCommits(
  repoDir: string,
  commits: readonly string[],
): Promise<Map<string, { commit: string; time: number }>> {
  const held = new Map<string, { commit: string; time: number }>();
  const asked = [...new Set(commits)];
  if (asked.length === 0) return held;
  const listed = await git(
    repoDir,
    // i18n-exempt: git's format string
    ["log", "--no-walk=unsorted", "--ignore-missing", "--format=%H %ct", ...asked],
    { env: NO_LAZY_FETCH },
  );
  const found: { commit: string; time: number }[] = [];
  for (const line of listed.split("\n")) {
    const [commit, time] = line.trim().split(" ");
    if (commit && time) found.push({ commit, time: Number(time) });
  }
  // git names a short id's commit only when no other commit shares the
  // prefix, so the one full id starting with it is that commit.
  for (const id of asked) {
    const lower = id.toLowerCase();
    const match = found.find((each) => each.commit.startsWith(lower));
    if (match) held.set(id, match);
  }
  return held;
}

/** `heldCommits`' committer times in seconds, keyed by the id as asked. */
export async function heldCommitTimes(
  repoDir: string,
  commits: readonly string[],
): Promise<Map<string, number>> {
  const times = new Map<string, number>();
  for (const [id, { time }] of await heldCommits(repoDir, commits)) times.set(id, time);
  return times;
}

/**
 * How many ancestry answers `holds` keeps: about four times the pairs a look
 * asked at 54 open tag waits and 91 tags, so a growing project keeps its
 * answers while the memory stays a few megabytes.
 */
export const ANCESTRY_ANSWERS_KEPT = 20_000;

/**
 * Ancestry answers `holds` already had, by folder and commit pair, the one
 * asked longest ago dropped first once `limit` are kept. A commit names its
 * parents, so one commit's ancestry of another never changes; only a shallow
 * folder's "not an ancestor" can turn when it is deepened.
 */
export class KeptAncestry {
  private readonly answers = new Map<string, boolean>();
  constructor(private readonly limit: number) {}

  get size(): number {
    return this.answers.size;
  }

  get(key: string): boolean | undefined {
    const known = this.answers.get(key);
    if (known === undefined) return undefined;
    // Asked again: it moves to the end, last to be dropped.
    this.answers.delete(key);
    this.answers.set(key, known);
    return known;
  }

  keep(key: string, answer: boolean): void {
    this.answers.set(key, answer);
    if (this.answers.size > this.limit) {
      const oldest = this.answers.keys().next().value;
      if (oldest !== undefined) this.answers.delete(oldest);
    }
  }
}

const keptAncestry = new KeptAncestry(ANCESTRY_ANSWERS_KEPT);

/**
 * Whether the folder's history is complete: no `shallow` file in its own
 * `.git` folder. A folder whose `.git` is a file, a linked worktree or a
 * submodule, reads as not known complete.
 */
export function completeHistory(repoDir: string): boolean {
  const gitDir = join(repoDir, ".git");
  try {
    return statSync(gitDir).isDirectory() && !existsSync(join(gitDir, "shallow"));
  } catch {
    return false;
  }
}

/**
 * Whether commit `ancestor` is in the history of commit `descendant`, both
 * full commit ids, never a ref that can move (docs/task-record.md, "A tag
 * wait"). Each answer is kept, so a later look asks git only of a
 * pair it has not answered: "not an ancestor" only from git's own exit 1 in
 * a folder with complete history, never from another failure, which reads
 * as not held this time and is asked again.
 */
export async function holds(
  repoDir: string,
  ancestor: string,
  descendant: string,
  kept: KeptAncestry = keptAncestry,
): Promise<boolean> {
  const key = `${repoDir}\0${ancestor}\0${descendant}`;
  const known = kept.get(key);
  if (known !== undefined) return known;
  return git(repoDir, ["merge-base", "--is-ancestor", ancestor, descendant], {
    env: NO_LAZY_FETCH,
  }).then(
    () => {
      kept.keep(key, true);
      return true;
    },
    (caught: unknown) => {
      if ((caught as { code?: unknown } | undefined)?.code === 1 && completeHistory(repoDir))
        kept.keep(key, false);
      return false;
    },
  );
}

/**
 * Which of `tips` hold `commit` in their history, a tip holding itself, from
 * one `git rev-list --ancestry-path` over them all instead of a
 * `merge-base --is-ancestor` for each: a look that met a new merge or tag
 * asked git once per tag, thousands of processes at a start (INF-15439).
 * Undefined when the folder's history is not complete, where a missing
 * parent hides a path, or when git fails: then only `holds` answers. Every
 * commit must be one the folder holds.
 */
export async function tipsHolding(
  repoDir: string,
  commit: string,
  tips: readonly string[],
): Promise<Set<string> | undefined> {
  if (!completeHistory(repoDir)) return undefined;
  const others = [...new Set(tips)].filter((tip) => tip !== commit);
  const held = new Set(tips.filter((tip) => tip === commit));
  if (others.length === 0) return held;
  // Read from stdin: a project with thousands of tags would pass the argument limit.
  const listed = await git(repoDir, ["rev-list", "--ancestry-path", "--stdin"], {
    input: `${[...others, `^${commit}`].join("\n")}\n`,
    env: NO_LAZY_FETCH,
  }).catch(() => undefined);
  if (listed === undefined) return undefined;
  const descendants = new Set(listed.split("\n"));
  for (const tip of others) if (descendants.has(tip)) held.add(tip);
  return held;
}

/**
 * Fetches the commits of origin's tags `names` into the folder's objects,
 * creating no tag or branch; the caller runs it as one of the folder's
 * fetches (`WorkspaceService.oneFetchAtATime`).
 */
export async function fetchTagCommits(
  repoDir: string,
  names: readonly string[],
  timeoutMs = REMOTE_TIMEOUT_MS,
): Promise<void> {
  const refs = names.map((name) => `refs/tags/${name}`);
  await git(
    repoDir,
    ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", ...refs],
    {
      timeoutMs,
      env: NO_PROMPT,
    },
  );
}
