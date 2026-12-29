import { hostPlatform } from "../platform";
import { neverATasks } from "./groupOwners";
import type { Held } from "./loadRunCalls";
import type { ProcessReading } from "./processResources";
import { windowsJobs } from "./windowsProcesses";

/**
 * Signal zero observes existence only. It never kills, pauses or changes scheduling.
 * Group 1 is never asked about: `kill(-1, 0)` walks every process on the computer, which
 * held the app's main thread for up to 15 s on a busy Mac, every 2 seconds.
 * Windows has no process groups: there the group is the job the app made, and
 * it exists while a program is in it.
 */
export function loadGroupExists(group: number): boolean {
  if (neverATasks(group)) return false;
  if (hostPlatform() === "win32") return windowsJobs.exists(group);
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** The Windows jobs a heavy run's group is (`WindowsJobs`). */
export type LoadJobs = {
  lead: (pid: number, started: string) => string | undefined;
  adopt: (pid: number, started: string) => boolean;
  /** Ends the programs in the job kept under `pid`: all but its leader, or every one. */
  stop?: (pid: number, leaderToo: boolean) => boolean;
};

/**
 * A cancel's signal to a run's whole group. Windows has no signals: a
 * termination ends every program in the run's job but its leader, the
 * wrapper. A running run's wrapper then exits with the status it read for its
 * program, which Git Bash reads as 0 for one of its own programs, and its
 * outer wrapper learns the cancel from the line's peak answer; a waiting one
 * asks the line again and ends on the cancel's refusal, or with the status of
 * the request it was making. Git Bash started that wrapper from a stand-in
 * program outside the job, which reports a wrapper ended from outside as
 * exiting 0, so ending it at once would leave the outer wrapper reading a
 * waiting run's end as a success. A kill ends the whole job, wrapper included.
 * It refuses group 1 and below whoever asks: that signal reaches every program
 * of this user, or the app's own group (`neverATasks`).
 */
export function stopLoadGroup(
  jobs: LoadJobs | undefined,
  kill: (pid: number, signal: "SIGTERM" | "SIGKILL") => unknown = (pid, signal) =>
    process.kill(pid, signal),
): (group: number, signal: "SIGTERM" | "SIGKILL") => void {
  return (group, signal) => {
    if (neverATasks(group))
      throw new Error(`Process group ${group} is no run's, so it takes no signal.`);
    if (hostPlatform() === "win32") {
      jobs?.stop?.(group, signal === "SIGKILL");
      return;
    }
    try {
      kill(-group, signal);
    } catch (error) {
      // The group ended between the identity check and the signal.
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
}

/**
 * A waiter only: the recorded caller ended, or the wrapper now has another
 * parent. A leader with no parent the system can name (Windows) keeps the
 * caller its wrapper named, and leaves when that program ends.
 */
export function callerGone(held: Held, byPid: Map<number, ProcessReading>): boolean {
  if (held.state !== "waiting" || !held.caller) return false;
  const leader = byPid.get(held.pid);
  if (!leader || leader.started !== held.started) return false;
  const caller = byPid.get(held.caller.pid);
  return (
    (leader.parent !== 0 && leader.parent !== held.caller.pid) ||
    !caller ||
    caller.started !== held.caller.started ||
    caller.exited === true
  );
}

/** The admitted program ran in the group leader; the group outliving it is leftovers. */
export function programExited(held: Held, byPid: Map<number, ProcessReading>): boolean {
  if (held.state !== "running") return false;
  const leader = byPid.get(held.pid);
  return (
    !leader ||
    leader.group !== held.pid ||
    leader.started !== held.started ||
    leader.exited === true
  );
}
