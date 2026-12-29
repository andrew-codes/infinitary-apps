import { APP_GIT_IDENTITY, git } from "./git";
import { withTree } from "./taskClone";

/**
 * Writes the commit a closing task's unmerged work is kept in
 * (`WorkspaceService.keepUnlandedWork`) and points the task's kept ref at it.
 */
export async function saveKeptCommit(
  copy: { cwd: string; repoDir: string; branch: string; taskId: string },
  save: {
    tree: string;
    /** Each parent as `git commit-tree` takes it: `-p`, then the commit. */
    parents: readonly string[];
    ref: string;
    unlandedCommits: number;
    /** The tree was written in the working copy, so a clone's is not in the project yet. */
    dirty: boolean;
  },
): Promise<string> {
  const { cwd, repoDir, branch, taskId } = copy;
  const { tree, parents, ref, unlandedCommits, dirty } = save;
  const held =
    [
      unlandedCommits > 0 ? `${unlandedCommits} unlanded commit(s)` : "",
      dirty ? "uncommitted edits" : "",
    ]
      .filter(Boolean)
      .join(" and ") || "nothing unlanded";
  const write = async () => {
    const sha = await git(repoDir, [
      ...APP_GIT_IDENTITY,
      "commit-tree",
      tree,
      ...parents,
      "-m",
      `keep work of task ${taskId}${branch ? ` (${branch})` : ""}`,
      "-m",
      `Saved when the task closed and its working copy was removed: ${held}.`,
    ]);
    await git(repoDir, ["update-ref", "-m", `keep task ${taskId}`, ref, sha]);
    return sha;
  };
  return dirty ? withTree(cwd, tree, write) : write();
}
