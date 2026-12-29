import { randomUUID } from "node:crypto";
import type { Dirent, Stats } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, normalize, sep } from "node:path";
import {
  FILE_PIECE_BYTES,
  type FileListing,
  type FileOrderChannel,
  type FileOrderResponse,
  type FileSnapshot,
  type FolderBundle,
  type FolderFacts,
  fileOrders,
} from "@shared/files";
import { englishOf, said } from "@shared/i18n/said";
import { USER_DATA_FOLDERS } from "@shared/userDataFolders";
import type { HostChildSpawner } from "../host";
import { readableAppPath, readableWorkPath } from "../paths";
import { hostPlatform } from "../platform";
import { sha256OfFile } from "../tasks/handoverFiles";
import { locateProject } from "../workspace/projectLocator";
import { bundleFolder, lookFolder } from "./folderBundle";
import {
  changedRefusal,
  FileRefusal,
  reasonOf,
  type SetAsideAnswer,
  type SetAsideChildMessage,
  type SetAsideOrder,
  type SetAsideParentMessage,
  setAsideFile,
  stillChecked,
  unreadable,
} from "./setAside";

export { FileRefusal } from "./setAside";

/**
 * One computer's own files, as the files command reads them (docs/files.md):
 * a folder's listing, and a file set aside whole while the home reads it
 * piece by piece. Every computer keeps one - the home for its own files,
 * and a computer that runs work for its, which the home asks by order.
 *
 * It follows that computer's own file permissions, and refuses the app's
 * private data by place (`protectedPlaces`), links followed, so a
 * link elsewhere that points into one is refused too, and by device and
 * inode, so the same folder reached by another name is too. A file is copied
 * from the handle opened to the very file that was checked, so a link
 * swapped in after the check is refused, and before it is read, so it
 * cannot change between pieces; a database is copied through its own
 * backup, so a database in use arrives complete. The file is opened and
 * copied in a process of its own (./setAside.ts), so the app's own locks on
 * it, SQLite's on its record among them, stay held. Nothing here reads a
 * file's content into words or a log.
 */

/**
 * A set-aside copy nobody read for this long is let go: the home that asked
 * for it reads it piece by piece without pause, so one this quiet was left
 * by a home that stopped. Housekeeping of the app's own folder, never a
 * bound on what a crewmate may copy.
 */
const QUIET_COPY_MS = 10 * 60 * 1000;

/** A file by this name is a Claude client's sign-in wherever it is. */
const SIGN_IN_FILE_NAMES = new Set([".credentials.json"]);

/**
 * The app's data folders, which sit side by side: both flavors of every
 * spelling, the older ones the one-time move leaves in place included
 * (docs/saved-data-compatibility.md, "The one-time move").
 */
const APP_FOLDER_NAMES = Object.values(USER_DATA_FOLDERS).flatMap((flavors) =>
  Object.values(flavors),
);

/**
 * A user's private folders, which another macOS user on the same computer
 * never reads through the files command, whatever their permissions: the
 * words for adding that user say it reads the home folder outside them
 * (the captain's pick on INF-2468).
 */
const PRIVATE_FOLDER_NAMES = ["Desktop", "Documents", "Library", ".ssh"];

export function privateFolders(home: string): string[] {
  return PRIVATE_FOLDER_NAMES.map((name) => join(home, name));
}

/** A plain path closes the entire tree. Exceptions belong to a specific root, never to a basename anywhere below it. */
type Place = string | { root: string; readable: (path: string) => boolean };
export type ProtectedPlaces = readonly Place[];

function rootOf(place: Place): string {
  return typeof place === "string" ? place : place.root;
}

export function protectedPlaces(input: {
  userData: string;
  home: string;
  workDir?: string;
}): ProtectedPlaces {
  const apps = new Set([
    input.userData,
    ...APP_FOLDER_NAMES.map((name) => join(dirname(input.userData), name)),
  ]);
  const work = new Set([...apps].map((app) => join(app, "work")));
  if (input.workDir) work.add(input.workDir);
  return [
    ...[...apps].map((root) => ({ root, readable: readableAppPath })),
    ...[...work].map((root) => ({ root, readable: readableWorkPath })),
    join(input.home, ".pi"),
    join(input.home, "Library", "Keychains"),
    join(input.home, ".local", "share", "keyrings"),
  ];
}

