import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import type { BatchChange } from "@shared/batches";
import { fetchFailureKind } from "../workspace/fetchFailure";
import { APP_GIT_IDENTITY, generatedPaths, git, REMOTE_TIMEOUT_MS } from "../workspace/git";

const CONFLICT = 1;
type Endpoint = { head: string; base: string };
export type StackReplay = { original: Endpoint; steps: Endpoint[] };

/**
 * A commit with `ours`'s tree whose only parent is `base`, so merging a
 * branch built on `base` onto it applies just that branch's difference from
 * `base`, as a cherry-pick does: their merge base is `base` itself. Each of
 * `more` is a parent beside it. It needs no newer git than
 * `merge-tree --write-tree` does.
 */
export async function rebased(
  repoDir: string,
  ours: string,
  base: string,
  ...more: string[]
): Promise<string> {
  return git(repoDir, [
    ...APP_GIT_IDENTITY,
    "commit-tree",
    `${ours}^{tree}`,
    ...[base, ...more].flatMap((parent) => ["-p", parent]),
    "-m",
    "batch",
  ]);
}

/**
 * `ours` as a commit that holds `base` too, so merging a branch built on
 * `base` onto it applies just the work that is the branch's own. `rebased`
 * says `base` is all the two share, which is wrong once the branch was brought
 * up to date after `base`: the default branch's commits it merged then count
 * as its own, clash with what that branch made of the same lines later, and
 * bring back what it took out. `ours` stays a parent, so git reads every
 * commit both hold as shared.
 */
export async function holdingBase(repoDir: string, ours: string, base: string): Promise<string> {
  return rebased(repoDir, ours, base, ours);
}

export async function mergedTree(
  repoDir: string,
  ours: string,
  theirs: string,
): Promise<string | null> {
  try {
    return await git(repoDir, ["merge-tree", "--write-tree", "--no-messages", ours, theirs]);
  } catch (caught) {
    if ((caught as { code?: unknown }).code === CONFLICT) return null;
    throw caught;
  }
}

/** `mergedTree`, where a clash is no refusal: git's own tree, its clash markers left in the clashing files. */
export async function markedTree(repoDir: string, ours: string, theirs: string): Promise<string> {
  return (await markedMerge(repoDir, ours, theirs)).tree;
}

/** A file as one version holds it. */
export type VersionFile = { mode: string; object: string };

/**
 * A file two sides' merge clashed in, as the version they share and each side holds it. Git
 * follows a file a side moved, so each may hold it at a path of its own.
 */
type Clash = { shared?: VersionFile; ours?: VersionFile; theirs?: VersionFile };

/** `markedTree`, with each file that clashed, by its path there. */
export async function markedMerge(
  repoDir: string,
  ours: string,
  theirs: string,
): Promise<{ tree: string; clashing: Map<string, Clash> }> {
  const args = ["merge-tree", "--write-tree", "--no-messages", "-z", ours, theirs];
  const output = await git(repoDir, args, { trim: false }).catch((caught: unknown) => {
    const { code, stdout } = caught as { code?: unknown; stdout?: unknown };
    if (code !== CONFLICT) throw caught;
    return String(stdout);
  });
  const [tree, ...entries] = output.split("\0").filter(Boolean);
  const clashing = new Map<string, Clash>();
  for (const entry of entries) {
    const at = entry.indexOf("\t");
    const [mode = "", object = "", stage] = entry.slice(0, at).split(" ");
    const path = entry.slice(at + 1);
    const side = stage === "1" ? "shared" : stage === "2" ? "ours" : "theirs";
    clashing.set(path, { ...clashing.get(path), [side]: { mode, object } });
  }
  return { tree: tree as string, clashing };
}

/** A merge's tree, and the clashing files it settled by keeping `ours`'s copy (`settledTree`). */
export type Settled = { tree: string; kept: string[] };

/**
 * `mergedTree`, where a project whose batches regenerate (`regenerates`)
 * settles a clash only in files it marks generated (docs/forge.md, "A clash
 * only in generated files"): when every clashing path is marked
 * `linguist-generated` by both `ours`'s and `theirs`'s `.gitattributes` and is
 * a file on both sides, those paths keep `ours`'s whole copy and every other
 * path is git's merge, since the batch's generated commit writes them again.
 * A deletion, a rename, a path marked on one side alone or any other clashing
 * path stays a clash, null, as does every clash where the project's batches never
 * regenerated: a file kept stale there would merge stale.
 */
