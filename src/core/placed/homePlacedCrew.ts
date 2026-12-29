import { saveThereFor } from "../devices/saveThere";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import { TICK_PERIOD_MS, type Ticker } from "../orchestrator/ticker";
import type { LeftoverPrograms } from "../tasks/leftoverPrograms";
import type { PlacedSessions } from "./placedSessions";

/**
 * The crew's answers to the work placed on computers that run work
 * (docs/helper.md), once the supervisor holds the stack.
 */
export function servePlacedToCrew({
  placed,
  supervisor,
  workDevices,
  ticker,
  leftovers,
}: {
  placed: Pick<PlacedSessions, "serve" | "tick">;
  supervisor: CrewSupervisor;
  workDevices: Parameters<typeof saveThereFor>[0];
  ticker: Pick<Ticker, "register">;
  leftovers: Pick<LeftoverPrograms, "decideKept">;
}): void {
  placed.serve({
    adopt: (taskId) => supervisor.adoptPlaced(taskId),
    caughtUp: (taskIds, ahead) => supervisor.placedCaughtUp(taskIds, ahead),
    settled: (taskId) => supervisor.placedSettled(taskId),
    jobExit: (_taskId, exit) => void supervisor.watch.deliverJobEnd(exit),
    reopened: (taskId) => supervisor.placedReopened(taskId),
    toolsNow: (taskId) => supervisor.toolsNow(taskId),
    taskCommandFacts: (taskId, command) => supervisor.toolHooks.appCommandHome(taskId, command),
    reportHeard: (taskId) => supervisor.reportHeard(taskId),
    reportReplayed: (taskId, heard) => supervisor.reportReplayed(taskId, heard),
    reopenModel: (taskId, machine, attach) => supervisor.reopenModel(taskId, machine, attach),
    modelKept: (taskId, machine) => supervisor.moves.keepsModel(taskId, machine),
    letGo: (taskId, now) =>
      now ? supervisor.placedLetGo(taskId, undefined, now) : supervisor.placedLetGo(taskId),
    awayCopyKept: (taskId) => supervisor.moves.tellAwayCopies(taskId),
    leftComputer: (taskId, deviceId, report, order) =>
      supervisor.moves.tellLeftComputer(taskId, deviceId, report, order),
    decideKept: (taskId) => leftovers.decideKept(taskId),
    workHome: () => supervisor.placedWorkHome(),
    letGoUpdate: (deviceId) =>
      supervisor.updates.letGoReturned(deviceId, saveThereFor(workDevices, deviceId)),
  });
  // A computer with work out of reach for a minute is said once in the feed.
  ticker.register("placed-reach", TICK_PERIOD_MS, (now) => placed.tick(now));
}
