import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** Resolves symlinks on the nearest existing ancestor so paths to one folder match before and after creation. */
export function canonicalPath(target: string): string {
  const absolute = resolve(target);
  const missing: string[] = [];
  let current = absolute;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return absolute;
    missing.unshift(basename(current));
    current = parent;
  }
  try {
    return join(realpathSync.native(current), ...missing);
  } catch {
    return absolute;
  }
}