export type FileReachOptions = {
  /** That computer's user's home folder, which `~` names. */
  home: string;
  /** Closed roots and their declared exceptions (`protectedPlaces`). */
  protectedPlaces: ProtectedPlaces;
  /**
   * This computer's user's private folders (`privateFolders`), refused with
   * everything inside them to another macOS user here (`closedToAnotherUser`).
   */
  privatePlaces?: readonly string[];
  /** The app's own folder for set-aside copies, emptied when this opens. */
  stagingDir: string;
  /** Whether names compare without case, as a Mac's own disk does. */
  caseInsensitive?: boolean;
  /**
   * Starts the process each file is set aside in (./setAsideProcess.ts).
   * Absent, a file is set aside in this process, whose closing of its handle
   * drops every lock this process holds on that file - SQLite's on a
   * database it has open among them - so only a test whose process holds no
   * lock on the files it copies leaves it out.
   */
  setAsideProcess?: HostChildSpawner;
  now?: () => number;
};

type SetAside = { file: string; size: number; touched: number };

export class FileReach {
  private readonly copies = new Map<string, SetAside>();
  private readonly now: () => number;
  private readonly caseInsensitive: boolean;
  private protectedReal: Promise<ProtectedPlaces> | undefined;
  private privateReal: Promise<string[]> | undefined;
  private emptied: Promise<void> | undefined;

  constructor(private readonly options: FileReachOptions) {
    this.now = options.now ?? Date.now;
    this.caseInsensitive =
      options.caseInsensitive ?? (hostPlatform() === "darwin" || hostPlatform() === "win32");
  }

  /** Answers one order from the home (`fileOrders`). */
  async answer<C extends FileOrderChannel>(
    channel: C,
    args: unknown,
  ): Promise<FileOrderResponse<C>> {
    switch (channel) {
      case "inf:files:list": {
        const [{ path }] = fileOrders["inf:files:list"].request.parse(args);
        return (await this.list(path)) as FileOrderResponse<C>;
      }
      case "inf:files:snapshot": {
        const [{ path }] = fileOrders["inf:files:snapshot"].request.parse(args);
        return (await this.snapshot(path)) as FileOrderResponse<C>;
      }
      case "inf:files:read": {
        const [{ id, offset }] = fileOrders["inf:files:read"].request.parse(args);
        return (await this.read(id, offset)) as FileOrderResponse<C>;
      }
      case "inf:files:release": {
        const [{ id }] = fileOrders["inf:files:release"].request.parse(args);
        await this.release(id);
        return { ok: true } as FileOrderResponse<C>;
      }
      case "inf:files:folder": {
        const [{ path }] = fileOrders["inf:files:folder"].request.parse(args);
        return (await this.folder(path)) as FileOrderResponse<C>;
      }
      case "inf:files:bundle": {
        const [{ path }] = fileOrders["inf:files:bundle"].request.parse(args);
        return (await this.bundle(path)) as FileOrderResponse<C>;
      }
      case "inf:files:find": {
        const [{ name }] = fileOrders["inf:files:find"].request.parse(args);
        return { folders: await this.find(name) } as FileOrderResponse<C>;
      }
      default:
        throw new Error(`${channel} is not a request this computer answers.`);
    }
  }

  /** One folder's names, with each one's kind, size and when it changed; closed places marked. */
  async list(path: string): Promise<FileListing> {
    const { real: folder, checked } = await this.resolve(path);
    if (!checked.isDirectory())
      throw new FileRefusal(`${path} is a file, not a folder: copy it with get.`);
    let names: Dirent[];
    try {
      names = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      throw new FileRefusal(`${path} could not be read: ${reasonOf(error)}.`);
    }
    // Its names were read by its path, so it must still be the folder checked.
    await stillChecked(path, folder, checked);
    const entries: FileListing["entries"] = [];
    for (const entry of names.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(folder, entry.name);
      if (await this.isProtected(full)) {
        entries.push({ name: entry.name, kind: "protected" });
        continue;
      }
      const facts = await lstat(full).catch(() => undefined);
      const kind = entry.isSymbolicLink()
        ? "link"
        : entry.isDirectory()
          ? "folder"
          : entry.isFile()
            ? "file"
            : "other";
      entries.push({
        name: entry.name,
        kind,
        ...(kind === "file" && facts ? { size: facts.size } : {}),
        ...(facts ? { modified: Math.round(facts.mtimeMs) } : {}),
      });
    }
    return { folder, entries };
  }

