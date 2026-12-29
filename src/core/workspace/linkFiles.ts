import { truncateSync, writeFileSync } from "node:fs";
import { sep } from "node:path";

/**
 * A path as git spells it in the files that link a working copy with its
 * repository: with forward slashes on every system. Git for Windows reads
 * back slashes too, but then lists the copy at its `.git` file and refuses
 * to remove it as no working tree.
 */
export function gitPath(path: string): string {
  return path.split(sep).join("/");
}

/**
 * Writes over a file that is there. Git for Windows hides a working copy's
 * `.git` file, and Windows refuses to open a hidden file the way a plain
 * write does, by creating it anew, so it is opened as it is, written from its
 * start and cut to length.
 */
export function writeOver(path: string, bytes: Uint8Array): void {
  writeFileSync(path, bytes, { flag: "r+" });
  truncateSync(path, bytes.length);
}
