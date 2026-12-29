import { stat } from "node:fs/promises";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import type { AwakeLine } from "@shared/awake";
import type { BuildIdentity } from "@shared/buildIdentity";
import { joinedWithOnly } from "@shared/deviceAbilities";
import { COMPUTER, HERE } from "@shared/deviceNames";
import {
  type ComputerReach,
  computerPresenceOf,
  type DeviceChip,
  type DeviceInvite,
  type DeviceInviteRequest,
  type DeviceSystem,
  type DeviceView,
  DOWNLOAD_COMMAND_LINK_TTL_MS,
  deviceLabel,
  deviceRunsWork,
  reachAfterStart,
  reachFrom,
  STARTUP_CONNECTING_MS,
} from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { overridePasses } from "@shared/holds";
import { saidLine } from "@shared/i18n/said";
import { PROTOCOL_VERSION } from "@shared/ipc";
import type { SchedulerAnswer } from "@shared/loadScheduler";
import {
  inviteKinds,
  NETWORK_KINDS,
  type RemoteKind,
  remoteAllowed,
  someRemoteAllowed,
} from "@shared/remoteAccess";
import type { ComputerResourcesView } from "@shared/resources";
import type { SystemPackageKind } from "@shared/workUpdate";
import { defaultClaudeConfigDir } from "../claude/claudeQuota";
import { interfacesFromAddresses } from "../connection/addresses";
import { LOAD_SCHEDULER } from "../connection/cardCompatibility";
import { listsChange } from "../connection/contractChanges";
import type { CoreServices } from "../coreServices";
import type { CoreEventSink } from "../events";
import type { StepRunner } from "../freeze/passSteps";
import { appLauncher } from "../helper/launcher";
import { bootedAt } from "../helper/lock";
import { joinFailedBeside } from "../homeMove/joinHere";
import { homeSetAsideWords } from "../homeMove/outsideWordsSetAsideHome";
import type { HostCapabilities } from "../host";
import { hostEnv } from "../hostEnv";
import type { SetAsideOutside } from "../integrations";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import { owesRebuild } from "../orchestrator/owedRebuild";
import { SettingPressCards } from "../orchestrator/settingPressCards";
import { TICK_PERIOD_MS, type Ticker } from "../orchestrator/ticker";
import type { AppPaths } from "../paths";
import { ComputerLoads, placedPriorities, placedRebuilds } from "../placed/computerLoads";
import { ComputerResourceFeed, crewAtWork } from "../placed/computerResourceFeed";
import { ComputerResources } from "../placed/computerResources";
import { startCrewWatch } from "../placed/crewWatch";
import { diskPausesAt } from "../placed/diskPauses";
import type { DiskComputerSample } from "../placed/diskWarning";
import {
  fseventsdHelperPath,
  readAutoRestart,
  withAutomatic,
} from "../placed/fseventsdAutoRestart";
import { fseventsdFixture, fseventsdSampler, readFseventsd } from "../placed/fseventsdReading";
import { GraphicsReader } from "../placed/graphicsReader";
import { type ProgramMemory, readLargestPrograms } from "../placed/largestPrograms";
import { LoadLine } from "../placed/loadLine";
import { placesDueOn, placesHeld, takesPlaces } from "../placed/movedPlaces";
import type { PlacedSessions } from "../placed/placedSessions";
import { physicalComputerId } from "../placed/placementFacts";
import { readProcessPass, readReceiptProcess } from "../placed/processResources";
import { ResourceSampler } from "../placed/resourceSampler";
import { SCHEDULER_FILE, SchedulerSwitches } from "../placed/schedulerSwitches";
import type { ShellGroups } from "../placed/shellGroups";
import { stayOn } from "../placed/stays";
import { WorkDevices } from "../placed/workDevices";
import { hostPlatform, thisDeviceSystem } from "../platform";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import { startCaptureWatch } from "../privacy/captureWatch";
import { privacyLogHere, type TaskPlace } from "../privacy/privacyLog";
import { startQuestionWatch } from "../privacy/questionWatch";
import { restClock } from "../restClock";
import { namedToKeepCopy } from "../standby/named";
import type { StandIns } from "../standIns";
import type { TaskRecord } from "../storage/taskRecords";
import { keptLoadRunOf } from "../tasks/keptLoadRuns";
import type { KeptRunning } from "../tasks/keptRunning";
import { homeLineLeaves, movingOffLine } from "../tasks/movingOffLine";
import { TaskService } from "../tasks/taskService";
import { TEMP_DIR_NAME } from "../tasks/taskTemp";
import { linuxUpdateCommand, readLinuxInstallation } from "../update/linuxInstall";
import { findOnPath } from "../userBin";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { announcedFor, dnsSdAnnounceArgs, HomeAnnouncement } from "./announce";
import { avahiAnnounceArgs } from "./avahi";
import { CardAdds } from "./cardAdds";
import { ownComputerName, ownNetworkNames } from "./computerName";
import { Computers } from "./computers";
import { DeviceSetup } from "./deviceSetup";
import { DeviceSignIns, type DeviceSignInsOptions } from "./deviceSignIns";
import { DeviceUpdateNudge } from "./deviceUpdateNudge";
import { thisDeviceUser } from "./deviceUser";
import { runDnsSd, runDnsSdHeld, SYSTEM_DNS_SD } from "./dnsSd";
import { type FarBuild, FarBuilds } from "./farBuilds";
import { farSystemNamed } from "./farSystems";
import { ownBrowserFirewallLook, ownFirewallLook } from "./firewall";
import { appBundleOf, joinCommand } from "./joinCommand";
import { MacQuestions } from "./macQuestions";
import { NearbyMacs } from "./nearby";
import { DevicePairing } from "./pairing";
import { PhoneDoor } from "./phoneDoor";
import { PublishedBuilds, standInTapFetch } from "./publishedBuilds";
import { RemoteLogin } from "./remoteLogin";
import { ResetFarewells, removeThereOverSsh } from "./resetFarewells";
import { pauseTasksFor } from "./saveThere";
import { systemSsh } from "./ssh";
import { SshConnections } from "./sshConnections";
import { runWindowsAnnouncement, windowsAnnounceArgs } from "./windowsAnnounce";
import { runWindowsDnsSd } from "./windowsDnsSd";

/**
 * The home's devices wiring (docs/devices.md): pairing, the computers that
 * run work for this home and their load, Remote Login and SSH to a computer
 * added by its address, Macs nearby, the Bonjour announcement and the door a
 * phone asks at, the privacy watch, and each computer's own sign-ins. Your
 * devices, Remove and Update, and each computer's setup and update cards
 * read the crew, so they are made once the supervisor holds the stack
 * (`attachCrew`).
 */
