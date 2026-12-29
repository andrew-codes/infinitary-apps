import type { FmEvent } from "@shared/events";
import type { HomeDevices } from "../devices/homeDevices";
import { startHomeFreezeRecorder } from "../freeze/homeRecorder";
import type { PassSteps } from "../freeze/passSteps";
import type { HostCapabilities } from "../host";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import { waitingMovesOf } from "../orchestrator/waitingMovesHost";
import type { TypedWake } from "../orchestrator/wakes";
import type { AppPaths } from "../paths";
import type { StandIns } from "../standIns";
import type { InboxStore } from "../storage/inboxStore";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { attachComputerNotices } from "./computerNotices";
import { startHomeFseventsd } from "./homeFseventsd";
import type { WorkDevices } from "./workDevices";

type FileEvents = Parameters<typeof startHomeFseventsd>[0];
type Notices = Parameters<typeof attachComputerNotices>[1];
type Freezes = Parameters<typeof startHomeFreezeRecorder>[0];

/**
 * What the home watches while work runs: the file-event service's memory on
 * each Mac, the notices each computer's readings raise, and the app's own
 * freezes.
 */
export function startHomeComputerWatches({
  host,
  paths,
  standIns,
  settings,
  homeName,
  homeDevices,
  workDevices,
  fseventsdWatched,
  supervisor,
  tasks,
  repos,
  inbox,
  leftBehind,
  automaticPlacement,
  build,
  passSteps,
  broadcastEvent,
  notifyFirstmate,
}: {
  host: HostCapabilities;
  paths: AppPaths;
  standIns: StandIns;
  settings: SettingsStore;
  homeName: () => string;
  homeDevices: HomeDevices;
  workDevices: WorkDevices;
  fseventsdWatched: FileEvents["watched"];
  supervisor: CrewSupervisor;
  tasks: TaskService;
  repos: Pick<RepoRegistry, "list">;
  inbox: InboxStore;
  leftBehind: Notices["here"];
  automaticPlacement: Parameters<typeof waitingMovesOf>[0]["automatic"];
  build: Freezes["build"];
  passSteps: PassSteps;
  broadcastEvent: (event: FmEvent) => void;
  notifyFirstmate: (wake: TypedWake, origin: "scheduled") => number | null;
}) {
  const { observe: observeFseventsd, fileEvents } = startHomeFseventsd({
    homeName,
    app: host.app,
    watched: fseventsdWatched,
    supervisor,
    settings,
    standIns,
    homeDevices,
  });
  attachComputerNotices(homeDevices, {
    tasks,
    moves: supervisor.moves,
    cards: supervisor.cards,
    here: leftBehind,
    work: workDevices,
    notify: (wake) => notifyFirstmate(wake, "scheduled"),
    steer: (taskId, wake) => supervisor.steer.heavyRunQuiet(taskId, wake),
    steerProgram: (taskId, wake) => supervisor.steer.programEvent(taskId, wake),
    steerOverAsk: (taskId, wake) => supervisor.steer.heavyRunOverAsk(taskId, wake),
    inbox,
    observeDaemon: observeFseventsd,
    workPosture: (record) => supervisor.postures.workPosture(record),
    onHomeMac: (id) => homeDevices.pairing.onThisMac(id),
    broadcast: broadcastEvent,
    waitingMoves: waitingMovesOf({ tasks, crew: supervisor, automatic: automaticPlacement }),
  });
  // The freeze recorder, in alpha builds only (docs/freeze-recorder.md).
  const freezeRecorder = startHomeFreezeRecorder({
    host,
    paths,
    build,
    steps: passSteps,
    projects: () => repos.list(),
    notify: (wake) => notifyFirstmate(wake, "scheduled"),
    tasks,
    largestPrograms: homeDevices.largestPrograms,
  });
  return { fileEvents, freezeRecorder };
}
