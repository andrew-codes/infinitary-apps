import { join } from "node:path";
import { settingFrom } from "@shared/envSettings";
import { installSshHostName, type KnownForgeHost } from "@shared/forge";
import { saidLine } from "@shared/i18n/said";
import { speakChoice } from "@shared/i18n/start";
import { parseOfferingKey } from "@shared/modelSlots";
import { runAntigravityMultiAccount, runComingSoonProviders } from "@shared/providers";
import { BOARD_RECENT_MS } from "@shared/tasks";
import { closeInterruptedSetups } from "./accounts/clientSetup";
import { startHomeAccountCards } from "./accounts/homeAccountCards";
import { startHomeAccountUpkeep } from "./accounts/homeAccountUpkeep";
import { initAttachmentsDir } from "./attachments";
import { afterDueTimers, recoverAtBoot, sweepAtBoot } from "./bootRecovery";
import { startHomeBrowsers } from "./browser/homeBrowsers";
import { openTaskChannel } from "./browser/homeTaskBrowsers";
import { startPairedBrowsers } from "./browsers/startPairedBrowsers";
import { openHomeCalls } from "./call/homeCalls";
import { homeCallCardDoors } from "./call/homeCardActs";
import { startHomeCardLinks } from "./cardLinks/homeCardLinks";
import { readClaudeWorkSettings, resolvePlacedClaudePolicyFixture } from "./claude/claudeAccess";
import { claudeCrewMode } from "./claude/claudePermissionMode";
import type { Computer } from "./computers/computers";
import { startHomeComputerPort } from "./computers/homeComputerPort";
import { bindHomeFolders } from "./computers/homeFolders";
import type { CoreServiceOptions, CoreServices } from "./coreServices";
import { startHomeQuestions } from "./decisions/homeQuestions";
import { startCorrections } from "./decisions/startCorrections";
import { startTaskTagger } from "./decisions/taskTagger";
import { CaptainPlaces } from "./devices/captainPlaces";
import { ownComputerName } from "./devices/computerName";
import { homeDeviceServices, startHomeDevices } from "./devices/homeDevices";
import { homeSourceOf, ownSourceLocation, starterBuild } from "./devices/sourceArchive";
import { computerEnvironments } from "./environments/computerEnvironments";
import { createEventSeam } from "./eventSeam";
import type { CoreEventSink } from "./events";
import { startHomeFeedback } from "./feedback/feedbackHost";
import { homeCardFileReads } from "./files/cardFileReads";
import { startHomeFiles } from "./files/homeFiles";
import { startFirstLaunch } from "./firstLaunch";
import { startHomeForges } from "./forge/homeForges";
import { startHomeSignIns } from "./forge/signInValues";
import { startHomeAccounts } from "./homeAccountStartup";
import { sweepHomeContainers } from "./homeMove/joinedContainers";
import { clearHomeSignIns } from "./homeMove/ownSignIns";
import { startHomeNotifier } from "./homeNotifier";
import { attachHomeProjectGit, homeProjectWorkspace, openHomeProjectGit } from "./homeProjectGit";
import { startHomeProjects } from "./homeProjects";
import { startHomeRunNote } from "./homeRunNote";
import { openHomeHooks } from "./hooks/openHomeHooks";
import type { HostCapabilities } from "./host";
import { captureLoginPath } from "./hostEnv";
import { directionYeses } from "./integrations/directionYeses";
import { startHomeIntegrations } from "./integrations/homeIntegrations";
import { startHomeSavedOutsideData } from "./integrations/homeSavedOutsideData";
import { type KeysReady, keysReadyGate } from "./integrations/keysReady";
import { startHomeKnowledge } from "./knowledge/homeKnowledge";
import { madeItems } from "./listings/madeItems";
import { startShare } from "./listings/shareFromApp";
import { homeShareHost } from "./listings/shareHost";
import { SETTINGS_READ_GAP_TICKS } from "./models/accountStore";
import { startHomeObserve } from "./observe/homeObserve";
import { CardDrafts } from "./orchestrator/cardDrafts";
import type { CrewSupervisor } from "./orchestrator/crewSupervisor";
import type { FirstmateAgent } from "./orchestrator/firstmateAgent";
import { startHomeAsks } from "./orchestrator/homeAsks";
import { startHomeAutomation } from "./orchestrator/homeAutomation";
import { startHomeChangeDelivery } from "./orchestrator/homeChangeDelivery";
import { startHomeCrew } from "./orchestrator/homeCrew";
import { attachHomeCrewDevices } from "./orchestrator/homeCrewDevices";
import { openHomeCrewTools } from "./orchestrator/homeCrewTools";
import { startHomeFirstmate } from "./orchestrator/homeFirstmate";
import { openHomeInbox, recoverHomeInbox } from "./orchestrator/homeInbox";
import { startHomeJobs } from "./orchestrator/homeJobs";
import { settleRestoredCards } from "./orchestrator/homeRestoredCards";
import { startHomeSeat } from "./orchestrator/homeSeat";
import { openHomeTicker } from "./orchestrator/homeTicker";
import { homeWorkCapacity } from "./orchestrator/homeWorkCapacity";
import { OfferAnswers } from "./orchestrator/offerAnswers";
import { TheirStories } from "./orchestrator/theirStory";
import { printSlowPass } from "./orchestrator/ticker";
import type { TypedWake } from "./orchestrator/wakes";
import { WatchGate } from "./orchestrator/watchGate";
import { initOverflowDir } from "./overflow";
import { appPathsFor, crewmateCardPicturesDir } from "./paths";
import { watchHomeLaunch } from "./personal/homeLaunchWatch";
import { homePanelFiles, startHomePersonal } from "./personal/homePersonal";
import { PanelOutsideData } from "./personal/panelOutsideData";
import { PersonalStore } from "./personal/personalStore";
import { standInCatalog } from "./pi/modelRuntime";
import { PiAuthService } from "./pi/piAuth";
import { containerAppsOf } from "./placed/containerApps";
import { startHomeAutomaticPlacement } from "./placed/homeAutomaticPlacement";
import { startHomeComputerWatches } from "./placed/homeComputerWatches";
import { servePlacedToCrew } from "./placed/homePlacedCrew";
import { startHomePlacedSessions } from "./placed/homePlacedSessions";
import type { PlacedBrowsers } from "./placed/placedBrowsers";
import { startHomePlugins } from "./plugins/homePlugins";
import { createMediatedFetch } from "./plugins/mediatedFetch";
import { actionGateAtHome } from "./policy/actionGateAtHome";
import type { ActionGate } from "./policy/actionGateService";
import { crewApprovals } from "./policy/crewApprovals";
import { startHomePolicy } from "./policy/homePolicy";
import { startLocalYes } from "./policy/localYesWiring";
import { ShellPreferencesService } from "./preferences/shellPreferences";
import { type BudgetCopy, budgetCopiesOf } from "./quota/budgetRows";
import { lateHomeCredits, startHomeCredits } from "./quota/homeCredits";
import { claudeLoginFoldersOf } from "./quota/homeQuota";
import { startHomeQuotaReadings } from "./quota/homeQuotaReadings";
import { RecordReader } from "./recordReads/recordReader";
import { restClock } from "./restClock";
import { startHomeRouting } from "./routing/homeRouting";
import { PlacedWorkScores } from "./routing/placedWork";
import { startHomeRunbooks } from "./runbooks/homeRunbooks";
import { startHomeSecrets } from "./secrets/homeSecrets";
import { lateSecretKeys } from "./secrets/lateSecretKeys";
import { readSelfSource, readSelfSourceIdentity, resolveSelfSourceDir } from "./selfSource/resolve";
import { SessionBinder } from "./session/binding";
import { startHomeSessionFactories } from "./session/homeSessionFactories";
import { LOCAL_MACHINE_ID, type SessionFactories } from "./session/session";
import { startHomeSharing } from "./sharing/homeSharing";
import { newestProvider, OutputReports } from "./sharing/outputReport";
import { startHomeSql } from "./sql/homeSql";
import { SettledBeforeAct } from "./standby/settled";
import { readStandIns } from "./standIns";
import { StartTimings } from "./startTimings";
import { ActivityStore } from "./storage/activityStore";
import { type CardResolution, CardStore } from "./storage/cardStore";
import { assertSavedDataCompatible, openDatabaseForStart } from "./storage/db";
import { DecisionStore } from "./storage/decisionStore";
import { usageReads } from "./storage/homeUsage";
import { readLiveTasksAhead } from "./storage/liveTasksAhead";
import { OnDisk } from "./storage/onDisk";
import { startReadsAhead } from "./storage/startReads";
import { startHomeTailscale } from "./tailscale/homeTailscale";
import { CrewLiveText } from "./tasks/crewTranscript";
import { startHomeCrewRecords } from "./tasks/homeCrewRecords";
import { startHomeLeftovers } from "./tasks/homeLeftovers";
import { startHomeTaskFiles } from "./tasks/homeTaskFiles";
import { attachCrewFacts, startHomeTaskProtocol } from "./tasks/homeTaskProtocol";
import { startHomeWorkPresentation } from "./tasks/homeWorkPresentation";
import { runsInOf } from "./tasks/taskRunsIn";
import { TaskService } from "./tasks/taskService";
import { HomeAdminSteps } from "./terminalStep/homeAdminSteps";
import { startTerminalSteps } from "./terminalStep/startTerminalSteps";
import { DEV_STARTER_SETTING, readStarterSession } from "./update/devStarter";
import { startHomeUpdateChecker } from "./update/homeUpdateChecker";
import { adoptBundledGit } from "./workspace/bundledGit";
import { sshHostName } from "./workspace/sshHostName";

