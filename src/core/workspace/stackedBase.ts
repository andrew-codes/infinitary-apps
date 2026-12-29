import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { COMMITS_UNDER_READ } from "@shared/work";
import { isAncestor } from "./changeReading";
import { APP_GIT_EMAIL, APP_GIT_NAME, git } from "./git";

/** A version a merge approval covers, and the commit its merge put on the branch it went into, once it merged. */
export type ApprovedVersion = { head: string; landed?: string | undefined };

type Listed = {
  sha: string;
  parents: string[];
  /** What a rebase and a cherry-pick keep of a commit: its author, when it was written and its subject. */
  mark: string;
};

/**
 * The commit a stacked change's own lines are counted from: the default
 * branch as the change took it (`fork`), with the batch it was rebuilt on and
 * each approved version under it (`versions`) merged in. A version under the
 * head that already holds the fork is that commit itself. Otherwise the change
 * took newer commits from the default branch after it, or was rebased with
 * that work replayed, and no commit under the head holds both, so git merges
 * them into one that no branch names.
 *
 * Lines written to settle a clash between them stay in the count: the merge
 * keeps the default branch's side of clashing lines, and whoever made the
 * change wrote what the head holds instead (`settled` has the clashing files).
 *
 * A version whose merge the change took in is on the default branch as the
 * change has it, where later commits may have moved or removed it, so it is
 * not merged in a second time, by itself or under a version built on it.
 */
export async function stackedBase(
  repoDir: string,
  read: {
    head: string;
    /** The ref the change is measured against (`reviewDiffBase`), and where the head left it. */
    main: string;
    fork: string;
    batch?: string;
    versions: readonly ApprovedVersion[];
  },
): Promise<string> {
  const { head, fork, batch, versions } = read;
  let base = batch ? await joined(repoDir, fork, batch, { head, landed: [] }) : fork;
  const landings = versions.flatMap(({ landed }) => landed ?? []);
  const took = await heldIn(repoDir, [...new Set(landings)], base);
  const landed = versions.flatMap((each) =>
    each.landed && took.has(each.landed) ? [each.head] : [],
  );
  for (const next of await versionsUnder(repoDir, read, landed))
    if (!landed.includes(next)) base = await joined(repoDir, base, next, { head, landed });
  return base;
}

/** Which of `commits` are part of `at`. A commit that is not here reads as no part of it. */
async function heldIn(
  repoDir: string,
  commits: readonly string[],
  at: string,
): Promise<Set<string>> {
  const here = await present(repoDir, commits);
  if (!here.length) return new Set();
  const outside = new Set((await git(repoDir, ["rev-list", ...here, `^${at}`])).split("\n"));
  return new Set(here.filter((commit) => !outside.has(commit)));
}

/**
 * Those of `versions` whose work is under the head, nearest first: by their
 * own ids, or replayed by a rebase, which gives every commit a new one.
 */
