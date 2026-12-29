import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { HoursEnd } from "../placed/hoursEnd";
import type { CrewSupervisor } from "./crewSupervisor";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { keptOn } from "./lineKeep";

/** The hours-end sweep's reach into the crew (docs/helper/computer-work-hours.md). */
export function hoursEndOf(
  hours: NonNullable<CrewSupervisorOptions["hoursEnd"]>,
  options: CrewSupervisorOptions,
  crew: Pick<CrewSupervisor, "placement" | "moves" | "watch">,
): HoursEnd {
  const kept = keptOn(options.tasks);
  return new HoursEnd({
    now: Date.now,
    hoursOf: (computerId) => hours.hoursOf(computerId),
    active: () => options.tasks.listActive(),
    computers: () => hours.computers(),
    inReach: (computerId, taskId) =>
      computerId === null || options.machines?.ready(computerId, taskId) === true,
    automatic: (record) => crew.placement.followsAutomatic(record),
    movable: (record) => !crew.moves.eligibility.moveBlocker(record),
    kept: (record) => kept(record.id, record.deviceId ?? null),
    safePause: (taskId) => crew.moves.eligibility.pauseBlockers(taskId).length === 0,
    // Its rehearsal there, so a computer that would refuse the landing is never asked to take it,
    // and a refused move is asked again only once that computer's answer changed. Read from what
    // this Mac last heard of its accounts, as each sweep and the ask read it; the safe pause reads fresh.
    takes: async (record, computerId) =>
      !(await crew.moves.eligibility
        .landingRefusal(
          record,
          computerId ?? RUNS_ON_THIS_MAC,
          crew.moves.eligibility.computerOf(record),
          undefined,
          false,
        )
        .catch(() => ({ kind: "reach" as const, text: "" }))),
    move: (record, to) =>
      crew.moves.requestComputerMove(
        record.id,
        to ?? RUNS_ON_THIS_MAC,
        "firstmate",
        [],
        false,
        undefined,
        { workHours: true },
      ),
    setWatch: (taskId, watch, line) => options.tasks.placement.setHoursWatch(taskId, watch, line),
    deliver: (taskId) => crew.watch.deliverLane(taskId),
    nameOf: (computerId) => crew.moves.computerName(computerId),
  });
}