  /**
   * Sets one file aside whole: copied into the app's own folder (a database
   * through its backup), made 0600, and named by its size and sha256. The
   * copy waits for the home to read it, until released.
   */
  async snapshot(path: string): Promise<FileSnapshot> {
    const { real: file, checked } = await this.resolve(path);
    if (checked.isDirectory()) throw new FileRefusal(`${path} is a folder: list it with ls.`);
    if (!checked.isFile()) throw new FileRefusal(`${path} is not a file the command can copy.`);
    await this.sweep();
    const id = randomUUID();
    const staged = join(await this.staging(), id);
    const { database } = await this.setAside({
      path,
      file,
      checked: { dev: checked.dev, ino: checked.ino },
      to: staged,
    }).catch(async (error: unknown) => {
      await rm(staged, { force: true });
      if (error instanceof FileRefusal) throw error;
      throw new FileRefusal(`${path} could not be copied: ${reasonOf(error)}.`);
    });
    const size = (await stat(staged)).size;
    const sha256 = await sha256OfFile(staged);
    this.copies.set(id, { file: staged, size, touched: this.now() });
    return { id, path: file, size, sha256, ...(database ? { database: true } : {}) };
  }

  /**
   * A folder this computer holds, read for adding it as a project from here
   * (docs/fleet.md, "A folder on another computer"): checked as a listing is,
   * then read with git's read-only commands.
   */
  async folder(path: string): Promise<FolderFacts> {
    const { real } = await this.checkedFolder(path);
    return await lookFolder(real).catch((error: unknown) => {
      throw new FileRefusal(reasonOf(error));
    });
  }

  /**
   * Bundles a folder this computer holds as a copy set aside, read and let
   * go as a file's is (`folderBundle.ts`): nothing is written into the
   * folder, and the git folder the bundle is made in is the app's own.
   */
  async bundle(path: string): Promise<FolderBundle> {
    const { real, checked } = await this.checkedFolder(path);
    await this.sweep();
    const id = randomUUID();
    const staging = await this.staging();
    const staged = join(staging, id);
    let made: Awaited<ReturnType<typeof bundleFolder>>;
    try {
      made = await bundleFolder(real, join(staging, `${id}.work`), staged, async (inside) => {
        if (await this.bundlesProtected(real, inside)) throw holdsProtectedRefusal(path);
      });
      await stillChecked(path, real, checked);
    } catch (error) {
      await rm(staged, { force: true });
      if (error instanceof FileRefusal) throw error;
      throw new FileRefusal(
        englishOf(said("projectsFolderNotBundled", { path, reason: reasonOf(error) })),
      );
    }
    const { bundled, ...rest } = made;
    if (!bundled) return rest;
    const size = (await stat(staged)).size;
    const sha256 = await sha256OfFile(staged);
    this.copies.set(id, { file: staged, size, touched: this.now() });
    return { ...rest, copy: { id, size, sha256 } };
  }

  /** The folders this computer holds named like `name`, as locate_project finds them, none of the app's own. */
  async find(name: string): Promise<string[]> {
    const { found } = await locateProject(name, { managed: [], home: this.options.home });
    const folders: string[] = [];
    for (const one of found) if (!(await this.isProtected(one.path))) folders.push(one.path);
    return folders.slice(0, 16);
  }

  /**
   * A folder checked as a listing is, and refused when one of the app's own
   * sign-ins or keys is inside it, since its bundle would carry them.
   */
  private async checkedFolder(path: string): Promise<{ real: string; checked: Stats }> {
    const resolved = await this.resolve(path);
    if (!resolved.checked.isDirectory())
      throw new FileRefusal(englishOf(said("projectsFolderIsFile", { path })));
    const places = this.options.protectedPlaces;
    this.protectedReal ??= resolvedRoots(places);
    const folder = this.key(resolved.real);
    const roots = [...places, ...(await this.protectedReal)].map((place) =>
      this.key(rootOf(place)),
    );
    if (roots.some((root) => isWithin(root, folder))) throw holdsProtectedRefusal(path);
    return resolved;
  }