async function versionsUnder(
  repoDir: string,
  { head, main, versions }: { head: string; main: string; versions: readonly ApprovedVersion[] },
  landed: readonly string[],
): Promise<string[]> {
  const named = [...new Set(versions.map((version) => version.head))];
  if (!named.length) return [];
  const under = await listed(repoDir, [
    `--max-count=${COMMITS_UNDER_READ}`,
    `${head}^@`,
    `^${main}`,
  ]);
  const ids = placesOf(under);
  const found = under.filter(({ sha }) => named.includes(sha)).map(({ sha }) => sha);
  const others = named.filter((version) => !ids.has(version));
  if (!others.length) return found;
  // Walked together once: a project may have hundreds of approved versions, most of them in no way under this one.
  const beside = await listed(repoDir, ["--ignore-missing", ...others, `^${main}`, `^${head}`]);
  const apart = placesOf(beside);
  if (under.length === COMMITS_UNDER_READ)
    for (const version of await present(
      repoDir,
      others.filter((other) => !apart.has(other)),
    ))
      if (await isAncestor(repoDir, version, head)) found.push(version);

  const taken = new Set(reachable(under, ids, found).map(({ sha }) => sha));
  const replays = new Map<string, { sha: string; place: number }>();
  for (const [place, commit] of under.entries())
    if (commit.parents.length < 2 && !taken.has(commit.sha) && !replays.has(commit.mark))
      replays.set(commit.mark, { sha: commit.sha, place });
  if (!beside.some(({ mark }) => replays.has(mark))) return found;
  const candidates = others
    .flatMap((version) => {
      const own = reachable(beside, apart, [version]).filter(({ parents }) => parents.length < 2);
      // A rebase keeps no merge commit, so a version that ends in one was replayed up to the commit before it.
      const last = own[0] && replays.get(own[0].mark);
      return last ? [{ version, own, last }] : [];
    })
    .sort((a, b) => a.last.place - b.last.place);
  for (const { version, own, last } of candidates) {
    // Already in a nearer version: an earlier version of the same work, or a change that one was built on.
    if (taken.has(last.sha) || !(await holdsAll(repoDir, last.sha, version, landed))) continue;
    found.push(version);
    for (const { mark } of own) {
      const replay = replays.get(mark);
      if (replay) taken.add(replay.sha);
    }
  }
  return found;
}

/** The commits `args` select, each before the ones it builds on. */
async function listed(repoDir: string, args: readonly string[]): Promise<Listed[]> {
  const said = await git(repoDir, [
    "log",
    "--topo-order",
    "--no-show-signature",
    "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%s",
    ...args,
  ]);
  return said
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", parents = "", ...mark] = line.split("\0");
      return { sha, parents: parents.split(" ").filter(Boolean), mark: mark.join("\0") };
    });
}

async function present(repoDir: string, commits: readonly string[]): Promise<string[]> {
  if (!commits.length) return [];
  return (await git(repoDir, ["rev-list", "--ignore-missing", "--no-walk", ...commits]))
    .split("\n")
    .filter(Boolean);
}

/** Each listed commit's place in the list. */
const placesOf = (commits: readonly Listed[]) =>
  new Map(commits.map(({ sha }, place) => [sha, place] as const));

/** Those of the listed commits that are one of `from` or under one, in the list's order. */
function reachable(
  commits: readonly Listed[],
  places: ReadonlyMap<string, number>,
  from: readonly string[],
): Listed[] {
  const reached = new Set<number>();
  const next = [...from];
  for (let sha = next.pop(); sha !== undefined; sha = next.pop()) {
    const place = places.get(sha);
    if (place === undefined || reached.has(place)) continue;
    reached.add(place);
    next.push(...(commits[place] as Listed).parents);
  }
  return [...reached].sort((a, b) => a - b).map((place) => commits[place] as Listed);
}

/**
 * Whether `at` holds all of `version`'s work, not only the commit they share:
 * merging the version into it changes no file, apart from the files whose
 * clash the rebase settled. The work of `landed` under the version is not
 * looked for there, since the default branch has it.
 */
async function holdsAll(
  repoDir: string,
  at: string,
  version: string,
  landed: readonly string[],
): Promise<boolean> {
  const merged = await mergeOf(repoDir, await holding(repoDir, at, version, landed), version);
  if (!merged) return false;
  const changed = await git(
    repoDir,
    ["diff-tree", "-r", "-z", "--name-only", "--no-renames", at, merged.tree],
    { trim: false },
  );
  return changed
    .split("\0")
    .filter(Boolean)
    .every((path) => merged.clashing.has(path));
}

/** One commit holding both, each clash `settled`; `ours` alone where this git cannot settle one. */
async function joined(
  repoDir: string,
  ours: string,
  theirs: string,
  { head, landed }: { head: string; landed: readonly string[] },
): Promise<string> {
  if (await isAncestor(repoDir, theirs, ours)) return ours;
  if (await isAncestor(repoDir, ours, theirs)) return theirs;
  const into = await holding(repoDir, ours, theirs, landed);
  let merged = await mergeOf(repoDir, into, theirs, ["-X", "ours"]);
  if (!merged) {
    // Git before 2.43 takes no strategy option here, so it joins only what does not clash.
    merged = await mergeOf(repoDir, into, theirs);
    if (!merged || merged.clashing.size) return ours;
  }
  return commitOf(repoDir, await settled(repoDir, merged, head), [into, theirs]);
}

