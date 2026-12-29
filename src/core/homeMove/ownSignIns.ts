import { join } from "node:path";
import { clearCrewSignIn, crewStore } from "../antigravity/antigravityHomes";
import type { AppPaths } from "../paths";
import type { TaskService } from "../tasks/taskService";
import { ARRIVING_FILES, HOME_ARRIVING_DIR } from "./record";
import { foldersIn } from "./setAsideTasks";

type Log = (line: string) => void;

async function clearIn(stores: readonly string[], log: Log): Promise<void> {
  for (const store of stores)
    try {
      await clearCrewSignIn(store);
    } catch (error) {
      log(
        `[antigravity] a sign-in in ${store} stays until the next start: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
}

/** The program's folder of a task, by the folder its tasks lie in; none through a link. */
async function taskStore(tasks: string, taskId: string): Promise<string[]> {
  const task = join(tasks, taskId);
  return (await foldersIn(task)).includes("sessions") ? [crewStore(join(task, "sessions"))] : [];
}

/**
 * Removes the Antigravity sign-in each of these tasks' folders holds
 * (`clearCrewSignIn`). Only before any crewmate's program opens: a running
 * one reads its sign-in there.
 */
export async function clearTaskSignIns(
  tasks: string,
  taskIds: readonly string[],
  log: Log,
): Promise<void> {
  const real = new Set(await foldersIn(tasks));
  for (const taskId of taskIds)
    if (real.has(taskId)) await clearIn(await taskStore(tasks, taskId), log);
}

/**
 * The same for a whole record no program runs in, laid out as the first
 * mate's data folder.
 */
export async function clearSignInsIn(record: string, log: Log): Promise<void> {
  const roots = await foldersIn(record);
  if (roots.includes("firstmate")) await clearIn([crewStore(join(record, "firstmate"))], log);
  if (!roots.includes("crewmates")) return;
  const tasks = join(record, "crewmates");
  await clearTaskSignIns(tasks, await foldersIn(tasks), log);
}

/** The same for each move's files in the work folder `workDir`. */
export async function clearArrivingSignIns(workDir: string, log: Log): Promise<void> {
  const arriving = join(workDir, HOME_ARRIVING_DIR);
  for (const move of await foldersIn(arriving))
    await clearSignInsIn(join(arriving, move, ARRIVING_FILES), log);
}

/**
 * The home's own at its start, awaited before its crew: every open task's,
 * and each move's files here. A closed task's folder goes whole
 * (docs/task-retention.md), and so does an earlier first mate's.
 */
export async function clearHomeSignIns(
  paths: Pick<AppPaths, "userData" | "crewmatesDir">,
  tasks: Pick<TaskService, "listLive">,
): Promise<void> {
  const log = (line: string) => console.warn(`[infinitary] ${line}`);
  void clearArrivingSignIns(join(paths.userData, "work"), log);
  await clearTaskSignIns(
    paths.crewmatesDir,
    tasks.listLive().map((task) => task.id),
    log,
  );
}
