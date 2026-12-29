import type { AppPaths } from "../paths";
import type { KeptJobs } from "./keptJobs";
import { type KeptRunning, keptJobId, keptRunningAt } from "./keptRunning";
import type { LeftBehindHere } from "./leftBehind";
import {
  type ClosingEnvironments,
  type LeftoverPrograms,
  leftoverProgramsAt,
} from "./leftoverPrograms";

/** What a closed task leaves running on this computer (docs/leftover-programs.md). */
export function startHomeLeftovers({
  paths,
  keptJobs,
  tasks,
  workDevices,
  devices,
  homeName,
  runs,
  environments,
}: {
  paths: Pick<AppPaths, "crewmatesDir">;
  keptJobs: KeptJobs;
  tasks: Parameters<typeof leftoverProgramsAt>[2];
  workDevices: Parameters<typeof keptRunningAt>[1];
  devices: Parameters<typeof keptRunningAt>[2];
  homeName: () => string;
  /** This computer's heavy-run line now. */
  runs: Parameters<LeftoverPrograms["leftBehind"]>[0];
  environments: ClosingEnvironments;
}): { keptRunning: KeptRunning; leftoverPrograms: LeftoverPrograms; leftBehind: LeftBehindHere } {
  // The jobs the captain asked to keep, run where each runs (docs/leftover-programs.md, "Kept running").
  const keptRunning = keptRunningAt(keptJobs, workDevices, devices, homeName);
  // What a closed task left running on this Mac stops at its close, before
  // its working copy and temporary folder go (docs/leftover-programs.md);
  // a job it left running on a computer it moved off is removed there when
  // its close removes keeps.
  const leftoverPrograms = leftoverProgramsAt(
    paths.crewmatesDir,
    keptJobs,
    tasks,
    (job, say) => keptRunning.remove(keptJobId(job), { say }),
    environments,
  );
  // Jobs a closed task left running on a computer it moved off, which a
  // quit kept its close from deciding, are decided once now.
  void leftoverPrograms.decideLeftKept();
  return { keptRunning, leftoverPrograms, leftBehind: leftoverPrograms.leftBehind(runs) };
}
