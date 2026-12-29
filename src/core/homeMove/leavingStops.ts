import { mkdir, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { placedTaskIdSchema } from "@shared/workIdentity";
import { FolderBusyError, lockFolder } from "../helper/lock";
import { handOverStops, holdsStops, stopsFile } from "../tasks/taskStops";

/**
 * The computer a first mate moved away from keeps the stops and keeps its
 * tasks registered there (docs/leftover-programs.md, "A first mate's move"),
 * which a move never carries (`crossesInMove`): once the record went aside,
 * each task's file there goes to that task's folder in this computer's work,
 * after any stops that folder holds. The new home finds the folder at its
 * next contact with this work, as any a task left there (`retireLeftover`),
 * and its close order runs the stops here and leaves each kept job running,
 * kept until the task's own close while the task is open.
 *
 * It takes them only while the work folder is free, before its run starts
 * there; a run already holding it leaves them in the set-aside record.
 * Answers the tasks whose stops it took.
 */
export async function takeStopsLeftHere(
  aside: string,
  workDir: string,
  log: (line: string) => void,
): Promise<string[]> {
  const crewmates = join(aside, "crewmates");
  let names: string[];
  try {
    names = await readdir(crewmates);
  } catch {
    return [];
  }
  const left: string[] = [];
  for (const name of names)
    if (placedTaskIdSchema.safeParse(name).success && (await holdsStops(join(crewmates, name))))
      left.push(name);
  if (!left.length) return [];
  let release: () => void;
  try {
    release = lockFolder(workDir);
  } catch (error) {
    if (!(error instanceof FolderBusyError)) throw error;
    // i18n-exempt: a log line, never shown
    log(
      `the stops ${left.length} task(s) registered here stay with the moved record: its work runs already`,
    );
    return [];
  }
  const taken: string[] = [];
  try {
    for (const task of left) {
      const from = join(crewmates, task);
      const to = join(workDir, "tasks", task);
      try {
        if (await holdsStops(to)) handOverStops(from, to);
        else {
          await mkdir(to, { recursive: true, mode: 0o700 });
          await rename(stopsFile(from), stopsFile(to));
        }
        taken.push(task);
      } catch (error) {
        // i18n-exempt: a log line, never shown
        log(`the stops of ${task} stay with the moved record: ${String(error)}`);
      }
    }
  } finally {
    release();
  }
  return taken;
}