/**
 * Boot order belongs here; only `host` and `emit` cross the boundary to the
 * desktop shell, keeping the core independent of Electron (docs/architecture.md §17).
 */
export async function createServices(
  host: HostCapabilities,
  emit: CoreEventSink,
  options: CoreServiceOptions = {},
): Promise<CoreServices> {
  const keysReady = keysReadyGate();
  // A start that fails answers the connection calls waiting on it, so none waits forever.
  return buildServices(host, emit, options, keysReady).catch((caught: unknown) => {
    keysReady.end();
    throw caught;
  });
}

async function buildServices(
  host: HostCapabilities,
  emit: CoreEventSink,
  options: CoreServiceOptions,
  keysReady: KeysReady,
): Promise<CoreServices> {
  const startTimings = new StartTimings(undefined, undefined, options.progress);
  const paths = appPathsFor(host.app.userDataDir);
  // Refuse before account warming, shell probes, counters or any service writes.
  assertSavedDataCompatible(paths.userData);
  startTimings.mark("saved-data-check");
  options.accepted?.();
  // A message-length cap that truncates spills its full text here (2026-09-04
  // captain decision) rather than just dropping it - wire the app-scoped dir
  // before anything can call capWithOverflow.
  initOverflowDir(paths.overflowDir);
  initAttachmentsDir(paths.attachmentsDir);
  // Every development and end-to-end stand-in this run names, read once; a
  // packaged app reads none of them (standIns.ts).
  const standIns = readStandIns(host.app.packaged, process.env);
  if (standIns.comingSoonRuns) runComingSoonProviders(true);
  if (standIns.antigravityMultiAccount) runAntigravityMultiAccount(true);
  // The administrator's policy, read whole before any browser or listener
  // below starts, and followed from here on (docs/managed-policy.md).
  const { policy, stopPolicyPush, saidPolicies, devicePolicy } = await startHomePolicy({
    host,
    paths,
    emit,
    standIns,
    given: options.policy,
  });
  // A journey's Claude Code policy, read where the organization's
  // server-managed settings would be (docs/harness-policies.md, "In a journey").
  const claudeWorkSettings = standIns.claudePolicy
    ? resolvePlacedClaudePolicyFixture(standIns.claudePolicy)
    : undefined;
  // Before the first Pi runtime below, so none of them asks the real pi.dev
  // or, on a made-up sign-in, the provider's real address.
  if (standIns.piCatalogUrl) standInCatalog(standIns.piCatalogUrl);
  // The person's shell's search path, asked once (a run asked as its code
  // loaded, main/runCommand.ts): every child the core starts runs on it
  // (hostEnv.ts). Awaited below, before anything that can dispatch work.
  const loginPath = captureLoginPath();
  // The app's own git (git integration phase 2): every host git runs it and
  // a crewmate's shell finds it first, before anything below runs git.
  adoptBundledGit(host.app);
  const auth = await PiAuthService.create(paths);
  // Settled reads move the lists and the news; wired once the feed exists.
  let onCatalogSettled: () => void = () => {};
  // Late-bound like the settled reads: the news is wired once the feed exists.
  let modelNews: () => Promise<void> = async () => {};
  // A sign-in or sign-out first holds the Firstmate's seat off the account
  // it rewrites (W1 S9); late-bound because the agent is built below.
  let holdSeat: ((accountId: string) => Promise<() => void>) | undefined;
  let atHome = () => false;
  // A check answers only once the news has taken its read in, so it names
  // the models the board marks new by then: this computer's own accounts'
  // and, from their rows, a computer that runs work's.
  const boardNewModels = async (providerId: string) => {
    await modelNews();
    return slots.newModels(providerId);
  };
  const { own, claudeBackend } = startHomeAccounts({
    atHome: () => atHome(),
    host,
    paths,
    standIns,
    loginPath,
    settings: () => settings,
    protectedIds: (providerId) => slots.protectedIds(providerId),
    holdSeat: (accountId) => holdSeat?.(accountId),
    onCatalogSettled: () => onCatalogSettled(),
    newModels: boardNewModels,
  });
  const { vault, served, checkAccount, readStale, antigravity } = own;
  startTimings.mark("pi-accounts");
  await vault.warm();
  startTimings.mark("account-warm");
  await loginPath;
  startTimings.mark("shell-path");
  const claudeLoginFolders = () => claudeLoginFoldersOf(vault);
  // Checked at the top of this start, before anything could write to it.
  // Optional query index builds run after startCore returns (INF-9443, INF-9464).
  const db = await openDatabaseForStart(paths.userData);
  startTimings.mark("database-open");
  // The one decision ledger (P6): routing, account and whose-turn sort rows,
  // one writer.
  const ledger = new DecisionStore(db);
  const recordReader = new RecordReader(host.recordProcess, join(paths.userData, "firstmate.db"));
  // The person's own-server hosts the app knows (GitHub Enterprise), read from the sign-ins below.
  let knownForgeHosts: () => KnownForgeHost[] = () => [];
  const knownHosts = () => knownForgeHosts();
  // Before any project's address is read: an ssh address through a host alias
  // of this computer's SSH config lives on the forge the alias names, a known
  // host included (docs/forge.md, "An SSH host alias").
  installSshHostName(sshHostName, knownHosts);
  const runbookSource = resolveSelfSourceDir({
    isPackaged: host.app.packaged,
    resourcesPath: host.app.resourcesDir,
    appPath: host.app.appDir,
  });
  const workspace = homeProjectWorkspace(
    paths,
    knownHosts,
    () => tasks,
    () => repos,
  );
  const {
    settingsAndRunbooks,
    pluginRecords,
    projectRunbooks,
    projectPanels,
    repos,
    fseventsdWatched,
  } = await startHomeRunbooks({
    db,
    host,
    paths,
    runbookSource,
    policy,
    knownHosts,
    startTimings,
  });
  const { settings, runbooks } = settingsAndRunbooks;
  // The app's own sign-ins and forges where projects live (docs/forge.md).
  // The wait before an act that cannot be taken back, which the copies on
  // other computers follow while they run (docs/devices.md, "Before an act
  // that cannot be undone").
  const settledBeforeAct = new SettledBeforeAct();
  const beforeAct = () => settledBeforeAct.settled();
  const forges = startHomeForges({
    host,
    paths,
    repos,
    push: (view) => emit("inf:forges", view),
    beforeAct,
  });
  startTimings.mark("forges");
  const forgeSignIns = forges.signIns;
  // Before the project git endpoint opens: until TaskService is built and attached to it, it answers
  // as if no task had a branch, so nothing slow may wait between the two. A failed read costs only its
  // head start: the lists read the same rows themselves.
  await readLiveTasksAhead(db).catch((error: unknown) =>
    console.warn(`[start] could not read the open tasks ahead: ${String(error)}`),
  );
  // Read beside the rest of the start: boot recovery's idle sweep and the first board wait for theirs.
  const startReads = startReadsAhead(db, Date.now() - BOARD_RECENT_MS);
  const gitRoute = await openHomeProjectGit(host.app, paths, forgeSignIns);
  const forgeFor = forges.forgeFor;
  knownForgeHosts = () => forgeSignIns.knownHosts();
  let holdUpdates = (): (() => void) => () => {};
  const { ticker, passSteps, step } = openHomeTicker({
    packaged: host.app.packaged,
    holdUpdates: () => holdUpdates(),
  });
  // The one task writer (task-system P0): records, keys, timeline. The
  // dev boot assertion is strict off a packaged build.
  let readTaskFacts = <T>(read: () => T): T =>
    settings.readProjection(() => repos.readProjection(read));
  const tasks = new TaskService({
    db,
    repos,
    strict: !host.app.packaged,
    now: ticker.now,
    readFacts: (read) => readTaskFacts(read),
  });
  attachHomeProjectGit(gitRoute, tasks, repos);
  // Before the crew below can open any Antigravity program.
  await clearHomeSignIns(paths, tasks);
  const { sql, agentSql, agentSqlService } = startHomeSql({
    sqlProcess: host.sqlProcess,
    databasePath: join(paths.userData, "firstmate.db"),
    db,
    tasks,
  });
  const cardStore = new CardStore(db);
  const preferences = new ShellPreferencesService(settings, emit);
  // Boot recovery and the inbox below word their turns in the captain's choice.
  await speakChoice(settings.getAppearance().language, options.computerLanguage);
  if (!options.paused) closeInterruptedSetups(tasks);
  const sharing = startHomeSharing({ host, settings, emit, tasks, policy });
  const { launchWatch, enteredSafeMode, personalPanelsEnabled } = watchHomeLaunch({
    settings,
    standIns,
    preferences,
  });
  const activity = new ActivityStore(db);
  let closingResolutionOf: (taskId: string) => CardResolution | undefined = () => undefined;
  const knowledge = startHomeKnowledge({
    db,
    paths,
    repos,
    tasks,
    closingResolutionOf: (taskId) => closingResolutionOf(taskId),
    broadcastEvent: (event) => broadcastEvent(event),
    now: ticker.now,
  });
  const { saved: onDisk } = new OnDisk(() => [db, knowledge.openConnection()]);
  const inbox = openHomeInbox({ db, now: ticker.now, standIns });
  // This run's note, and what reads how the run before it ended.
  const { runNote, org, unaskedStop } = startHomeRunNote({
    paths,
    host,
    policy,
    tasks,
    standIns,
    vault,
    options,
    inbox,
    db,
  });
  recoverHomeInbox(inbox, tasks, runNote);
  // The Crewmate tab's transcripts: what each crewmate is writing now, fed from the seam below.
  const crewLive = new CrewLiveText();
  let scheduleWorkPresentation: (trigger?: string) => void = () => {};
  let crewCountsPass: () => void = () => {};
  let awakeBackgroundMoved: () => void = () => {};
  // Every event broadcast passes one seam (eventSeam.ts).
  const eventSeam = createEventSeam({ tasks, activity, sharing, crewLive, emit });
  const broadcastEvent = eventSeam.broadcastEvent;
  const modelLabel = (model: string) => slots.nameOf(parseOfferingKey(model));
  // The record's Activity, timeline and transcripts read what each crewmate did from its kept sessions.
  const crewRecords = startHomeCrewRecords({ paths, vault, tasks, cards: cardStore, modelLabel });
  const { crewmateTranscript, timeline } = crewRecords;
  const {
    taskProtocol,
    late: taskFacts,
    taskReads,
  } = startHomeTaskProtocol({
    tasks,
    paths,
    repos,
    cardStore,
    crewRecords,
    ledger,
    settings,
    recordReader: host.recordProcess ? recordReader : undefined,
    modelLabel,
    step,
    currentStep: () => passSteps.current(),
    readAhead: startReads.board,
    broadcastEvent,
    emit,
  });
  // Background jobs (R2), whose ends reach their owners once those are built below.
  const homeJobs = startHomeJobs({
    db,
    tasks,
    now: ticker.now,
    onChange: () => {
      scheduleWorkPresentation("jobs");
      awakeBackgroundMoved();
    },
  });
  const { jobs, jobEnds, shellGroups } = homeJobs;
  const yesAtHome = startLocalYes({
    paths,
    host,
    policy,
    emit,
    shellGroups,
    devices: () => devices,
  });
  // A refresh can un-bench a quota-benched Firstmate; wired after creation.
  let onQuotaRefreshed: () => void = () => {};
  let reconcileFirstRun: () => void = () => {};
  let onCardsChanged: () => void = () => {};
  let onCardPlaced: (card: import("@shared/cards").Card) => void = () => {};
  let onCaptainTurnAccepted: () => void = () => {};
  let sayOnCall: (askId: string, words: string) => boolean = () => false;
  const placedWork = new PlacedWorkScores(
    db,
    settings,
    host.recordProcess ? (input) => recordReader.placed(input) : undefined,
  );
  // A home connection's copies on computers that run work count against its
  // one budget and are routed there by it (docs/quota.md, "A spending budget").
  let budgetCopies: () => BudgetCopy[] = () => [];
  // Each computer that runs work, whose accounts follow the home's on the
  // first mate's allowance line (docs/quota.md, "Offering a reader").
  let workComputers: () => Computer[] = () => [];
  // The quota sensor, its catalog and the readings sessions push (docs/quota.md).
  const { homeQuota, laidBudgets } = startHomeQuotaReadings({
    paths,
    standIns,
    db,
    placedWork,
    settings,
    own,
    auth,
    ticker,
    step,
    emit,
    onRefreshed: () => {
      onQuotaRefreshed();
      reconcileFirstRun();
    },
    copies: () => budgetCopies(),
    computers: () => workComputers(),
  });
  const quota = homeQuota.quota;
  const quotaCatalogModels = homeQuota.catalogModels;
  const { recordClaudeRateLimit, noteCutOff } = homeQuota;
  // The run-out cards and saved-reset use (docs/quota.md); attached once the
  // card stack and the computers' sign-ins exist.
  const credits = lateHomeCredits();
  // The crew's approval mode on each computer (docs/managed-policy.md, "Approval modes").
  const crewApproval = crewApprovals({
    homePolicy: () => policy.current(),
    saidPolicy: (deviceId) => saidPolicies.of(deviceId),
    pick: () => settings.getCrewApprovalMode(),
  });
  const homeRouting = startHomeRouting({
    onSpentAt: credits.onSpentAt,
    onCreditsAt: credits.onCreditsAt,
    servedStarters: own.servedStarters,
    settings,
    vault,
    served,
    auth,
    quota,
    placedWork,
    ledger,
    tasks,
    contained: (taskId) => {
      const task = tasks.get(taskId);
      return Boolean(task && runsInOf(task, task.repoId ? repos.get(task.repoId) : undefined));
    },
    // A resume or pick on a computer that runs work narrows its last report once per run of reads.
    readFacts: (read) => tasks.readProjection(read),
    ticker,
    say: (line) => broadcastEvent({ type: "firstmate_note", ...saidLine(line) }),
    computerName: (deviceId) => devices.list().find((each) => each.id === deviceId)?.name,
  });
  const { availableModels, slots, router } = homeRouting;
  const homeFactories = startHomeSessionFactories({
    paths,
    version: host.app.version,
    clock: ticker,
    jobs,
    vault,
    served,
    antigravity,
    loginFolders: claudeLoginFolders,
    recordClaudeRateLimit: (accountId, reading) => recordClaudeRateLimit(accountId, reading),
    homeQuota,
    addBypassCard: () => supervisor.cards.hostCards.addClaudeBypassCard(),
    ...(claudeWorkSettings ? { resolveWorkSettings: claudeWorkSettings } : {}),
  });
  const sessionFactories: SessionFactories = org.telemetry.factories(homeFactories);
  // A clean copy `pnpm dev`'s starter started names its commit (docs/alpha.md, "Updates from source").
  const starterDir = host.app.packaged ? undefined : settingFrom(process.env, DEV_STARTER_SETTING);
  const starter = starterDir ? readStarterSession(starterDir.trim()) : null;
  startTimings.mark("stores-quota");
  const sourceComputer = await ownComputerName({ packaged: host.app.packaged, env: process.env });
  // The home's devices, each named where they are taken apart below (docs/devices.md).
  const homeDevices = await startHomeDevices({
    ownName: sourceComputer,
    host,
    paths,
    standIns,
    policy,
    repos,
    fseventsdWatched,
    keepsStable: (deviceId) => saidPolicies.of(deviceId)?.effective.updateChannel === "stable",
    tasks,
    shellGroups,
    emit,
    broadcastEvent,
    // A computer's Codex and Grok lists are judged by this Mac's rail.
    protectedIds: (providerId) => slots.protectedIds(providerId),
    laid: laidBudgets,
    // Late-bound: the board's presentation refresh is set up with the crew below.
    scheduleWorkPresentation: () => scheduleWorkPresentation("devices"),
    step,
    // The build this Mac runs, which each computer is matched to (docs/devices.md, "Matching the home's build").
    ...(starter ? { homeBuild: starterBuild(starter) } : {}),
  });
  startTimings.mark("devices");
  const paired = startPairedBrowsers(
    { paths, app: host.app, standIns, policy, emit, pairing: homeDevices.pairing },
    { localYes: yesAtHome.localYes, computer: homeDevices.computer },
  );
  const {
    work: workDevices,
    loadLine,
    sampleHere,
    scheduler: loadScheduler,
    computerLoads,
    pairing: devices,
    reachOf,
    signIns: deviceSignIns,
  } = homeDevices;
  budgetCopies = () => deviceSignIns.view().flatMap((computer) => budgetCopiesOf(computer.signIns));
  const deviceById = (id: string) => devices.list().find((device) => device.id === id);
  // A phone that left the list drops its Diagnostics install ID
  // (docs/sharing.md, "A phone's events"); an unreadable list drops none.
  const keepPhones = () => {
    if (devices.readable()) sharing.keepPhones((deviceId) => devices.holds(deviceId));
  };
  keepPhones();
  devices.subscribe(keepPhones);
  const { tailscale, stopTailscalePolicy } = startHomeTailscale({
    policy,
    paths,
    host,
    devices,
    computerName: () => devices.names.own() ?? sourceComputer,
    emit,
  });
  paired.pairedBrowsers.attachBuiltIn(tailscale);
  readTaskFacts = (read) =>
    settings.readProjection(() =>
      repos.readProjection(() =>
        devices.readProjection(() =>
          deviceSignIns.readProjection(() =>
            computerLoads.readProjection(() => knowledge.directions.readProjection(read)),
          ),
        ),
      ),
    );
  // The browsers of tasks there, composed below with this Mac's own.
  let browsersThere: PlacedBrowsers | undefined;
  const homeOwn = openHomeHooks(settings, paths.userData, repos, ticker.now, policy);
  const placed = startHomePlacedSessions({
    tasks,
    paths,
    beforeAct,
    onDisk,
    homeDevices,
    browsers: () => browsersThere,
    leftRecordHome: (...left) => savedOutsideData.leftRecordHome(...left),
    sessionFactories,
    repos,
    workspace,
    // The crew is not built yet; its repair path is needed only when a branch is refused.
    folderMissing: (repoId, taskId): string =>
      supervisor.inPlaceWork.folderMissing(repoId, "branch-home", tasks.get(taskId)),
    quotaCatalogModels,
    scheduleWorkPresentation: () => scheduleWorkPresentation("device-reach"),
    broadcastEvent,
    now: ticker.now,
    homePersonalSet: homeOwn.homePersonalSet,
    // A task there binds the account the one account rule picks there.
    selectors: () => homeRouting.selectors,
    policyOf: devicePolicy,
    saidPolicies,
  });
  homeRouting.attachComputerSignIns(deviceSignIns);
  /**
   * A crewmate's account to its binding: the account's own Pi runtime, or
   * the machine's Claude login, by the account's provider. Direct injection
   * (broker phase 4): exactly one store in reach.
   */
  const crewBinder = new SessionBinder({
    runtimeFor: (accountId) => vault.runtimeFor(accountId),
    baseRuntime: auth.modelRuntime,
  });
  const { usageRoutes, usageStore, costLimitStore, appCostLimitView, recordUsage, ...usage } =
    org.usage(db, crewmateTranscript, eventSeam, {
      appLimit: () => settings.getTaskCostLimit(),
      projectLimit: (repoId) => repos.get(repoId)?.costLimit,
      records: recordReader,
    });
  taskFacts.cost = usage.taskCostOf;
  const homeName = (): string => devices.names.own() ?? sourceComputer;
  const { notifier, someoneHere } = startHomeNotifier({
    host,
    settings,
    devices,
    relayUrl: standIns.pushRelayUrl,
    remoteAccessSignal: () => policy.remoteAccessSignal(["phones"]),
    browsers: paired.browserPushes,
    tasks,
    repos,
    cardStore,
    board: () => taskProtocol.builtBoard(),
    homeName,
  });
  atHome = () => someoneHere.atHome();
  const sourceLocation = ownSourceLocation(host.app, sourceComputer, starter);
  const source = () => readSelfSource(sourceLocation);
  const selfSourceDir = runbookSource;
  // What someone else's Infinitary wrote about their pull request (docs/forge.md, "Someone else's own story").
  const theirStories = new TheirStories({
    dir: (taskId) => crewmateCardPicturesDir(paths, taskId),
    ...(host.mediaProbe ? { probe: host.mediaProbe } : {}),
  });
  const { workflowEvidence, batches, changeDelivery, githubGateway } = startHomeChangeDelivery({
    step,
    holdUpdates: () => holdUpdates(),
    tasks,
    repos,
    forgeFor,
    accountForge: forges.accountForge,
    accountOfSignIn: (key) => forges.signIns.userOf(key),
    directions: knowledge.directions,
    placed,
    paths,
    workspace,
    runbooks,
    ticker,
    inbox,
    broadcastEvent,
    beforeAct,
    boardRows: () => taskProtocol.builtBoard()?.tasks ?? null,
    forgeAccounts: (at) => forges.signIns.accounts(at),
    theirStories,
    later: {
      supervisor: () => supervisor,
      firstmate: () => firstmateForSeat,
      projectContributions: () => projectContributions,
    },
  });
  // The panels' own saved data (one plugin vehicle, Phase A) and how long each holds outside words.
  const personalStore = new PersonalStore(db);
  const panelFiles = homePanelFiles(host, paths);
  const panelOutside = new PanelOutsideData(paths.integrationsDir, personalStore, panelFiles);
  // The app's own task commands, the inbox's among them (docs/axi-commands.md).
  const axiBinDir = host.app.packaged
    ? join(host.app.resourcesDir, "axi-bin")
    : join(host.app.appDir, "resources", "axi-bin");
  // Secrets is built after the crew it raises cards through, so these keys reach it late.
  const secretKeys = lateSecretKeys(() => host.secrets !== undefined);
  const integrationKeys = usageRoutes.keys(secretKeys.keys);
  vault.keepCustomKeysIn(integrationKeys, (draftId) =>
    computerPort.at(null).signIns.custom.save(draftId, false),
  );
  // The home's action gate, built once the decision models exist below.
  let actionGate: ActionGate;
  // Integrations (docs/integrations.md): every binding, the inbox and the asks.
  const {
    integrations,
    inbox: integrationInbox,
    discord: integrationDiscord,
    panelAsks,
    outsideReads,
    moveKeys: moveIntegrationKeys,
    offerPanels,
  } = startHomeIntegrations({
    host,
    paths,
    standIns,
    axiBinDir,
    forgeSignIns,
    keys: integrationKeys,
    keysReady,
    gateway: githubGateway,
    tasks,
    panelOutside,
    crew: () => supervisor,
    decisions: () => decisions,
    deleteOutside: (label) => savedOutsideData.deleteNow(label),
    policy: { home: policy, on: devicePolicy },
    now: ticker.now,
    emit,
    port: () => computerPort,
    directionYeses: () => directionYeses(knowledge.directions, (repoId) => repos.get(repoId)?.name),
    audit: (owner, call) => org.telemetry.audit(owner, call),
    // The one consent check reads the crew's mode where the task runs, and
    // under Automatic review the action gate's reviewer, built below.
    crewMode: {
      mode: (taskId) => crewApproval(tasks.get(taskId)?.deviceId ?? LOCAL_MACHINE_ID).mode,
      review: (taskId, call) =>
        actionGate.reviewWrite(taskId, tasks.get(taskId)?.deviceId ?? LOCAL_MACHINE_ID, call),
    },
  });
  forges.attachIntegrations(() => integrations.changed());
  // Personal extensions: seed the workspace, compile what is there, watch it
  // (personal/homePersonal.ts); started before the supervisor because the
  // live build loop (Step 4) is the supervisor's delegate.
  const homePersonal = await startHomePersonal({
    host,
    paths,
    db,
    settings,
    store: personalStore,
    keptFiles: panelFiles,
    repos,
    knowledge,
    skillsSourceDir: selfSourceDir,
    enabled: personalPanelsEnabled,
    tasks,
    preferences,
    sql,
    integrations,
    offerPanels,
    panelAsks,
    crew: () => supervisor,
    pluginRecords,
    runbooks,
    projectPanels,
    projectRunbooks,
    clock: ticker,
    emit,
  });
  const { personal, panelMounts } = homePersonal;
  startTimings.mark("personal-workspace");
  const { decisions, moveDecisionKeys, programQuestions, classifier } = startHomeQuestions({
    mergeUseOff: () => ledger.endMergeDecisions(ticker.now()),
    paths,
    standIns,
    settings,
    secrets: integrationKeys,
    vault,
    auth,
    routing: homeRouting,
    quota,
    sessionFactories,
    noteCutOff,
    recordUsage,
    broadcastEvent,
  });
  // The containers of the tasks here whose project runs in one (docs/worker-environments.md).
  const environments = computerEnvironments({
    dataDir: paths.userData,
    resourcesDir: host.app.packaged ? host.app.resourcesDir : host.app.appDir,
    folderOf: (taskId) => join(paths.crewmatesDir, taskId),
    runsInside: (taskId) => Boolean(tasks.get(taskId)?.runsIn),
    load: loadLine,
    sample: sampleHere,
    copyInside: standIns.copyInside,
    log: (line) => console.warn(`[environments] ${line}`),
  });
  const { browserData, readBrowsers, browserDisabled } = startHomeBrowsers({
    host,
    paths,
    tasks,
    workDevices,
    devices,
    taskFacts,
    broadcastEvent,
    policy,
    saidPolicies,
    placed,
    emit,
    audit: org.telemetry,
    environments,
  });
  browsersThere = browserData?.there;
  const taskCommands = await openTaskChannel({
    // A journey's channel that does not open is one with no command process to open it with.
    host: standIns.taskChannelRefused ? { app: host.app } : host,
    paths,
    axiBinDir,
    tasks,
    jobs,
    shellGroups,
    browsers: browserData,
    browserDisabled,
    onDisk,
  });
  taskFacts.browserDisabled = browserDisabled;
  taskFacts.browser = (taskId) => readBrowsers()?.fact(taskId);
  startTimings.mark("task-channel");
  // Files on the captain's other computers, for every crewmate (docs/files.md).
  const files = startHomeFiles({
    paths,
    homeName,
    homeOwnName: sourceComputer,
    machines: placed,
    onThisMac: (deviceId) => devices.onThisMac(deviceId),
    work: workDevices,
    tasks,
    crew: () => supervisor,
    ...(host.setAsideProcess ? { setAsideProcess: host.setAsideProcess } : {}),
  });
  // A computer connected on an older Firstmate takes no new work: answered
  // by the devices list, which is made after the supervisor.
  const { takesNoWorkUntilUpdated } = homeDevices;
  const { placement: automaticPlacement, directed: computerDirections } =
    startHomeAutomaticPlacement({
      homeDevices,
      tasks,
      router,
      repos,
      quotaCatalogModels,
      slots,
      laid: laidBudgets,
      homeRouting,
      supervisor: () => supervisor,
      forgeSignIns,
      projectReading: forges.projectReading,
      homeName,
      decisions,
      knowledge,
    });
  const { keptRunning, leftoverPrograms, leftBehind } = startHomeLeftovers({
    paths,
    keptJobs: placed.keptJobs,
    tasks,
    workDevices,
    devices,
    homeName,
    runs: () => loadLine.snapshot().runs,
    environments,
  });
  // Where the captain's input comes from, for a crewmate's card that needs
  // them at a named computer (docs/devices.md, "Where the captain is").
  const captainPlaces = new CaptainPlaces({
    devices: () => devices.list(),
    homeName,
    now: ticker.now,
    onPhone: () => emit("inf:window:captain-on-phone", {}),
  });
  // What a /feedback report's command reads and keeps (docs/feedback.md).
  const feedbackHost = startHomeFeedback({
    host,
    computerName: sourceComputer,
    chosenName: () => devices.names.own(),
    computers: () => computers,
    vault,
    repos,
    forgeSignIns,
    accountForge: forges.accountForge,
    secrets: () => secrets,
    integrations,
    tasks,
    timeline,
    githubGateway,
  });
  // What the share command and Settings' Share reach (docs/listing-share.md).
  const shareHost = homeShareHost({
    paths,
    workspaceDir: paths.personalWorkspaceDir,
    builtinRunbooksDir: join(runbookSource, "resources/runbooks"),
    runbooks,
    forgeSignIns,
    accountForge: forges.accountForge,
    githubGateway,
    held: feedbackHost.held,
    now: ticker.now,
  });
  // A call's voice reads the card in front with its picks, so a change to its draft reaches the call too.
  let draftChanged = () => {};
  const cardDrafts = new CardDrafts(db, (draft) => {
    emit("inf:cards:draft", draft);
    draftChanged();
  });
  // The crew's web search, pictures and videos, on the person's own accounts and keys.
  const crewTools = openHomeCrewTools({
    host,
    paths,
    standIns,
    integrationKeys,
    settings,
    vault,
    sessionFactories,
    crewBinder,
    homeRouting,
    quota,
    placed,
    deviceSignIns,
    recordUsage,
  });
  const { webSearchKeys, webSearch, images, videos } = crewTools;
  // The crew's restore draws each open merge card's project-files line, which
  // names rules the scheduler keeps, but startHomeAutomation makes the
  // scheduler only once the supervisor exists: until then the line names each
  // rule by its file, and reading the scheduler itself would fail the start.
  let automationScheduler: ReturnType<typeof startHomeAutomation>["scheduler"] | undefined;
  actionGate = actionGateAtHome(tasks, crewApproval, crewRecords, decisions);
  const watchGate = new WatchGate(forges.calls);
  const supervisor: CrewSupervisor = startHomeCrew({
    theirStories,
    watchGate,
    actionGate,
    webSearch,
    images,
    videos,
    captainPlaces,
    decisions,
    tasks,
    automaticPlacement,
    host,
    programQuestions,
    slots,
    settings,
    ...homeOwn,
    runbooks,
    sourceLocation,
    sessionFactories,
    placed,
    takesNoWorkUntilUpdated,
    reachOf,
    homeDevices,
    crewBinder,
    vault,
    classifier,
    workspace,
    gitCreated: gitRoute.endpoint,
    repos,
    crewRecords,
    ...taskReads,
    cardStore,
    knowledge,
    inbox,
    router,
    auth,
    selectors: homeRouting.selectors,
    recordReader,
    noteCutOff,
    agentSql,
    costLimitStore,
    recordUsage,
    usageStore,
    paths,
    ticker,
    credentialHealth: own.health,
    forgeSignIns,
    jobs,
    jobEnds,
    computerLoads,
    ledger,
    changeDelivery,
    integrations,
    githubGateway,
    panelAsks,
    workflowEvidence,
    batches,
    forgeFor,
    leftoverPrograms,
    step,
    homePersonal,
    readBrowsers: () => browserData,
    browserDisabled,
    onDisk,
    crewApproval,
    taskCommands,
    feedback: feedbackHost,
    share: shareHost,
    leftBehind,
    loadLine,
    loadScheduler,
    environments,
    files,
    availableModels,
    quota,
    broadcastEvent,
    scheduleWorkPresentation: () => scheduleWorkPresentation("crew"),
    // A crewmate's client, or the computer running it, counts its background work through this.
    crewCountsPass: () => {
      crewCountsPass();
      awakeBackgroundMoved();
    },
    notifier,
    cardDrafts,
    emit,
    onCardsChanged: () => onCardsChanged(),
    onCardPlaced: (card) => onCardPlaced(card),
    later: {
      projectContributions: () => projectContributions,
      secrets: () => secrets,
      secretBrings: () => secretBrings,
      fileRules: (repoId) => automationScheduler?.fileRules(repoId) ?? [],
      projectRunbooks,
      projectPanels,
      port: () => computerPort,
      firstmate: () => firstmate,
    },
  });
  attachCrewFacts(taskFacts, supervisor, computerLoads);
  closingResolutionOf = (taskId) => supervisor.cards.newestResolutionForTask(taskId);
  const { secrets, secretBrings } = startHomeSecrets({
    host,
    paths,
    placed,
    beforeAct,
    supervisor,
    tasks,
    environments,
    emit,
    homeName,
    deviceById,
    workDevices,
    devices,
    broadcastEvent,
    alwaysOff: () => policy.current().effective.disableSecretsWithoutAsking === true,
    pageKeys: () => readBrowsers()?.pageKeys,
    integrations,
    rules: () => automationScheduler?.rules(),
  });
  secretKeys.attach(secrets);
  // A Google sign-in an earlier version kept in its own file, the keys an
  // earlier version kept on an MCP server's line, and a decision model's key
  // an earlier version kept in its own file move into Secrets now.
  void moveIntegrationKeys();
  void moveDecisionKeys();
  // Each sign-in where projects live keeps its token in Secrets from now on,
  // and one an earlier version kept in its own file moves in at an unpaused
  // start (`startHomeSignIns` says why a paused one waits). With no native
  // store each file keeps its own token (docs/forge.md, "Where a sign-in is kept").
  if (host.secrets)
    startHomeSignIns(forgeSignIns, integrationKeys, host.secrets.standbyLock, !!options.paused);
  // Connection calls and looks made since the panels started waited for this.
  keysReady.open();
  taskFacts.workPosture = (record) => supervisor.postures.workPosture(record);
  taskFacts.waitFacts = (record) => supervisor.postures.workWaitFacts(record);
  const presentation = startHomeWorkPresentation({
    tasks,
    taskProtocol,
    broadcastEvent,
    measurePass: printSlowPass,
    step,
    passSteps,
    eventSeam,
    inbox,
    ticker,
  });
  const { workPresentation } = presentation;
  holdUpdates = presentation.holdUpdates;
  scheduleWorkPresentation = presentation.scheduleWorkPresentation;
  crewCountsPass = presentation.crewCountsPass;

  settleRestoredCards({ supervisor, notifier, runNote, homeName, integrationInbox });
  const { pluginInstaller, listings, removePanel, removeRunbook, added } = await startHomePlugins({
    pluginRecords,
    runbooks,
    projectRunbooks,
    projectPanels,
    paths,
    personalStore,
    supervisor,
    broadcastEvent,
    personal,
    preferences,
    tasks,
    ticker,
    sharing: { listUrl: standIns.listingsUrl, made: shareHost },
    addedChanged: () => emit("inf:settings:added:changed", {}),
  });
  startTimings.mark("crew-plugins");
  const { projectContributions, projectSetups, projectChanges, teamQueueLeft } = startHomeProjects({
    repos,
    tasks,
    devices: () => devices.list(),
    forgeFor,
    supervisor,
    broadcastEvent,
    emit,
    onDisk,
    notify: (notice) => firstmateForSeat?.notifyOp(notice, "agent"),
    // The scheduler starts below; a move card is only asked for later.
    scheduler: () => scheduler,
    projectRunbooks,
    projectPanels,
    workspace,
  });
  // A sign-in where projects live, as the captain meets it (PR 1.2), and
  // the first read of every sign-in, below the UI.
  forges.attachCrew({
    supervisor,
    tasks,
    broadcastEvent,
    settings,
    resumeProjectSetups: (host) => projectSetups.resumeAfterSignIn(host),
  });
  // The quiet-crewmate watchdog (P4): a stalled turn surfaces instead of
  // spinning forever; escalation only, never an automatic interrupt.
  supervisor.watch.startWatchdog(ticker, restClock.every);
  servePlacedToCrew({ placed, supervisor, workDevices, ticker, leftovers: leftoverPrograms });
  // Your devices and staying awake while the crew works, now that the supervisor holds the stack.
  const { awake, computers, deviceSetup, settingPress } = attachHomeCrewDevices({
    host,
    tasks,
    jobs,
    supervisor,
    decisions,
    knowledge,
    workDevices,
    homeName,
    deviceById,
    homeDevices,
    placed,
    keptRunning,
    repos,
    ticker,
    awakeStarted: (started) => {
      awakeBackgroundMoved = started.backgroundMoved;
    },
  });
  sweepAtBoot({ supervisor, workspace, now: ticker.now, version: host.app.version });
  sweepHomeContainers({ environments, tasks, homeData: paths.userData });
  // What a closed task left on disk goes on its owners' clocks (docs/task-retention.md).
  const keptFiles = startHomeTaskFiles(homeDevices, homeName, supervisor, jobs, {
    paths,
    tasks,
    placed,
    workspace,
    leftoverPrograms,
    ticker,
    settings,
    outsideReads,
    holds: recordReader.available
      ? (candidates) => recordReader.retentionHolds(candidates)
      : undefined,
  });
  let firstmateForSeat: FirstmateAgent | undefined;
  const { flagship, localOrchestrator, localSeat } = await startHomeSeat({
    host,
    paths,
    settings,
    vault,
    quota,
    baseRuntime: auth.modelRuntime,
    ledger,
    broadcastEvent,
    firstmate: () => firstmateForSeat,
  });
  startTimings.mark("local-orchestrator");
  // Persistent cron prompts (R3) wake the first mate through the inbox, late-bound as it is built
  // below; the scheduler follows each delivery's row, and runbooks bring the heartbeat's rule.
  let notifyFirstmate: (wake: TypedWake, origin: "scheduled") => number | null = () => null;
  // One home record of declined app-raised offers, written only by SettingsStore (INF-9313 part 2).
  const offerAnswers = new OfferAnswers(settings, ticker.now);
  supervisor.hostOps.setDeclineOffer((arg) => {
    offerAnswers.recordFromArg(arg);
  });
  const { scheduleStore, eventScreenOffer, scheduler, letRowsWait, projectFiles } =
    startHomeAutomation({
      db,
      decisions,
      supervisor,
      broadcastEvent,
      notifyFirstmate: (wake, origin) => notifyFirstmate(wake, origin),
      inbox,
      now: ticker.now,
      tasks,
      integrations,
      integrationInbox,
      runbooks,
      projectRunbooks,
      projectPanels,
      repos,
      defaultBranchHead: (repoDir, fetch) => workspace.projectFilesHead(repoDir, fetch),
      offerAnswers,
      capacity: homeWorkCapacity({ homeQuota, placed, computerLoads, homeName, workDevices }),
      watchGate,
    });
  automationScheduler = scheduler;
  // Restored cards drew their project-files lines before the rules had names.
  supervisor.cards.refreshSettleFacts();
  const decisionUses = { db, tasks, models: decisions, settings, ticker };
  const corrections = startCorrections({
    ...decisionUses,
    inbox,
    cards: cardStore,
    supervisor,
    knowledge,
    repos,
  });
  const tagging = startTaskTagger({ ...decisionUses, broadcastEvent });
  const updateChecker = startHomeUpdateChecker({ host, supervisor, policy });
  // The first mate's allowance line names every computer's accounts; the port is built after it.
  const firstmate = startHomeFirstmate({
    step,
    onDisk,
    corrections,
    decisions,
    workDevices,
    updates: updateChecker,
    computers,
    ownKeyAt: (address) => devices.ownKeyPlacedIn(address),
    homeComputerName: homeName,
    host,
    standIns,
    runbooks,
    paths,
    inbox,
    ticker,
    settings,
    onCaptainTurnAccepted: () => onCaptainTurnAccepted(),
    sayOnCall: (askId, words) => sayOnCall(askId, words),
    forges,
    integrations,
    secrets,
    sharing,
    auth,
    flagship,
    quota,
    antigravity,
    vault,
    setKeepGoingOnCredits: credits.setKeepGoingOnCredits,
    redeemSavedReset: credits.redeemSavedReset,
    setUseSavedResets: credits.setUseSavedResets,
    savedResetsSpent: credits.savedResetsSpent,
    broadcastEvent,
    sessionFactories,
    localSeat,
    routing: homeRouting,
    slots,
    homeQuota,
    repos,
    supervisor,
    tasks,
    batches,
    knowledge,
    scheduler,
    letRowsWait,
    keptJobs: placed.keptJobs,
    selfSourceDir,
    source,
    sourceLocation,
    noteCutOff,
    agentSql,
    recordUsage,
    usageStore,
    ledger,
    preferences,
    personal,
    pluginInstaller,
    panelMounts,
    projectSetups,
    projectChanges,
    settingPress,
  });
  firstmateForSeat = firstmate;
  notifyFirstmate = (wake, origin) => firstmate.notifyOp(wake, origin);
  homePersonal.attachFirstmate((wake) => firstmate.notifyOp(wake, "agent"));
  // A call with the first mate (docs/live-voice.md): its voice, its key and its bridge to the turn.
  const { liveVoice, voiceSamples, calls } = openHomeCalls({
    build: host.app,
    settings,
    keys: integrationKeys,
    vault,
    bindAccount: (accountId, providerId) => crewBinder.bindAccount(accountId, providerId),
    firstMate: () => firstmate,
    card: (cardId) => cardStore.get(cardId),
    ...homeCallCardDoors({ supervisor, drafts: cardDrafts, tasks }),
    onEvent: eventSeam.listen,
    recordUsage,
    standIns,
  });
  sayOnCall = (askId, words) => calls.say(askId, words);
  draftChanged = () => calls.cardsChanged();
  homeDevices.cardAdds.attach((wake) => firstmate.notifyOp(wake, "agent"));
  // Cards shared as links (docs/card-links.md): built, sealed and sent here, whichever window asked.
  const { cardLinks, cardLinkInput } = startHomeCardLinks({
    db,
    paths,
    emit,
    policy,
    tasks,
    card: (cardId) => cardStore.get(cardId),
    ending: (cardId) => cardStore.ending(cardId),
    homeKey: () => devices.identity().key,
    computerNames: () => [
      homeName(),
      sourceComputer,
      ...devices.list().map((device) => device.name),
    ],
    version: host.app.version,
    created: () => sharing.record({ name: "card_link_created", data: {} }),
    ...(host.linkPreview ? { drawer: host.linkPreview } : {}),
    ...(standIns.shareServiceUrl ? { serviceAddress: standIns.shareServiceUrl } : {}),
  });
  supervisor.cards.setAnsweredListener((card, said) => void cardLinks.answered(card.id, said));
  const terminalStepsUse = { homeName, tasks, supervisor, devices, workDevices, standIns };
  const terminalSteps = startTerminalSteps({
    ...terminalStepsUse,
    tell: (wake) => firstmate.notifyOp(wake, "agent"),
  });
  const { fileEvents, freezeRecorder } = startHomeComputerWatches({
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
    build: () => readSelfSourceIdentity(sourceLocation),
    passSteps,
    broadcastEvent,
    notifyFirstmate: (wake, origin) => notifyFirstmate(wake, origin),
  });
  holdSeat = (accountId) => firstmate.holdSeatFor(accountId);
  if (!options.paused) {
    scheduler.start(ticker);
    projectFiles.start(ticker);
  }
  // Your asks (docs/task-board.md, "Your asks"), with the tag waits' reader.
  const asks = startHomeAsks({
    tasks,
    taskProtocol,
    supervisor,
    repos,
    sourceLocation,
    starter,
    devices,
    work: workDevices,
    ticker,
    broadcast: broadcastEvent,
  });
  const savedOutsideData = startHomeSavedOutsideData({
    paths,
    outsideReads,
    panelOutside,
    tasks,
    integrations,
    claudeLoginFolders,
    settings,
    firstmate,
    supervisor,
    placed,
    setAside: homeDevices.setAsideWords(ticker.now, () => settings.getFirstmateClaudeSession()),
    scheduleStore,
    inbox,
    jobs,
    ticker,
  });
  // Before boot recovery: its cut-off sweep reads accounts through it.
  const { providerViews, computerPort } = startHomeComputerPort({
    own,
    auth,
    claudeBackend,
    forgeSignIns,
    homeQuota,
    settings,
    slots,
    firstmate,
    supervisor,
    emit,
    firstRun: () => firstLaunch.firstRun,
    now: ticker.now,
    tasks,
    workspace,
    policy,
    homeDevices,
    placedCopies: placed.copies,
    saidPolicies,
    newModels: boardNewModels,
    ownFiles: () => files.own,
  });
  bindHomeFolders({ computerPort, files, repos, projectSetups, homeName });
  if (!options.paused) ticker.start();
  homeJobs.attachOwners({ firstmate, supervisor, broadcastEvent, unaskedStop });
  // Boot recovery (bootRecovery.ts): safe mode, unfinished steer copies, each job end the last
  // run left, then the cut-off, inbox and idle sweeps; supervision-lane wakes go to the first mate.
  const recovered = options.paused
    ? undefined
    : recoverAtBoot({
        enteredSafeMode,
        jobs: jobEnds,
        supervisor,
        inbox,
        sweepRead: startReads.sweep,
        now: ticker.now,
        broadcastEvent,
        tellUnaskedStop: () =>
          unaskedStop?.tell({
            wake: (wake) => firstmate.notifyOp(wake, "agent"),
            broadcastEvent,
          }),
      });
  const { claudeCards, syncClaudeCards, syncSignInAgain } = startHomeAccountCards({
    deviceSignIns,
    computerPort,
    homeRouting,
    tasks,
    placed,
    supervisor,
    ticker,
    router,
    broadcastEvent,
    offerAnswers,
    vault,
    homeQuota,
    firstmate,
    scheduleWorkPresentation: (trigger) => scheduleWorkPresentation(trigger),
  });
  const accountUpkeep = startHomeAccountUpkeep({
    own,
    deviceSignIns,
    computerPort,
    slots,
    flagship,
    broadcastEvent,
    homeDevices,
    placedWork,
    onDeviceCredits: credits.onDeviceCredits,
    scheduleWorkPresentation: (trigger) => scheduleWorkPresentation(trigger),
    supervisor,
    deviceSetup,
    syncClaudeCards,
    syncSignInAgain,
    claudeCards,
    ticker,
    quota,
    firstmate,
    reconcileFirstRun: () => reconcileFirstRun(),
    step,
  });
  workComputers = () => deviceSignIns.deviceIds().map((deviceId) => computerPort.at(deviceId));
  crewTools.attachComputers((machineId) => computerPort.atMachine(machineId));
  firstmate.startDeliveryAtBoot();
  const homeCredits = startHomeCredits({
    homeQuota,
    vault,
    quota,
    deviceSignIns,
    computerPort,
    cards: supervisor.cards.hostCards,
    models: decisions,
    version: host.app.version,
    broadcastEvent,
    offerAnswers,
  });
  credits.attach(homeCredits);
  modelNews = accountUpkeep.modelNews;
  const sweeps = accountUpkeep.startSweeps(homeCredits);
  onQuotaRefreshed = sweeps.onQuotaRefreshed;
  onCatalogSettled = sweeps.onCatalogSettled;
  // The first launch and the startup note (firstLaunch.ts).
  const firstLaunch = startFirstLaunch({
    host,
    paths,
    standIns,
    settings,
    routing: { firstmateRoutableModels: homeRouting.firstmateRoutableModels, availableModels },
    flagship,
    localOrchestrator,
    vault,
    auth,
    firstmate,
    tasks,
    cards: cardStore,
    repos,
    hasConnections: () => integrations.hasConnections() || devices.mayHoldDevices(),
    supervisor,
    cardDrafts,
    sharing,
    deviceSetup,
    now: ticker.now,
    emit,
  });
  reconcileFirstRun = () => firstLaunch.reconcile();
  onCardsChanged = () => {
    firstLaunch.cardsChanged();
    // A revision of the card in front reaches a call's voice with its new version.
    calls.cardsChanged();
  };
  onCardPlaced = (card) => firstLaunch.cardPlaced(card);
  onCaptainTurnAccepted = () => firstLaunch.captainTurnAccepted();
  eventSeam.attachFirstLaunch((taskId) => firstLaunch.crewmateStarted(taskId));
  firstLaunch.begin();
  const stopAccountIntervals = sweeps.startIntervals();
  const observe = startHomeObserve({
    host,
    db,
    tasks,
    settings,
    repos,
    firstmate,
    crewmateTranscript,
    supervisor,
    eventSeam,
  });
  // The daily read of each phone's box of letters (docs/phone-push.md, "Letters").
  if (!options.paused) notifier.start();
  // Boot recovery's idle sweep runs on a turn of its own, after the rest of
  // the start above, and the quota's first reading on the turn after it: the
  // gate sweep and cards a reading moves made the first of those stretches
  // too long on a slow processor (INF-15995). The services return, and the
  // window opens, once both have run, and the start's held presentation pass
  // and board push wait from then.
  await recovered;
  if (!options.paused) {
    await afterDueTimers();
    quota.start();
  }
  presentation.startEnded();
  startTimings.mark("firstmate-wiring");
  startTimings.finish();
  return {
    paths,
    containerApps: (deviceId) =>
      containerAppsOf(deviceId, {
        fact: (runtime) => environments.fact(runtime),
        work: workDevices,
      }),
    someoneHere,
    recordDatabase: db,
    onDisk,
    cardFiles: homeCardFileReads((cardId) => cardStore.get(cardId), paths, files),
    cardDrafts,
    captainPlaces,
    timeline,
    auth,
    vault,
    setKeepGoingOnCredits: credits.setKeepGoingOnCredits,
    setBudget: (accountId, budget) => homeQuota.setBudget(accountId, budget),
    moveBeforeDisconnect: (key) =>
      claudeCards.disconnect(key, (id) => supervisor.moves.noteDisconnect(id)),
    claudeSignInEnded: claudeCards.signInEnded,
    redeemSavedReset: credits.redeemSavedReset,
    setUseSavedResets: credits.setUseSavedResets,
    codexSignedIn: (accountId) => vault.codexSignedIn(accountId),
    flagship,
    scheduler,
    projectFiles,
    projectRunbooks,
    projectPanels,
    ticker,
    step,
    jobs,
    shellGroups,
    providerViews,
    computerPort,
    policy,
    localYes: yesAtHome.localYes,
    hooks: homeOwn.homeHooks,
    saidPolicies,
    claudePolicy: async () => {
      const read = await readClaudeWorkSettings(claudeWorkSettings).catch(() => undefined);
      return read ? claudeCrewMode(read) : null;
    },
    availableModels,
    slots,
    servedModels: served,
    decisions,
    eventScreenOffer,
    corrections,
    tagging,
    stopLivenessSweep: () => {
      awake.stop();
      stopPolicyPush();
      const browsersSaved = paired.stopPairedBrowsers();
      yesAtHome.stop();
      stopTailscalePolicy();
      if (!options.policy) policy.stop();
      stopAccountIntervals();
      // The daily read of each phone's box of letters (docs/phone-push.md, "Letters").
      notifier.stop();
      // Each shared card's owner connection to the share service.
      cardLinkInput.stop();
      const usageStopped = usageRoutes.stop(() =>
        usage.usageReporter.stop().then(() => org.telemetry.stop()),
      );
      return Promise.all([usageStopped, browsersSaved]).then(() => {});
    },
    stopWorkPresentation: () => workPresentation.dispose(),
    stopStartReads: startReads.stop,
    stopGitRoute: () => {
      // Each container's relay carries to that endpoint, so it goes first.
      environments.dispose();
      return gitRoute.close();
    },
    supervisor,
    tasks,
    taskProtocol,
    askBoard: asks.board,
    stopAsks: asks.stop,
    firstmate,
    firstRun: firstLaunch.firstRun,
    localOrchestrator,
    observe,
    crewLive,
    usage: { ...usageReads(usageStore, slots, recordReader), ...usageRoutes.reads },
    costLimit: {
      view: () => appCostLimitView(),
      set: async (limit) => {
        settings.setTaskCostLimit(limit);
        return appCostLimitView();
      },
    },
    pluginFetch: createMediatedFetch(),
    sql,
    agentSqlService,
    recordReader,
    personal,
    removePanel,
    removeRunbook,
    added,
    listings,
    startShare: (item) =>
      startShare(item, { items: shareHost.items, runbooks, tasks, intake: supervisor.intake }),
    madeItems: () =>
      madeItems({ items: shareHost.items, login: shareHost.login, held: listings.held, tasks }),
    panelMounts,
    get browsers() {
      return readBrowsers();
    },
    ...(browserData ? { browserData } : {}),
    browserDisabled,
    ...(taskCommands ? { taskCommands } : {}),
    launchWatch,
    runNote,
    repos,
    projectSetups,
    projectContributions,
    projectChanges,
    settingPress,
    teamQueueLeft,
    batches,
    workspace,
    forges: forgeSignIns,
    integrations,
    integrationInbox,
    integrationDiscord,
    secrets,
    secretBrings,
    savedOutsideData,
    keptFiles,
    ...homeDeviceServices(homeDevices),
    ownComputerName: sourceComputer,
    ownAwakeLine: () => awake.line(null),
    settledBeforeAct,
    computers,
    pairedBrowsers: paired.pairedBrowsers,
    // The committed source a computer matched to this run from source builds.
    homeSource: () => (starter ? homeSourceOf(starter) : null),
    tailscale,
    freezeRecorder,
    automaticPlacement,
    computerDirections,
    placed,
    keptRunning,
    leftovers: leftoverPrograms,
    webSearchKeys,
    liveVoice,
    voiceSamples,
    calls,
    images,
    videos,
    forgeChanges: forges.changes,
    homeForges: forges,
    forgeAccountToAdd: forges.accountToAdd,
    broadcastEvent,
    activityRun: eventSeam.activityRun,
    quota,
    // Settings refreshes each list in the background at most every ten ticks (10 min packaged).
    allowanceOpened: () => {
      void readStale(SETTINGS_READ_GAP_TICKS * ticker.periodMs);
      return antigravity.opened();
    },
    checkModels: checkAccount,
    ...settingsAndRunbooks,
    preferences,
    sharing,
    reports: new OutputReports(sharing, {
      card: (cardId) => cardStore.get(cardId) ?? cardStore.past(cardId) ?? null,
      taskProvider: (taskId) => newestProvider(tasks.archive.recordedSessions(taskId)),
      firstmateProvider: () => firstmate.modelRef()?.provider ?? null,
    }),
    cardLinks,
    cardLinkInput,
    activity,
    knowledge,
    updateChecker,
    adminSteps: new HomeAdminSteps({
      host,
      secrets,
      standIns,
      terminalSteps,
      fileEvents,
      updateChecker,
      devices: () => devices.list(),
      showing: (id) => supervisor.cards.get(id)?.status === "ready",
    }),
  };
}
