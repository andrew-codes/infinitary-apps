import { customHomeDefinition } from "@shared/customApiFile";
import { said, saidLine } from "@shared/i18n/said";
import { remoteAllowed } from "@shared/remoteAccess";
import type { UnaskedStop } from "@shared/unaskedStop";
import { askedFromAView, askingViewHas } from "./askedFromAView";
import type { CoreServices } from "./coreServices";
import { ownComputerName } from "./devices/computerName";
import { type CoreDispatch, createCoreDispatcher } from "./dispatcher";
import { asMade, onceOnDisk } from "./dispatcher/onceOnDisk";
import { CoreEventBus } from "./events";
import { unstepped } from "./freeze/passSteps";
import { bringKeptAside, repairHandedOver } from "./homeMove/handOverRepair";
import {
  JoinHeldError,
  type JoinWorkOptions,
  joinedToTell,
  joinWorkHere,
} from "./homeMove/joinHere";
import { forgetMoved, movedToTell } from "./homeMove/movedToTell";
import type { HomeHandOver } from "./homeMove/outgoing";
import { movePending } from "./homeMove/pendingMove";
import { askSignInsAgainAt, homeMoveStaging, outgoingHomeMove } from "./homeMove/wiring";
import type { HostCapabilities, HostSecretsRecovery } from "./host";
import { OwnWindow } from "./ownWindow";
import type { AppPaths } from "./paths";
import { appPanelGatesOf, appPanelsFor, watchAppPanels } from "./personal/appPanelsServed";
import { followCustomApiFile } from "./pi/customApiFileSource";
import type { ManagedPolicyOwner } from "./policy/managedPolicy";
import { restClock } from "./restClock";
import { createServices } from "./services";
import { SIGN_IN_RETURN, SIGN_IN_RETURN_WORDS, SignInReturns } from "./signInReturns";
import { dropLeftCopy } from "./standby/leftCopy";
import { type Standbys, standbyCopies } from "./standby/wiring";
import { giveCacheBackAtRest } from "./storage/cacheAtRest";
import { foldLogOffThread } from "./storage/logFold";
import { schedulePendingQueryIndexes } from "./storage/queryIndexes";
import { recordStartAtLogin } from "./storage/startAtLoginRecord";
import { scheduleTaskSearchIndex } from "./storage/taskSearchIndex";
import { withinQuit } from "./usageReport/usageConnection";
import { homeViewWindows } from "./viewWindows";
import { holdCleanups } from "./workspace/git";
import { findLostSaves, nameSavedWorkAgain } from "./workspace/savedWorkRefs";

/**
 * The application core, entire (daemon study D1,
 * data/fm3000-daemon-process-study-s1 section 4.5).
 *
 * One function starts everything the product does, and hands back the two
 * seams a client needs: `dispatch` for requests and `events` for pushes.
 * `src/core/` imports no Electron - the fence in biome.json is what keeps
 * that true - so this whole tree runs, and is testable, in plain Node. The
 * Electron app is simply its first client (src/main/app.ts).
 */
export type Core = {
  readonly services: CoreServices;
  readonly paths: AppPaths;
  /** Push channels out; subscribe one sink per attached client. */
  readonly events: CoreEventBus;
  /** Request channels in; validates and answers every core-surface channel. */
  readonly dispatch: CoreDispatch;
  /**
   * Stops every timer, session, and child process the core owns. Resolves
   * once the crewmates it cut mid-turn have settled, within a bound.
   */
  dispose: () => Promise<void>;
};

