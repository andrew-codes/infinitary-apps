import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { SkippedProjectFile } from "@shared/skippedProjectFiles";
import { openFound } from "../files/noFollow";
import { FOLDER_READ_LIMIT_MS, HELD, ReadLimit, sharedRead } from "../workspace/heldReads";
import { inside } from "../workspace/projectReads";

/**
 * Reads of a working copy that stay inside it: every link of a path is
 * followed first, and a path whose real location is outside is never opened.
 * A file's text comes from the very file that was checked (`openFound`), so
 * a link put in its place after the check is refused too.
 */

export type InsideFile = { text: string } | "outside" | undefined;

/** The text of the file at `path` (absolute, or relative to `root`), undefined when none reads there. */
export async function insideFile(root: string, path: string): Promise<InsideFile> {
  try {
    const top = await realpath(root);
    const real = await realpath(resolve(root, path));
    if (!inside(top, real)) return "outside";
    // Opening a named pipe waits for a writer that may never come.
    if (!(await lstat(real)).isFile()) return undefined;
    const handle = await openFound(top, relative(top, real).split(sep).join("/"));
    if (!handle) return "outside";
    try {
      return { text: (await handle.readFile("utf8")).replace(/^\uFEFF/, "") };
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

/** One entry of a folder, at its real location; one that is `outside` is never read. */
export type InsideEntry = { name: string; kind: "folder" | "file" | "outside"; real: string };
export type InsideFolder = { real: string; entries: InsideEntry[] } | "outside" | undefined;

/** The folder at `path` by name order, each link in it followed; undefined when none lists there. */
export async function insideFolder(root: string, path: string): Promise<InsideFolder> {
  try {
    const top = await realpath(root);
    const real = await realpath(resolve(root, path));
    if (!inside(top, real)) return "outside";
    const entries: InsideEntry[] = [];
    for (const entry of await readdir(real, { withFileTypes: true })) {
      const { name } = entry;
      const at = join(real, name);
      if (entry.isDirectory()) entries.push({ name, kind: "folder", real: at });
      else if (entry.isFile()) entries.push({ name, kind: "file", real: at });
      else if (entry.isSymbolicLink()) {
        const target = await linkTarget(top, at);
        if (target) entries.push({ name, ...target });
      }
    }
    return { real, entries: entries.sort((a, b) => (a.name < b.name ? -1 : 1)) };
  } catch {
    return undefined;
  }
}

/** What a link leads to; undefined for one that leads to nothing. */
async function linkTarget(
  top: string,
  link: string,
): Promise<Omit<InsideEntry, "name"> | undefined> {
  try {
    const real = await realpath(link);
    if (!inside(top, real)) return { kind: "outside", real };
    const at = await stat(real);
    if (at.isDirectory()) return { kind: "folder", real };
    return at.isFile() ? { kind: "file", real } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * How long one set of reads of a working copy may take together. An open
 * with the global instructions and skills on reads two sets: the names of
 * the project's skills, then its files.
 */
export const INSIDE_READS_LIMIT_MS = 10_000;

export type InsideLimits = { eachMs?: number; allMs?: number };

/**
 * One set of reads of a working copy, one at a time off the main
 * thread, each within the folder read limit (docs/macos-privacy.md) and all
 * of them within `INSIDE_READS_LIMIT_MS`, since links that stay inside can
 * lead to more folders than the project holds. A read still held at either
 * limit ends them: every later one would hold another of the pool's four
 * threads. `skipped` lists what was left out, and why.
 */
export class InsideReads {
  readonly skipped: SkippedProjectFile[] = [];
  private ended = false;
  private readonly eachMs: number;
  private readonly until: number;

  constructor(
    private readonly root: string,
    { eachMs = FOLDER_READ_LIMIT_MS, allMs = INSIDE_READS_LIMIT_MS }: InsideLimits = {},
  ) {
    this.eachMs = eachMs;
    this.until = performance.now() + allMs;
  }

  /** Whether a read was held, so what these reads found is only part of what is there. */
  get held(): boolean {
    return this.ended;
  }

  async file(path: string): Promise<{ text: string } | undefined> {
    return this.kept(path, await this.within(path, "file", () => insideFile(this.root, path)));
  }

  async folder(path: string): Promise<{ real: string; entries: InsideEntry[] } | undefined> {
    return this.kept(path, await this.within(path, "folder", () => insideFolder(this.root, path)));
  }

  leaveOut(path: string, why: SkippedProjectFile["why"] = "outside"): void {
    this.skipped.push({ path: path.split(sep).join("/"), why });
  }

  private kept<T extends object>(path: string, read: T | "outside" | undefined): T | undefined {
    if (read !== "outside") return read;
    this.leaveOut(path);
    return undefined;
  }

  private async within<T>(
    path: string,
    kind: "file" | "folder",
    read: () => Promise<T>,
  ): Promise<T | undefined> {
    if (this.ended) return undefined;
    const left = this.until - performance.now();
    if (left > 0) {
      const limit = new ReadLimit(Math.min(this.eachMs, left));
      try {
        const got = await limit.within(sharedRead(`inside-${kind}:${join(this.root, path)}`, read));
        if (got !== HELD) return got;
      } finally {
        limit.clear();
      }
    }
    this.ended = true;
    this.leaveOut(path, "held");
    return undefined;
  }
}
