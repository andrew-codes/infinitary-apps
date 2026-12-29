import { keepTaskProgramsThrough } from "@core/taskPrograms";
import { app } from "electron";

/**
 * On Linux, has this process start every task program under the keeper it
 * ships (docs/helper/leftover-parent.md). Called before the first crewmate's
 * session opens.
 */
export function keepThroughShippedProgram(): void {
  void keepTaskProgramsThrough({
    packaged: app.isPackaged,
    resourcesDir: process.resourcesPath,
    appDir: app.getAppPath(),
  });
}