export type CoreOptions = {
  policy?: ManagedPolicyOwner;
  /**
   * The first mate moved to another computer (docs/devices.md, "Moving the
   * first mate"): this computer opens as a window of the new home with the
   * grant handed over. Null when the move failed after the first mate
   * stopped: it starts again here, whole. Absent, the core takes no move.
   */
  onHomeMoved?: (handOver: HomeHandOver | null) => void;
  /**
   * The app was started by a command, with no window (docs/run.md): nobody
   * sits at this computer to see a page it opens, so every page it would
   * open in a browser goes to each computer that controls it instead, as a
   * page a view's own request opens always does (`inf:app:open-page`).
   */
  startedByCommand?: boolean;
  /**
   * The language the computer itself asks for (docs/i18n.md, "The language
   * choice"): the core speaks the captain's saved choice over it from the
   * moment its settings open, before any boot work words a turn.
   */
  computerLanguage?: string;
  /**
   * Called once the saved data is accepted, before any service starts
   * (`createServices`): a command reads the stops asked of it from here, and
   * one already stopping throws, so the core starts nothing.
   */
  accepted?: () => void;
  /**
   * The stop signal nobody asked for that ended the last run on this folder
   * (docs/run.md, "A stop nobody asked for"): the first mate hears of it once.
   */
  unaskedStop?: UnaskedStop;
  progress?: (step: import("@shared/startStep").StartStep) => void;
  /**
   * This computer's own work service a move put beside the first mate
   * (docs/devices.md, "Work a move left beside the first mate"): stopped and
   * taken over before the record opens. Absent, nothing is looked for.
   */
  joinWork?: Pick<JoinWorkOptions, "version" | "service" | "log">;
};

/**
 * A Secrets backup or restore for a first mate a command started: the window
 * beside it shows the pickers and sends back only the chosen paths, and this
 * program writes or reads the files itself (docs/secrets.md, "Recovery boundary").
 */
function besideRecovery(
  ownWindow: OwnWindow,
  atPaths: NonNullable<HostSecretsRecovery["atPaths"]>,
): HostSecretsRecovery {
  return {
    chooseSave: async () => {
      const paths = await ownWindow.chooseRecoveryPaths("save");
      return paths === undefined || typeof paths === "string" ? paths : atPaths.save(paths);
    },
    chooseRestore: async () => {
      const paths = await ownWindow.chooseRecoveryPaths("restore");
      return paths === undefined || typeof paths === "string" ? paths : atPaths.read(paths);
    },
    atPaths,
  };
}

