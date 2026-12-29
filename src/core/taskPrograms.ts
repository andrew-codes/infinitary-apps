import { execFile } from "node:child_process";
import { inTaskGroup } from "./crewGroups";
import { hostEnv } from "./hostEnv";
import { loadBinProgram } from "./loadBin";
import { hostPlatform } from "./platform";

/**
 * Every program the app starts for a task - a crewmate's shell commands,
 * a coding Claude client, an Antigravity crewmate's program, a hook, a
 * task page's start - goes through `asTaskProgram`, so the system treats
 * it as the crew's rather than the app's.
 *
 * On Linux, when memory and swap run out, the kernel's out-of-memory
 * killer stops the process with the highest score. A task program starts
 * at `TASK_OOM_SCORE_ADJ`, above the app's own processes and the
 * desktop's, so a runaway task program is the one stopped (#480). Raising a
 * process's own score needs no privilege and no systemd, so a container
 * and WSL get it too. A child inherits the score at fork, and Node can
 * set nothing between fork and exec, so `/bin/sh` raises its own score,
 * then execs what comes next in its place. A score already higher is kept, and a
 * `/proc` that refuses the write (a read-only one in some containers)
 * leaves the program at the score it inherited; neither stops the start.
 * A program missing from the system then exits 127 rather than failing
 * the spawn.
 *
 * Where the person's systemd hands them the memory controller, a program
 * with an owner also starts in its task's group under the crew's memory
 * ceiling (`inTaskGroup`, ./crewGroups.ts), and its `label` names it when
 * the system holds or stops it.
 *
 * What comes next is the keeper (scripts/task-keeper.c), once
 * `keepTaskProgramsThrough` found that it runs here: the program starts under
 * it, so whatever the program leaves running has the keeper as its parent,
 * never the person's service manager, which a crewmate ending that parent
 * would take down with the app (docs/helper/leftover-parent.md). The number
 * the app started is then the keeper's front, which leads the program's group
 * and ends as the program ends; `kept` says so. With no keeper the pid is the
 * program's own.
 *
 * A Mac and Windows have no such killer, and there no leftover's parent is a
 * program a crewmate can end: the command comes back unchanged.
 */

export const TASK_OOM_SCORE_ADJ = 500;

// i18n-exempt: a shell line the app runs, never shown to a person.
const RAISE = `{ read -r s < /proc/self/oom_score_adj && [ "$s" -lt ${TASK_OOM_SCORE_ADJ} ] && echo ${TASK_OOM_SCORE_ADJ} > /proc/self/oom_score_adj; } 2>/dev/null`;
const RAISE_THEN_EXEC = `${RAISE}; exec "$@"`;

/** The task a program runs for, and the words that name it to its crewmate. */
export type TaskProgramOwner = { owner: string; label: string };

const KEEPER = "infinitary-keeper";
let keeper: string | undefined;

/**
 * Has every later task program of this process start under the keeper this
 * build ships, and runs it once here to see that it works: a system that
 * cannot run it starts task programs without it, rather than none at all.
 * On until that answer, which comes long before a crewmate's first command,
 * so nothing at startup waits for it.
 */
export async function keepTaskProgramsThrough(
  app: Parameters<typeof loadBinProgram>[0],
): Promise<void> {
  if (hostPlatform() !== "linux") return;
  const program = loadBinProgram(app, KEEPER);
  keeper = program;
  // i18n-exempt: a line for the app's own log.
  const lost = "it passed no exit code on";
  const failed = await new Promise<string | undefined>((done) => {
    execFile(program, ["/bin/sh", "-c", "exit 7"], { env: hostEnv(), timeout: 5_000 }, (error) =>
      done(error?.code === 7 ? undefined : (error?.message ?? lost)),
    );
  });
  if (failed === undefined || keeper !== program) return;
  keeper = undefined;
  console.warn(`[task-keeper] off: ${failed}`);
}

/** Tests only: start task programs without a keeper again. */
export function resetTaskKeeper(): void {
  keeper = undefined;
}

export type TaskProgramCommand = {
  file: string;
  args: string[];
  /** The process started is the keeper's front, and its one child is the keeper. */
  kept?: true;
};

export function asTaskProgram(
  file: string,
  args: readonly string[],
  platform: NodeJS.Platform = hostPlatform(),
  task?: TaskProgramOwner,
): TaskProgramCommand {
  if (platform !== "linux") return { file, args: [...args] };
  const first = keeper ?? file;
  const rest = keeper ? [file, ...args] : args;
  const kept = keeper ? { kept: true as const } : {};
  const group = task ? inTaskGroup(task.owner, task.label, first, rest) : undefined;
  if (!group)
    return { file: "/bin/sh", args: ["-c", RAISE_THEN_EXEC, "sh", first, ...rest], ...kept };
  // `systemd-run` reaches the person's systemd through XDG_RUNTIME_DIR, which a
  // service or desktop launch always passes on; a caller's environment without
  // it gets the app's own, and the program sees it too. The folder rides as
  // `$0`, so no character in it is read as shell.
  // i18n-exempt: a shell line the app runs, never shown to a person.
  const script = `${RAISE}; [ -n "\${XDG_RUNTIME_DIR-}" ] || export XDG_RUNTIME_DIR="$0"; exec "$@"`;
  return { file: "/bin/sh", args: ["-c", script, group.runtimeDir, ...group.args], ...kept };
}
