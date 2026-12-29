import type { SourceIdentity } from "@shared/selfSource";
import type { HostCapabilities } from "../host";
import { hostEnv } from "../hostEnv";
import type { TypedWake } from "../orchestrator/wakes";
import type { AppPaths } from "../paths";
import type { TaskService } from "../tasks/taskService";
import { FreezeRecorder, freezeWake, infinitaryProject } from "./freezeRecorder";
import { FreezeTally } from "./freezeTally";
import type { ProgramMemory } from "./memoryRecorder";
import type { PassSteps } from "./passSteps";
import { isFreezeRecorderEnabled } from "./watchdog";

/**
 * The freeze recorder the app's core starts (docs/freeze-recorder.md), in
 * alpha builds only: each main thread stall goes to its record and to the
 * per-version tally, tagged with the minute pass's step running, and each
 * pass's step timing goes to the pass record. When the app first starts on a
 * new version each earlier version's whole tally goes to the first mate,
 * only when the captain's projects hold Infinitary's own source, where a fix
 * goes (INF-3044). Null in every other build.
 */
export function startHomeFreezeRecorder(options: {
  host: Pick<HostCapabilities, "app" | "processFootprint" | "windowState">;
  paths: Pick<
    AppPaths,
    "freezeRecordPath" | "freezeTallyPath" | "memoryRecordPath" | "passRecordPath"
  >;
  build: () => SourceIdentity;
  steps: Pick<PassSteps, "listen">;
  projects: () => readonly { id: string; name: string; origin: string | null }[];
  notify: (wake: TypedWake) => void;
  /** Whose committed writes each heartbeat counts. */
  tasks: Pick<TaskService, "onChange">;
  /** Read once each time the Mac's memory pressure turns critical (`./memoryRecorder.ts`). */
  largestPrograms?: () => Promise<ProgramMemory[] | null>;
}): FreezeRecorder | null {
  const { host, paths } = options;
  if (
    !isFreezeRecorderEnabled({
      packaged: host.app.packaged,
      version: host.app.version,
      env: process.env,
    })
  )
    return null;
  let taskWrites = 0;
  options.tasks.onChange((change) => {
    if (!change.republish && !change.presentation) taskWrites += 1;
  });
  const build = options.build();
  const recorder = new FreezeRecorder({
    recordPath: paths.freezeRecordPath,
    build,
    memory: {
      recordPath: paths.memoryRecordPath,
      ...(host.processFootprint ? { footprint: host.processFootprint } : {}),
      ...(options.largestPrograms ? { largestPrograms: options.largestPrograms } : {}),
    },
    ...(host.windowState ? { windowState: host.windowState } : {}),
    childEnv: hostEnv(),
    onFreeze: () => {},
    steps: { source: options.steps, recordPath: paths.passRecordPath },
    taskWrites: () => taskWrites,
    tally: new FreezeTally(paths.freezeTallyPath, host.app.version, build),
    // One summary per ended version (the inbox's once-identity); a
    // version that ends with no such project is never summarized.
    onVersionsEnded: (summaries) => {
      const project = infinitaryProject(options.projects());
      if (!project) return;
      for (const summary of summaries) options.notify(freezeWake(summary, project));
    },
  });
  recorder.start();
  return recorder;
}
