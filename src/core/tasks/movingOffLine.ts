import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { TaskRecord } from "../storage/taskRecordTypes";
import type { TaskService } from "./taskService";

type MovingTasks = Pick<TaskService, "movingOffComputer" | "keptUntilWrite"> & {
  graph: { openChildren(taskId: string): TaskRecord[] };
};

/** Whether the task's own independent review is still open. */
export function reviewOpen(tasks: Pick<MovingTasks, "graph">, taskId: string): boolean {
  return tasks.graph.openChildren(taskId).some((child) => child.shape?.kind === "review");
}

/**
 * The tasks whose move off this computer takes their heavy runs out of its
 * line (docs/heavy-runs.md, "A task that moves"). A move that waits for the
 * task's own independent review leaves them in: the review may need the
 * crewmate's next runs, so refusing them would leave the move and the
 * review each waiting on the other.
 *
 * Kept until a task write: when a line's places move, every held claim asks
 * again in one turn, three times each, and reading 20 waiting moves' reviews
 * for each ask held the main thread for 44 ms with 111 claims held (INF-17248).
 */
export function movingOffLine(tasks: MovingTasks, computerId: string): readonly string[] {
  return tasks.keptUntilWrite(`moving-off-line:${computerId}`, () =>
    tasks.movingOffComputer(computerId).filter((taskId) => !reviewOpen(tasks, taskId)),
  );
}

/**
 * Whose runs leave the home's own line, and why, read at the line-claim door
 * (docs/helper/stay-holder.md): `moving` for a move that waits or holds
 * the stay, whose runs keep their place, and `closing` for a stay a close
 * holds or ended, whose runs keep none.
 *
 * Both are kept until a task or stay write, as `movingOffLine` is: when the
 * line's places move, every held claim asks about every waiting task in one
 * turn. `closing` asks the door for a task the first time it is asked about,
 * since listing every task that ever closed would read thousands of rows.
 */
export function homeLineLeaves(tasks: MovingTasks & Pick<TaskService, "stays" | "placement">): {
  moving: () => ReadonlySet<string>;
  closing: () => Pick<ReadonlySet<string>, "has">;
} {
  const closes = (taskId: string): boolean => {
    const door = tasks.stays.door(taskId, "home-line-claim");
    return door.kind !== "pass" && !(door.hold.state === "ending" && door.hold.taker === "move");
  };
  return {
    moving: () =>
      tasks.keptUntilWrite(
        "home-line-moving",
        () =>
          new Set([
            ...tasks.placement.staysTakenBy("move"),
            ...movingOffLine(tasks, RUNS_ON_THIS_MAC),
          ]),
      ),
    closing: () =>
      tasks.keptUntilWrite("home-line-closing", () => {
        const read = new Map<string, boolean>();
        return {
          has: (taskId) => {
            const closing = read.get(taskId) ?? closes(taskId);
            read.set(taskId, closing);
            return closing;
          },
        };
      }),
  };
}
