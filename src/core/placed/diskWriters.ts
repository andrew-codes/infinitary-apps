import type { ProcessReading } from "./processResources";

export type ProcessTable = ReadonlyMap<number, ProcessReading>;

export function processTable(processes: readonly ProcessReading[]): ProcessTable {
  return new Map(processes.map((row) => [row.pid, row]));
}

/**
 * The writers of one file that the disk pause stops and the warning names: each
 * running writer that started no other running writer of it. Programs above the
 * one producing the bytes, such as a load wrapper, its supervisor and the shell
 * that redirected the output, only hold the same descriptor and wait on it.
 * Undefined when the table cannot answer: a writer missing from it, or a broken
 * walk between two running writers.
 *
 * Runs on the main thread for every shared file in a disk scan, so it walks
 * each running writer's ancestors once (writers times depth), never once per
 * pair of writers, and takes the table indexed once per reading.
 */
export function deepestWriters(
  writers: Iterable<number>,
  byPid: ProcessTable,
): number[] | undefined {
  const running: number[] = [];
  for (const pid of new Set(writers)) {
    const row = byPid.get(pid);
    if (!row) return undefined;
    if (!row.exited && !row.stopped) running.push(pid);
  }
  if (running.length < 2) return running;
  const writing = new Set(running);
  const above = new Set<number>();
  for (const pid of running) {
    // The parents this writer's line passes, including one missing from the table.
    const line = new Set<number>([pid]);
    let current = byPid.get(pid);
    let broken = false;
    while (current && current.parent > 0 && !line.has(current.parent)) {
      line.add(current.parent);
      if (writing.has(current.parent)) above.add(current.parent);
      current = byPid.get(current.parent);
      broken = !current;
    }
    // A broken line still answers for every writer it passed before the break.
    if (broken && running.some((other) => !line.has(other))) return undefined;
  }
  return running.filter((pid) => !above.has(pid));
}