  /**
   * Whether a path inside a folder being bundled, relative to it, is one of
   * the app's sign-ins or keys, held to `isProtected`'s rules. The places'
   * identities are read once and each folder above is looked at once, since
   * a folder can hold tens of thousands of files.
   */
  private async bundlesProtected(folder: string, inside: readonly string[]): Promise<boolean> {
    const places = this.options.protectedPlaces;
    this.protectedReal ??= resolvedRoots(places);
    const resolved = await this.protectedReal;
    const ids = await placeIdentities(places);
    const looked = new Map<string, Promise<Stats | undefined>>();
    for (const relative of inside) {
      const full = join(folder, relative);
      if (closedByName(full, places, resolved, this.caseInsensitive)) return true;
      if (await reachesIdentities(full, ids, places, looked)) return true;
    }
    return false;
  }

  private setAside(order: SetAsideOrder): Promise<SetAsideAnswer> {
    return setAsideThrough(this.options.setAsideProcess, order);
  }

  /** Where a set-aside copy is on this computer, for the home's own copies. */
  stagedPath(id: string): string {
    const copy = this.copies.get(id);
    if (!copy) throw new FileRefusal("That copy was let go; ask for the file again.");
    copy.touched = this.now();
    return copy.file;
  }

  async read(id: string, offset: number): Promise<FileOrderResponse<"inf:files:read">> {
    const file = this.stagedPath(id);
    const handle = await open(file, "r");
    try {
      const size = (await handle.stat()).size;
      const piece = Buffer.alloc(Math.max(0, Math.min(FILE_PIECE_BYTES, size - offset)));
      const { bytesRead } = piece.length
        ? await handle.read(piece, 0, piece.length, offset)
        : { bytesRead: 0 };
      return { size, offset, data: piece.subarray(0, bytesRead).toString("base64") };
    } finally {
      await handle.close();
    }
  }

  /** Lets a set-aside copy go; one already gone is gone. */
  async release(id: string): Promise<void> {
    const copy = this.copies.get(id);
    this.copies.delete(id);
    if (copy) await rm(copy.file, { force: true });
  }

  /** Lets every copy go, as this computer stops. */
  async close(): Promise<void> {
    this.copies.clear();
    await rm(this.options.stagingDir, { recursive: true, force: true });
  }

  /** A crewmate's path as this computer names it: `~` is its home folder, anything else must be absolute. */
  named(path: string): string {
    const named =
      path === "~"
        ? this.options.home
        : path.startsWith("~/")
          ? join(this.options.home, path.slice(2))
          : path;
    if (!isAbsolute(named))
      throw new FileRefusal(`Name ${path} by its full path, or from the home folder as ~/...`);
    return named;
  }

  /**
   * Why another macOS user on this computer is refused a path through the
   * files command, or undefined. That user reads it as itself, so its own
   * permissions decide what it reaches; here it is refused the app's closed
   * places, and anything in this computer's user's private
   * folders (`privatePlaces`), whatever their permissions. Asked of the path
   * as named and as this computer resolves it now, and again as that user
   * resolved it, links followed (`as` is the path the crewmate named).
   */
  async closedToAnotherUser(path: string, as = path): Promise<FileRefusal | undefined> {
    const named = normalize(this.named(path));
    const real = await realpath(named).catch(() => named);
    if ((await this.isProtected(named)) || (await this.isProtected(real)))
      return protectedRefusal(as);
    const places = this.options.privatePlaces ?? [];
    this.privateReal ??= this.keysOf(places);
    const keys = await this.privateReal;
    if (this.within(named, keys) || this.within(real, keys) || (await reachesPlace(real, places)))
      return privateRefusal(as);
    return undefined;
  }

  /**
   * A crewmate's path checked: links followed, and protected places
   * refused before anything is read. Answers the real
   * path and what it named when checked, which every read after must still
   * find there (`stillChecked`).
   */
  private async resolve(path: string): Promise<{ real: string; checked: Stats }> {
    const named = this.named(path);
    if (await this.isProtected(normalize(named))) throw protectedRefusal(path);
    let real: string;
    try {
      real = await realpath(named);
    } catch (error) {
      throw unreadable(path, error);
    }
    if (await this.isProtected(real)) throw protectedRefusal(path);
    let checked: Stats;
    try {
      checked = await lstat(real);
    } catch (error) {
      throw unreadable(path, error);
    }
    if (checked.isSymbolicLink()) throw changedRefusal(path);
    return { real, checked };
  }

