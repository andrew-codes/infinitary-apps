import { join } from "node:path";
import { keptFolderName, readKeptIndex } from "../tasks/keptFilesFolder";
import { placeFiles } from "./livePlaces";

/**
 * A task's files that can hold words from outside, as the list of live
 * places names them (`LIVE_PLACES`), for every pass that replaces them
 * (docs/task-retention.md, "Words from outside"): over the live folders
 * (`SavedOutsideData` at the home, `SessionHost` on a computer that runs
 * work) and over those a move or a join set aside (`SetAsideWords`). A file
 * its crewmate made is none of them.
 */

/** Every text file words from outside can be in, in the folder of a task nothing runs in. */
export function taskWordFiles(dir: string): Promise<string[]> {
  return placeFiles("task", dir, "conversation", "placed", "output");
}

/**
 * The outputs saved apart from a task's conversation: a command's, a long
 * tool answer's, and those of the Claude client's background commands. A
 * running command may still write its own.
 */
export function savedOutputs(dir: string): Promise<string[]> {
  return placeFiles("task", dir, "output");
}

/** The folder each closed task's working files are kept in, by task, read once for a pass (docs/task-retention.md, "Keeping working files longer"). */
export function keptTaskFolders(keptDir: string): ReadonlyMap<string, readonly string[]> {
  const folders = new Map<string, string[]>();
  for (const { taskId, key } of readKeptIndex(keptDir).values())
    folders.set(taskId, [...(folders.get(taskId) ?? []), join(keptDir, keptFolderName(key))]);
  return folders;
}

/**
 * What those folders hold of the saved outputs: the client's scratch moves
 * there with the task's temporary folder, and one more such folder stands
 * beside it for each later close.
 */
export async function keptOutputs(folders: readonly string[] = []): Promise<string[]> {
  const found: string[] = [];
  for (const kept of folders) found.push(...(await placeFiles("kept", kept, "output")));
  return found;
}
