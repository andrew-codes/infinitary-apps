import type { ProgramOutcome } from "@shared/leftoverPrograms";
import { endHolder } from "../placed/folderHolders";
import { descendsFrom, type ProcessReading, readProcesses } from "../placed/processResources";

/** The git copying a project here, noted as it started: its number, and when, in ms since the epoch. */
export type CopyingGit = { pid: number; at: number };

/**
 * How far a birth may read from the note: a Mac stamps whole seconds, and
 * Linux places a birth on a wall clock that may have been set right since.
 */
const BIRTH_MARGIN_MS = 5_000;

/** How often the programs under one git are looked for again, each time after ending those found. */
const LOOKS = 5;

/**
 * Ends the git an arrive a restart cut short left copying a project, with
 * every program it started, so an undo may remove the folder. It leads a
 * process group of its own (`gitProcess.ts`), so nothing ended it with the
 * app; Windows has no such group, and there its programs are read from
 * their parents. A program the system gave the number to since was born
 * later than the note, and is left alone.
 *
 * Answers whether one still runs: `unknown` when the system's programs
 * cannot be listed, which another ask would not change.
 */
export async function endCopyingGit(noted: CopyingGit): Promise<"ended" | "running" | "unknown"> {
  let leader: ProcessReading | undefined;
  for (let look = 0; look < LOOKS; look++) {
    const rows = await readProcesses();
    if (!rows) return "unknown";
    leader ??= rows.find(
      (row) =>
        row.pid === noted.pid &&
        !row.exited &&
        row.bornMs !== undefined &&
        Math.abs(row.bornMs - noted.at) <= BIRTH_MARGIN_MS,
    );
    if (!leader) return "ended";
    const left = programsOf(leader, rows);
    if (left.length === 0) return "ended";
    const outcomes: ProgramOutcome[] = await Promise.all(
      left.map(({ pid, started }) => endHolder({ pid, started, name: "git" })),
    );
    if (outcomes.some(({ outcome }) => outcome === "survived")) return "running";
  }
  return "running";
}

/** The leader while it runs, and what it started: a parent number may have been another program's before it. */
function programsOf(leader: ProcessReading, rows: readonly ProcessReading[]): ProcessReading[] {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  return rows.filter((row) => {
    if (row.exited) return false;
    if (row.pid === leader.pid) return row.started === leader.started;
    if (row.bornMs === undefined || row.bornMs < (leader.bornMs ?? 0)) return false;
    return row.group === leader.pid || descendsFrom(row.pid, leader.pid, byPid) === true;
  });
}
