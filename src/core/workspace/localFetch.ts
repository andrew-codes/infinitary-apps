import { git } from "./git";

/** Reads what a repository holds itself: a partial clone asks its remote for nothing. */
export const NO_LAZY_FETCH = { GIT_NO_LAZY_FETCH: "1" };

/**
 * Fetches `refspecs` from the repository at `from` into the one at `to`,
 * both on this computer. It is always asked from the side that takes: a push
 * to the folder a clone's remote names also writes that remote's tracking
 * ref in the clone on some git versions. Protocol v2 lets a fetch ask for
 * any object, a tree on no ref included, while v0, which a person's git
 * config may pin, refuses one no ref advertises, and git hands no -c setting
 * to a local fetch's upload-pack, so v2 is asked for here.
 */
export async function localFetch(
  to: string,
  from: string,
  refspecs: readonly string[],
): Promise<void> {
  if (refspecs.length === 0) return;
  await git(to, [
    "-c",
    "protocol.version=2",
    "fetch",
    "--quiet",
    "--no-tags",
    "--no-write-fetch-head",
    "--no-recurse-submodules",
    "--no-auto-maintenance",
    from,
    ...refspecs,
  ]);
}

/** Those of `objects` the repository does not hold. */
export async function lacking(repo: string, objects: readonly string[]): Promise<string[]> {
  if (!objects.length) return [];
  const told = await git(repo, ["cat-file", "--batch-check=%(objecttype)"], {
    env: NO_LAZY_FETCH,
    input: objects.map((object) => `${object}\n`).join(""),
  });
  return told.split("\n").flatMap((line) => /^([0-9a-f]+) missing$/.exec(line)?.[1] ?? []);
}
