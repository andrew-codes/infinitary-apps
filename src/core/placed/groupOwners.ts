import { crewShellOf } from "./loopbackCaller";
import { declaredGroupOwner, type ProcessReading } from "./processResources";
import { processRoots } from "./processRoots";
import type { ShellGroup } from "./shellGroups";

/** What the heavy-run line tells whose a process group is by, beside `processRoots`. */
export type GroupOwners = {
  /** The crewmate shell that started a group, until its task closes (`ShellGroups.of`). */
  shells: (group: number) => ShellGroup | undefined;
  /** The app's own process number; this process unless named. */
  app?: number;
};

// i18n-exempt: a refusal the crewmate's command reads, served to a model in English
export const NOT_THE_TASKS =
  "This process group is not shown to be this task's: no shell or program the app started for this task leads to it. It took no place in the line and nothing started. Run the program with infinitary-load-axi run from this task's own shell; a session that left that shell, such as tmux or setsid, is outside it.";
// i18n-exempt: a refusal the crewmate's command reads, served to a model in English
export const NOT_SIGNALLED =
  "Its process group is not shown to be this task's, so nothing was stopped and no signal was sent. Leave it: it leaves this computer's line by itself.";
// i18n-exempt: a journal line for reading later, never shown in the window
export const NEVER_A_TASKS_WHY =
  "its process group can never be a task's, so the line dropped it and sent no signal";

/**
 * Whether a group can never be a task's run, whatever a saved hold says. A
 * signal to group 1 is one to every program of this user (`kill(-1)`), and one
 * to group 0 is one to the app's own group. `appGroups` are the groups whose
 * signal would end the app.
 */
export function neverATasks(group: number, appGroups?: ReadonlySet<number>): boolean {
  return !(group > 1) || appGroups?.has(group) === true;
}

/** The groups holding the app or a program above it, or none without `owners`. */
export function appGroupsOf(
  rows: readonly ProcessReading[],
  owners: GroupOwners | undefined,
): ReadonlySet<number> {
  if (!owners) return new Set();
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  return new Set(above(owners.app ?? process.pid, byPid).map((row) => row.group));
}

/**
 * The task a program is running for, or undefined when nothing shows one:
 * the nearest program, itself first and then each one above it, that the app
 * started for a task, that is in a crewmate shell's group or that is in a run
 * already in the line. A program that left all three, as under tmux, reads the
 * same as one of the person's own, so neither is a task's.
 */
export function taskOfProgram(
  pid: number,
  rows: readonly ProcessReading[],
  owners: GroupOwners,
): string | undefined {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const roots = processRoots.read();
  const groups = processRoots.readGroups();
  for (const row of above(pid, byPid)) {
    const owner =
      roots.get(row.pid) ??
      crewShellOf(row, byPid, owners.shells)?.owner ??
      declaredGroupOwner(row, byPid, groups);
    if (owner) return owner;
  }
  return undefined;
}

/** The program and each one above it, nearest first, short of the system's first process. */
function above(pid: number, byPid: ReadonlyMap<number, ProcessReading>): ProcessReading[] {
  const found = new Set<ProcessReading>();
  for (let row = byPid.get(pid); row && row.pid > 1 && !found.has(row); row = byPid.get(row.parent))
    found.add(row);
  return [...found];
}