export async function settledTree(
  repoDir: string,
  ours: string,
  theirs: string,
  regenerates: boolean | undefined,
): Promise<Settled | null> {
  if (!regenerates) {
    const tree = await mergedTree(repoDir, ours, theirs);
    return tree === null ? null : { tree, kept: [] };
  }
  let output: string;
  try {
    const clean = await git(
      repoDir,
      ["merge-tree", "--write-tree", "-z", "--name-only", ours, theirs],
      { trim: false },
    );
    return { tree: clean.split("\0")[0] as string, kept: [] };
  } catch (caught) {
    if ((caught as { code?: unknown }).code !== CONFLICT) throw caught;
    output = String((caught as { stdout?: unknown }).stdout ?? "");
  }
  const clash = clashOf(output);
  if (!clash) return null;
  const { merged, paths } = clash;
  const [marked, theirsMarked] = await Promise.all([
    generatedPaths(repoDir, ours, paths),
    generatedPaths(repoDir, theirs, paths),
  ]);
  if (!paths.every((path) => marked.has(path) && theirsMarked.has(path))) return null;
  const [kept, theirsFiles] = await Promise.all([
    files(repoDir, ours, paths),
    files(repoDir, theirs, paths),
  ]);
  if (!paths.every((path) => kept.has(path) && theirsFiles.has(path))) return null;
  const index = resolve(
    repoDir,
    await git(repoDir, [
      "rev-parse",
      "--git-path",
      `infinitary-settled-${randomUUID().slice(0, 8)}.index`,
    ]),
  );
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(repoDir, ["read-tree", merged], { env });
    await git(
      repoDir,
      [
        "update-index",
        "--add",
        ...paths.flatMap((path) => ["--cacheinfo", `${kept.get(path)},${path}`]),
      ],
      { env },
    );
    return { tree: await git(repoDir, ["write-tree"], { env }), kept: paths };
  } finally {
    await rm(index, { force: true });
  }
}

/**
 * The kinds of git's merge messages a settled clash may carry: a file merged, or its lines or
 * bytes clashing. Any other kind, such as a deletion, a rename or a file moved by a directory
 * rename, stays a clash, as does a conflict that lists no file, which git's manual says is not
 * a clean merge.
 */
// i18n-exempt: git's stable message kinds, read from its output and never shown to a person
const SETTLEABLE = new Set(["Auto-merging", "CONFLICT (contents)", "CONFLICT (binary)"]);

/**
 * The merged tree and the clashing paths of a conflicted `merge-tree -z --name-only` answer,
 * read as git documents it: the tree, each clashing path, an empty field, then each message as
 * its path count, its paths, its kind and its words. Undefined when the clash is no settleable
 * one (`SETTLEABLE`).
 */
function clashOf(output: string): { merged: string; paths: string[] } | undefined {
  const fields = output.split("\0");
  const merged = fields[0];
  const end = fields.indexOf("", 1);
  if (!merged || end < 0) return undefined;
  const paths = [...new Set(fields.slice(1, end))].sort();
  if (paths.length === 0) return undefined;
  for (let place = end + 1; place < fields.length - 1; ) {
    const count = Number(fields[place]);
    if (!Number.isInteger(count) || count < 1) return undefined;
    const kind = fields[place + count + 1];
    if (kind === undefined || !SETTLEABLE.has(kind)) return undefined;
    place += count + 3;
  }
  return { merged, paths };
}

/**
 * Each of `paths` that `at` holds as a regular file, with its `mode,object`: a
 * directory, a link or a submodule there is no copy to keep.
 */
async function files(
  repoDir: string,
  at: string,
  paths: readonly string[],
): Promise<Map<string, string>> {
  const listed = await git(repoDir, ["ls-tree", "-z", "--full-tree", at, "--", ...paths], {
    env: { GIT_LITERAL_PATHSPECS: "1" },
    trim: false,
  });
  const found = new Map<string, string>();
  for (const entry of listed.split("\0")) {
    const match = /^(100644|100755) blob ([0-9a-f]+)\t(.*)$/s.exec(entry);
    if (match) found.set(match[3] as string, `${match[1]},${match[2]}`);
  }
  return found;
}

