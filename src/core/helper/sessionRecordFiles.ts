import { isAbsolute, relative, sep } from "node:path";
import { type DueFile, writeDueOutsideData } from "../integrations";

/** A record's path under its task's `sessions` folder, slash-separated; none outside it. */
export function recordName(sessions: string, path: string | undefined): string | undefined {
  if (!path) return undefined;
  const name = relative(sessions, path);
  if (!name || name.startsWith("..") || isAbsolute(name)) return undefined;
  return name.split(sep).join("/");
}

/**
 * Names only the files it changed under `sessions`, the record the home
 * copies whole; the Claude client's own files it changed are not copied.
 */
export async function rewriteSessionRecords(
  sessions: string,
  due: readonly DueFile[],
  rule: Parameters<typeof writeDueOutsideData>[1],
  legacy: Parameters<typeof writeDueOutsideData>[2],
  held?: Parameters<typeof writeDueOutsideData>[3],
): Promise<{ changed: string[]; replaced: number; finished: boolean }> {
  const written = await writeDueOutsideData(due, rule, legacy, held);
  const changed = written.changed.flatMap((file) => recordName(sessions, file) ?? []);
  return { changed, replaced: written.replaced, finished: written.finished };
}