export type HomeDevices = {
  /** This computer's own identity, or its hostname where none is read; the paired browsers' record keeps the same. */
  computer: string | null;
  /**
   * The computers that run work for this home (docs/helper.md, "Holding a
   * conversation"): the connection reaches them once the shell attaches it,
   * and a task whose record names one opens its conversation there.
   */
  work: WorkDevices;
  loadLine: LoadLine;
  /** Takes a resource reading here, for a task container waiting in that line (`computerEnvironments`). */
  sampleHere: () => Promise<unknown>;
  /**
   * Each computer's System resource scheduler (docs/heavy-runs.md, "When the
   * scheduler is off"): null is this computer. `set` is the captain's click,
   * refused as `waiting` while turning off finds runs waiting and
   * `startWaiting` is not given.
   */
  scheduler: {
    isOn: (computerId: string | null) => boolean;
    /**
     * Whether a task there may have the load command: always where the line is
     * on, and where it is off only on a computer that reads the switch, since
     * an older one would keep its line on (`load-scheduler.md`).
     */
    grantsLoad: (computerId: string) => boolean;
    set: (
      computerId: string | null,
      on: boolean,
      startWaiting?: boolean,
    ) => Promise<SchedulerAnswer>;
    /** Whether the switches could be read, so one may turn. */
    canTurn: () => boolean;
    /** How many runs wait in a computer's line now, as `set` counts them. */
    waiting: (computerId: string | null) => number;
  };
  /** Stops the crew memory watch the line reads on Linux and Windows (`startCrewWatch`); the home calls it as it quits. */
  stopCrewWatch: () => void;
  computerResources: ComputerResources;
  /** The programs holding the most memory on this computer, for the freeze recorder's memory record. */
  largestPrograms: () => Promise<ProgramMemory[] | null>;
  computerLoads: ComputerLoads;
  /** Pairing: the one writer over userData/devices, and the connection's pairing seam. */
  pairing: DevicePairing;
  computerResourceFeed: ComputerResourceFeed;
  /** The app a command on another Mac gets from this one, or null when this copy cannot send itself. */
  appBundle: string | null;
  /**
   * The Firstmate for a computer of `system` on `chip`, or the Ubuntu package
   * a command asks for to install there, or null when there is none to send.
   */
  farBuild: (
    system: DeviceSystem | undefined,
    chip: DeviceChip | undefined,
    kind?: "deb",
  ) => Promise<FarBuild | null>;
  /** Makes a link for a device, wrapped in the command for one when asked (docs/devices.md, "Joining by a command"). */
  inviteDevice: (request: DeviceInviteRequest) => Promise<DeviceInvite>;
  sshConnections: SshConnections;
  /** The computers a reset could not tell they were removed (docs/reset.md, "Computers out of reach"). */
  resetFarewells: ResetFarewells;
  /** One reach value, worked out once and handed to every reader. */
  reachOf: (deviceId: string) => ComputerReach;
  remoteLogin: RemoteLogin;
  /** The adds the first mate's card began, whose end the first mate hears once. */
  cardAdds: CardAdds;
  nearbyMacs: NearbyMacs;
  homeAnnouncement: HomeAnnouncement;
  stopPhoneDoor: () => void;
  macQuestions: MacQuestions;
  /** Each computer that runs work signing in to its own subscriptions. */
  signIns: DeviceSignIns;
  /**
   * The words from outside in the task folders moves and joins set aside,
   * here and on these computers. The call also removes the sign-ins left in
   * the folders set aside here.
   */
  setAsideWords: (now: () => number, currentSession: () => string | null) => SetAsideOutside;
  /** A computer connected on an older Firstmate takes no new work: answered by Your devices. */
  takesNoWorkUntilUpdated: (deviceId: string) => boolean;
  /** The home follows that computer's update now (`Computers.updatingOf`): it reads updating. */
  updatingOf: (deviceId: string) => boolean;
  /** That followed update is a restart (`Computers.restartingOf`): it reads restarting. */
  restartingOf: (deviceId: string) => boolean;
  /** A task began waiting for an update: its card comes back, even after Not now. */
  recallUpdateCard: (deviceId: string) => void;
  /** Each computer's resources reach the pressure watch from here on. */
  attachPressure: (
    observe: (view: ComputerResourcesView) => void,
    disk: (sample: DiskComputerSample) => void,
  ) => void;
  /**
   * A computer's word on its sign-ins, and each sign-in of one of its
   * accounts that ended, reach the crew from here on.
   */
  attachSignIns: (
    changed: (deviceId: string) => void,
    accountSignInEnded?: (deviceId: string, accountId: string) => void,
  ) => void;
  /** Your devices and each computer's setup and update cards, once the supervisor holds the stack. */
  attachCrew: (crew: DevicesCrew) => {
    computers: Computers;
    deviceSetup: DeviceSetup;
    settingPress: SettingPressCards;
  };
};

/** What Your devices and the devices' cards read of the crew. */
export type DevicesCrew = {
  supervisor: Pick<
    CrewSupervisor,
    | "sessions"
    | "updates"
    | "cards"
    | "placement"
    | "moves"
    | "observeRequiredActionDevice"
    | "holdRules"
    | "hostOps"
    | "organizationWaits"
  >;
  keptRunning: Pick<KeptRunning, "list">;
  placed: Pick<PlacedSessions, "bringHome">;
  repos: RepoRegistry;
  ticker: Ticker;
  /**
   * Staying awake: each computer's row line, and where crewmates work now,
   * turns and background work (`crewWorkDevices`), which the resource feed follows.
   */
  awake?: {
    line(deviceId: string): AwakeLine | undefined;
    crewWork(): (string | null)[];
  };
};

