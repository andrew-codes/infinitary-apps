import type * as NodeFs from "node:fs";
import { createRequire } from "node:module";

/**
 * The file system without Electron's asar reading. Inside Electron the
 * ordinary `fs` calls treat an `.asar` file as a folder, on a made-up
 * device, so a walk of a folder that holds an installed app or
 * `node_modules/electron` steps into `app.asar`, fails on its links, reads
 * it as a mounted volume, and a recursive delete stops at it. A walk or a
 * delete that must see the file as the file it is reads through
 * `original-fs`: the folder move's copy and its check, and a closed task's
 * cleanup. Outside Electron that is plain `node:fs`.
 */
const plain: typeof NodeFs = process.versions.electron
  ? createRequire(import.meta.url)("original-fs")
  : createRequire(import.meta.url)("node:fs");

export const { createReadStream } = plain;
export const {
  chmod,
  cp,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  rmdir,
  utimes,
  writeFile,
} = plain.promises;

/** Whether anything is at a path, a link to nothing included. */
export function pathExists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/** A path segment that is an asar archive, plus the separator after it. */
const ASAR_SEGMENT = /([^/\\]+\.asar)([/\\])/;

/**
 * The same file as it really sits on disk, next to the archive rather than
 * inside it, or undefined for a path outside any archive. electron-builder
 * unpacks native trees to `<name>.asar.unpacked/` for exactly this reason:
 * a program the app starts, or a native module a thread loads, cannot be
 * read from inside the archive. No Claude client ships in the archive any
 * more (F14), but an override may still name one, and the guard costs nothing.
 */
export function unpackedAsarPath(path: string): string | undefined {
  return ASAR_SEGMENT.test(path) ? path.replace(ASAR_SEGMENT, "$1.unpacked$2") : undefined;
}
