import { access, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** The worktree's own folder in the repository it belongs to, from its `.git` file; null for anything else. */
export async function worktreeAdmin(copy: string): Promise<string | null> {
  const file = join(copy, ".git");
  try {
    if (!(await stat(file)).isFile()) return null;
    const line = /^gitdir: (.+)$/m.exec(await readFile(file, "utf8"))?.[1]?.trim();
    if (!line) return null;
    return isAbsolute(line) ? line : resolve(copy, line);
  } catch {
    return null;
  }
}

/** The git folder of the repository a worktree's own folder sits in (`<repository>/worktrees/<name>`). */
export function repositoryOf(admin: string): string {
  return dirname(dirname(admin));
}

export function pathExists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}
