/**
 * The crew side of one wake per computer for a lost connection (docs/inbox.md,
 * "A computer that cannot reach the provider"): which computer a task runs
 * on, the open tasks there, and the back wake that sends the failed lanes on.
 * `ComputerOutages` keeps the record; `CrewTurns.endTurn` reads it.
 */
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { connectionBackWake } from "./outageWakes";

/** The computer a task runs on, as the task record names it. */
export function computerOfTask(core: CrewCore, taskId: string): string {
  const record = core.options.tasks.get(taskId);
  return record ? core.moves.computerOf(record) : RUNS_ON_THIS_MAC;
}

/** The open work tasks on one computer, oldest first. */
export function openTasksOn(core: CrewCore, computer: string): { id: string; title: string }[] {
  return core.options.tasks
    .listActive()
    .filter((record) => record.kind === "work" && core.moves.computerOf(record) === computer)
    .map((record) => ({ id: record.id, title: record.title }));
}

/**
 * A turn went through on a computer whose lost connection the first mate
 * heard about: the other lanes that failed there are due now and go on, and
 * the first mate hears it once, naming them.
 */
export function tellConnectionBack(
  core: CrewCore,
  task: TaskRuntime,
  computer: string | undefined,
  ended: readonly string[],
): void {
  const wentOn: { id: string; title: string }[] = [];
  for (const id of ended) {
    const record = core.options.tasks.get(id);
    if (!record || TaskService.isClosed(record)) continue;
    core.options.inbox.retryNow(id);
    core.watch.deliverLane(id);
    wentOn.push({ id, title: record.title });
  }
  core.hooks().notifyOp(connectionBackWake(task, computer, wentOn), "agent", task.id);
}
