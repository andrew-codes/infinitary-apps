import { git } from "../workspace/git";
import { mergedTree, rebased, unread } from "./stackReplay";

/**
 * The default branch commit, up to `tip`, that landed `version`: the oldest
 * under `subject`, the one the batch gave that change's commit, whose own
 * difference is the last work `version` holds, so taking it out of `version`
 * leaves exactly the files of a commit `version` builds on. Undefined when no
 * commit there reads so.
 *
 * `version` may have been built on a batch's version, which holds other
 * changes' commits the default branch took as new ones: merging all of
 * `version` back then clashes, though its own work landed. Neither half is
 * enough alone. A change merged ahead of it under the same subject is under
 * `version`'s own work, never the last of it, and a commit of the default
 * branch its crewmate copied on top is not under its subject.
 */
export async function ownLanding(
  repoDir: string,
  version: string,
  subject: string,
  tip: string,
): Promise<string | undefined> {
  const from = await git(repoDir, ["merge-base", version, tip]).catch(unread);
  if (!from) return undefined;
  const listed = await git(repoDir, [
    "log",
    "--reverse",
    "--min-parents=1",
    "--format=%H%x00%s",
    `${from}..${tip}`,
  ]);
  const named = listed.split("\n").flatMap((line) => {
    const [commit, said] = line.split("\0");
    return commit && said === subject ? [commit] : [];
  });
  if (named.length === 0) return undefined;
  const under = await git(repoDir, ["log", "--format=%T", version, "--not", `${from}^@`]);
  const trees = new Set(under.split("\n"));
  // A commit whose work leaves the version as it is says nothing about where that version landed.
  trees.delete(await git(repoDir, ["rev-parse", `${version}^{tree}`]));
  for (const commit of named) {
    const without = await mergedTree(
      repoDir,
      await rebased(repoDir, version, commit),
      await rebased(repoDir, `${commit}^`, commit),
    );
    if (without !== null && trees.has(without)) return commit;
  }
  return undefined;
}