  private async isProtected(path: string): Promise<boolean> {
    const places = this.options.protectedPlaces;
    this.protectedReal ??= resolvedRoots(places);
    return closed(path, places, await this.protectedReal, this.caseInsensitive);
  }

  private within(path: string, places: readonly string[]): boolean {
    const key = this.key(path);
    return places.some((place) => isWithin(key, place));
  }

  /** Places, each as named and as its links resolve (`resolvedPlace`), compared as this disk compares. */
  private keysOf(places: readonly string[]): Promise<string[]> {
    return Promise.all(
      places.map(async (place) =>
        [normalize(place), await resolvedPlace(place)].map((one) => this.key(one)),
      ),
    ).then((each) => [...new Set(each.flat())]);
  }

  private key(path: string): string {
    const trimmed = path.length > 1 && path.endsWith(sep) ? path.slice(0, -1) : path;
    return this.caseInsensitive ? trimmed.toLowerCase() : trimmed;
  }

  /** The app's own folder for copies, 0700, emptied once when first used. */
  private async staging(): Promise<string> {
    this.emptied ??= (async () => {
      await rm(this.options.stagingDir, { recursive: true, force: true });
      await mkdir(this.options.stagingDir, { recursive: true, mode: 0o700 });
      await chmod(this.options.stagingDir, 0o700);
    })();
    await this.emptied;
    return this.options.stagingDir;
  }

  /** Lets go of each copy the home stopped reading. */
  private async sweep(): Promise<void> {
    const now = this.now();
    for (const [id, copy] of [...this.copies]) {
      if (now - copy.touched > QUIET_COPY_MS) await this.release(id);
    }
  }
}

/**
 * Sets one checked file aside (`setAsideFile`): in a process of its own
 * when `spawner` is given, which is started for the one file and stopped
 * once it answers. A process that holds a database opens no file a caller
 * names but through here (`FileReachOptions.setAsideProcess`).
 */
export function setAsideThrough(
  spawner: HostChildSpawner | undefined,
  order: SetAsideOrder,
): Promise<SetAsideAnswer> {
  if (!spawner) return setAsideFile(order);
  return new Promise((resolve, reject) => {
    const child = spawner.spawn();
    let answered = false;
    child.onMessage((raw) => {
      if (answered) return;
      answered = true;
      child.kill();
      const message = raw as SetAsideChildMessage;
      if (message.type === "set") resolve({ database: message.database });
      else if (message.type === "refused") reject(new FileRefusal(message.words));
      else reject(new Error(message.message));
    });
    child.onExit(() => {
      if (answered) return;
      answered = true;
      reject(new Error("the process copying it stopped before it finished"));
    });
    const message: SetAsideParentMessage = { type: "set-aside", order };
    child.postMessage(message);
  });
}

/** Card and panel sources must pass the same rule as a file order, including links through parent folders. */
export async function isProtectedFile(path: string, places: ProtectedPlaces): Promise<boolean> {
  const roots = await resolvedRoots(places);
  const insensitive = hostPlatform() === "darwin" || hostPlatform() === "win32";
  if (await closed(normalize(path), places, roots, insensitive)) return true;
  const real = await realpath(path).catch(() => undefined);
  return !real || (real !== path && closed(real, places, roots, insensitive));
}

async function resolvedRoots(places: ProtectedPlaces): Promise<ProtectedPlaces> {
  return Promise.all(
    places.map(async (place) => {
      const root = await resolvedPlace(rootOf(place));
      return typeof place === "string" ? root : { ...place, root };
    }),
  );
}

function refuses(place: Place, tail: string): boolean {
  return typeof place === "string" || !place.readable(tail);
}

async function closed(
  path: string,
  places: ProtectedPlaces,
  resolved: ProtectedPlaces,
  insensitive: boolean,
): Promise<boolean> {
  return closedByName(path, places, resolved, insensitive) || reachesPlace(path, places);
}

/** `closed`'s rules a path's own name and folders settle, with no look at the disk. */
function closedByName(
  path: string,
  places: ProtectedPlaces,
  resolved: ProtectedPlaces,
  insensitive: boolean,
): boolean {
  const key = insensitive ? path.toLowerCase() : path;
  if (SIGN_IN_FILE_NAMES.has(basename(key))) return true;
  for (const place of [...places, ...resolved]) {
    const root = normalize(rootOf(place));
    if (
      isWithin(key, insensitive ? root.toLowerCase() : root) &&
      refuses(place, path.slice(root.length + 1))
    )
      return true;
  }
  return false;
}

