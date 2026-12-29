import { readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * The crash files in Crashpad's folder (docs/crash-file.md): which process
 * each came from, and which stay.
 */

/** The newest crash files of the app's own main process that stay on the computer. */
export const CRASH_FILES_KEPT = 5;

/** Where Crashpad puts a finished file: `reports` on Windows, the other two elsewhere. `new` holds unfinished ones. */
export const FINISHED_FOLDERS = ["pending", "completed", "reports"] as const;

/** The minidump stream Crashpad writes its own facts to (`kMinidumpStreamTypeCrashpadInfo`). */
const CRASHPAD_STREAM = 0x43500001;

/**
 * The named values a crash file carries, Electron's and the app's own, or
 * null when the bytes are no whole crash file. The layout is Crashpad's
 * `minidump_extensions.h`.
 */
export function crashNotes(file: Buffer): Record<string, string> | null {
  const notes: Record<string, string> = {};
  const number = (at: number) => file.readUInt32LE(at);
  const text = (at: number) => file.toString("utf8", at + 4, at + 4 + number(at));
  const pairs = (at: number) => {
    for (let i = 0; i < number(at); i++)
      notes[text(number(at + 4 + i * 8))] = text(number(at + 8 + i * 8));
  };
  try {
    if (file.toString("latin1", 0, 4) !== "MDMP") return null;
    const streams = number(12);
    for (let i = 0; i < number(8); i++) {
      if (number(streams + i * 12) !== CRASHPAD_STREAM) continue;
      const info = number(streams + i * 12 + 8);
      if (number(info + 36)) pairs(number(info + 40));
      if (!number(info + 44)) continue;
      const modules = number(info + 48);
      for (let j = 0; j < number(modules); j++) {
        const module = number(modules + 4 + j * 12 + 8);
        if (number(module + 12)) pairs(number(module + 16));
        if (!number(module + 20)) continue;
        const annotations = number(module + 24);
        for (let k = 0; k < number(annotations); k++) {
          const each = annotations + 4 + k * 12;
          notes[text(number(each))] = text(number(each + 8));
        }
      }
    }
    return notes;
  } catch {
    return null;
  }
}

/**
 * Keeps the newest `keep` crash files of the app's main process under
 * `folder` and removes every other. On a Mac a program started by the app
 * inherits its crash handler, so a crewmate's own program that crashes, and
 * each window's page, leaves a file here too: those hold other people's
 * memory and would push the main process's files out.
 */
export async function sweepCrashFiles(folder: string, keep = CRASH_FILES_KEPT): Promise<void> {
  const own: { path: string; at: number }[] = [];
  for (const name of FINISHED_FOLDERS) {
    const dir = join(folder, name);
    const files = await readdir(dir).catch(() => []);
    for (const file of files.filter((each) => each.endsWith(".dmp"))) {
      const path = join(dir, file);
      try {
        const { mtimeMs } = await stat(path);
        if (crashNotes(await readFile(path))?.process_type === "browser")
          own.push({ path, at: mtimeMs });
        else await remove(path);
      } catch {
        // Windows holds a file still being written; the next sweep reads it again.
      }
    }
  }
  own.sort((a, b) => b.at - a.at);
  for (const { path } of own.slice(keep)) await remove(path).catch(() => {});
}

/** Removes a crash file and, on Linux, the record Crashpad keeps beside it. */
async function remove(path: string): Promise<void> {
  await rm(path, { force: true });
  await rm(path.replace(/\.dmp$/, ".meta"), { force: true });
}
