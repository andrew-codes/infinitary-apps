import { git } from "./git";

/** Every stash the repository holds, newest first. One it cannot read fails the caller, which may be about to delete the folder. */
export async function stashesOf(gitDir: string): Promise<string[]> {
  const newest = await git(gitDir, ["for-each-ref", "--format=%(objectname)", "refs/stash"]);
  if (!newest) return [];
  // Named as a revision by "--": in the git folder, `refs/stash` is a file too.
  const all = await git(gitDir, ["reflog", "show", "--format=%H", "refs/stash", "--"]);
  return all ? all.split("\n") : [newest];
}