function protectedRefusal(path: string): FileRefusal {
  return new FileRefusal(protectedFileMessage(path));
}

export function protectedFileMessage(path: string): string {
  return `${path} is protected. The files command never copies the app's own sign-ins or keys. In app data, name firstmate.db, logs/update-failures.jsonl, or a file in fleet/, crewmates/, worktrees/, default-workspace/ or kept-files/. In the work folder, use tasks/, worktrees/, default-workspace/ or kept-files/.`;
}

function holdsProtectedRefusal(path: string): FileRefusal {
  return new FileRefusal(englishOf(said("projectsFolderHoldsSignIns", { path })));
}

function privateRefusal(path: string): FileRefusal {
  return new FileRefusal(
    `${path} is in a private folder - Desktop, Documents, Library or ~/.ssh - which the files command never copies for another user on the same computer.`,
  );
}

/**
 * Check closed roots by device and inode, applying each matching root's
 * read exceptions and checking hard links to loose files in those roots.
 * A folder has more than one path - macOS reaches every one on
 * its data volume under /System/Volumes/Data too - so a place matched by
 * its path alone could be reached by another. Each place is looked at as
 * it is now, so one made since is found too.
 */
async function reachesPlace(path: string, places: ProtectedPlaces): Promise<boolean> {
  return reachesIdentities(path, await placeIdentities(places), places, new Map());
}

/** Each place there now, by its device and inode. */
async function placeIdentities(places: ProtectedPlaces): Promise<Map<string, Place[]>> {
  const ids = new Map<string, Place[]>();
  await Promise.all(
    places.map(async (place) => {
      const facts = await stat(rootOf(place)).catch(() => undefined);
      if (!facts) return;
      const id = identityOf(facts);
      ids.set(id, [...(ids.get(id) ?? []), place]);
    }),
  );
  return ids;
}

/** `reachesPlace` against identities read once; each path is looked at once in `looked`. */
async function reachesIdentities(
  path: string,
  ids: ReadonlyMap<string, Place[]>,
  places: ProtectedPlaces,
  looked: Map<string, Promise<Stats | undefined>>,
): Promise<boolean> {
  if (!ids.size) return false;
  for (let at = path; ; at = dirname(at)) {
    let pending = looked.get(at);
    if (!pending) {
      pending = stat(at).catch(() => undefined);
      looked.set(at, pending);
    }
    const facts = await pending;
    if (facts) {
      const matches = ids.get(identityOf(facts));
      if (matches?.some((place) => refuses(place, path.slice(at.length + 1)))) return true;
      if (at === path && facts.isFile() && facts.nlink > 1 && (await linkedRootFile(facts, places)))
        return true;
    }
    if (dirname(at) === at) return false;
  }
}

/** A hard link has no parent in common with its source. For multiply named files
 * check the loose files directly in each app and work root (including the grant),
 * without walking the person's projects or following links out of the root. */
async function linkedRootFile(file: Stats, places: ProtectedPlaces): Promise<boolean> {
  for (const place of places) {
    if (typeof place === "string") continue;
    const entries = await readdir(place.root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || place.readable(entry.name)) continue;
      const other = await lstat(join(place.root, entry.name)).catch(() => undefined);
      if (other && identityOf(other) === identityOf(file)) return true;
    }
  }
  return false;
}

function identityOf(facts: Stats): string {
  return `${facts.dev}:${facts.ino}`;
}

function isWithin(path: string, place: string): boolean {
  return path === place || path.startsWith(`${place}${sep}`);
}

/**
 * A place as its links resolve, through the nearest folder on it that
 * exists, so a place made after the first look still matches, under a
 * linked folder too.
 */
async function resolvedPlace(place: string): Promise<string> {
  const rest: string[] = [];
  let at = normalize(place);
  for (;;) {
    const real = await realpath(at).catch(() => undefined);
    if (real) return join(real, ...rest);
    const up = dirname(at);
    if (up === at) return normalize(place);
    rest.unshift(basename(at));
    at = up;
  }
}