export async function startHomeDevices(options: {
  /** This computer's own name (`ownComputerName`), which a name chosen for it in Devices replaces. */
  ownName: string;
  host: Pick<
    HostCapabilities,
    "app" | "resourceMemory" | "someoneUsing" | "diskDiscovery" | "graphicsProcess"
  >;
  paths: Pick<
    AppPaths,
    "userData" | "devicesDir" | "phoneDoorDir" | "crewmatesDir" | "worktreesDir"
  >;
  standIns: StandIns;
  /** Whether a computer's said policy keeps it on stable releases (`ComputersOptions.keepsStable`). */
  keepsStable?: (deviceId: string) => boolean;
  policy: ManagedPolicyOwner;
  /** Whether an enabled runbook offers the file change service watch (`FSEVENTSD_WATCH_OFFER`). */
  fseventsdWatched?: () => boolean;
  tasks: TaskService;
  /** Each project's batch line, which says whose approved change waits for a rebuild (`owesRebuild`). */
  repos: Pick<RepoRegistry, "get" | "onBatch">;
  /** The crewmates' shells this Mac started, by process group (`shellGroupsOf`). */
  shellGroups: Pick<ShellGroups, "of">;
  emit: CoreEventSink;
  broadcastEvent: (event: FmEvent) => void;
  /** The ids this Mac's rail protects for a provider: a computer's Codex and Grok lists are judged by it. */
  protectedIds: DeviceSignInsOptions["protectedIds"];
  /** What this Mac lays over what a computer said (`DeviceSignInsOptions.laid`). */
  laid?: DeviceSignInsOptions["laid"];
  /** The board's presentation refresh, set up with the crew. */
  scheduleWorkPresentation: () => void;
  /** Times the heavy-run line's and resource feed's timers for the freeze recorder (`PassSteps.run`). */
  step?: StepRunner;
  /** This run's build when `pnpm dev`'s starter started it (`starterBuild`); absent otherwise. */
  homeBuild?: BuildIdentity;
}): Promise<HomeDevices> {
  const { host, paths, standIns, tasks, emit, broadcastEvent } = options;
  // Each remote path follows the kind the organization's policy leaves open
  // (src/shared/remoteAccess.ts); every kind closed is remote access off.
  const remoteAllows = (kind: RemoteKind) =>
    remoteAllowed(options.policy.current().effective, kind);
  const remoteAccessDisabled = () => !someRemoteAllowed(options.policy.current().effective);
  const networkClosed = () => !someRemoteAllowed(options.policy.current().effective, NETWORK_KINDS);
  const workClosed = () => !remoteAllows("work-computers");
  const packaged = host.app.packaged;
  // Every order about a task names the stay it is about (docs/helper.md, "A task's stay").
  const workDevices = new WorkDevices({
    stayFor: (deviceId, task, landing) => stayOn(tasks, task, deviceId, landing),
    door: (task) => tasks.stays.door(task, "working-copy-order"),
  });
  const loadOverridden = (taskId: string): boolean => {
    const delivery = tasks.get(taskId)?.delivery;
    return overridePasses(delivery, "load-line", delivery?.headSha);
  };
  // A move waiting for its safe pause takes the task's waiting runs out of
  // the line it leaves (docs/heavy-runs.md, "A task that moves").
  // Task programs under one memory ceiling: in groups on Linux (docs/helper.md), in
  // one crew job on Windows (docs/windows.md).
  const crewWatch = startCrewWatch({
    isolated: standIns.isolatedResources === true,
    crewFile: join(paths.userData, "load", "crew-jobs.json"),
  });
  const privacyLog = privacyLogHere(standIns.privacyLog);
  /** The live tasks this Mac runs, by working copy. */
  const taskPlaces = (): TaskPlace[] =>
    tasks
      .list()
      .filter(
        (record) =>
          record.status === "active" &&
          !record.deviceId &&
          record.workspaceState === "present" &&
          Boolean(record.worktreeDir),
      )
      .map((record) => ({ taskId: record.id, dir: record.worktreeDir }));
  // Bound once the feed exists: with no crewmate mid-turn and no screen reading, nothing else would tell the task.
  let tellWatched = () => {};
  const captureWatch = privacyLog
    ? startCaptureWatch({
        log: privacyLog,
        shellGroups: options.shellGroups,
        places: taskPlaces,
        onStop: () => tellWatched(),
      })
    : undefined;
  const questionWatch = privacyLog
    ? startQuestionWatch({
        log: privacyLog,
        shellGroups: options.shellGroups,
        places: taskPlaces,
        someoneUsing: host.someoneUsing,
        changed: () => tellWatched(),
      })
    : undefined;
  // Made once the list of computers is read, which the update rule reads (`SchedulerSwitches`).
  let schedulerSwitches: SchedulerSwitches | undefined;
  const rebuildOwed = (record: TaskRecord | undefined) =>
    owesRebuild(record, (repoId) => options.repos.get(repoId)?.batch);
  const loadLine = new LoadLine({
    stateFile: join(paths.userData, "load", "holds.json"),
    scheduler: () => schedulerSwitches?.isOn(null) ?? true,
    crewCeiling: crewWatch.ceiling,
    crew: crewWatch.crew,
    ...(captureWatch ? { captureStops: captureWatch.reading } : {}),
    ...(questionWatch ? { privacyWaits: questionWatch.reading } : {}),
    overridden: loadOverridden,
    ...homeLineLeaves(tasks),
    // Waiting runs start by their task's priority, an owed rebuild after urgent (docs/heavy-runs.md).
    priority: (taskId) => tasks.get(taskId)?.priority,
    rebuildOwed: (taskId) => rebuildOwed(tasks.get(taskId)),
    // A place an app restart ended goes when its task closes (docs/heavy-runs.md).
    closed: (taskId) => {
      const record = tasks.get(taskId);
      return record !== undefined && TaskService.isClosed(record);
    },
    changed: () => tasks.invalidatePresentation("load-line"),
    owners: { shells: (group) => options.shellGroups.of(group) },
    ...(options.step ? { step: options.step } : {}),
  });
  const localResources = new ResourceSampler({
    ...(host.someoneUsing ? { someoneUsing: host.someoneUsing } : {}),
    ...(host.resourceMemory
      ? { memory: () => host.resourceMemory?.({ lineHoldsRun: () => loadLine.active }) ?? null }
      : {}),
    fseventsd: standIns.fseventsdFixture
      ? fseventsdFixture(standIns.fseventsdFixture)
      : standIns.isolatedResources
        ? undefined
        : fseventsdSampler(
            withAutomatic(readFseventsd, () => readAutoRestart(fseventsdHelperPath(host.app))),
          ),
    processes: readProcessPass,
    ...(host.graphicsProcess ? { graphics: new GraphicsReader(host.graphicsProcess) } : {}),
    disk: {
      pauses: diskPausesAt(paths.userData),
      discovery: host.diskDiscovery,
      freeBytes: standIns.diskFreeBytes,
      roots: [
        { path: paths.userData, location: { kind: "app-data" } },
        { path: paths.crewmatesDir, location: { kind: "task-area" } },
        { path: paths.worktreesDir, location: { kind: "work-area" } },
      ],
      tasks: () =>
        tasks
          .listActive()
          .filter((record) => !record.deviceId)
          .map((record) => {
            const root = join(paths.crewmatesDir, record.id);
            return {
              taskId: record.id,
              key: record.key,
              root,
              temp: join(root, TEMP_DIR_NAME),
              evidence: join(root, "evidence"),
              ...(record.worktreeDir && record.workspaceState === "present"
                ? { work: record.worktreeDir }
                : {}),
            };
          }),
    },
    repeat: restClock.every,
    observed: (observation, processes, started, window, cpuWindow) =>
      loadLine.observe(observation, processes, started, window, cpuWindow),
    diskObserved: (disk) => loadLine.observeDisk(disk),
  });
  const computerResources = new ComputerResources({
    work: workDevices,
    local: localResources,
    fseventsd: options.fseventsdWatched,
  });
  const computerLoads = new ComputerLoads({
    local: loadLine,
    work: workDevices,
    changed: () => tasks.invalidatePresentation("computer-loads"),
    ...(options.step ? { step: options.step } : {}),
    overrides: (computerId) => tasks.passingOverridesForComputer(computerId, "load-line"),
    moving: (computerId) => movingOffLine(tasks, computerId),
    priority: (taskId) => tasks.get(taskId)?.priority,
    priorities: (computerId) => placedPriorities(tasks, computerId),
    rebuildOwed: (taskId) => rebuildOwed(tasks.get(taskId)),
    rebuilds: (computerId) => placedRebuilds(tasks, computerId, rebuildOwed),
    // A run that left any line is kept on its task once (docs/heavy-runs.md, "A run that ended").
    ended: (computerId, runs, at) =>
      tasks.keepLoadRuns(
        runs.map((run) => ({ taskId: run.taskId, run: keptLoadRunOf(run, computerId, at) })),
      ),
    // A run that left a line for its task's move takes its place back where the
    // move ended (docs/heavy-runs.md, "A task that moves").
    places: {
      due: (computerId) => placesDueOn(tasks, computerId, Date.now()),
      held: (ids) => placesHeld(tasks, ids),
      takes: (computerId) => takesPlaces(workDevices.version(computerId)?.changes),
    },
    scheduler: {
      on: (computerId) =>
        !schedulerSwitches || schedulerSwitches.undecided(computerId)
          ? undefined
          : schedulerSwitches.isOn(computerId),
      heard: (computerId, holdsRun) => {
        if (schedulerSwitches?.heard(computerId, holdsRun)) devicesChanged();
      },
    },
  });
  computerLoads.follow(tasks);
  computerLoads.followBatches(options.repos);
  // Made once the supervisor holds the stack (`attachCrew`).
  let computers: Computers | undefined;
  let deviceSetup: DeviceSetup | undefined;
  let updateNudge: DeviceUpdateNudge | undefined;
  // Leave from a Mac that runs work is Remove's, which brings its work here
  // first; bound once Your devices exists (docs/devices.md, "Leave").
  let leaveWithWork: (device: DeviceView) => boolean = () => false;
  // Devices reads each connection's state; the list is made further on.
  let devicesChanged = () => {};
  let observeDisk: (sample: DiskComputerSample) => void = () => {};
  let observePressure: (view: ComputerResourcesView) => void = () => {};
  // A computer's word on its sign-ins reaches the crew once it exists: a
  // cut-off it names holds its tasks there, and its end lets them go on.
  let onDeviceSignIns: (deviceId: string) => void = () => {};
  let onAccountSignInEnded: (deviceId: string, accountId: string) => void = () => {};
  // A development picture's addresses.
  const standInAddresses = standIns.addresses;
  const interfaces = () => (standInAddresses ? interfacesFromAddresses(standInAddresses) : {});
  // A Windows home reads its own user's identifier once, so a join as that
  // user from this PC is refused (docs/helper.md, "Another user here").
  let ownSid: string | null | undefined;
  if (hostPlatform() === "win32")
    void thisDeviceUser({ platform: "win32" }).then(
      (user) => {
        ownSid = user && "sid" in user ? user.sid : null;
      },
      () => {
        ownSid = null;
      },
    );
  const computer = (await physicalComputerId()) ?? (hostname() || null);
  const firewall = ownFirewallLook();
  const browserFirewall = ownBrowserFirewallLook();
  const devices = new DevicePairing({
    dir: paths.devicesDir,
    remoteAccessDisabled,
    remoteAllows,
    computer,
    ownSid: () => ownSid,
    repeat: restClock.every,
    // Dev/e2e may keep the connection to loopback at a port of its own
    // (tests/e2e/launch.ts): with no private address in view, a link names
    // 127.0.0.1 at that port, so a test never listens on this Mac's network,
    // where a firewall can drop the dial, or on the port a real app holds.
    ...(standIns.loopbackPort !== undefined
      ? { port: standIns.loopbackPort, interfaces }
      : standInAddresses
        ? { interfaces }
        : {}),
    // Dev/e2e may stand in another Mac for every device that joins, so two
    // apps on one Mac read as two Macs; an installed app never does.
    ...(standIns.joinsFromAnotherMac ? { joinsFromAnotherMac: true } : {}),
    leaveWithWork: (device) => leaveWithWork(device),
    // A Linux or Windows home says when its own firewall may keep devices
    // out (docs/devices.md, "A home's firewall"); a Mac's asks its person.
    ...(firewall ? { firewall } : {}),
    ...(browserFirewall ? { browserFirewall } : {}),
    // A Windows PC's own ssh keeps no control connection, which adding by an address needs.
    ...(hostPlatform() === "win32" ? { addsByAddress: false as const } : {}),
    // One feed line when a device joins, or finds this Mac again; it names
    // the device, never the link. A computer that runs work then gets its
    // setup card (docs/devices.md, "Finishing its setup").
    onJoined: (device, found, again, window) => {
      broadcastEvent({
        type: "device_joined",
        deviceId: device.id,
        name: device.name,
        kind: device.kind,
        ...(device.user ? { user: device.user } : {}),
        ...(device.onThisMac !== undefined ? { onThisMac: device.onThisMac } : {}),
        ...(found ? { found } : {}),
        ...(again ? { again } : {}),
        ...(device.reachedOn ? { reachedOn: device.reachedOn } : {}),
        ...(again ? {} : joinedWithOnly(device)),
      });
      deviceSetup?.joined(device, found, again, window);
    },
    onLeft: (device) =>
      broadcastEvent({
        type: "device_left",
        deviceId: device.id,
        name: device.name,
        kind: device.kind,
      }),
  });
  schedulerSwitches = await SchedulerSwitches.open({
    path: join(paths.userData, "load", SCHEDULER_FILE),
    homeBusy: () => loadLine.holdsRun(),
    computers: () =>
      devices
        .list()
        .filter((device) => deviceRunsWork(device.kind))
        .map((device) => device.id),
  });
  const switches = schedulerSwitches;
  // Turns alone until the crew is attached, which adds its background work.
  let crewWork: () => (string | null)[] = () => tasks.workingDevices();
  const computerResourceFeed = new ComputerResourceFeed({
    resources: computerResources,
    idleDisk: {
      poll: (id, accept) => computerResources.pollDisk(id, accept),
      observe: (sample) => observeDisk(sample),
      repeat: restClock.every,
    },
    computers: () => [
      // Named on every screen, its own window's included: each window draws the same readings.
      { computerId: null, label: devices.names.own() ?? options.ownName },
      ...devices
        .list()
        .filter((device) => deviceRunsWork(device.kind))
        .map((device) => ({
          computerId: device.id,
          label: deviceLabel(device),
        })),
    ],
    onComputers: (listener) => devices.subscribe(listener),
    onWork: (listener) => tasks.onChange(() => listener()),
    // Asked on every resource tick and task change, so it reads where crew
    // work goes on without composing a task record.
    working: () => crewAtWork({ workDevices: () => crewWork() }, loadLine, computerLoads),
    load: (computerId) => computerLoads.read(computerId),
    refreshLoad: (computerId) => computerLoads.refresh(computerId),
    onContact: (listener) => workDevices.onWorkDevice(listener),
    emit: (view) => {
      emit("inf:computers:resources", view);
      observePressure(view);
    },
    ...(options.step ? { step: options.step } : {}),
  });
  tellWatched = () => void computerResourceFeed.read();
  if (standIns.networkName) {
    devices.noteNetworkName(standIns.networkName);
  } else {
    void ownNetworkNames().then((names) => {
      const local = names.filter((name) => name.endsWith(".local"));
      devices.noteNetworkName(local.at(-1) ?? null);
    });
  }
  // The app a command on another Mac gets from this one, and how another
  // user on this Mac starts this one (docs/devices.md, "Joining by a command").
  const appBundle = appBundleOf({
    packaged,
    executable: process.execPath,
    env: process.env,
    // An installed Linux app sends itself whole only as the AppImage it runs from.
    appImage:
      packaged && hostPlatform() === "linux"
        ? (readLinuxInstallation({
            chip: process.arch,
            resourcesDir: host.app.resourcesDir,
            execPath: process.execPath,
            env: process.env,
          }).appImage ?? null)
        : null,
  });
  const flavor = host.app.flavor ?? (packaged ? "release" : "dev");
  // The Firstmate a computer of another system gets from this one
  // (docs/devices.md, "Infinitary for another system"): this app's own when it
  // suits, else the one published for that system at this version. Only an
  // installed release reads the public tap; a development run reads a
  // stand-in tap a test names, or none, and so keeps link pairing.
  const tapStandIn = standIns.publishedTap;
  const farBuilds = new FarBuilds({
    own: () => appBundle,
    published:
      (packaged && flavor === "release") || tapStandIn
        ? new PublishedBuilds({
            version: host.app.version,
            dir: join(paths.devicesDir, "builds"),
            ...(tapStandIn ? { fetchImpl: standInTapFetch(tapStandIn) } : {}),
          })
        : null,
    chip: thisDeviceSystem().chip ?? null,
  });
  const farBuild: HomeDevices["farBuild"] = async (system, chip, kind) => {
    // A Windows PC whose work keeps its own copy asks for the Windows zip.
    if (system === "windows") {
      if (kind || (chip && chip !== "x64")) return null;
      const build = await farBuilds.windowsZip();
      return "refusal" in build ? null : build;
    }
    const far = farSystemNamed(system);
    const on = far ? (chip ?? Object.values(far.chips)[0]) : undefined;
    if (!far || !on || !Object.values(far.chips).includes(on)) return null;
    if (kind && far.system !== "linux") return null;
    const build = await farBuilds.for(far, on, kind);
    return "refusal" in build ? null : build;
  };
  // The line that updates a Linux system package there by hand, by chip and package kind.
  const packageLine = async (chip: DeviceChip, kind: SystemPackageKind): Promise<string | null> => {
    const published = await farBuilds.linuxPackageDownload(chip, kind);
    return published ? linuxUpdateCommand({ chip, package: kind }, published) : null;
  };
  const launcher = appLauncher({
    packaged,
    platform: hostPlatform(),
    execPath: process.execPath,
    appDir: host.app.appDir,
    resourcesDir: host.app.resourcesDir,
    env: process.env,
    program: true,
  });
  const inviteDevice = async (request: DeviceInviteRequest): Promise<DeviceInvite> => {
    const signal = options.policy.remoteAccessSignal(inviteKinds(request));
    signal.throwIfAborted();
    // Every Mac added now can both control and run work, so no new link
    // makes one that only controls (docs/devices.md, "The link").
    if (request.kind === "view")
      throw new Error(
        `A new link adds a ${COMPUTER.one} that can control your first mate and run work.`,
      );
    // A command for another Mac adds a Mac; one for another user here a
    // computer that only runs work.
    if (request.command && (request.command === "another-user") !== (request.kind === "work"))
      throw new Error(
        `Only the command for another user on ${HERE.this} adds one that only runs work.`,
      );
    // A Linux home that cannot send itself still makes it: a Linux computer
    // with Infinitary installed joins with that copy, and any other says
    // this computer has nothing to send it (docs/devices.md, "Joining by a command").
    if (
      request.command === "another-mac" &&
      !farBuilds.canSendAny() &&
      !(packaged && host.app.platform !== "darwin")
    )
      throw new Error(
        `This copy of Infinitary cannot send itself to another ${COMPUTER.one}; only an installed one can.`,
      );
    // A command for another Mac downloads this computer's published version
    // there first, looked up without downloading it here, and its link lasts
    // long enough for that download and the copy from here it falls back to
    // (docs/devices.md, "Joining by a command"); a development or
    // unpublished one gets it from here, with a link of the usual lifetime.
    const mac = farSystemNamed("macos");
    const [download, updateX64, updateArm64] =
      request.command === "another-mac" && mac
        ? await Promise.all([
            farBuilds.downloadFor(mac, Object.values(mac.chips)[0] ?? "arm64"),
            packageLine("x64", "deb"),
            packageLine("arm64", "deb"),
          ])
        : [null, null, null];
    signal.throwIfAborted();
    if (!request.command) return devices.invite(request);
    const homeName = await ownComputerName({ packaged, env: process.env });
    signal.throwIfAborted();
    const invite = devices.invite(
      request,
      download ? { lastsMs: DOWNLOAD_COMMAND_LINK_TTL_MS } : {},
    );
    return {
      ...invite,
      command: {
        for: request.command,
        text: joinCommand({
          for: request.command,
          link: invite.link,
          homeName,
          launcher,
          // Another user on a Windows PC runs their own Infinitary from PowerShell.
          ...(hostPlatform() === "win32"
            ? { windows: { localAppData: process.env.LOCALAPPDATA ?? "" } }
            : {}),
          ...(download ? { download: { ...download, expiresAt: invite.expiresAt } } : {}),
          version: host.app.version,
          // The one line that updates an older Ubuntu package there, by chip (captain's pick on INF-1181).
          ...(updateX64 || updateArm64
            ? {
                update: {
                  ...(updateX64 ? { x64: updateX64 } : {}),
                  ...(updateArm64 ? { arm64: updateArm64 } : {}),
                },
              }
            : {}),
        }),
      },
    };
  };
  // The captain's own SSH, or a development run's stand-in for it, so a test
  // never reaches a real Mac (docs/devices.md, "Adding a computer by its address").
  const ssh = {
    ...(standIns.ssh ? { program: standIns.ssh, args: [] } : systemSsh()),
    remoteAccessSignal: () => options.policy.remoteAccessSignal(["work-computers"]),
  };
  // The computers a reset could not tell they were removed (docs/reset.md,
  // "Computers out of reach"); the shell starts its tries over Remote Login.
  const resetFarewells = new ResetFarewells({
    dataDir: paths.userData,
    said: ({ id, name }, outcome) =>
      broadcastEvent({ type: "device_reset_removal", deviceId: id, name, outcome }),
    removeThere: removeThereOverSsh({ ssh, flavor }),
  });
  // Nothing here starts it: the shell does, once it attached the paired
  // connection.
  const sshConnections: SshConnections = new SshConnections({
    pairing: devices,
    ssh,
    flavor,
    listening: () => workDevices.listening(),
    settled: () => workDevices.settled(),
    // Welcomed on any version: connected, though it may take no new work.
    welcomed: (deviceId) =>
      workDevices.inReach(deviceId) || workDevices.version(deviceId) !== undefined,
    onWorkDevice: (listener) => workDevices.onWorkDevice(listener),
    cleanUpThere: (cleanup) => remoteLogin.cleanUpThere(cleanup),
    emit: (event) => broadcastEvent(event),
    changed: () => devicesChanged(),
  });
  // For the first minute after this start, a computer not heard from since
  // reads connecting: each one dials this one again within seconds
  // (docs/devices.md, "Updating").
  const startedAt = Date.now();
  let startingUp = true;
  const reachOf = (deviceId: string) =>
    reachAfterStart(
      reachFrom({
        inReach: workDevices.inReach(deviceId),
        ssh: sshConnections.state(deviceId),
      }),
      {
        startedAt,
        now: Date.now(),
        seenAt: devices.lastSeen(deviceId),
        pairedAt: devices.list().find((device) => device.id === deviceId)?.pairedAt,
      },
    );
  // The adds the first mate's card began, whose end it hears (docs/devices.md, "Asking the first mate").
  const cardAdds = new CardAdds();
  const remoteLogin: RemoteLogin = new RemoteLogin({
    remoteAccessDisabled: workClosed,
    pairing: devices,
    ssh,
    flavor,
    appBundle: () => appBundle,
    builds: farBuilds,
    version: host.app.version,
    listening: () => workDevices.settled(),
    inReach: (deviceId) => workDevices.inReach(deviceId),
    connections: sshConnections,
    emit: (event) => {
      cardAdds.heard(event);
      // A step of an update over Remote Login is heard from that computer.
      if (event.type === "device_setup" && event.deviceId) computers?.heardFrom(event.deviceId);
      broadcastEvent(event);
    },
  });
  const thisUser = () => {
    try {
      return userInfo().username;
    } catch {
      return "";
    }
  };
  // Macs nearby: macOS's own dns-sd, or a development run's stand-in for
  // it, so a test never listens on the Mac's own network (docs/devices.md,
  // "Macs nearby"). Linux looks with Avahi's avahi-browse where it has one,
  // and Windows with its own network browsing, asked as dns-sd is.
  const dnsSd = standIns.dnsSd || (hostPlatform() === "darwin" ? SYSTEM_DNS_SD : undefined);
  const avahiBrowse =
    !dnsSd && hostPlatform() === "linux" ? findOnPath("avahi-browse", hostEnv()) : undefined;
  const nearbyMacs = new NearbyMacs({
    macPermission: Boolean(dnsSd),
    remoteAccessDisabled: workClosed,
    run: dnsSd ? runDnsSd(dnsSd) : hostPlatform() === "win32" ? runWindowsDnsSd() : null,
    avahi: avahiBrowse ? runDnsSd(avahiBrowse) : null,
    ownNames: () => ownNetworkNames(),
    user: thisUser(),
    changed: (view) => emit("inf:devices:nearby", view),
  });
  // While a device that dials this computer at an address is on the list,
  // this computer announces itself over Bonjour so that device can find it
  // again (docs/devices.md, "Announcing to devices"): with dns-sd, on Linux
  // with Avahi's avahi-publish where it has one, and on Windows with Windows'
  // own announcement (./windowsAnnounce.ts).
  const avahiPublish =
    !dnsSd && hostPlatform() === "linux" ? findOnPath("avahi-publish", hostEnv()) : undefined;
  const announcer = dnsSd || avahiPublish;
  const windowsAnnounces = !dnsSd && hostPlatform() === "win32";
  const homeAnnouncement = new HomeAnnouncement({
    run: announcer ? runDnsSdHeld(announcer) : windowsAnnounces ? runWindowsAnnouncement() : null,
    args: dnsSd ? dnsSdAnnounceArgs : windowsAnnounces ? windowsAnnounceArgs : avahiAnnounceArgs,
    name: () => ownComputerName({ packaged, env: process.env }),
    port: devices.port,
  });
  const announceFor = () =>
    homeAnnouncement.devicesChanged(
      announcedFor(devices.list(), remoteAllows),
      devices.phoneMayJoin(),
      new Set(devices.sshConnections().map((each) => each.deviceId)),
    );
  announceFor();
  devices.subscribe(announceFor);
  const stopDiscoveryPolicy = options.policy.subscribe(() => {
    devices.policyChanged();
    announceFor();
    if (workClosed()) nearbyMacs.dispose();
  });
  // A phone signed in to this computer over SSH asks the open app for a
  // one-use phone link at its door (docs/devices.md, "A phone that joins by
  // its address"); with no door, the phone says so and nothing joins. This
  // account's own `infinitary link` asks the same door for a computer's link
  // or a phone's (docs/run.md, "A link by command"). Each is answered once
  // the connection listens for it, as a computer added by its address is.
  let phoneDoor: PhoneDoor | undefined;
  let opening: Promise<void> | undefined;
  let doorStopped = false;
  const followDoor = () => {
    if (networkClosed() || doorStopped) {
      phoneDoor?.close();
      phoneDoor = undefined;
      return opening;
    }
    if (phoneDoor || opening) return opening;
    const signal = options.policy.remoteAccessSignal(NETWORK_KINDS);
    opening = PhoneDoor.open({
      dir: paths.phoneDoorDir,
      signal,
      invite: (phone) => devices.invite({ kind: "mac", ...(phone ? { phone } : {}) }),
      listening: () => workDevices.settled(),
    })
      .catch((error: unknown) => {
        if (signal.aborted) return undefined;
        console.warn(
          `[devices] no phone door, so a phone cannot join by its address: ${error instanceof Error ? error.message : String(error)}`,
        );
        return undefined;
      })
      .then((opened) => {
        if (networkClosed() || doorStopped) opened?.close();
        else phoneDoor = opened;
      })
      .finally(() => {
        opening = undefined;
        if (signal.aborted) void followDoor();
      });
    return opening;
  };
  const unwatchDoor = options.policy.subscribe(() => {
    void followDoor();
  });
  await followDoor();
  const stopPhoneDoor = () => {
    doorStopped = true;
    unwatchDoor();
    stopDiscoveryPolicy();
    void followDoor();
  };
  const macQuestions = new MacQuestions({
    here: questionWatch,
    ownLabel: () => devices.names.own() ?? options.ownName,
    devices: () => devices.list(),
    loads: computerLoads,
    work: workDevices,
    livePeer: (deviceId) => devices.packageUpdatePeer(deviceId),
    task: (taskId) => tasks.get(taskId),
    read: () => tellWatched(),
  });
  // Each computer that runs work signing in to its own subscriptions: what
  // Settings -> Intelligence draws, and what a task there is routed among.
  const deviceSignIns = new DeviceSignIns({
    devices: () => devices.list(),
    work: workDevices,
    emit,
    broadcastEvent,
    changed: (deviceId) => onDeviceSignIns(deviceId),
    accountSignInEnded: (deviceId, accountId) => onAccountSignInEnded(deviceId, accountId),
    unanswered: (deviceId) => deviceSetup?.refresh(deviceId),
    protectedIds: options.protectedIds,
    ...(options.laid ? { laid: options.laid } : {}),
    reachOf,
    updatingOf: (deviceId) => computers?.updatingOf(deviceId) === true,
    restartingOf: (deviceId) => computers?.restartingOf(deviceId) === true,
  });
  const scheduler: HomeDevices["scheduler"] = {
    isOn: (computerId) => switches.isOn(computerId),
    canTurn: () => switches.canTurn(),
    waiting: (computerId) => computerLoads.runsWaiting(computerId),
    grantsLoad: (computerId) =>
      switches.grantsLoad(
        computerId,
        listsChange(workDevices.version(computerId)?.changes, LOAD_SCHEDULER),
      ),
    set: async (computerId, on, startWaiting) => {
      if (
        computerId !== null &&
        !devices.list().some((device) => device.id === computerId && deviceRunsWork(device.kind))
      )
        return { ok: false, refused: "unknown" };
      if (!switches.canTurn()) return { ok: false, refused: "unreadable" };
      if (!on && !startWaiting && switches.isOn(computerId)) {
        const waiting = computerLoads.runsWaiting(computerId);
        if (waiting > 0) return { ok: false, refused: "waiting", waiting };
      }
      await switches.set(computerId, on);
      // Each waiting run's held claim hears its start from this pass, or from the order's answer there.
      if (computerId === null) loadLine.reconsider();
      else void computerLoads.refresh(computerId, true);
      devicesChanged();
      return { ok: true };
    },
  };
  return {
    computer,
    work: workDevices,
    loadLine,
    sampleHere: () => localResources.readAgain(),
    scheduler,
    stopCrewWatch: () => {
      crewWatch.stop();
      captureWatch?.stop();
      questionWatch?.stop();
    },
    computerResources,
    largestPrograms: () => readLargestPrograms(() => localResources.programTasks()),
    computerLoads,
    pairing: devices,
    computerResourceFeed,
    appBundle,
    farBuild,
    inviteDevice,
    sshConnections,
    resetFarewells,
    reachOf,
    remoteLogin,
    cardAdds,
    nearbyMacs,
    homeAnnouncement,
    stopPhoneDoor,
    macQuestions,
    signIns: deviceSignIns,
    setAsideWords: (now, currentSession) =>
      homeSetAsideWords(
        paths.userData,
        workDevices,
        devices,
        now,
        { terminalFolder: defaultClaudeConfigDir, currentSession },
        (taskId) => tasks.get(taskId),
      ),
    takesNoWorkUntilUpdated: (deviceId) => computers?.takesNoWorkUntilUpdated(deviceId) === true,
    updatingOf: (deviceId) => computers?.updatingOf(deviceId) === true,
    restartingOf: (deviceId) => computers?.restartingOf(deviceId) === true,
    recallUpdateCard: (deviceId) => updateNudge?.refresh(deviceId, true),
    attachPressure: (observe, disk) => {
      observePressure = observe;
      observeDisk = disk;
    },
    attachSignIns: (changed, accountSignInEnded) => {
      onDeviceSignIns = changed;
      if (accountSignInEnded) onAccountSignInEnded = accountSignInEnded;
    },
    attachCrew: ({ supervisor, placed, keptRunning, repos, ticker, awake }) => {
      if (awake) crewWork = () => awake.crewWork();
      // Written only at the start, before the record opens (`joinWorkHere`), so read once.
      const joinFailedId = joinFailedBeside(paths.userData, (id) => devices.keyPinOf(id)) ?? null;
      // Your devices, and Remove for a computer that runs work (docs/devices.md).
      const list = new Computers({
        pairing: devices,
        joinFailedId: () => joinFailedId,
        work: workDevices,
        tasks,
        repos,
        stopTasks: (deviceId) => supervisor.sessions.stopTasksOn(deviceId),
        ...(awake ? { awake: (deviceId: string) => awake.line(deviceId) } : {}),
        scheduler: (deviceId: string) => switches.isOn(deviceId),
        ...(options.step ? { step: options.step } : {}),
        runsOnMoved: (taskId) => supervisor.placement.runsOnChanged(taskId),
        bringHome: (deviceId) => placed.bringHome(deviceId),
        // Carry its tasks on (docs/devices.md, "Joined again"): the captain's
        // move off a computer out of reach, leaving behind what only it holds.
        carryTask: (taskId, to) =>
          supervisor.moves.requestComputerMove(taskId, to, "captain", [], true),
        pauseTasks: pauseTasksFor(workDevices, supervisor.updates),
        resumeTasks: (deviceId) => supervisor.updates.resumeAfterUpdate(deviceId),
        resumingTasks: () => supervisor.updates.resumingByComputer(),
        resumingVersion: () => supervisor.updates.resumingVersion(),
        removeThere: (device) => remoteLogin.removeThere(device),
        restartOverSsh: (device) => remoteLogin.restartThere(device),
        onNote: (line, tone) => broadcastEvent({ type: "firstmate_note", ...saidLine(line), tone }),
        // Update: a computer's version against this Mac's, over Remote Login or
        // the connection (docs/devices.md, "Updating"). A run from source on
        // the person's own data names no release, so only contracts compare.
        home: {
          ...(host.app.sourceOnOwnData ? {} : { app: host.app.version }),
          contract: PROTOCOL_VERSION,
          // A run `pnpm dev`'s starter started is matched by its commit (docs/devices.md, "Matching the home's build").
          ...(options.homeBuild ? { build: options.homeBuild } : {}),
        },
        keepsStable: (deviceId) => options.keepsStable?.(deviceId) ?? false,
        updateOverRemoteLogin: (deviceId, update) => remoteLogin.update(deviceId, update),
        // Whether this computer has a Firstmate for that computer's system, and
        // that one got and checked before it is asked to update.
        canSend: (device) => {
          if (device.system === "windows") return farBuilds.readsPublished();
          const far = farSystemNamed(device.system);
          const chip = far ? (device.chip ?? Object.values(far.chips)[0]) : undefined;
          return far !== null && chip !== undefined && farBuilds.canSend(far, chip);
        },
        prepare: async (device) => {
          if (device.system === "windows") {
            const build = await farBuilds.windowsZip();
            return "refusal" in build ? build.refusal : null;
          }
          const far = farSystemNamed(device.system);
          const chip = far ? (device.chip ?? Object.values(far.chips)[0]) : undefined;
          if (!far || !chip || !farBuilds.fetches(far, chip)) return null;
          const build = await farBuilds.for(far, chip);
          return "refusal" in build ? build.refusal : null;
        },
        // The Ubuntu package a computer on it installs over its connection
        // (docs/devices.md, "Updating a package over the connection"): got and
        // checked here, its size and SHA-256 named in the order it is sent.
        packageDeb: async (chip) => {
          const far = farSystemNamed("linux");
          if (!far) return { refusal: "other-system" };
          const build = await farBuilds.for(far, chip, "deb");
          if ("refusal" in build) return { refusal: build.refusal };
          if (build.form === "bundle") return { refusal: "cannot-send" };
          const size = await stat(build.path).then(
            (found) => found.size,
            () => 0,
          );
          return size > 0 ? { size, sha256: build.sha256 } : { refusal: "no-build" };
        },
        // The line that updates a system package there by hand.
        packageLine,
        // Where a Mac, or a Windows PC whose work keeps its own copy, updated
        // over the connection downloads this computer's version itself,
        // looked up without downloading it here (docs/devices.md,
        // "Downloading over the connection"). A Windows lookup that cannot
        // reach the release downloads rejects.
        download: async (device) => {
          if (device.system === "windows") return farBuilds.windowsDownload();
          const far = farSystemNamed(device.system);
          const chip = far ? (device.chip ?? Object.values(far.chips)[0]) : undefined;
          return far && chip ? farBuilds.downloadFor(far, chip) : null;
        },
        emitUpdate: (event) => {
          broadcastEvent(event);
          updateNudge?.updateSaid(event);
        },
        refused: (deviceId, lines) => updateNudge?.refusedWith(deviceId, lines),
        ssh: (deviceId) => sshConnections.state(deviceId),
        reachOf,
        // Task rows say updating by the same fact: they follow it at once.
        updatingChanged: () => options.scheduleWorkPresentation(),
        emit: (view) => {
          emit("inf:devices", view);
          updateNudge?.appsChanged(view);
          updateNudge?.listChanged(view);
          emit("inf:computers:presence", computerPresenceOf(view));
          deviceSignIns.reachChanged(view);
          deviceSetup?.reachChanged(view);
        },
        onProblem: (line) =>
          broadcastEvent({
            type: "firstmate_note",
            ...(typeof line === "string" ? { text: line } : saidLine(line)),
          }),
        now: ticker.now,
        bootedAt,
      });
      computers = list;
      devicesChanged = () => {
        // Task rows say connecting by the same reach: they follow it at once.
        options.scheduleWorkPresentation();
        list.refresh();
      };
      // The connecting limit is read when reach is read. The host clock asks
      // whether that read moved, and pushes only then.
      if (!standIns.isolatedResources) {
        ticker.register("mac-file-events", TICK_PERIOD_MS, () => {
          const macs = list
            .list()
            .filter(
              (device) =>
                device.inReach && device.system === "macos" && deviceRunsWork(device.kind),
            );
          const ids: (string | null)[] = macs.map((mac) => mac.id);
          if (hostPlatform() === "darwin") ids.push(null);
          void computerResourceFeed.readAtRest(ids).then((view) => observePressure(view));
        });
      }
      ticker.register("device-reach", TICK_PERIOD_MS, () => {
        // The first minute's connecting ends once, and every reader reads it again.
        const started = startingUp && Date.now() - startedAt >= STARTUP_CONNECTING_MS;
        if (started) startingUp = false;
        if (sshConnections.due() || started) devicesChanged();
        // The list may not move then, so the sign-ins read their reach again.
        if (started) deviceSignIns.reachChanged(list.list());
      });
      // Its work comes here first, or once it is back, as Remove's would.
      leaveWithWork = (device) => {
        list.remove(device.id, "when-back").catch((error: unknown) =>
          broadcastEvent({
            type: "firstmate_note",
            text: `${device.name} left, and its removal could not finish: ${error instanceof Error ? error.message : String(error)}`,
          }),
        );
        return true;
      };
      // Finishing a computer's setup (docs/devices.md, "Finishing its setup"):
      // the host's own card at join, from typed facts, and the GitHub card a
      // project raises when it runs on a computer with no GitHub sign-in.
      const setup = new DeviceSetup({
        devices: () => list.list(),
        repos,
        signIns: {
          lastSaid: (deviceId) => deviceSignIns.lastSaid(deviceId),
          didNotAnswer: (deviceId) => deviceSignIns.didNotAnswer(deviceId),
          signInsOf: (deviceId) => deviceSignIns.signInsOf(deviceId),
        },
        cards: {
          raise: (card) => supervisor.cards.hostCards.raiseHostCard(card),
          withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
          has: (id) => supervisor.cards.has(id),
          stored: (id) => supervisor.cards.stored(id),
          chosenAction: (id) => supervisor.cards.chosenAction(id),
        },
        broadcastEvent,
        forgeNeeded: (deviceId, forgeHost, repo) =>
          supervisor.placement.projectForgeSignInNeeded(deviceId, forgeHost, repo),
        forgeReady: (deviceId, forgeHost, accounts) => {
          void supervisor.organizationWaits.recheck({ computerId: deviceId });
          void supervisor.placement
            .resumeDeviceForgeSignInTasks(deviceId, forgeHost, accounts)
            .catch((caught: unknown) => {
              console.warn("[crew] a held task's start after a computer's sign-in failed:", caught);
            });
        },
      });
      deviceSetup = setup;
      repos.onRunsOn((repo) => setup.runsOnChanged(repo));
      workDevices.onWorkDevice((contact) => setup.contact(contact));
      // A computer on an older Firstmate is updated by itself, and the card
      // asks the captain only for what this Mac cannot do alone
      // (docs/devices.md, "Updating by itself").
      const nudge = new DeviceUpdateNudge({
        devices: () => list.list(),
        homeApp: () => (host.app.sourceOnOwnData ? undefined : host.app.version),
        failedHere: (deviceId) => list.failedHere(deviceId),
        sourceAllowed: (deviceId) => list.sourceAllowed(deviceId),
        update: (deviceId) => list.update(deviceId),
        cards: {
          raise: (card) => supervisor.cards.hostCards.raiseHostCard(card),
          withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
          has: (id) => supervisor.cards.has(id),
          chosenAction: (id) => supervisor.cards.chosenAction(id),
        },
        broadcastEvent,
      });
      updateNudge = nudge;
      // Every version a computer reports reaches this listener, one the
      // connection welcomed before it attached too (`WorkDevices.attach`
      // replays it), since the connection attaches only after the crew.
      workDevices.onVersion((deviceId, version) => {
        if (version) supervisor.observeRequiredActionDevice(deviceId, version);
        // A hold waiting for this computer's app update ends once it is installed (INF-5578).
        if (version?.app) supervisor.holdRules.appRan(deviceId, version.app);
        nudge.refresh(deviceId);
      });
      devices.subscribe(() => {
        setup.devicesChanged();
        nudge.devicesChanged();
      });
      // Where devices find this Mac, whole, whenever it reads differently - the
      // captain's choice, or this Mac's network while pairing follows it - so
      // Settings -> Devices says where this Mac is now with the tab open.
      let addressesSaid = JSON.stringify(devices.addresses());
      let addedSaid = JSON.stringify(devices.addresses().added ?? []);
      devices.subscribe(() => {
        const addresses = devices.addresses();
        const said = JSON.stringify(addresses);
        if (said === addressesSaid) return;
        addressesSaid = said;
        emit("inf:devices:addresses", addresses);
        // An address a window gave, or its Remove: every connected device
        // keeps what a welcome would offer now (docs/devices.md, "An address
        // a window gave").
        const added = JSON.stringify(addresses.added ?? []);
        if (added === addedSaid) return;
        addedSaid = added;
        void workDevices.tellRoutes();
      });
      const settingPress = new SettingPressCards({
        facts: {
          devices: () => list.list(),
          homeName: () => devices.names.own() ?? options.ownName,
          abilitiesUnreadable: () => devices.abilitiesUnreadable(),
          keepsCopy: (id) => namedToKeepCopy(paths.devicesDir, id),
          scheduler,
          keptJobs: () => keptRunning.list().jobs,
        },
        raise: (card, note) => supervisor.cards.hostCards.raiseHostCard(card, note),
      });
      supervisor.hostOps.setSettingPress(settingPress);
      return { computers: list, deviceSetup: setup, settingPress };
    },
  };
}

