import { constants, type Dirent, readdirSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { lstat, mkdir, open, readdir, rename } from "../plainFs";
import { hostPlatform } from "../platform";

/**
 * The one walk and the one write for a task's folder copied between
 * computers: the record a work computer sends home and the home's copy of
 * it (docs/helper/record-copy-links.md), and a computer's work handed to
 * the first mate (docs/devices.md, "The work already there"). A link, a
 * Windows junction included, is read as a link: never walked into, read
 * through or written through, so a copy never reaches a file outside the
 * folder.
 */

export type EntryKind = "folder" | "file" | "link" | "other";

/** One entry the walk found, by its `/`-joined path under the walked folder. */
export type FoundEntry = { name: string; kind: EntryKind };

// A directory entry's type comes from the listing itself, never from
// following the entry: libuv reads a Windows junction or symbolic link, a
// reparse point, as a link, and Node resolves an unknown type with lstat.
function kindOf(entry: Dirent): EntryKind {
  if (entry.isSymbolicLink()) return "link";
  if (entry.isDirectory()) return "folder";
  if (entry.isFile()) return "file";
  return "other";
}

/** What stands at `path`, read with lstat, or undefined when nothing does. */
export async function kindAt(path: string): Promise<EntryKind | undefined> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink()) return "link";
    if (stats.isDirectory()) return "folder";
    if (stats.isFile()) return "file";
    return "other";
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw caught;
  }
}

// Nothing there, or no folder there, holds nothing; any other failure to
// list, such as a folder this account cannot read or too many open files,
// passes on, so a hand-over takes itself back rather than leave files behind.
function listed(caught: unknown): FoundEntry[] {
  const code = (caught as NodeJS.ErrnoException).code;
  if (code === "ENOENT" || code === "ENOTDIR") return [];
  throw caught;
}

/** The entries of one folder by name, none when nothing or no folder stands at `dir`. */
export async function entriesOf(dir: string): Promise<FoundEntry[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (caught) {
    return listed(caught);
  }
  return entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) }));
}

/**
 * `entriesOf` on the calling thread, for the sign-in hand-over: a work run
 * takes the sign-ins left to it before anything loads.
 */
export function entriesOfSync(dir: string): FoundEntry[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (caught) {
    return listed(caught);
  }
  return entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) }));
}

/**
 * Visits every entry under `dir`, a folder before its insides, and walks
 * into a real folder only when `visit` answers true for it. A link is
 * visited as a link and never walked. A folder that does not read throws,
 * or with `skipUnread` is visited and holds nothing.
 */
export async function walk(
  dir: string,
  visit: (entry: FoundEntry) => boolean | undefined | Promise<boolean | undefined>,
  { skipUnread = false }: { skipUnread?: boolean } = {},
): Promise<void> {
  const inside = async (folder: string, prefix: string): Promise<void> => {
    const entries = skipUnread ? await entriesOf(folder).catch(() => []) : await entriesOf(folder);
    for (const entry of entries) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const enter = await visit({ name, kind: entry.kind });
      if (enter && entry.kind === "folder") await inside(join(folder, entry.name), name);
    }
  };
  await inside(dir, "");
}

/**
 * Every plain file under `dir`; a folder `skip` answers true for is left
 * out whole, and so is one that does not read, as the record copy always
 * left it.
 */
export async function plainFiles(
  dir: string,
  skip: (name: string) => boolean = () => false,
): Promise<string[]> {
  const files: string[] = [];
  await walk(
    dir,
    (entry) => {
      if (skip(entry.name)) return false;
      if (entry.kind === "file") files.push(entry.name);
      return entry.kind === "folder";
    },
    { skipUnread: true },
  );
  return files;
}

/**
 * A sent name's folders and file, refused when one is empty, `.` or `..`
 * or holds a separator this system reads: such a name could lead outside
 * the folder whatever stands on disk.
 */
function segmentsOf(name: string): string[] | undefined {
  const segments = name.split("/");
  const separators = hostPlatform() === "win32" ? /[\\:]/ : /\\/;
  const plain = segments.every(
    (segment) => segment !== "" && segment !== "." && segment !== ".." && !separators.test(segment),
  );
  return plain ? segments : undefined;
}

/**
 * Whether each of `folders` under `dir` is a real folder, made where none
 * stands when `make` is set. `dir` itself is the copy's own and taken as it
 * is.
 */
