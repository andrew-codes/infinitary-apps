import { constants } from "node:fs";
import { copyFile } from "node:fs/promises";
import { hostPlatform } from "../platform";
import { cloneEntry } from "../workspace/macFiles";

/**
 * `privateCopy` off this thread and with no program started, for copies of
 * many files or of large ones: `to` is a new path, and later writes to either
 * never reach the other. On a Mac clonefile(2) makes the clone, since Node's
 * own clone flag writes every byte again there; a disk that cannot clone, or
 * a pair of volumes a clone cannot span, gets a full copy.
 * Apart from `privateCopy`, which the database opens with, so that opening
 * one loads no native call library.
 */
export async function privateCopyApart(from: string, to: string): Promise<void> {
  if (hostPlatform() === "darwin") {
    try {
      await cloneEntry(from, to);
      return;
    } catch {
      // The full copy below answers for a disk that cannot clone, and throws what is truly wrong.
    }
  }
  await copyFile(from, to, constants.COPYFILE_FICLONE);
}
