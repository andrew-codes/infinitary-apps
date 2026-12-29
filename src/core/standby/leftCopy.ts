import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { STANDBY_DROP_ORDER } from "@shared/standby";
import { FolderBusyError, lockFolder } from "../helper/lock";
import { JOINING_FILE } from "../homeMove/joinHere";
import { STANDBY_DIR, StandbyKeeper } from "./keeper";

/**
 * Deletes the copy of the record a work service once kept beside this first
 * mate (docs/devices.md, "A copy left beside the first mate"), which holds
 * the first mate's own key and which no home orders deleted once that
 * service is gone.
 *
 * The grant (`home.json`) decides. While it is there the copy may be kept
 * for another home, or a takeover may still start from it: a takeover sets
 * the grant aside only after its first mate arrived (`finishHandOver`). One
 * that cannot be read counts too. A join still noted is not settled, and a
 * run that holds the folder may still use the copy; the next start looks again.
 */
export async function dropLeftCopy(homeData: string, log: (line: string) => void): Promise<void> {
  const workDir = join(homeData, "work");
  if (!(await isThere(join(workDir, STANDBY_DIR)))) return;
  let release: () => void;
  try {
    release = lockFolder(workDir);
  } catch (error) {
    if (error instanceof FolderBusyError) return;
    throw error;
  }
  try {
    // Read under the lock, so no run starts on a grant written meanwhile.
    if (await isThere(join(workDir, "home.json"))) return;
    if (await isThere(join(homeData, JOINING_FILE))) return;
    await new StandbyKeeper({ workDir, log }).answer(STANDBY_DROP_ORDER, []);
    // i18n-exempt: a line of the app's own log, never shown
    log("deleted the copy of the record a work service here once kept");
  } finally {
    release();
  }
}

/** Throws on any answer but found or missing, so the copy stays when the disk cannot say. */
async function isThere(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
