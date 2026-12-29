import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { AutomaticPlacement } from "../placed/automaticPlacement";
import type { LineReach } from "../placed/lineWait";
import { WaitingMoves } from "../placed/waitingMoves";
import type { TaskService } from "../tasks/taskService";
import type { CrewSupervisor } from "./crewSupervisor";
import { keptOn } from "./lineKeep";

/**
 * The reach of the app's own moves for a wait into the crew
 * (docs/heavy-runs.md, "Waiting work that moves"), over the reach the line's
 * card reads. It also hands the move path the rule each of the app's own
 * moves is read against again before it lands.
 */
export function waitingMovesOf(options: {
  tasks: TaskService;
  crew: Pick<CrewSupervisor, "placement" | "moves">;
  automatic: Pick<AutomaticPlacement, "moveTarget">;
}): (reach: LineReach) => WaitingMoves {
  const { tasks, crew, automatic } = options;
  const kept = keptOn(tasks);
  return (reach) => {
    const moves = new WaitingMoves({
      ...reach,
      now: Date.now,
      task: (taskId) => tasks.get(taskId),
      active: () => tasks.listActive(),
      automatic: (record) => crew.placement.followsAutomatic(record),
      kept: (record) => kept(record.id, record.deviceId ?? null),
      movable: (record) => !crew.moves.eligibility.moveBlocker(record),
      clear: (record) => crew.moves.eligibility.moveWouldWaitFor(record.id).length === 0,
      choose: (record, to) => automatic.moveTarget(record, to),
      asked: (taskId, demand) => tasks.placement.waitMoveAsked(taskId, demand),
      move: (taskId, to, waited) =>
        crew.moves.requestComputerMove(
          taskId,
          to ?? RUNS_ON_THIS_MAC,
          "firstmate",
          [],
          false,
          undefined,
          { waited },
        ),
    });
    crew.moves.checksAppMoves((record, move) => moves.landing(record, move));
    return moves;
  };
}
