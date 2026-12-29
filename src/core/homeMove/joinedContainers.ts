import { join } from "node:path";
import { endEveryContainer } from "../environments/computerEnvironments";
import type { TaskEnvironments, TaskEnvironmentsOptions } from "../environments/taskEnvironments";
import type { TaskService } from "../tasks/taskService";
import { serviceBeside } from "./joinHere";

/**
 * Destroys the containers of the work service this first mate took over
 * (docs/devices.md, "Moving the first mate"): their tasks open new ones under
 * this profile's own mark. A service that still runs beside it keeps its own.
 */
export async function endJoinedContainers(options: {
  homeData: string;
  log: (line: string) => void;
  hostOf?: TaskEnvironmentsOptions["hostOf"];
}): Promise<void> {
  const { homeData, ...rest } = options;
  if (!serviceBeside(homeData))
    await endEveryContainer({ ...rest, dataDir: join(homeData, "work") });
}

/** Destroys every container no open task of this first mate holds, as it starts. */
export function sweepHomeContainers(options: {
  environments: Pick<TaskEnvironments, "sweep">;
  tasks: Pick<TaskService, "get">;
  homeData: string;
}): void {
  const { environments, tasks, homeData } = options;
  void environments
    .sweep((taskId) => {
      const status = tasks.get(taskId)?.status;
      return status === "open" || status === "active";
    })
    .then(() =>
      endJoinedContainers({ homeData, log: (line) => console.warn(`[environments] ${line}`) }),
    )
    .catch((error: unknown) => console.warn("[environments] sweep failed:", error));
}