/**
 * `ours`, made to say it holds each of `landed` that `theirs` is built on. A
 * squash merge names none of the commits it merged, so without this git would
 * merge their work in again, what `ours` has since removed of it included.
 */
async function holding(
  repoDir: string,
  ours: string,
  theirs: string,
  landed: readonly string[],
): Promise<string> {
  const under = await heldIn(repoDir, landed, theirs);
  return under.size ? commitOf(repoDir, `${ours}^{tree}`, [ours, ...under]) : ours;
}

/**
 * A merge's tree without the clashing files that `head` does not hold. Where
 * one side deleted a file the other edited, git keeps the edited file whichever
 * side is to win, and a change that settled it by the deletion deleted nothing
 * of its own.
 */
async function settled(
  repoDir: string,
  { tree, clashing }: { tree: string; clashing: ReadonlySet<string> },
  head: string,
): Promise<string> {
  if (!clashing.size) return tree;
  const listed = await git(
    repoDir,
    ["ls-tree", "-z", "--name-only", "--full-tree", head, "--", ...clashing],
    { env: { GIT_LITERAL_PATHSPECS: "1" }, trim: false },
  );
  const kept = new Set(listed.split("\0"));
  const gone = [...clashing].filter((path) => !kept.has(path));
  if (!gone.length) return tree;
  const index = resolve(
    repoDir,
    await git(repoDir, [
      "rev-parse",
      "--git-path",
      `infinitary-stacked-${randomUUID().slice(0, 8)}.index`,
    ]),
  );
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(repoDir, ["read-tree", tree], { env });
    // Mode 0 takes a path out; `--force-remove` refuses a clone with no work tree, as another computer's is.
    await git(repoDir, ["update-index", "-z", "--index-info"], {
      env,
      input: gone.map((path) => `0 ${"0".repeat(tree.length)}\t${path}\0`).join(""),
    });
    return await git(repoDir, ["write-tree"], { env });
  } finally {
    await rm(index, { force: true });
  }
}

function commitOf(repoDir: string, tree: string, parents: readonly string[]): Promise<string> {
  // i18n-exempt: the message of a commit no branch names, never shown to a person
  return git(
    repoDir,
    [
      "commit-tree",
      tree,
      ...parents.flatMap((sha) => ["-p", sha]),
      "-m",
      "a stacked change's base",
    ],
    { env: SAME_EVERY_TIME },
  );
}

/** The commit's id is kept with the count, so one reading must name it as the last did, on any computer. */
const SAME_EVERY_TIME = {
  GIT_AUTHOR_NAME: APP_GIT_NAME,
  GIT_AUTHOR_EMAIL: APP_GIT_EMAIL,
  GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
  GIT_COMMITTER_NAME: APP_GIT_NAME,
  GIT_COMMITTER_EMAIL: APP_GIT_EMAIL,
  GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
};

/** Git's merge of two commits, written to no branch; undefined where this git takes no such merge. */
async function mergeOf(
  repoDir: string,
  ours: string,
  theirs: string,
  options: readonly string[] = [],
): Promise<{ tree: string; clashing: Set<string> } | undefined> {
  let said: string;
  try {
    said = await git(
      repoDir,
      [
        "merge-tree",
        "--write-tree",
        "--allow-unrelated-histories",
        "--no-messages",
        "--name-only",
        "-z",
        ...options,
        ours,
        theirs,
      ],
      { trim: false },
    );
  } catch (caught) {
    const { code, stdout } = caught as { code?: unknown; stdout?: unknown };
    if (code === 129) return undefined;
    if (code !== 1) throw caught;
    said = String(stdout ?? "");
  }
  const [tree = "", ...clashing] = said.split("\0").filter(Boolean);
  return tree ? { tree, clashing: new Set(clashing) } : undefined;
}