export async function startCore(given: HostCapabilities, options: CoreOptions = {}): Promise<Core> {
  const events = new CoreEventBus();
  const signInReturns = new SignInReturns();
  const elsewhere = () => options.startedByCommand === true || askedFromAView();
  // A first mate a command started has no desktop: it keeps the settings,
  // the records and the crew, and only this computer's window, opened
  // beside it in another program, touches the desktop (docs/run.md, "The
  // window opened beside it"). So its own Dock call does nothing, it posts
  // no notification, and a page's file picker, a Secrets recovery's pickers,
  // a panel's picture and, on Linux, Copy value's write are the window's to take,
  // and on a Windows PC the window owns the prompt that confirms the person.
  const ownWindow = options.startedByCommand
    ? new OwnWindow((asked) => events.emit("inf:own-window:ask", asked))
    : undefined;
  const host: HostCapabilities = {
    ...given,
    ...(ownWindow
      ? {
          presence: { ...given.presence, setShowInDock: () => {} },
          notifications: { ...given.notifications, supported: () => false },
          ...(given.browser
            ? {
                browser: {
                  ...given.browser,
                  // Nobody to show the picker to is the captain choosing nothing.
                  chooseFiles: async ({ multiple }) =>
                    ownWindow.open()
                      ? (await ownWindow.ask({ kind: "choose-files", multiple })).paths
                      : [],
                },
              }
            : {}),
          // This program draws no panel: the window beside it photographs its own.
          capture: { capturePanel: (input, signal) => ownWindow.capturePanel(input, signal) },
          ...(given.secrets
            ? {
                secrets: {
                  ...given.secrets,
                  ...(given.secrets.recovery?.atPaths
                    ? { recovery: besideRecovery(ownWindow, given.secrets.recovery.atPaths) }
                    : {}),
                  ...(given.secrets.authentication
                    ? { authentication: ownWindow.confirmation(given.secrets.authentication) }
                    : {}),
                  ...(given.secrets.clipboard
                    ? {
                        clipboard: ownWindow.secretClipboard(
                          given.secrets.clipboard,
                          given.app.platform,
                        ),
                      }
                    : {}),
                },
              }
            : {}),
        }
      : {}),
    openExternal: async (url) =>
      elsewhere() ? events.emit("inf:app:open-page", { url }) : given.openExternal(url),
    // A sign-in page whose browser comes back to this computer's loopback
    // address goes to the computers that control it with its port, so the
    // one the person is at catches the return and hands it here (docs/view.md,
    // "A sign-in that returns to the first mate's computer").
    openSignInPage: async (url, to) => {
      if (!elsewhere()) return given.openExternal(url);
      if (askedFromAView() && !askingViewHas(SIGN_IN_RETURN))
        throw new Error(SIGN_IN_RETURN_WORDS.updateHere);
      const id = signInReturns.open(to);
      to.ended.addEventListener("abort", () => events.emit("inf:app:sign-in-ended", { id }), {
        once: true,
      });
      events.emit("inf:app:sign-in-page", { url, id, port: to.port });
    },
  };
  // A home that stopped for a move and quit before its destination answered
  // keeps its first mate stopped and asks again (docs/devices.md, "The stop").
  const paused =
    options.onHomeMoved !== undefined && movePending(homeMoveStaging(host.app.userDataDir));
  // Before the record opens, so nothing reads it while the work joins it; a
  // home stopped for its own move joins nothing until it starts here again.
  if (
    options.joinWork &&
    !paused &&
    (await joinWorkHere({ ...options.joinWork, homeData: host.app.userDataDir })) === "held"
  )
    throw new JoinHeldError();
  // Until saved work whose ref is gone is named again (`nameSavedWork` below),
  // the app cleans up no project: git's cleanup deletes a save no ref names,
  // and a ref made midway through one is left naming nothing. Held from before
  // the services start, since their first commits and merges would start git's.
  const letCleanupsRun = paused ? () => {} : holdCleanups();
  const services = await createServices(host, events.emit, {
    ...(options.policy ? { policy: options.policy } : {}),
    ...(options.computerLanguage ? { computerLanguage: options.computerLanguage } : {}),
    ...(paused ? { paused } : {}),
    ...(options.progress ? { progress: options.progress } : {}),
    ...(options.accepted ? { accepted: options.accepted } : {}),
    ...(options.unaskedStop ? { unaskedStop: options.unaskedStop } : {}),
  }).catch((caught: unknown) => {
    letCleanupsRun();
    throw caught;
  });
  let standbys: Standbys | undefined;
  // One set of window asks, so a window's answer reaches the move's asks and the first mate's alike.
  const viewWindows = homeViewWindows(services.workDevices);
  const homeMove = options.onHomeMoved
    ? outgoingHomeMove(
        services,
        host,
        events.emit,
        options.onHomeMoved,
        () => standbys?.dispose(),
        viewWindows,
      )
    : undefined;
  // The live copies on other computers follow a home that runs (docs/devices.md,
  // "Keeping a copy on another computer").
  // Standby copies and a move of the home are another computer's work (src/shared/remoteAccess.ts).
  const remoteOff = () => !remoteAllowed(services.policy.current().effective, "work-computers");
  const followCopies = () => {
    if (remoteOff()) {
      homeMove?.cancel();
      standbys?.policyChanged();
      return;
    }
    if (standbys) return standbys.policyChanged();
    if (!homeMove || paused) return;
    standbys = standbyCopies(
      services,
      events.emit,
      (sink) => events.subscribe(sink),
      homeMove,
      {
        ownName: () => ownComputerName({ packaged: host.app.packaged, env: process.env }),
        stepDown: (handOver) => {
          standbys?.dispose();
          options.onHomeMoved?.(handOver);
        },
      },
      host.secrets?.standbyLock,
    );
  };
  const stopCopiesPolicy = services.policy.subscribe(followCopies);
  followCopies();
  if (paused) await homeMove?.resume();
  else askSignInsAgainAt(services, (sink) => events.subscribe(sink));
  // Said once, on the start that joined this computer's work, or the next.
  const joined = joinedToTell(host.app.userDataDir);
  if (joined) {
    services.broadcastEvent({ type: "firstmate_note", ...saidLine(said("devicesWorkJoined")) });
    joined.told();
  }
  // Said once, on the first start after a move put the first mate here.
  const moved = paused ? null : movedToTell(host.app.userDataDir);
  if (moved) {
    const computer = await ownComputerName({ packaged: host.app.packaged, env: process.env });
    services.broadcastEvent({ type: "firstmate_note", ...saidLine(moved(computer)) });
    forgetMoved(host.app.userDataDir);
  }
  // The connection file (docs/custom-api.md, "Connection file").
  const customApiFile = followCustomApiFile(services.settings, services.vault, () => {
    services.slots.reconcile();
    services.firstRun.reconcile();
    events.emit("inf:models:changed", { ok: true });
  });
  // Each computer that runs work follows the connections here it approved its own from
  // (docs/custom-api.md, "On other computers"); any change to them says the models changed.
  services.deviceSignIns.followCustomDefinitions(() =>
    services.vault.customViews().flatMap((view) => {
      const definition = view.accountId
        ? customHomeDefinition(view, customApiFile.view())
        : undefined;
      return view.accountId && definition ? [{ name: view.accountId, definition }] : [];
    }),
  );
  const stopSendingCustom = events.subscribe((channel) => {
    if (channel === "inf:models:changed") services.deviceSignIns.sendCustomDefinitions();
  });
  const answer = createCoreDispatcher({
    services,
    host,
    signInReturns,
    customApiFile,
    ...(homeMove ? { homeMove } : {}),
    standbys: () => standbys,
    ...(ownWindow ? { ownWindow } : {}),
    viewWindows,
    emit: events.emit,
    onActionRecorded: (id, action, value) =>
      services.firstmate.appActionRecorded(id, action, value),
  });
  // Every message on the app's connections is a step for the freeze recorder
  // (docs/freeze-recorder.md, "Work outside the pass"): its synchronous start
  // here, and a queued request's handler as `handler:` in `catalogDispatch`.
  const step = services.step ?? unstepped;
  const stepped = ((channel, rawArgs, actor, viewer) =>
    step(`message:${channel}`, () => answer(channel, rawArgs, actor, viewer), {
      tally: true,
    })) as CoreDispatch;
  const dispatch = onceOnDisk(stepped, services.onDisk);
  // The first mate's tool waits for the disk around what it asks for here (`session/onceOnDisk.ts`),
  // and a wait inside it would have a change that is made read as failed.
  services.firstmate.bindAppDispatch(stepped);
  // A card's press starts these and moves on, so its own wait can end before they save: each
  // hears its change as made once the disk holds it, or once every window is told it may not.
  const pressed = ((channel, rawArgs, actor, viewer) =>
    asMade(dispatch(channel, rawArgs, actor, viewer), () =>
      events.emit("inf:save:unconfirmed", {}),
    )) as CoreDispatch;
  const stopAppPanels = watchAppPanels({
    subscribe: (sink) => events.subscribe(sink),
    keptJobs: (listener) => services.keptRunning.onChange(listener),
    emit: events.emit,
    read: () => appPanelsFor(appPanelGatesOf(services), host.frameLib?.pins, host.app.version),
  });
  // What the system starts at login, remembered in the folder for an app
  // that later moves it in (storage/startAtLoginRecord.ts).
  if (host.presence.commandLogin)
    recordStartAtLogin(services.paths.userData, host.presence.commandLogin.get());
  else if (!ownWindow) recordStartAtLogin(services.paths.userData, host.presence.getStartAtLogin());
  services.projectSetups.bindDispatch(pressed);
  services.projectChanges.bindDispatch(pressed);
  services.settingPress.bindDispatch(pressed, () => standbys !== undefined && !remoteOff());
  // Each project's address is read against git in the background, so a
  // folder or a git that does not answer never keeps the door shut: a run
  // opens its door only once this returns (INF-4622).
  if (!paused) void services.projectChanges.inspectAll().catch(() => {});
  // Each project is looked at once for files of the team queue the app once
  // shipped, in the background.
  if (!paused) void services.teamQueueLeft.lookAll().catch(() => {});
  // Each project's folder is read once against where the project lives, in
  // the background, so the window opens as fast as before (INF-572).
  if (!paused) void services.supervisor.inPlaceWork.checkFoldersAtStart();
  // What a hand-over of this computer's work left out of a project's folder is
  // brought in once, in the background, so git's cleanup there finishes.
  if (!paused)
    void repairHandedOver(host.app.userDataDir, (line) => console.warn(`[devices] ${line}`)).catch(
      () => {},
    );
  // A copy of the record left by a work service that is gone from beside the
  // first mate goes, in the background, since a large one takes a minute.
  if (!paused) {
    const log = (line: string) => console.warn(`[devices] ${line}`);
    void dropLeftCopy(host.app.userDataDir, log).catch((error: unknown) =>
      // i18n-exempt: a line of the app's own log, never shown
      log(`could not delete the copy left here, tried again at the next start: ${String(error)}`),
    );
  }
  // The kept working files an earlier version's hand-over set aside come back
  // to the folder Settings lists, and the hourly pass ends those due.
  if (!paused)
    void bringKeptAside(
      host.app.userDataDir,
      (taskId) => services.savedOutsideData.readAgain(taskId),
      (line) => console.warn(`[devices] ${line}`),
    ).catch(() => {});
  // Saved work whose ref is gone from its project's folder is named again,
  // in the background (docs/task-record.md, "Saved work named again").
  const savedWork = new AbortController();
  if (!services.recordReader.available) letCleanupsRun();
  const savedWorkIn = {
    folderOf: (repoId: string | null) =>
      repoId ? services.repos.get(repoId)?.path : services.paths.defaultWorkspaceDir,
    signal: savedWork.signal,
    log: (line: string) => console.info(line),
  };
  const nameSavedWork = () =>
    void nameSavedWorkAgain({
      ...savedWorkIn,
      page: (after, limit) => services.recordReader.savedWork(after, limit),
    })
      .then(async () =>
        findLostSaves({
          ...savedWorkIn,
          lost: await services.recordReader.lostSaves(),
          found: (taskId, save) => services.tasks.placement.nameLostSave(taskId, save),
        }),
      )
      .catch((caught) => {
        if (!savedWork.signal.aborted) console.warn("[workspace] saved work was not read:", caught);
      })
      .finally(letCleanupsRun);
  const stopLogFold = foldLogOffThread(services.recordDatabase, {
    repeat: restClock.every,
    log: (line) => console.warn(line),
  });
  // Build any new or changed optional query indexes after the core starts
  // running so first starts after updates never stall database open (INF-9443, INF-9464).
  const cancelDeferredIndexes = paused
    ? () => {}
    : schedulePendingQueryIndexes({
        db: services.recordDatabase,
        ...(services.recordReader.available
          ? {
              warmTable: (table, afterRowid, limit) =>
                services.recordReader.warmTable(table, afterRowid, limit),
              // Its read names an index these builds make.
              ready: nameSavedWork,
            }
          : {}),
        log: (line) => console.info(line),
      });
  // The record's word index fills and catches up in small steps after the
  // core starts, written in the record process where there is one
  // (docs/task-record.md, "Searching the record by its words").
  const searchIndex = services.tasks.searchIndex;
  const cancelSearchIndex =
    paused || !searchIndex
      ? () => {}
      : scheduleTaskSearchIndex(searchIndex, {
          log: (line) => console.info(line),
          open: () => services.recordDatabase.open,
          reader: services.recordReader,
        });
  const stopCacheRest = giveCacheBackAtRest(services.recordDatabase, {
    repeat: restClock.every,
    log: (line) => console.info(line),
  });
  return {
    services,
    paths: services.paths,
    events,
    dispatch,
    dispose: () => {
      // A quit is asked for here: whatever this stop cuts is a quit's cut,
      // even when the shell's limit ends the process before it finishes.
      services.runNote.end();
      cancelDeferredIndexes();
      cancelSearchIndex();
      stopCacheRest();
      const logFolded = stopLogFold();
      const startReads = services.stopStartReads();
      savedWork.abort();
      letCleanupsRun();
      // The health log dates the quit and the sign-in on file first, so a
      // sign-in that dies while the app is closed is bracketed (docs/forge.md).
      services.forges.recordApp("quit");
      stopCopiesPolicy();
      standbys?.dispose();
      stopAppPanels();
      services.jobs.disposeAll();
      services.ticker.stop();
      services.corrections?.stop();
      services.tagging?.stop();
      services.stopWorkPresentation();
      services.stopAsks();
      services.scheduler.stop();
      // An attach still in flight would make the first mate's folders after the quit.
      const firstmate = services.firstmate.dispose();
      const crew = services.supervisor.disposeAll();
      const placedCopies = services.placed.stopCopies();
      // Every task browser goes with the app, its site data with it, and
      // the task channel with its keys.
      (services.browserData ?? services.browsers)?.closeAll();
      services.taskCommands?.close();
      // Every MCP server program the app started stops with it.
      void services.integrations.dispose();
      services.taskProtocol.dispose();
      services.quota.stop();
      const usageSent = services.stopLivenessSweep();
      const panels = withinQuit(services.personal.dispose());
      // The query process holds a read snapshot while it runs: stop it.
      services.sql.dispose();
      services.agentSqlService.dispose();
      const records = services.recordReader.dispose();
      stopSendingCustom();
      services.deviceSignIns.dispose();
      services.automaticPlacement.dispose();
      services.loadLine.dispose();
      const lineWritten = services.loadLine.written();
      services.stopCrewWatch();
      services.computerLoads.dispose();
      services.computerResourceFeed.dispose();
      services.computerResources.dispose();
      services.computers.dispose();
      services.devices.dispose();
      services.nearbyMacs.dispose();
      services.homeAnnouncement.dispose();
      services.stopPhoneDoor();
      // The freeze recorder's threads write in the app folder until they end, so the quit waits for them.
      const freezeStopped = services.freezeRecorder?.stop();
      // A clean quit is not a crash, however early it comes (Step 5).
      services.launchWatch.dispose();
      // Stop the Diagnostics retry and let an event already on the wire finish.
      void services.sharing.close(1_000);
      customApiFile.close();
      // A custom connection's catalog fetch stops, so no late write puts its store back.
      const catalog = services.vault.closeCustomCatalog();
      return Promise.all([
        firstmate,
        crew,
        placedCopies,
        records,
        catalog,
        usageSent,
        logFolded,
        startReads,
        panels,
        lineWritten,
        freezeStopped,
      ])
        .then(() => services.placed.answersWritten())
        .then(() => services.stopGitRoute());
    },
  };
}

export type { CoreServices } from "./coreServices";
export type { CoreDispatch } from "./dispatcher";
export type { CoreEventSink } from "./events";
export type {
  HostCapabilities,
  HostChildProcess,
  HostChildSpawner,
  HostKeychain,
  HostKeychainOutcome,
} from "./host";
