import { constants } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { app } from "electron";
import koffi from "koffi";
import { hostPlatform } from "../core/platform";
import { appExecutable } from "./appExecutable";
import { followInstalledProgram, programIdentity } from "./runCommand";

/**
 * A Mac app opened while the installer swaps it (docs/mac-installation.md,
 * "Opened during an install"): the installer moves the old app into a
 * temporary folder, puts the new one in its place and deletes the old one, so
 * a program macOS had already begun to start goes on from the old file. Its
 * own path then names the new app, so only the system can say which file it
 * runs. macOS's updater takes no feed from a program whose file is deleted,
 * and then never answers when asked for the update.
 */

/** What `runningProgram` gives for a program whose own file is deleted: no installed file reads as it. */
export const REMOVED_PROGRAM = "removed";

/** Marks a start this file made, so a Mac that misreads its files starts the app again once, never in a loop. */
export const FROM_INSTALLED_ARG = "--from-installed-copy";

/** The longest an install seen here had its app out of place was 1 ms; past this the start goes on as it is. */
const OUT_OF_PLACE_MS = 10_000;

/** Past the end of an install under way as the window opened: one takes about 9 s here, and a slow Mac longer. */
const INSTALL_MS = 120_000;
const READ_EVERY_MS = 1_000;

/** `PROC_PIDPATHINFO_MAXSIZE` (sys/proc_info.h). */
const PATH_BYTES = 4096;

/** Where the file a program runs is now, followed through a move; `REMOVED_PROGRAM` once deleted, null unread. */
export function runningFile(pid: number): string | null {
  // i18n-exempt: a native function signature, never shown to a person.
  const signature = "int proc_pidpath(int pid, _Out_ void *buffer, uint32_t size)";
  try {
    const read = koffi.load("/usr/lib/libSystem.B.dylib").func(signature) as (
      pid: number,
      buffer: Buffer,
      size: number,
    ) => number;
    const buffer = Buffer.alloc(PATH_BYTES);
    const length = read(pid, buffer, PATH_BYTES);
    if (length > 0) return buffer.toString("utf8", 0, length);
    return koffi.errno() === constants.errno.ENOENT ? REMOVED_PROGRAM : null;
  } catch (error) {
    console.warn(`[app] could not read which file runs: ${(error as Error).message}`);
    return null;
  }
}

/**
 * The app's executable in the copy this process runs, as `programIdentity`
 * names a file. Null off an installed Mac app, or where macOS does not say.
 */
export function runningProgram(): string | null {
  if (hostPlatform() !== "darwin" || !app.isPackaged) return null;
  const file = runningFile(process.pid);
  if (file === null || file === REMOVED_PROGRAM) return file;
  // Another account's installer moves the old app into a folder this account cannot read.
  return programIdentity(appExecutable(file, "darwin")) ?? REMOVED_PROGRAM;
}

/** Whether another copy stands where this process's app was installed; false while nothing does. */
export function runsReplacedCopy(): boolean {
  if (process.argv.includes(FROM_INSTALLED_ARG)) return false;
  const running = runningProgram();
  const installed = programIdentity(process.execPath);
  return running !== null && installed !== null && installed !== running;
}

/** Starts the installed copy once this process ended, which the caller does next. */
export function startInstalledCopy(args: readonly string[]): void {
  console.warn("[app] another copy is installed in place of this one; starting it");
  app.relaunch({ args: [...args.filter((arg) => arg !== FROM_INSTALLED_ARG), FROM_INSTALLED_ARG] });
}

/**
 * A window's first step, before it takes a lock or opens the data folder:
 * true when it runs a replaced copy, and the installed one starts instead.
 */
export async function leftForInstalledCopy(): Promise<boolean> {
  if (hostPlatform() !== "darwin" || !app.isPackaged) return false;
  const giveUp = Date.now() + OUT_OF_PLACE_MS;
  while (programIdentity(process.execPath) === null && Date.now() < giveUp) await pause(50);
  if (!runsReplacedCopy()) return false;
  startInstalledCopy(process.argv.slice(1));
  app.exit(0);
  return true;
}

/**
 * Follows a window whose copy is moved away only after its first look
 * (`leftForInstalledCopy`), for its first minutes only: a replacement after
 * them, as by hand, waits for the next update (`runsReplacedCopy`,
 * ./host/macUpdates.ts) and never restarts the app under the person.
 */
export function followInstall(replaced: () => void): void {
  const running = runningProgram();
  if (running === null || process.argv.includes(FROM_INSTALLED_ARG)) return;
  followInstalledProgram({
    path: process.execPath,
    running,
    every: READ_EVERY_MS,
    forMs: INSTALL_MS,
    updated: replaced,
  });
}
