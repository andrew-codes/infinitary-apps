import { join } from "node:path";
import { chmod, lstat, readdir, rename, rm } from "./plainFs";

/**
 * Deletes a folder or file past whatever in it refuses removal; the answer
 * is the refusals. Node's recursive `rm` answers at the first refusal with
 * its other deletes still running, which would take what is written there
 * next. With `unlock`, a folder left read-only is made writable first
 * (`makeWritable`), so only what this account cannot delete refuses.
 */
export async function removePastRefusals(
  path: string,
  options: { unlock?: boolean } = {},
): Promise<unknown[]> {
  if (options.unlock) await makeWritable(path);
  const stat = await lstat(path).catch(() => undefined);
  const refusals: unknown[] = [];
  if (stat?.isDirectory())
    for (const name of await readdir(path).catch(() => [] as string[]))
      refusals.push(...(await removePastRefusals(join(path, name), options)));
  // A folder that still holds something would add only that it is not empty.
  if (refusals.length > 0) return refusals;
  return rm(path, { recursive: true, force: true }).then(
    () => [],
    (refused: unknown) => [refused],
  );
}

/**
 * Deletes a task's working copy or files whole, the folders a build or a
 * package manager left read-only in them included, as Go leaves its module
 * cache; the answer is what still refuses. The plain delete goes first: it
 * is quicker, and most trees hold no such folder.
 */
export async function removeUnlocking(
  path: string,
  options: { maxRetries?: number } = {},
): Promise<unknown[]> {
  try {
    await rm(path, { recursive: true, force: true, ...options });
    return [];
  } catch {
    return removePastRefusals(path, { unlock: true });
  }
}

/**
 * Moves a folder or file on its way out of a task's folder. A folder that
 * is itself read-only refuses a move into another folder, since the move
 * rewrites its `..`.
 */
export async function renameUnlocking(from: string, to: string): Promise<void> {
  await makeWritable(from);
  await rename(from, to);
}

/**
 * Lets this account write in a folder. Only a folder's mode ever changes:
 * package stores share a file by hard link, so a file's mode is the store's
 * too, and a link's is its target's. One that cannot change, such as another
 * account's, is left to refuse the delete itself.
 */
export async function makeWritable(path: string): Promise<void> {
  const stat = await lstat(path).catch(() => undefined);
  if (!stat?.isDirectory() || (stat.mode & 0o700) === 0o700) return;
  await chmod(path, (stat.mode & 0o7777) | 0o700).catch(() => undefined);
}
