import { createHash, randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { basename, join, relative } from "node:path";
import { RESOURCE_READ_TIMEOUT_MS } from "@shared/resourceReadTimeout";
import { readLsof } from "../placed/openFiles";
import {
  createReadStream,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile,
} from "../plainFs";
import { cloneEntry, copyMetadata, swapEntries, unsharedBytes } from "./macFiles";

/**
 * Gives a resting task's files back the blocks they share with a clean
 * checkout of their repository (`WorktreeSeeds`). A copy starts out sharing
 * them, but a branch switch, a rebase or a second checkout writes whole
 * files again. Each file whose bytes are the clean checkout's trades places
 * with a clone of it, so what a reader finds at its path never changes.
 * Macs only: elsewhere no clean checkout is kept (./worktreeSeeds.ts).
 */

/** A smaller file frees too little for its reads. */
const MIN_BYTES = 16 * 1024;
const CHUNK = 1024 * 1024;
const FILES_PER_BATCH = 200;

/** The clean checkout's files by size and name, each a set of paths to try. */
export type CleanFiles = ReadonlyMap<string, readonly string[]>;

const keyOf = (size: bigint, file: string) => `${size}/${basename(file)}`;

/** Every plain file of at least `MIN_BYTES` under `dir`, outside git's own folders and installed packages. */
async function* plainFiles(dir: string): AsyncGenerator<{ file: string; stat: BigIntStats }> {
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== ".git" && entry.name !== "node_modules") yield* plainFiles(path);
    } else if (entry.isFile()) {
      const stat = await lstat(path, { bigint: true }).catch(() => null);
      // A file with a second name keeps its blocks for that name anyway.
      if (stat?.isFile() && stat.nlink === 1n && stat.size >= MIN_BYTES) yield { file: path, stat };
    }
  }
}

export async function cleanFiles(seed: string): Promise<CleanFiles> {
  const files = new Map<string, string[]>();
  for await (const { file, stat } of plainFiles(seed)) {
    const key = keyOf(stat.size, file);
    files.set(key, [...(files.get(key) ?? []), file]);
  }
  return files;
}

/** Starts a version's digest, which covers its permissions and its bytes. */
const digestWith = (mode: number | bigint) => createHash("sha256").update(`${mode}/`);

/** The digest of `file`, whose permissions are `mode`, when `other` holds the same bytes; null when it does not. */
async function sharedDigest(file: string, mode: bigint, other: string): Promise<string | null> {
  const first = await open(file, "r");
  try {
    const second = await open(other, "r");
    try {
      const a = Buffer.alloc(CHUNK);
      const b = Buffer.alloc(CHUNK);
      const hash = digestWith(mode);
      for (;;) {
        const { bytesRead } = await first.read(a, 0, CHUNK, null);
        // Read whole chunks: a short read of the second file would look like a difference.
        let filled = 0;
        while (filled < bytesRead) {
          const next = await second.read(b, filled, bytesRead - filled, null);
          if (next.bytesRead === 0) return null;
          filled += next.bytesRead;
        }
        if (bytesRead === 0)
          return (await second.read(b, 0, 1, null)).bytesRead === 0 ? hash.digest("hex") : null;
        if (!a.subarray(0, bytesRead).equals(b.subarray(0, bytesRead))) return null;
        hash.update(a.subarray(0, bytesRead));
      }
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
  }
}

/** By the change time, which moves with permissions and attributes too; the modification time moves with writes alone. */
const unchanged = (before: BigIntStats, now: BigIntStats | null): boolean =>
  now !== null &&
  now.ino === before.ino &&
  now.size === before.size &&
  now.ctimeNs === before.ctimeNs;

/** Null when nothing is at the path. */
const ifThere = (caught: NodeJS.ErrnoException): null => {
  if (caught.code === "ENOENT" || caught.code === "ENOTDIR") return null;
  throw caught;
};

/** The digest of the plain file at `path`; null when nothing is there, "other" when something else is. */
async function digestAt(path: string): Promise<string | null> {
  const stat = await lstat(path).catch(ifThere);
  if (!stat?.isFile()) return stat && "other";
  const hash = digestWith(stat.mode);
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  } catch (caught) {
    return ifThere(caught as NodeJS.ErrnoException);
  }
  return hash.digest("hex");
}

/**
 * What stands beside each file in the scratch folder, as `<its name>.json`,
 * from before its trade: the path it left, from that folder, since the app's
 * data may move as a whole; the original's file number; and the digest both
 * versions had.
 */
type Trade = { file: string; ino: string; digest: string };

const noteOf = (aside: string) => `${aside}.json`;