/** The devices owners a client-facing dispatcher reaches, under the names the shell reads them by. */
export function homeDeviceServices(
  home: HomeDevices,
): Pick<
  CoreServices,
  | "devices"
  | "workDevices"
  | "deviceSignIns"
  | "computerResources"
  | "computerResourceFeed"
  | "computerLoads"
  | "loadLine"
  | "loadScheduler"
  | "sshConnections"
  | "resetFarewells"
  | "remoteLogin"
  | "inviteDevice"
  | "appBundle"
  | "farBuild"
  | "cardAdds"
  | "nearbyMacs"
  | "homeAnnouncement"
  | "macQuestions"
  | "stopPhoneDoor"
  | "stopCrewWatch"
> {
  return {
    devices: home.pairing,
    workDevices: home.work,
    deviceSignIns: home.signIns,
    computerResources: home.computerResources,
    computerResourceFeed: home.computerResourceFeed,
    computerLoads: home.computerLoads,
    loadLine: home.loadLine,
    loadScheduler: home.scheduler,
    sshConnections: home.sshConnections,
    resetFarewells: home.resetFarewells,
    remoteLogin: home.remoteLogin,
    inviteDevice: home.inviteDevice,
    appBundle: () => home.appBundle,
    farBuild: home.farBuild,
    cardAdds: home.cardAdds,
    nearbyMacs: home.nearbyMacs,
    homeAnnouncement: home.homeAnnouncement,
    macQuestions: home.macQuestions,
    stopPhoneDoor: home.stopPhoneDoor,
    stopCrewWatch: home.stopCrewWatch,
  };
}
