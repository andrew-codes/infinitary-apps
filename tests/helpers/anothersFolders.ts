import { chmodSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import * as plainFs from "../../src/core/plainFs";

/**
 * Folders another account owns, as a container's root leaves them in a
 * working copy. Only an administrator can make a real one, so a test makes
 * its own read-only and has the app's `chmod` answer for it as the system
 * does for a folder this account does not own. A folder keeps its owner when
 * it moves, so it is known by its place on the disk, not its path.
 */
const anothers = new Set<string>();
let restore: (() => void) | undefined;

const placeOf = ({ dev, ino }: { dev: number; ino: number }) => `${dev}:${ino}`;

export function giveToAnother(folder: string): void {
  anothers.add(placeOf(lstatSync(folder)));
  chmodSync(folder, 0o500);
  if (restore) return;
  const own = plainFs.chmod;
  const spy = vi.spyOn(plainFs, "chmod").mockImplementation(async (path, mode) => {
    if (anothers.has(placeOf(lstatSync(path))))
      throw Object.assign(new Error(`EPERM: operation not permitted, chmod '${path}'`), {
        code: "EPERM",
      });
    return own(path, mode);
  });
  restore = () => spy.mockRestore();
}

/**
 * Gives every such folder back to the person, wherever under the roots it
 * stands by now. It forgets them all once done, so a test with folders under
 * several roots names every root in one call.
 */
export function takeBack(...roots: string[]): void {
  const walk = (folder: string) => {
    if (anothers.has(placeOf(lstatSync(folder)))) chmodSync(folder, 0o700);
    for (const entry of readdirSync(folder, { withFileTypes: true }))
      if (entry.isDirectory()) walk(join(folder, entry.name));
  };
  if (anothers.size > 0) for (const root of roots) walk(root);
  anothers.clear();
  restore?.();
  restore = undefined;
}
