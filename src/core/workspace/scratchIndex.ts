import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { cloneAround, cloneSettingsDir } from "./cloneSettings";
import { git } from "./git";

/**
 * Runs `use` with the path of an index of its own, so the one of the working
 * copy at `cwd` stays as it was. It is beside that one, but for a task's
 * clone: git writes an index through a link, and a command in the clone's
 * container can leave one at any name there, so a clone's is in the folder no
 * container is given (`cloneSettings.ts`).
 */
export async function withScratchIndex<T>(
  cwd: string,
  use: (index: string) => Promise<T>,
): Promise<T> {
  const clone = cloneAround(cwd);
  const folder = clone
    ? cloneSettingsDir(clone)
    : await git(cwd, ["rev-parse", "--absolute-git-dir"]);
  const index = join(folder, `infinitary-index-${randomUUID()}`);
  try {
    return await use(index);
  } finally {
    await rm(index, { force: true });
  }
}
