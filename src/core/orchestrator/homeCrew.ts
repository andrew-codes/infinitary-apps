import { join } from "node:path";
import { isCustomApiProvider } from "@shared/customApi";
import type { FmEvent } from "@shared/events";
import { saidLine } from "@shared/i18n/said";
import { catalogEntry } from "@shared/providers";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { isFolderRepair } from "@shared/routingPolicy";
import { claudeRunOutTarget } from "../accounts/claudeAccountCardsHost";
import type { CredentialHealthService } from "../accounts/credentialHealthService";
import { activateOneActiveAndMoveTasks } from "../accounts/oneActiveSwitch";
import { withoutBrowserAttachment } from "../browser/browserPolicy";
import type { openTaskChannel, startTaskBrowsers } from "../browser/homeTaskBrowsers";
import { selectorsAttachment } from "../computers/accountChoice";
import { quotaGateWhere } from "../computers/quotaGateWhere";
import type { DecisionModels } from "../decisions/decisionModel";
import { cardReader } from "../decisions/homeDecisions";
import type { CaptainPlaces } from "../devices/captainPlaces";
import type { HomeDevices } from "../devices/homeDevices";
import type { CoreEventSink } from "../events";
import { type FeedbackHost, taskFeedback } from "../feedback/feedbackCommand";
import type { startHomeFiles } from "../files/homeFiles";
import { projectCommitNames } from "../forge/commitAs";
import type { HomeForges } from "../forge/homeForges";
import type { HostCapabilities } from "../host";
import type { HomeIntegrations } from "../integrations/homeIntegrations";
import type { IntegrationsService } from "../integrations/service";
import { type JobManager, withJobStop } from "../jobs/jobManager";
import type { KnowledgeService } from "../knowledge/knowledgeService";
import { type ShareHost, taskShare } from "../listings/shareCommand";
import { takeOwnTurn } from "../ownTurns";
import type { AppPaths } from "../paths";
import type { HomePersonal } from "../personal/homePersonal";
import type { cardNotifiers } from "../phonePush";
import type { AccountVault } from "../pi/accountVault";
import type { PiAuthService } from "../pi/piAuth";
import { accountLimits } from "../placed/accountLimits";
import type { AutomaticPlacement } from "../placed/automaticPlacement";
import { accountKeyOn, accountOnKey } from "../placed/placedAccounts";
import type { PlacedSessions } from "../placed/placedSessions";
import { captainWords } from "../policy/actionGateService";
import { taskPolicy } from "../policy/computerPolicies";
import type { ProgramQuestions } from "../program/programQuestions";
import { timeZoneFact } from "../prompts/timeZone";
import type { HomeQuota } from "../quota/homeQuota";
import type { QuotaService } from "../quota/quotaService";
import type { RecordReader } from "../recordReads/recordReader";
import type { DecisionKindClassifier } from "../routing/decisionKindClassifier";
import type { HomeRouting } from "../routing/homeRouting";
import type { ModelSlots } from "../routing/modelSlots";
import { quotaGateRefValid } from "../routing/quotaGate";
import type { Runbooks } from "../runbooks/runbooks";
import type { SecretBrings } from "../secrets/bring";
import type { SecretsSettings } from "../secrets/settings";
import { readSelfSourceAsync } from "../selfSource/resolve";
import type { SessionBinder } from "../session/binding";
import type { JobEnds } from "../session/conversationRules";
import type { HomePersonalSet } from "../session/homePersonalSet";
import { LOCAL_MACHINE_ID, type SessionFactories } from "../session/session";
import type { AgentSql } from "../sql/agentSql";
import type { CardStore } from "../storage/cardStore";
import type { CostLimitStore } from "../storage/costLimitStore";
import type { DecisionStore } from "../storage/decisionStore";
import type { HomeUsage } from "../storage/homeUsage";
import type { InboxStore } from "../storage/inboxStore";
import type { SettingsStore } from "../storage/settingsStore";
import type { UsageStore } from "../storage/usageStore";
import { TRANSCRIPT_EVENT_KINDS } from "../tasks/crewTranscript";
import type { startHomeCrewRecords } from "../tasks/homeCrewRecords";
import type { startHomeTaskProtocol } from "../tasks/homeTaskProtocol";
import type { LeftoverPrograms } from "../tasks/leftoverPrograms";
import type { TaskService } from "../tasks/taskService";
import { taskStopsCommand } from "../tasks/taskStops";
import { webReadNetwork } from "../web/publicPage";
import { resolveCommitName, sessionCommitName } from "../workspace/commitName";
import type { ProjectContributions } from "../workspace/projectContributions";
import type { RepoRegistry } from "../workspace/repoRegistry";
import type { WorkspaceService } from "../workspace/workspaceService";
import type { CardDrafts } from "./cardDrafts";
import type { ChangeDelivery } from "./changeDelivery";
import { CrewSupervisor } from "./crewSupervisor";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { GithubGatewayService } from "./githubGateway";
import { unreadableDirectionLine } from "./mergeDirections";
import { runBatchFacts } from "./ownBatches";
import { withPlaceQuestion } from "./placeQuestion";
import { PurgedFolderHolds, removeLeftPurgedFolders } from "./purgedFolders";
import { ReaderWebService } from "./readerWeb";
import { reviewerChooser } from "./reviewerChoice";
import type { Ticker } from "./ticker";
import type { WatchGate } from "./watchGate";
import { WatchRound } from "./watchRound";
import type { WorkflowEvidenceService } from "./workflowEvidence";