/** Intermediate bases without an admission of their own need an independent default-branch boundary. */
export async function verifiedStackReplay(
  dir: string,
  child: string,
  replay: StackReplay,
  defaultTip: string,
): Promise<boolean> {
  if (!replay.steps.length) return false;
  const exact = (sha: string) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha);
  if (
    ![
      child,
      replay.original.head,
      replay.original.base,
      ...replay.steps.flatMap((s) => [s.head, s.base]),
    ].every(exact)
  )
    return false;
  try {
    let previous = replay.original;
    await git(dir, ["merge-base", "--is-ancestor", previous.base, previous.head]);
    await git(dir, ["merge-base", "--is-ancestor", previous.head, child]);
    for (const [index, next] of replay.steps.entries()) {
      if (
        index < replay.steps.length - 1 &&
        (await git(dir, ["merge-base", "--all", next.head, defaultTip])) !== next.base
      )
        return false;
      await git(dir, ["merge-base", "--is-ancestor", next.base, next.head]);
      const actual = await mergedTree(
        dir,
        await rebased(dir, next.base, previous.base),
        previous.head,
      );
      if (actual !== (await git(dir, ["rev-parse", `${next.head}^{tree}`]))) return false;
      previous = next;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * An interrupted remote read says nothing about the branch. Abort the combine
 * so the next pass reads again without leaving a change out for a slow remote.
 */
export function unread(caught: unknown): null {
  if ((caught as { killed?: unknown }).killed === true) throw caught;
  return null;
}

/**
 * One read from where the project lives, tried once more when the time limit cut it: a single
 * slow answer otherwise ended a whole pass, and the pass after it read everything again.
 */
export async function readRemote(
  repoDir: string,
  args: readonly string[],
  timeoutMs = REMOTE_TIMEOUT_MS,
): Promise<string> {
  const read = () => git(repoDir, [...args], { env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs });
  return read().catch((caught: unknown) => {
    if (fetchFailureKind(caught) !== "timeout") throw caught;
    return read();
  });
}

/**
 * The commit `ref` names where the project lives, fetched into `into`, or null once that
 * place says it holds no such ref. git fails a dropped connection and a missing ref with the
 * same exit code, so only a listing that leaves the ref out reads it gone: a ref still listed
 * is fetched once more, and a failed listing or second fetch fails the pass.
 */
export async function fetchedCommit(input: {
  repoDir: string;
  remote: string;
  ref: string;
  into: string;
  timeoutMs?: number | undefined;
}): Promise<string | null> {
  const { repoDir, remote, ref, into, timeoutMs } = input;
  const read = async () => {
    await readRemote(
      repoDir,
      ["fetch", "--quiet", "--no-tags", remote, `+${ref}:${into}`],
      timeoutMs,
    );
    return git(repoDir, ["rev-parse", "--verify", `${into}^{commit}`]);
  };
  return read().catch(async (caught: unknown) => {
    unread(caught);
    const listed = await readRemote(repoDir, ["ls-remote", "--refs", "--", remote, ref], timeoutMs);
    return listed ? read() : null;
  });
}

/** One remote advertisement rechecks the exact carrier refs together, including a fork's pull ref. */
export async function stackRefsStand(
  dir: string,
  remote: string,
  entries: readonly Pick<BatchChange, "head" | "branch" | "fork" | "number">[],
  timeoutMs = REMOTE_TIMEOUT_MS,
) {
  const refs = entries.map((c) =>
    c.fork === undefined ? `refs/heads/${c.branch}` : `refs/pull/${c.number}/head`,
  );
  const list = () => readRemote(dir, ["ls-remote", "--refs", "--", remote, ...refs], timeoutMs);
  // A listing answers a missing ref with no row, so a failure says nothing about any ref.
  const listed = await list().catch((caught: unknown) => {
    unread(caught);
    return list();
  });
  const advertised = new Set(listed.split("\n"));
  return entries.every((c, i) => advertised.has(`${c.head}\t${refs[i]}`));
}