async function realFolders(dir: string, folders: readonly string[], make: boolean) {
  let at = dir;
  if (make) await mkdir(dir, { recursive: true });
  for (const folder of folders) {
    at = join(at, folder);
    let kind = await kindAt(at);
    if (kind === undefined && make) {
      await mkdir(at).catch((caught: NodeJS.ErrnoException) => {
        if (caught.code !== "EEXIST") throw caught;
      });
      kind = await kindAt(at);
    }
    if (kind !== "folder") return false;
  }
  return true;
}

// Windows has no O_NOFOLLOW; there the opened file's identity, checked
// against what lstat reads at its path after the open, refuses a link.
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

/**
 * Whether the open `handle` is the plain file now at `path`, with no link
 * at any folder between `dir` and it: a link swapped in after the walk, at
 * the file or a folder above it, is refused.
 */
async function stillPlain(handle: FileHandle, dir: string, segments: readonly string[]) {
  const held = await handle.stat();
  if (!held.isFile()) return false;
  if (!(await realFolders(dir, segments.slice(0, -1), false))) return false;
  const now = await lstat(join(dir, ...segments)).catch(() => undefined);
  return !!now && now.isFile() && now.ino === held.ino && now.dev === held.dev;
}

/**
 * Opens a plain file a walk of `dir` found, to read; undefined when a link
 * stands at its path or a folder above it now. Any other failure to open,
 * such as a file this account cannot read, throws, so the copy that asked is
 * refused and asked again rather than going home short of that file.
 */
export async function openFound(dir: string, name: string): Promise<FileHandle | undefined> {
  const segments = segmentsOf(name);
  if (!segments) return undefined;
  let handle: FileHandle;
  try {
    handle = await open(join(dir, ...segments), constants.O_RDONLY | NO_FOLLOW);
  } catch (error) {
    // O_NOFOLLOW's answer for a link at the name itself.
    if ((error as NodeJS.ErrnoException).code === "ELOOP") return undefined;
    throw error;
  }
  if (await stillPlain(handle, dir, segments).catch(() => false)) return handle;
  await handle.close();
  return undefined;
}

/**
 * Writes one sent piece of a file at `name` under `dir`, at its offset,
 * and cuts the file at the piece's end once it reaches the whole's size.
 * Refused, writing nothing, when the name could lead outside `dir`, when a
 * link stands at it or at a folder above it, or when the file there is a
 * hard link (another name shares its bytes, as a Windows sign-in's is). A
 * folder it needs is made as a real folder.
 */
export async function writeInside(
  dir: string,
  name: string,
  piece: { size: number; offset: number; data: string },
): Promise<boolean> {
  const segments = segmentsOf(name);
  if (!segments) return false;
  if (!(await realFolders(dir, segments.slice(0, -1), true))) return false;
  const path = join(dir, ...segments);
  const before = await lstat(path).catch(() => undefined);
  if (before && (!before.isFile() || before.nlink > 1)) return false;
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDWR | constants.O_CREAT | NO_FOLLOW);
  } catch (caught) {
    // A link swapped in after the lstat above: O_NOFOLLOW refuses it.
    if ((caught as NodeJS.ErrnoException).code === "ELOOP") return false;
    throw caught;
  }
  try {
    if (!(await stillPlain(handle, dir, segments))) return false;
    if ((await handle.stat()).nlink > 1) return false;
    const bytes = Buffer.from(piece.data, "base64");
    let written = 0;
    while (written < bytes.length) {
      const { bytesWritten } = await handle.write(
        bytes,
        written,
        bytes.length - written,
        piece.offset + written,
      );
      written += bytesWritten;
    }
    const end = piece.offset + bytes.length;
    if (end >= piece.size) await handle.truncate(end);
    return true;
  } finally {
    await handle.close();
  }
}

/**
 * Moves the file at `from` to `name` under `dir`; refused, moving nothing,
 * when the name could lead outside `dir` or a link stands at a folder above
 * it. A link at the name itself is replaced, never written through.
 */
export async function moveInside(from: string, dir: string, name: string): Promise<boolean> {
  const segments = segmentsOf(name);
  if (!segments) return false;
  if (!(await realFolders(dir, segments.slice(0, -1), true))) return false;
  await rename(from, join(dir, ...segments));
  return true;
}
