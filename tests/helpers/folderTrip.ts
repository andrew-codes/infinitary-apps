import {
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

/**
 * A task's folder on its way between computers, beside `repositoryTrip`:
 * the entries a folder may hold that lead outside it, each planted at one
 * path and pointing into one outside folder. What a link's target holds
 * must read the same after any copy as before (src/core/files/noFollow.ts).
 */

/** Writes each of `files` under `dir`, every one holding its own name. */
export function writeFiles(dir: string, files: readonly string[]): void {
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `content of ${file}\n`);
  }
}

/** A folder outside the task's, holding what each row's link points to. */
export function outside(root: string): string {
  const dir = join(root, "outside");
  writeFiles(join(dir, "folder"), ["inner.md", "deep/inner.md"]);
  writeFileSync(join(dir, "file.md"), "outside file\n");
  writeFileSync(join(dir, "hard.md"), "outside hard-linked file\n");
  return dir;
}

/** Every entry under `dir` as lstat reads it, links read and never followed. */
export function snapshot(dir: string, under = ""): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of readdirSync(join(dir, under)).sort()) {
    const path = under ? `${under}/${name}` : name;
    const entry = lstatSync(join(dir, path));
    if (entry.isSymbolicLink()) found[path] = `link ${readlinkSync(join(dir, path))}`;
    else if (entry.isDirectory()) {
      found[path] = "folder";
      Object.assign(found, snapshot(dir, path));
    } else found[path] = `file ${readFileSync(join(dir, path), "utf8")}`;
  }
  return found;
}

export type LinkRow = {
  row: string;
  /** Puts the row's entry at `at`, pointing into `outsideDir`. */
  plant(at: string, outsideDir: string): void;
  /** Whether the entry reads as a plain file, so a walk lists it and sends its bytes. */
  plain: boolean;
};

/** The entries that lead outside a task's folder. */
export const LINK_ROWS: readonly LinkRow[] = [
  {
    row: "a file link pointing out",
    plant: (at, dir) => symlinkSync(join(dir, "file.md"), at, "file"),
    plain: false,
  },
  {
    // "junction" makes a directory junction on Windows and a plain link elsewhere.
    row: "a folder link or Windows junction pointing out",
    plant: (at, dir) => symlinkSync(join(dir, "folder"), at, "junction"),
    plain: false,
  },
  {
    // A write through it would make the missing file outside, which the outside snapshot shows.
    row: "a dangling link pointing out",
    plant: (at, dir) => symlinkSync(join(dir, "missing.md"), at, "file"),
    plain: false,
  },
  {
    row: "a hard link",
    plant: (at, dir) => linkSync(join(dir, "hard.md"), at),
    plain: true,
  },
];

/** A link swapped in mid-copy: whatever stood at `at` gives way to a junction pointing out. */
export function swapForLink(at: string, outsideDir: string): void {
  rmSync(at, { recursive: true, force: true });
  symlinkSync(join(outsideDir, "folder"), at, "junction");
}
