import type { BatchMember } from "@shared/batches";
import { git } from "../workspace/git";
import { commit, outsideMerge } from "./combine";

/**
 * `members`' commits written again in order on `onto`, with none merged again: each with the tree
 * `trees` names for it (`carriedTrees`), or else the files it holds, where `onto` holds the files
 * they stood on before or only a member's story words changed.
 */
export async function recommitted(input: {
  repoDir: string;
  onto: string;
  members: readonly BatchMember[];
  trees?: readonly string[];
  /** The commits' date (epoch ms). */
  at: number;
  /** The ref that keeps the last one. */
  keep: string;
}): Promise<BatchMember[]> {
  const { repoDir, at } = input;
  let head = input.onto;
  const written: BatchMember[] = [];
  for (const [index, member] of input.members.entries()) {
    const tree = input.trees?.[index] ?? `${member.commit}^{tree}`;
    head =
      member.fork !== undefined
        ? await outsideMerge(repoDir, tree, head, member, at)
        : await commit(repoDir, tree, head, member, at, member.credit);
    written.push({ ...member, commit: head });
  }
  await git(repoDir, ["update-ref", input.keep, head]);
  return written;
}

/**
 * The tree of each of `commits`, which stand on `from` one on the other, carried onto `onto`: what
 * it changed since `from`, merged there, all in one git process. They end before the first that
 * clashes there or that adds nothing any more, and are none where git cannot answer, as one older
 * than 2.40 cannot, so the caller tries those changes one at a time instead.
 */
export async function carriedTrees(
  repoDir: string,
  from: string,
  onto: string,
  commits: readonly string[],
): Promise<string[]> {
  const [first, trees] = await Promise.all([
    git(repoDir, ["rev-parse", `${onto}^{tree}`]),
    cleanTrees(
      repoDir,
      commits.map((commit) => `${from} -- ${onto} ${commit}`),
    ),
  ]);
  const same = trees.findIndex((tree, index) => tree === (trees[index - 1] ?? first));
  return same < 0 ? trees : trees.slice(0, same);
}

/**
 * How many of `carried`, from the first, hold all of their own version: merging it in again changes
 * nothing. Two changes that made one same edit combined it once, in the first one's commit, so
 * carrying the second away from the first loses that edit without a clash.
 */
export async function wholeVersions(
  repoDir: string,
  carried: readonly { commit: string; tree: string; head: string }[],
): Promise<number> {
  if (!carried.length) return 0;
  const trees = await cleanTrees(
    repoDir,
    carried.map(({ commit, head }) => `${commit} ${head}`),
  );
  const short = carried.findIndex(({ tree }, index) => trees[index] !== tree);
  return short < 0 ? carried.length : short;
}

/**
 * Which of `heads` edited a file that reads otherwise on `onto` than on `from`. Only such a version
 * can lose a part by being carried from one to the other, so only these need `wholeVersions`,
 * whose merges take seconds in all where many changes edited the same large files.
 */
export async function editedWhereMoved(
  repoDir: string,
  from: string,
  onto: string,
  heads: readonly string[],
): Promise<Set<string>> {
  if (!heads.length) return new Set();
  const read = await Promise.all([
    git(repoDir, ["diff", "--name-only", "--no-renames", "-z", from, onto], { trim: false }),
    // A merge names each file it settled otherwise than git would, one it kept whole from its own
    // side against the other's edit included.
    git(
      repoDir,
      [
        ...["log", "--stdin", "-z", "--format=%x01%H%x20%P%x02", "--name-only", "--no-renames"],
        ...["--diff-merges=remerge", `^${onto}`],
      ],
      { input: `${heads.join("\n")}\n`, trim: false },
    ),
  ]).catch(() => undefined);
  // Git lists none where this clone lost one of them; `wholeVersions` reads none then either, so
  // all of them are tried again.
  if (!read) return new Set(heads);
  const [differing, history] = read;
  const moved = new Set(differing.split("\0").filter(Boolean));
  const commits = new Map(
    history
      .split("\x01")
      .slice(1)
      .map((entry) => {
        const [ids = "", names = ""] = entry.split("\x02");
        const [id = "", ...parents] = ids.split(" ").filter(Boolean);
        // Git says nothing of a merge of more than two parents.
        const edited =
          parents.length > 2 ||
          names.split("\0").some((path) => moved.has(path.replace(/^\n/, "")));
        return [id, { parents, edited }] as const;
      }),
  );
  const edits = (head: string) => {
    const seen = new Set([head]);
    for (const id of seen) {
      const commit = commits.get(id);
      if (commit?.edited) return true;
      for (const parent of commit?.parents ?? []) seen.add(parent);
    }
    return false;
  };
  return new Set(heads.filter(edits));
}

/** The tree of each of `merges` (`merge-tree --stdin` lines) up to the first that clashes. */
async function cleanTrees(repoDir: string, merges: readonly string[]): Promise<string[]> {
  const output = await git(repoDir, ["merge-tree", "--stdin", "--name-only", "--no-messages"], {
    input: merges.map((merge) => `${merge}\n`).join(""),
    trim: false,
  }).catch(() => "");
  // Each merge reads `status NUL tree NUL`, a clash's paths each ending in NUL, then one NUL. The
  // walk ends at the first clash, so only that shape without paths is ever read past.
  const fields = output.split("\0");
  const trees: string[] = [];
  for (let at = 0; trees.length < merges.length; at += 3) {
    const [status, tree] = [fields[at], fields[at + 1]];
    if (status !== "1" || !tree) break;
    trees.push(tree);
  }
  return trees;
}

/** Whether two versions this clone holds have the same files. */
export async function sameFiles(repoDir: string, first: string, second: string): Promise<boolean> {
  const [one, other] = (
    await git(repoDir, ["rev-parse", `${first}^{tree}`, `${second}^{tree}`])
  ).split("\n");
  return one === other;
}
