import type { FmEvent } from "@shared/events";
import { tellFirstmateJobEnd } from "../bootRecovery";
import { type JobExit, JobManager } from "../jobs/jobManager";
import { shellGroupsOf } from "../placed/shellGroups";
import { JobEnds, type Told } from "../session/conversationRules";
import type { AppDatabase } from "../storage/db";
import { JobStore } from "../storage/jobStore";
import type { TaskService } from "../tasks/taskService";
import type { CrewSupervisor } from "./crewSupervisor";
import type { FirstmateAgent } from "./firstmateAgent";
import type { UnaskedStopNotice } from "./unaskedStopNotice";

/**
 * The home's background jobs (R2): each end is told once (`JobEnds`), and
 * kept on its row until `attachOwners` names who hears it.
 */
export function startHomeJobs({
  db,
  tasks,
  now,
  onChange,
}: {
  db: AppDatabase;
  tasks: TaskService;
  now: () => number;
  onChange: () => void;
}) {
  let tellJobEnd: (end: JobExit) => Told = () => "later";
  const jobRows = new JobStore(db);
  const jobEnds = new JobEnds({
    store: jobRows,
    tell: (end) => tellJobEnd(end),
    now,
    log: (line) => console.warn(`[jobs] ${line}`),
  });
  const shellGroups = shellGroupsOf(tasks);
  const jobs = new JobManager({
    rows: jobRows,
    onExit: (exit) => jobEnds.exited(exit),
    now,
    onChange,
    shellGroups,
  });
  return {
    jobs,
    jobEnds,
    shellGroups,
    /** R2 wakes: the agent through its inbox (origin the `agent` stamp), a crewmate's next turn. */
    attachOwners({
      firstmate,
      supervisor,
      broadcastEvent,
      unaskedStop,
    }: {
      firstmate: Pick<FirstmateAgent, "notifyOp">;
      supervisor: Pick<CrewSupervisor, "watch">;
      broadcastEvent: (event: FmEvent) => void;
      /** The unasked stop this start follows, which the jobs it cut name. */
      unaskedStop?: Pick<UnaskedStopNotice, "end"> | undefined;
    }): void {
      tellJobEnd = (exit) => {
        const end = unaskedStop?.end(exit) ?? exit;
        return end.ownerId === "firstmate"
          ? tellFirstmateJobEnd(end, {
              note: broadcastEvent,
              wake: (wake) => firstmate.notifyOp(wake, "agent"),
              taskTitle: (id) => tasks.get(id)?.title,
            })
          : supervisor.watch.deliverJobEnd(end);
      };
    },
  };
}