/** Which of these names some program of this account has open or mapped, the app's own included; null when the system cannot say. */
async function heldNames(names: ReadonlySet<string>): Promise<Set<string> | null> {
  const listed = await readLsof(["-F", "n"], {
    timeoutMs: RESOURCE_READ_TIMEOUT_MS * 4,
    maxBuffer: 256 * 1024 * 1024,
    requireComplete: true,
  });
  if (listed === null) return null;
  // By the last part of its path: lsof names a folder by its real path and escapes some characters.
  const open = listed.split("\n").map((path) => basename(path));
  return new Set(open.filter((name) => names.has(name)));
}

/**
 * Settles one file of the scratch folder. It goes only when no program holds
 * it and it is as it was set aside. Otherwise the original a program holds and
 * any version one changed trade back to the path while the version there is
 * untouched, and a version changed while the path's was changed too stays
 * beside it under a name of its own. What can do neither
 * now, such as a clone a program holds or a version whose path is gone, stays
 * for the next time. Answers whether two files traded places, which leaves
 * another one to settle.
 */
async function settleOne(scratch: string, name: string, held: boolean): Promise<boolean> {
  const aside = join(scratch, name);
  const stat = await lstat(aside).catch(ifThere);
  const note = await readFile(noteOf(aside), "utf8").catch(ifThere);
  // Without a note it never reached the path: the note comes before the trade and goes after the file.
  if (stat && note !== null) {
    const { file: from, ino, digest } = JSON.parse(note) as Trade;
    const changed = (await digestAt(aside)) !== digest;
    if (changed || (held && String(stat.ino) === ino)) {
      const file = join(scratch, from);
      const there = await digestAt(file);
      if (there === digest) {
        await swapEntries(aside, file);
        return true;
      }
      if (!changed || there === null) return false;
      await rename(aside, `${file}.${stat.ino}`);
    } else if (held) return false;
  }
  await rm(aside, { force: true });
  await rm(noteOf(aside), { force: true });
  return false;
}

/**
 * Settles every file in a scratch folder, those a quit left there included,
 * and removes the folder once it is empty.
 */
export async function settle(scratch: string): Promise<void> {
  for (let traded = true; traded; ) {
    traded = false;
    const entries = await readdir(scratch).catch(() => []);
    const names = new Set(entries.map((entry) => basename(entry, ".json")));
    if (names.size === 0) break;
    // Before any file is read: one no program holds now, none can write to later, so its bytes are final.
    const held = await heldNames(names);
    for (const name of names) {
      try {
        if (await settleOne(scratch, name, held?.has(name) ?? true)) traded = true;
      } catch (caught) {
        console.warn(`[resting-files] ${join(scratch, name)} stays:`, caught);
      }
    }
  }
  await rmdir(scratch).catch(() => undefined);
}

export type ShareOptions = {
  /** A folder on the same volume for clones on their way in and files on their way out; `settle` empties it. */
  scratch: string;
  /** Asked before each file; false ends the pass. */
  goOn: () => boolean;
};

/** Shares every file under `dir` that has a clean twin, and answers the bytes that frees. */
export async function shareFiles(
  dir: string,
  clean: CleanFiles,
  { scratch, goOn }: ShareOptions,
): Promise<number> {
  await mkdir(scratch, { recursive: true });
  let freed = 0;
  let unsettled = 0;
  try {
    for await (const { file, stat: before } of plainFiles(dir)) {
      if (!goOn()) break;
      const twins = clean.get(keyOf(before.size, file)) ?? [];
      if (twins.length === 0) continue;
      const own = await unsharedBytes(file);
      if (own === 0) continue;
      for (const twin of twins) {
        const aside = join(scratch, randomUUID());
        try {
          // Compared as a clone, so the clean checkout may move on meanwhile.
          await cloneEntry(twin, aside);
          const digest = await sharedDigest(file, before.mode, aside);
          if (digest === null) {
            await rm(aside, { force: true });
            continue;
          }
          await copyMetadata(file, aside);
          const trade: Trade = { file: relative(scratch, file), ino: String(before.ino), digest };
          await writeFile(noteOf(aside), JSON.stringify(trade));
          if (!unchanged(before, await lstat(file, { bigint: true })))
            throw new Error("it changed");
          await swapEntries(aside, file);
          unsettled++;
          freed += own;
        } catch {
          // The file is as it was: a clone or a trade the disk refused changes nothing.
          await rm(aside, { force: true });
          await rm(noteOf(aside), { force: true });
        }
        break;
      }
      if (unsettled < FILES_PER_BATCH) continue;
      unsettled = 0;
      await settle(scratch);
      await mkdir(scratch, { recursive: true });
    }
  } finally {
    await settle(scratch);
  }
  return freed;
}
