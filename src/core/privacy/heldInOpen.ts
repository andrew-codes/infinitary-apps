import { runTool } from "./privacyLog";

/** A stack read with fewer looks than this says nothing: a busy program opens files too. */
const LOOKS_MIN = 10;
/** `sample` looks for a second, then names what it saw, which can take many seconds on a busy Mac. */
const READ_LIMIT_MS = 60_000;

/**
 * Whether one thread was inside `open` at every look, by a report of macOS's
 * `sample`: that is where macOS keeps a program while a person has not
 * answered about a folder. Undefined for a report that holds too few looks.
 */
export function openHeldThread(report: string): boolean | undefined {
  let looks = 0;
  let most = 0;
  for (const line of report.split("\n")) {
    const thread = /^\s+(\d+) Thread_/.exec(line)?.[1];
    if (thread) {
      looks = Number(thread);
      most = Math.max(most, looks);
      continue;
    }
    const open = /^[\s+!:|]+(\d+) _*open(?:at)?(?:_nocancel|\$NOCANCEL)? {2}\(in libsystem_kernel/;
    if (looks >= LOOKS_MIN && Number(open.exec(line)?.[1]) === looks) return true;
  }
  return most >= LOOKS_MIN ? false : undefined;
}

/** Whether a program waits inside `open` now; undefined when its stack cannot be read. */
export async function heldInOpen(pid: number): Promise<boolean | undefined> {
  const args = [String(pid), "1", "10", "-mayDie", "-file", "/dev/stdout"];
  const report = await runTool("/usr/bin/sample", args, READ_LIMIT_MS);
  return report === undefined ? undefined : openHeldThread(report);
}
