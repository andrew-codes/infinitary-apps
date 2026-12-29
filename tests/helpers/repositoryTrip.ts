import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git";

export const formats = ["sha1", "sha256"] as const;

/** A host exposes branches and tags, a bundle every ref, and only a working copy its index. */
export async function repositoryTrip(repo: string) {
  const run = (...args: string[]) => git(repo, [...APP_GIT_IDENTITY, ...args]);
  const main = await run("rev-parse", "HEAD");
  await run("tag", "v1");
  await run("branch", "docs");
  await run("update-ref", "refs/remotes/origin/main", main);
  await run("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  await run("notes", "add", "-m", "Reviewed change");
  const file = join(repo, "draft.md");
  writeFileSync(file, "First draft\n");
  await run("add", "draft.md");
  await run("stash", "push", "-q");
  const dropped = await run("commit-tree", "HEAD^{tree}", "-p", main, "-m", "Superseded draft");
  await run("update-ref", "refs/heads/docs", dropped);
  await run("update-ref", "refs/heads/docs", main);
  return {
    main,
    dropped,
    refs: await refsOf(repo),
    format: await run("rev-parse", "--show-object-format"),
  };
}

export function refsOf(repo: string) {
  return git(repo, ["for-each-ref", "--format=%(refname) %(objectname) %(symref)"]);
}
