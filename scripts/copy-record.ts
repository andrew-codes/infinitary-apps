/**
 * Copies a running app's saved record into an empty folder for a lab run
 * (docs/testing/copying-a-live-record.md).
 *
 *   pnpm copy:record <folder>                       the record this computer's app keeps
 *   pnpm copy:record <folder> --user-data <dir>     another data folder's
 *
 * `dd`, never `cp -c` or Node's copy: a clone shares the live file's disk
 * blocks, so the next fold of the app's log has to give each page it writes a
 * block of its own, and macOS holds every read of that file until the fold's
 * writes end. Two such clones held an alpha's main thread for 4.3 and 5.8 seconds.
 */
import Database from "better-sqlite3";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  rmSync,
  statfsSync,
  statSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defaultUserDataDir } from "./dispatch-corpus/userData.ts";

const RECORD = "firstmate.db";

/** What stays free on the disk after a copy: running apps and checks stop or fail on a full one. */
const KEPT_FREE_BYTES = 10 * 1024 ** 3;

export type CopyFile = (from: string, to: string) => void;

/**
 * A program of its own: closing a file this process also has open in SQLite
 * drops SQLite's lock on it, and an app that quits then removes the log.
 */
const ownBlocks: CopyFile = (from, to) => {
  execFileSync("/bin/dd", [`if=${from}`, `of=${to}`, "bs=8388608"], {
    env: {},
    stdio: ["ignore", "ignore", "pipe"],
  });
};

/** The log's 32-byte header, which SQLite rewrites each time the log starts over. */
function logHeader(log: string): string {
  const file = openSync(log, "r");
  try {
    const bytes = Buffer.alloc(32);
    return bytes.toString("hex", 0, readSync(file, bytes));
  } finally {
    closeSync(file);
  }
}

/** Copies the record in `userData` into `folder` as it stood at one commit; answers the copy's path. */
export function copyRecord(
  userData: string,
  folder: string,
  { copyFile = ownBlocks }: { copyFile?: CopyFile } = {},
): string {
  const from = join(userData, RECORD);
  const to = join(folder, RECORD);
  for (const path of [to, `${to}-wal`, `${to}-shm`])
    if (existsSync(path)) throw new Error(`${path} already exists`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const size = statSync(from).size;
  const disk = statfsSync(folder);
  if (disk.bavail * disk.bsize < size + KEPT_FREE_BYTES)
    throw new Error(
      `The copy needs ${Math.ceil(size / 1024 ** 3)} GB and leaves less than 10 GB free on this disk`,
    );
  const live = new Database(from, { readonly: true, fileMustExist: true });
  try {
    // While a read is held, no page a fold writes during the file's copy can
    // leave the log before the log is copied after it.
    live.exec("BEGIN");
    live.prepare("SELECT count(*) FROM sqlite_master").get();
    copyFile(from, to);
    const log = `${from}-wal`;
    if (existsSync(log)) {
      // A log already folded whole when the read began can still start over, once,
      // and a copy taken across that mixes old pages into the newer file.
      const before = logHeader(log);
      copyFile(log, `${to}-wal`);
      if (logHeader(log) !== before) copyFile(log, `${to}-wal`);
    }
  } catch (error) {
    for (const path of [to, `${to}-wal`]) rmSync(path, { force: true });
    throw error;
  } finally {
    live.close();
  }
  return to;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--user-data");
  const [, userData] = at === -1 ? [] : args.splice(at, 2);
  const [folder] = args;
  if (args.length !== 1 || !folder || folder.startsWith("-") || (at !== -1 && !userData)) {
    console.error("Usage: pnpm copy:record <folder> [--user-data <dir>]");
    process.exit(2);
  }
  console.log(copyRecord(resolve(userData ?? defaultUserDataDir()), resolve(folder)));
}