/**
 * Home wiring for the crew (docs/architecture.md §2): the one supervisor
 * over every crewmate, with the sessions, machines, accounts, change
 * delivery, task commands and card pushes its hooks reach. The caller
 * late-binds what the crew's own presence lets it build afterwards.
 */
export function startHomeCrew({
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
  homePersonalSet,
  homeHooks,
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
  gitCreated,
  repos,
  crewRecords,
  taskTime,
  taskAhead,
  cardStore,
  knowledge,
  inbox,
  router,
  auth,
  selectors,
  recordReader,
  noteCutOff,
  agentSql,
  costLimitStore,
  recordUsage,
  usageStore,
  paths,
  ticker,
  credentialHealth,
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
  watchGate,
  leftoverPrograms,
  step,
  homePersonal,
  readBrowsers,
  onDisk,
  browserDisabled,
  crewApproval,
  actionGate,
  taskCommands,
  feedback,
  share,
  leftBehind,
  loadLine,
  loadScheduler,
  environments,
  files,
  availableModels,
  quota,
  broadcastEvent,
  scheduleWorkPresentation,
  crewCountsPass,
  notifier,
  cardDrafts,
  emit,
  onCardsChanged,
  onCardPlaced,
  later,
  theirStories,
}: {
  theirStories: NonNullable<CrewSupervisorOptions["theirStories"]>;
  /** The app's routed web search (docs/web-search.md). */
  webSearch?: import("../search/webSearchService").HomeWebSearch;
  /** The crew's pictures from a Codex plan (docs/image-generation.md). */
  images?: import("../image/homeImages").HomeImages;
  /** The crew's videos from a Grok subscription (docs/video-generation.md). */
  videos?: import("../video/homeVideos").HomeVideos;
  captainPlaces: CaptainPlaces;
  decisions: DecisionModels;
  tasks: TaskService;
  automaticPlacement: AutomaticPlacement;
  host: HostCapabilities;
  programQuestions: Pick<ProgramQuestions, "answerJson">;
  slots: Pick<ModelSlots, "speed" | "nameOf" | "slotsOf" | "offersPersistent">;
  settings: SettingsStore;
  homePersonalSet: Pick<HomePersonalSet, "current">;
  homeHooks: Pick<import("../hooks/homeHooks").HomeHooks, "runsFor" | "copies">;
  runbooks: Runbooks;
  sourceLocation: Parameters<typeof readSelfSourceAsync>[0];
  sessionFactories: SessionFactories;
  placed: PlacedSessions;
  takesNoWorkUntilUpdated: HomeDevices["takesNoWorkUntilUpdated"];
  reachOf: HomeDevices["reachOf"];
  homeDevices: Pick<HomeDevices, "recallUpdateCard" | "updatingOf" | "restartingOf" | "signIns">;
  crewBinder: SessionBinder;
  vault: AccountVault;
  classifier: DecisionKindClassifier;
  workspace: WorkspaceService;
  gitCreated: CrewSupervisorOptions["gitCreated"];
  repos: RepoRegistry;
  crewRecords: Pick<ReturnType<typeof startHomeCrewRecords>, "timeline" | "crewTranscripts">;
  taskTime: ReturnType<typeof startHomeTaskProtocol>["taskReads"]["taskTime"];
  taskAhead: ReturnType<typeof startHomeTaskProtocol>["taskReads"]["taskAhead"];
  cardStore: CardStore;
  knowledge: KnowledgeService;
  agentSql: AgentSql;
  inbox: InboxStore;
  router: HomeRouting["router"];
  auth: Pick<PiAuthService, "accountless">;
  /** Every computer's account selector (`HomeRouting.selectors`). */
  selectors: HomeRouting["selectors"];
  recordReader: Pick<
    RecordReader,
    "tasks" | "windowUsage" | "cards" | "mergeQuestion" | "taskMatches"
  >;
  noteCutOff: HomeQuota["noteCutOff"];
  costLimitStore: CostLimitStore;
  recordUsage: HomeUsage["recordUsage"];
  usageStore: Pick<UsageStore, "latestForTask" | "cacheReadings" | "windowUsage">;
  paths: AppPaths;
  ticker: Pick<Ticker, "now">;
  credentialHealth: Pick<CredentialHealthService, "tick">;
  forgeSignIns: HomeForges["signIns"];
  jobs: JobManager;
  jobEnds: JobEnds;
  computerLoads: HomeDevices["computerLoads"];
  ledger: DecisionStore;
  changeDelivery: ChangeDelivery;
  integrations: IntegrationsService;
  githubGateway: GithubGatewayService;
  panelAsks: HomeIntegrations["panelAsks"];
  workflowEvidence: WorkflowEvidenceService;
  batches: Pick<import("../batches/batches").Batches, "record" | "stackDisposition" | "standing">;
  forgeFor: HomeForges["forgeFor"];
  /** The home's one gate, shared with Automation's watches. */
  watchGate: WatchGate;
  leftoverPrograms: LeftoverPrograms;
  step: <T>(name: string, run: () => T) => T;
  homePersonal: Pick<HomePersonal, "live">;
  readBrowsers: () => ReturnType<typeof startTaskBrowsers>;
  browserDisabled: (taskId: string) => boolean;
  onDisk: () => Promise<void>;
  /** The crew's approval mode on a computer (`crewApprovals`, docs/managed-policy.md). */
  crewApproval: (machineId: string) => import("@shared/approvalMode").CrewApproval;
  /** The home's action gate (`ActionGate`, docs/action-gate.md). */
  actionGate: import("../policy/actionGateService").ActionGate;
  taskCommands: Awaited<ReturnType<typeof openTaskChannel>>;
  /** What a /feedback report's command reaches (docs/feedback.md); absent, no crewmate has it. */
  feedback?: FeedbackHost;
  /** What the share command reaches (docs/listing-share.md); absent, no crewmate has it. */
  share?: ShareHost;
  leftBehind: ReturnType<LeftoverPrograms["leftBehind"]>;
  loadLine: HomeDevices["loadLine"];
  loadScheduler: HomeDevices["scheduler"];
  /** This computer's task containers (docs/worker-environments.md, "In the app"). */
  environments: import("../environments/taskEnvironments").TaskEnvironments;
  files: ReturnType<typeof startHomeFiles>;
  availableModels: HomeRouting["availableModels"];
  quota: QuotaService;
  broadcastEvent: (event: FmEvent) => void;
  /** Late-bound: the work presentation is built after the crew. */
  scheduleWorkPresentation: () => void;
  /** Late-bound like it: a crew change, whose counts the presentation's pass announces. */
  crewCountsPass: () => void;
  notifier: Pick<ReturnType<typeof cardNotifiers>, "observe">;
  cardDrafts: Pick<CardDrafts, "prefill" | "replied" | "kept" | "giveBack">;
  emit: CoreEventSink;
  /** Late-bound: the first launch is built after the crew. */
  onCardsChanged: () => void;
  /** Late-bound: a card was placed or released onto the stack. */
  onCardPlaced: (card: import("@shared/cards").Card) => void;
  /** What is built after the crew, read only once a hook runs. */
  later: {
    projectContributions: () => ProjectContributions;
    secrets: () => SecretsSettings;
    secretBrings: () => SecretBrings;
    fileRules: NonNullable<CrewSupervisorOptions["fileRules"]>;
    projectRunbooks?: CrewSupervisorOptions["projectRunbooks"];
    projectPanels?: CrewSupervisorOptions["projectPanels"];
    /** The computer port (`computerPortOf`). */
    port: () => Pick<import("../computers/computers").ComputerPort, "at">;
    firstmate: () => Pick<
      import("./firstmateAgent").FirstmateAgent,
      "applyAccountSetting" | "boundAccount"
    >;
  };
}): CrewSupervisor {
  // An unsafe data reader's public web pages (docs/agents-reach.md, "Web
  // pages"): a page it waits to open joins its approval card, read only once
  // a page is asked, after the supervisor below is built.
  const readerWeb = new ReaderWebService({
    tasks,
    projectVisibility: (taskId) => githubGateway.projectVisibility(taskId),
    presentAsk: (taskId, ask) => supervisor.integrationAsks.askForge(taskId, ask),
    network: webReadNetwork(host.app.packaged),
    now: ticker.now,
  });
  // The one run-out rule the Claude moves read too, on every computer
  // (claudeAccountCardsHost.ts).
  const runOutTarget = claudeRunOutTarget({
    computers: () => later.port(),
    selectors: () => selectors,
    servedModel: (taskId) => router.servedChoice(taskId)?.model,
  });
  const limits = accountLimits({
    home: () => vault.list(),
    there: (deviceId) => homeDevices.signIns.lastSaid(deviceId)?.accounts,
  });
  const purgedFolders = new PurgedFolderHolds(settings);
  const watchRound = new WatchRound(
    {
      runPlace: (taskId) => workflowEvidence.runPlace(taskId),
      changePlace: (taskId) => changeDelivery.checks.changePlace(taskId),
      readRun: (taskId, runId) => workflowEvidence.readWatched(taskId, runId),
    },
    watchGate,
  );
  const supervisor: CrewSupervisor = new CrewSupervisor({
    captainPlaces,
    captainTimeZone: (at) => timeZoneFact(at),
    fileRules: (repoId) => later.fileRules(repoId),
    ...(later.projectRunbooks ? { projectRunbooks: later.projectRunbooks } : {}),
    ...(later.projectPanels ? { projectPanels: later.projectPanels } : {}),
    forgeAccounts: (host) => forgeSignIns.accounts(host),
    theirStories,
    projectReading: (computerId, origin, account) =>
      automaticPlacement.projectReading(computerId, origin, account),
    forgeAccountOf: (host, user) => {
      const key = forgeSignIns.keyOfUser(host, user);
      const login = forgeSignIns.loginOfUser(host, user);
      return { ...(key ? { key } : {}), ...(login ? { login } : {}) };
    },
    commitName: (cwd, taskId) => {
      const task = tasks.get(taskId);
      const facts = task?.shape?.in_place;
      if (isFolderRepair(facts) && facts.started_in === cwd) return resolveCommitName(cwd);
      // At first open the record holds no branch name yet; the task id finds the marked branch.
      const branch = task?.branch;
      const project = task?.repoId ? repos.get(task.repoId) : undefined;
      return sessionCommitName(
        cwd,
        branch ? { branch } : { taskId },
        projectCommitNames(forgeSignIns, project),
      );
    },
    mergeDecision: {
      models: decisions,
      ledger,
      words: (record) =>
        captainWords(
          record,
          crewRecords.crewTranscripts.captainSent(
            record,
            {
              marks: tasks.transcriptMarks(record.id),
              events: () => tasks.eventsOfKinds(record.id, TRANSCRIPT_EVENT_KINDS),
            },
            false,
          ),
        ),
      ...(host.recordProcess ? { rowsAhead: (input) => recordReader.mergeQuestion(input) } : {}),
      wordsAhead: (record) => crewRecords.crewTranscripts.readAhead(record.id),
      directions: (repo) => knowledge.directions.applying(repo),
      mergingLogin: (project) => {
        const key =
          project.host?.name &&
          forgeSignIns.keyServing({ host: project.host.name, account: project.forgeAccount });
        return key ? (forgeSignIns.signInOn(key)?.login ?? undefined) : undefined;
      },
      onUnreadable: (direction) =>
        broadcastEvent({
          type: "firstmate_note",
          ...saidLine(unreadableDirectionLine(direction)),
        }),
      // A read ahead runs at start and after every knowledge change, a purge
      // included; reading the directions opens the collection, which would
      // create its file again, so a collection with nothing held reads none.
      everyDirection: () =>
        knowledge.held()
          ? knowledge.directions.standing({ kind: "firstmate", origin: "agent", canCreate: false })
          : [],
      onUsesChanged: (listener) => settings.onDecisionsChanged(listener),
    },
    readerCheck: cardReader(decisions),
    reviewerChooser: reviewerChooser(decisions, knowledge.directions),
    prepareContribution: (taskId) => later.projectContributions().prepareTask(taskId, tasks, false),
    automaticPlacement,
    hoursEnd: {
      computers: () => automaticPlacement.hoursComputers(),
      hoursOf: (computerId) => automaticPlacement.hoursOf(computerId),
    },
    // A program's script runs in a process of its own; its ask() is one typed read.
    ...(host.programProcess ? { programProcess: host.programProcess } : {}),
    answerJson: (caller, instruction, text, signal) =>
      programQuestions.answerJson(caller, instruction, text, signal),
    crewSpeed: (model) => slots.speed(model),
    persistentOffered: (accountId, model) => slots.offersPersistent(accountId, model),
    modelName: (model) => slots.nameOf(model),
    personalResourcesEnabled: () => settings.getPersonalResourcesEnabled(),
    policyOf: (taskId) => taskPolicy(later.port(), tasks.get(taskId)?.deviceId ?? null),
    computerPolicyOf: (taskId) =>
      later
        .port()
        .at(tasks.get(taskId)?.deviceId ?? null)
        .policy(),
    summaryPoint: () => settings.getSummaryPoint(),
    crewApproval,
    actionGate: (taskId, machineId, action, signal, approval) =>
      actionGate.decide(taskId, machineId, action, signal, approval),
    hooks: {
      runsFor: (projectId, policy) => homeHooks.runsFor(projectId, policy),
      copies: () => homeHooks.copies(),
    },
    ...(webSearch ? { webSearch } : {}),
    ...(images ? { images } : {}),
    ...(videos ? { videos } : {}),
    personalVersion: async (plugins) => (await homePersonalSet.current(plugins)).version,
    runbooks,
    build: host.app.version,
    source: () => readSelfSourceAsync(sourceLocation),
    sessions: sessionFactories,
    machines: placed,
    copiesOf: (deviceId) => later.port().at(deviceId).copies,
    takesNoWorkUntilUpdated,
    reachOf,
    updatingOf: homeDevices.updatingOf,
    restartingOf: homeDevices.restartingOf,
    // A task began waiting for an update: its card comes back, even after Not now.
    recallUpdateCard: homeDevices.recallUpdateCard,
    bind: async (accountId, providerId) => {
      if (accountId)
        return crewBinder.bindAccount(accountId, providerId ?? vault.get(accountId)?.providerId);
      if (providerId && isCustomApiProvider(providerId))
        throw new Error(
          "This custom model needs its checked connection; it cannot use another account.",
        );
      return crewBinder.base();
    },
    classifier,
    workspace,
    gitCreated,
    repos,
    tasks,
    taskTimeline: crewRecords.timeline,
    taskTime,
    taskAhead,
    cardStore,
    knowledge,
    agentSql,
    inbox,
    router,
    ...auth.accountless(),
    accounts: {
      ...selectorsAttachment(selectors),
      // An account a computer that runs work holds is named by its key there.
      accessOf: (accountId) => placed.accessOf(accountId) ?? vault.accessSync(accountId),
      allowsTask: (accountId, taskId) =>
        limits.allows(accountId, selectors.at(null).projectOf(taskId)),
      activateOneActive: (toAccountKey, fromAccountKey) =>
        activateOneActiveAndMoveTasks({
          toAccountKey,
          ...(fromAccountKey ? { fromAccountKey } : {}),
          port: later.port(),
          settings,
          firstmate: later.firstmate(),
          tasks,
          boundAccount: (taskId) => supervisor.boundAccount(taskId),
          switchAccount: (taskId, toKey, opts) =>
            supervisor.moves.switchAccount(taskId, toKey, opts),
          broadcastEvent,
        }),
    },
    taskSelection: host.recordProcess ? (input) => recordReader.tasks(input) : undefined,
    cardSlices: host.recordProcess ? (slice) => recordReader.cards(slice) : undefined,
    windowUsage: host.recordProcess
      ? (input) => recordReader.windowUsage(input)
      : async (input) => usageStore.windowUsage(input),
    taskMatches: host.recordProcess ? (input) => recordReader.taskMatches(input) : undefined,
    // Whoever observes a typed cut-off records it on the account.
    noteCutOff,
    // The first mate's reading of a refusal holds the account where it
    // lives, the home's own or a computer that runs work's.
    refusals: {
      set: async (key, refused) => {
        const { deviceId, accountId } = accountOnKey(key);
        await later.port().at(deviceId).signIns.set({ kind: "refusal", accountId, refused });
      },
      label: (key) => {
        const { deviceId, accountId } = accountOnKey(key);
        return later
          .port()
          .at(deviceId)
          .signIns.now()
          ?.accounts.find((account) => account.id === accountId)?.label;
      },
      // The seat's account is the bound one or, before it binds, the one
      // Settings names (as homeComputer.ts reads it), always this Mac's own.
      seat: (key) => {
        const seat = later.firstmate().boundAccount() ?? settings.getFirstmateAccount();
        return seat !== null && accountKeyOn(null, seat) === key;
      },
    },
    // Crew delivery reads that fact: a lane is held while a cut-off stands
    // on its account, and the Firstmate hears the cut-off and its end.
    serveability: {
      cutOff: (accountId) => vault.cutOff(accountId),
      modelHeld: (accountId, model) => vault.modelHolds.held(accountId, model),
      providerName: (accountId) => {
        const providerId = vault.get(accountId)?.providerId;
        return (providerId && catalogEntry(providerId)?.name) || providerId || "the provider";
      },
      // An account a computer that runs work holds is named by its key there.
      movesByItself: (taskId, accountId) => runOutTarget(taskId, accountId) !== undefined,
    },
    costLimits: {
      store: costLimitStore,
      appLimit: () => settings.getTaskCostLimit(),
    },
    recordUsage,
    latestUsage: (taskId) => usageStore.latestForTask(taskId),
    cacheReadings: (taskId, limit) => usageStore.cacheReadings(taskId, limit),
    paths,
    now: ticker.now,
    onWatchdogTick: (now) => {
      void credentialHealth.tick(now);
      // The sign-ins where projects live, on the same tick (PR 1.2).
      void forgeSignIns.checkHealth();
      supervisor.organizationWaits.tick();
    },
    jobEnds,
    hasRunningJobs: (taskId) =>
      jobs.hasRunningJobs(taskId) ||
      computerLoads.hasTask(taskId, tasks.get(taskId)?.deviceId ?? null),
    runningJobCount: (taskId) => jobs.runningJobCount(taskId),
    lineRun: (taskId) => computerLoads.waitingRun(taskId, tasks.get(taskId)?.deviceId ?? null),
    moveChangedLine: (computerId) =>
      computerLoads.confirm(computerId === RUNS_ON_THIS_MAC ? null : computerId),
    oldestRunningJob: (taskId) => jobs.oldestRunningJob(taskId),
    oldestLineJob: (taskId, now) => {
      const computerId = tasks.get(taskId)?.deviceId ?? null;
      return computerLoads.oldestLineJob(
        taskId,
        {
          id: computerId,
          // i18n-exempt: computer name in the instruction served to the first mate
          label: computerId === null ? "this computer" : placed.nameOf(computerId),
        },
        now,
      );
    },
    // Every whose-turn sort is one `sort` row in the decision ledger, with
    // its rule and the wake's typed facts (S7c, R4.4; P6). The wake rides
    // the store's transaction, so a decision and its effect still commit
    // together - the promise the store was built on.
    recordSort: ({ taskId, wake, facts, verdict, summary, rule, wakeKind, effect }) => {
      ledger.transaction(() => {
        ledger.recordSort({ taskId, wake, facts, verdict, summary, rule, wakeKind });
        effect?.();
      });
    },
    heldPartSince: (taskId, since) => ledger.heldPartSince(taskId, since),
    ...changeDelivery.settleHooks,
    sendDraftOnly: changeDelivery.sendDraftOnly,
    // An integration's ask runs through its binding, a reader's web page
    // through its page reader; every other is a forge write.
    sendWriteAsk: (taskId, askId, choice) => {
      const kind = tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === askId)?.kind;
      if (kind === "integration") return integrations.sendAsk(taskId, askId, choice);
      if (kind === "web")
        return readerWeb.sendTaken(taskId, tasks.delivery.takeWriteAsk(taskId, askId), choice);
      return githubGateway.sendAsk(taskId, askId);
    },
    // An unsafe data reader's write and web page join the same approval cards:
    // the write is sent where its project lives, the page opened signed out
    // (docs/agents-reach.md, "An unsafe data reader").
    sendTakenIntegrationAsk: (rowId, taken, choice, picked) =>
      "ask" in taken && taken.ask.kind === "web"
        ? readerWeb.sendTaken(rowId, taken, choice)
        : "ask" in taken && taken.ask.kind !== "integration"
          ? githubGateway.sendTaken(rowId, taken, choice)
          : integrations.sendTaken(rowId, taken, choice, picked),
    panelAskAnswered: (askId, declined) => panelAsks.answered(askId, declined),
    reviewGate: (taskId, reviewId) => changeDelivery.reviews.reviewGate(taskId, reviewId),
    readPull: (taskId, prNumber, mergeTask, place) =>
      changeDelivery.merges.pullState(taskId, prNumber, mergeTask, place),
    mergedStory: (taskId, pull) => changeDelivery.merges.mergedStory(taskId, pull),
    closePullRequest: (taskId) => changeDelivery.merges.close(taskId),
    checkCi: (taskId) => changeDelivery.checks.readForOffer(taskId),
    prepareChange: (taskId, input) => changeDelivery.publication.preparePresentation(taskId, input),
    openChange: (taskId, input) => changeDelivery.publication.open(taskId, input),
    mergeCardSteps: (taskId, story) => changeDelivery.mergeCard.walk(taskId, story),
    completionPresentation: (taskId, revision, selectedRequest) =>
      changeDelivery.publication.completionPresentation(taskId, revision, selectedRequest),
    validateLocalStory: (taskId) => changeDelivery.publication.validateLocalStory(taskId),
    checkChange: (taskId, input) => changeDelivery.checkTool.checkForCrew(taskId, input),
    readWorkflow: (taskId, input) => workflowEvidence.read(taskId, input),
    downloadArtifact: (taskId, input) => workflowEvidence.download(taskId, input),
    githubRead: (taskId, input) => githubGateway.readForCrew(taskId, input),
    githubWrite: (taskId, input) => githubGateway.write(taskId, input),
    webRead: (taskId, input, signal) => readerWeb.read(taskId, input, signal),
    readerOpenIssue: (taskId, issue) => githubGateway.readerOpenIssue(taskId, issue),
    watchRound,
    readCheckWatch: (taskId, afterTurn, asked) =>
      changeDelivery.checks.readWatched(taskId, afterTurn, watchRound, asked),
    othersRunning: (taskId, own, now) => changeDelivery.checks.othersRunning(taskId, own, now),
    readingTurns: changeDelivery.checks.turns,
    readComments: (taskId) => changeDelivery.comments.readTask(taskId),
    readMainChecks: (repoId) => changeDelivery.checks.readDefaultBranchChecks(repoId),
    readRunWatch: (taskId, runId) => workflowEvidence.readWatched(taskId, runId),
    readNewerRun: (taskId, runId) => workflowEvidence.newerRun(taskId, runId),
    stackDisposition: batches.stackDisposition.bind(batches),
    batchStanding: batches.standing.bind(batches),
    readRunBatch: (taskId, run) => runBatchFacts({ tasks, repos, batches, forgeFor }, taskId, run),
    killJobs: (taskId, also) => jobs.killForOwner(taskId, also),
    purgedFolders,
    leftovers: leftoverPrograms,
    step,
    ownTurn: takeOwnTurn,
    personal: homePersonal.live,
    ...(host.mediaProbe ? { mediaProbe: host.mediaProbe } : {}),
    ...(host.typefaceProbe ? { typefaceProbe: host.typefaceProbe } : {}),
    get browsers() {
      return readBrowsers();
    },
    browserDisabled,
    onDisk,
    environments,
    ...(taskCommands
      ? {
          taskCommands,
          // Every crewmate here registers how to stop what it leaves running.
          stops: {
            forTask: (taskId: string) =>
              taskStopsCommand(
                join(paths.crewmatesDir, taskId),
                ticker.now,
                leftBehind,
                undefined,
                Boolean(tasks.get(taskId)?.runsIn),
              ),
          },
          ...(feedback
            ? { feedback: { forTask: (taskId: string) => taskFeedback(feedback, taskId) } }
            : {}),
          ...(share ? { share: { forTask: (taskId: string) => taskShare(share, taskId) } } : {}),
          load: {
            // A crewmate here stops its own background job with its run cancel.
            forTask: (taskId: string) => withJobStop(loadLine.forTask(taskId), jobs, taskId),
            available: (machine: string) =>
              machine === LOCAL_MACHINE_ID ||
              (placed.keepsTaskCommands(machine) &&
                computerLoads.supports(machine) &&
                loadScheduler.grantsLoad(machine)),
            // Read at each conversation's start (docs/heavy-runs.md, "When the scheduler is off").
            scheduled: (machine: string) =>
              loadScheduler.isOn(machine === LOCAL_MACHINE_ID ? null : machine),
          },
        }
      : {}),
    integrations,
    files,
    ...(host.secrets
      ? {
          secrets: {
            // A bring from another tool here rides the same command; one there arrives as `elsewhere.bring` (docs/secrets.md).
            forTask: (taskId: string) => ({
              ...later.secrets().commandFor({ task: taskId }),
              ...later.secretBrings().commandFor(taskId),
            }),
            elsewhere: (taskId: string) => ({
              use: (computer, input) =>
                later.secrets().elsewhere({ task: taskId, computer }, input),
              take: (computer, request, call) =>
                later.secrets().take({ task: taskId, computer }, request, call),
              gone: (computer) => {
                later.secrets().elsewhereGone({ task: taskId, computer: computer.id });
                later.secretBrings().gone(taskId, computer);
              },
              // An ask there is the same ask as one here: the task's own, raised on this Mac's card.
              ask: (_computer, input) => later.secrets().askElsewhere(taskId, input),
              // A bring there is kept here; the card names that computer.
              bring: (computer, input, call) =>
                later.secretBrings().elsewhere(taskId, computer, input, call),
            }),
          },
        }
      : {}),
    quotaGateRefValid,
    quotaGateCleared: quotaGateWhere({
      availableModels,
      slotsOf: (model) => slots.slotsOf(model),
      quota,
      selectors,
      pool: (deviceId, taskId) => placed.served(deviceId, false, taskId),
    }),
    broadcastEvent,
    crewCountsPass: () => crewCountsPass(),
    presentationChanged: () => tasks.invalidatePresentation("cards"),
    broadcastCards: (cards) => {
      scheduleWorkPresentation();
      notifier.observe(cards);
      emit(
        "inf:cards",
        cards.map((card) =>
          withPlaceQuestion(
            card.taskId && browserDisabled(card.taskId) ? withoutBrowserAttachment(card) : card,
            tasks,
          ),
        ),
      );
      onCardsChanged();
    },
    onCardPlaced,
    prefillCard: (cardId, lifecycle, answers) => cardDrafts.prefill(cardId, lifecycle, answers),
    emptyCardField: (cardId) => cardDrafts.replied(cardId),
    keptCardDraft: (cardId) => cardDrafts.kept(cardId),
    giveBackCardDraft: (cardId, lifecycle, draft) =>
      void cardDrafts.giveBack(cardId, lifecycle, draft),
    // One card's thread, whole, after any message lands on it (cards-as-
    // threads phase 1). A thread never notifies natively and never pings:
    // the captain is looking at the card he typed under.
    broadcastThread: (thread) => {
      scheduleWorkPresentation();
      emit("inf:cards:thread", thread);
    },
  });
  githubGateway.presentReaderAsksWith(
    (taskId, ask) => supervisor.integrationAsks.askForge(taskId, ask),
    (taskId, askId) => supervisor.integrationAsks.waitsOnCard(taskId, askId),
  );
  // What a session still closing at the last quit wrote into a purged
  // task's folder goes now (docs/task-retention.md).
  void removeLeftPurgedFolders(
    paths.crewmatesDir,
    purgedFolders,
    (taskId) => tasks.get(taskId) !== undefined,
  );
  return supervisor;
}
