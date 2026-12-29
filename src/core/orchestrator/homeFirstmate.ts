import type { FmEvent } from "@shared/events";
import type { AntigravityHome } from "../antigravity/antigravityHome";
import type { Batches } from "../batches/batches";
import { afterDueTimers } from "../bootRecovery";
import type { CoreServices } from "../coreServices";
import { startHomeCrewReportFiles } from "../crewReportFiles";
import type { DecisionModels } from "../decisions/decisionModel";
import type { startCorrections } from "../decisions/startCorrections";
import type { Computers } from "../devices/computers";
import type { HomeForges } from "../forge/homeForges";
import type { StepRunner } from "../freeze/passSteps";
import type { HostCapabilities } from "../host";
import type { IntegrationsService } from "../integrations/service";
import type { KnowledgeService } from "../knowledge/knowledgeService";
import { runOnOwnTurn } from "../ownTurns";
import type { AppPaths } from "../paths";
import { appPanelGates } from "../personal/appPanelsServed";
import type { HomePersonal } from "../personal/homePersonal";
import type { PersonalExtensions } from "../personal/personalExtensions";
import type { AccountVault } from "../pi/accountVault";
import { onlyComputerKeyServed } from "../pi/modelRuntime";
import type { PiAuthService } from "../pi/piAuth";
import { parseAccountKey } from "../placed/placedAccounts";
import type { WorkDevices } from "../placed/workDevices";
import type { PluginInstaller } from "../plugins/pluginInstaller";
import type { ShellPreferencesService } from "../preferences/shellPreferences";
import { claudeLoginFoldersOf, type HomeQuota } from "../quota/homeQuota";
import type { QuotaService } from "../quota/quotaService";
import type { HomeRouting } from "../routing/homeRouting";
import type { ModelSlots } from "../routing/modelSlots";
import type { Runbooks } from "../runbooks/runbooks";
import type { SecretsSettings } from "../secrets/settings";
import { readSelfSourceAsync, type SelfSourceFacts, selfSourceStamp } from "../selfSource/resolve";
import type { SessionFactories } from "../session/session";
import type { SharingService } from "../sharing/sharingService";
import type { AgentSql } from "../sql/agentSql";
import type { StandIns } from "../standIns";
import type { DecisionStore } from "../storage/decisionStore";
import type { HomeUsage } from "../storage/homeUsage";
import type { InboxStore } from "../storage/inboxStore";
import type { SettingsStore } from "../storage/settingsStore";
import type { UsageStore } from "../storage/usageStore";
import type { KeptJobs } from "../tasks/keptJobs";
import type { TaskService } from "../tasks/taskService";
import type { InstalledUpdateChecker } from "../update/updateChecker";
import type { ProjectChanges } from "../workspace/projectChanges";
import type { ProjectSetups } from "../workspace/projectSetups";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { runningComputerVersions } from "./computerFacts";
import type { CrewSupervisor } from "./crewSupervisor";
import { askToConfirmDirections } from "./directionsToConfirm";
import { DirectionsUntilTask } from "./directionsUntilTask";
import { FirstmateAgent, type FirstmateAgentOptions } from "./firstmateAgent";
import { readFirstmateEffort } from "./firstmateEffort";
import { firstmateUsage } from "./firstmateUsage";
import type { Flagship } from "./flagship";
import { HoldsBehind } from "./holdsBehind";
import { reportHoldOf } from "./routineWakes";
import type { Scheduler } from "./scheduler";
import type { SettingPressCards } from "./settingPressCards";
import type { Ticker } from "./ticker";

/**
 * Home wiring for the first mate (docs/orchestrator-contract.md): the one
 * agent over the durable inbox, with the versions each computer runs, its
 * seats and models, the crew, Automation, knowledge and the personal
 * surfaces it reaches. Built once the crew, Automation and the plugin
 * installer exist; what reaches it later is late-bound by the caller.
 */
export function startHomeFirstmate({
  step,
  onDisk,
  corrections,
  decisions,
  workDevices,
  updates,
  computers,
  ownKeyAt,
  homeComputerName,
  host,
  standIns,
  runbooks,
  paths,
  inbox,
  ticker,
  settings,
  onCaptainTurnAccepted,
  sayOnCall,
  forges,
  integrations,
  secrets,
  sharing,
  auth,
  flagship,
  quota,
  antigravity,
  vault,
  setKeepGoingOnCredits,
  redeemSavedReset,
  setUseSavedResets,
  savedResetsSpent,
  broadcastEvent,
  sessionFactories,
  localSeat,
  routing,
  slots,
  homeQuota,
  repos,
  supervisor,
  tasks,
  batches,
  knowledge,
  agentSql,
  scheduler,
  letRowsWait,
  keptJobs,
  selfSourceDir,
  source,
  sourceLocation,
  noteCutOff,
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
}: {
  corrections: Pick<ReturnType<typeof startCorrections>, "cases">;
  decisions: Pick<DecisionModels, "active" | "allowsUse">;
  workDevices: Pick<WorkDevices, "runningVersions">;
  /** This computer's update checker, for its channel and the version offered on it. */
  updates: Pick<InstalledUpdateChecker, "known">;
  /** Your devices' computers, for the versions each one runs. */
  computers: Pick<Computers, "list">;
  /** Whether Infinitary let its own key in at an address, which no task's SSH can use. */
  ownKeyAt: (address: string) => boolean;
  /** This computer as every place names it: the name the person chose, or its own. */
  homeComputerName: () => string;
  host: HostCapabilities;
  standIns: Pick<StandIns, "reportHoldMs">;
  runbooks: Runbooks;
  paths: AppPaths;
  inbox: InboxStore;
  ticker: Pick<Ticker, "now" | "register">;
  settings: SettingsStore;
  /** Late-bound: the first launch is built after the first mate. */
  onCaptainTurnAccepted: () => void;
  /** Late-bound: calls are built after the first mate (`Calls.say`). */
  sayOnCall: (askId: string, words: string) => boolean;
  forges: Pick<HomeForges, "access">;
  integrations: IntegrationsService;
  secrets: Pick<SecretsSettings, "firstMateAsks">;
  sharing: Pick<SharingService, "record">;
  auth: Pick<PiAuthService, "modelRuntime">;
  flagship: Flagship;
  quota: Pick<QuotaService, "refresh" | "latestModels">;
  /** Its allowance, read only on the person's press (docs/quota.md). */
  antigravity: Pick<AntigravityHome, "press">;
  vault: AccountVault;
  /** Late-bound: the credits cards are built after the first mate. */
  setKeepGoingOnCredits: CoreServices["setKeepGoingOnCredits"];
  /** Late-bound like it: using a saved Codex reset (docs/codex-client.md). */
  redeemSavedReset: CoreServices["redeemSavedReset"];
  /** Late-bound like it: Use saved resets on their own (docs/quota.md). */
  setUseSavedResets: CoreServices["setUseSavedResets"];
  /** Late-bound: the first mate's spent account, weighed for a saved reset (`AutoSavedResets.spentHere`). */
  savedResetsSpent: (accountId: string) => void;
  broadcastEvent: (event: FmEvent) => void;
  sessionFactories: SessionFactories;
  localSeat: FirstmateAgentOptions["localOrchestrator"];
  routing: Pick<HomeRouting, "availableModels" | "capabilityFor">;
  slots: Pick<ModelSlots, "listedOf" | "slotsOf" | "nameOf" | "view" | "routable">;
  homeQuota: Pick<HomeQuota, "contextLine" | "contextState" | "recheckCredits">;
  repos: RepoRegistry;
  supervisor: CrewSupervisor;
  tasks: TaskService;
  /** The batch record's one writer, which records a held batch's repair. */
  batches: Pick<Batches, "markRepair">;
  knowledge: KnowledgeService;
  agentSql: AgentSql;
  scheduler: Scheduler;
  letRowsWait: FirstmateAgentOptions["letRowsWait"];
  /** The jobs kept running past their task's close, which keep the Automation panel shown. */
  keptJobs: Pick<KeptJobs, "list">;
  selfSourceDir: string;
  source: () => SelfSourceFacts;
  sourceLocation: Parameters<typeof readSelfSourceAsync>[0];
  noteCutOff: HomeQuota["noteCutOff"];
  recordUsage: HomeUsage["recordUsage"];
  usageStore: Pick<UsageStore, "cacheReadings">;
  ledger: Pick<DecisionStore, "recent" | "flagMissedEscalation">;
  preferences: ShellPreferencesService;
  personal: Pick<PersonalExtensions, "snapshot" | "remove" | "forgetPressed">;
  pluginInstaller: Pick<PluginInstaller, "uninstallPanel" | "install">;
  panelMounts: HomePersonal["panelMounts"];
  projectSetups: Pick<ProjectSetups, "propose">;
  projectChanges: Pick<ProjectChanges, "request">;
  settingPress: Pick<SettingPressCards, "attachFirstmate" | "propose">;
  /** The freeze recorder's step runner (docs/freeze-recorder.md, "Work outside the pass"). */
  step: StepRunner;
  onDisk: () => Promise<void>;
}): FirstmateAgent {
  const firstmate = new FirstmateAgent({
    step,
    onDisk,
    ownTurn: runOnOwnTurn,
    captainThinking: readFirstmateEffort(paths.userData),
    correctionCase: (request) => corrections.cases.handle(request),
    computerVersions: () =>
      runningComputerVersions({
        home: {
          name: homeComputerName(),
          ownName: sourceLocation.computer,
          version: host.app.version,
          update: updates.known(),
        },
        devices: computers.list(),
        running: workDevices.runningVersions(),
        ownKeyAt,
      }),
    runbooks,
    paths,
    ...(host.mediaProbe ? { mediaProbe: host.mediaProbe } : {}),
    ...(host.typefaceProbe ? { typefaceProbe: host.typefaceProbe } : {}),
    platform: host.app.platform,
    ...(host.installedKeys ? { installedKeys: host.installedKeys } : {}),
    inbox,
    now: ticker.now,
    ...(standIns.reportHoldMs !== undefined
      ? { reportHold: reportHoldOf(standIns.reportHoldMs) }
      : {}),
    settings,
    onCaptainTurnAccepted: () => onCaptainTurnAccepted(),
    sayOnCall: (askId, words) => sayOnCall(askId, words),
    forges: forges.access,
    integrations,
    secretAsks: secrets.firstMateAsks(),
    // Diagnostics' turn events: who the turn answered and, failed, its kind.
    onTurnSettled: (outcome) =>
      sharing.record(
        outcome.failed
          ? {
              name: "main_agent_turn_failed",
              data: { trigger: outcome.trigger, reason: outcome.reason },
            }
          : { name: "main_agent_turn_end", data: { trigger: outcome.trigger } },
      ),
    modelRuntime: auth.modelRuntime,
    flagship,
    recheckAllowance: () => {
      homeQuota.recheckCredits();
      return antigravity.press().then(() => quota.refresh("demand"));
    },
    // A run-out card's button names a computer's account by its key (`accountKey`).
    keepGoingOnCredits: (arg) => {
      const there = vault.get(arg) ? undefined : parseAccountKey(arg);
      void setKeepGoingOnCredits(there?.accountId ?? arg, true, there?.deviceId).catch((error) =>
        broadcastEvent({ type: "firstmate_note", text: String(error?.message ?? error) }),
      );
    },
    // A card's Use a saved reset: at once when Codex keeps a sign-in for this
    // Mac's own account, else on the account's row, where Codex can sign in.
    redeemSavedReset: (arg) => {
      const there = vault.get(arg) ? undefined : parseAccountKey(arg);
      if (there?.deviceId || !vault.codexSignedIn(arg)) return "sign-in";
      void redeemSavedReset(arg, {}).catch((error) =>
        broadcastEvent({ type: "firstmate_note", text: String(error?.message ?? error) }),
      );
      return "ran";
    },
    // A run-out card's Use saved resets on their own: at once when Codex keeps
    // a sign-in for this Mac's own account, else on the account's row.
    turnOnSavedResets: (arg) => {
      const there = vault.get(arg) ? undefined : parseAccountKey(arg);
      if (there?.deviceId || !vault.codexSignedIn(arg)) return "sign-in";
      void setUseSavedResets(arg, true, {}).catch((error) =>
        broadcastEvent({ type: "firstmate_note", text: String(error?.message ?? error) }),
      );
      return "ran";
    },
    savedResetsSpent,
    // Each backend's seat (W1): the seat preset, opened by the one factory
    // per backend.
    seats: sessionFactories,
    ...(localSeat ? { localOrchestrator: localSeat } : {}),
    availableModels: routing.availableModels,
    onlyComputerKeyServed: (providerId) => onlyComputerKeyServed(auth.modelRuntime, providerId),
    listedModels: () => slots.listedOf(routing.availableModels()),
    slotsOf: (ref) => slots.slotsOf(ref),
    offeredModels: () => slots.view(),
    routingRung: () => slots.routable(routing.availableModels()).rung,
    readsPictures: (ref) => routing.capabilityFor(ref)?.input.includes("image"),
    modelName: (ref) => slots.nameOf(ref),
    quotaModels: () => quota.latestModels(),
    quotaLine: homeQuota.contextLine,
    quotaState: homeQuota.contextState,
    repos,
    supervisor,
    tasks,
    knowledge,
    agentSql,
    scheduler,
    letRowsWait,
    broadcastEvent,
    selfSourceDir,
    selfSourceFacts: source,
    selfSourceFactsAsync: () => readSelfSourceAsync(sourceLocation),
    selfSourceStamp: () => selfSourceStamp(sourceLocation),
    mainThreadTurn: afterDueTimers,
    noteCutOff,
    ...firstmateUsage({ usageStore, recordUsage }),
    supervisionLog: (limit) => ledger.recent(limit),
    flagMissedEscalation: (input) => ledger.flagMissedEscalation(input),
    flagDuplicate: (input) => supervisor.flagDuplicate(input),
    markBatchRepair: (taskId) => {
      const repoId = tasks.get(taskId)?.repoId;
      return repoId
        ? batches.markRepair(repoId, taskId)
        : // i18n-exempt: an answer served to the first mate's tool, never shown to a person
          "this task has no project, so it repairs no batch.";
    },
    // Talk-to-personalize Step 1: the preferences writer and the personal
    // surfaces behind `personalize` and the "your surfaces" section.
    personalize: {
      preferences,
      personal: () => personal.snapshot(),
      removePersonal: (id) => personal.remove(id),
      uninstallPlugin: (id) => pluginInstaller.uninstallPanel(id),
      forgetPress: (source, id) => personal.forgetPressed(source, id),
      runbookOwnsLayout: (id) => runbooks.ownsPanelLayout(id),
      personalWorkspaceDir: paths.personalWorkspaceDir,
      gates: () => appPanelGates({ knowledge, scheduler, keptJobs, runbooks }),
      mounts: () => panelMounts.current(),
    },
    installPlugin: (request) => pluginInstaller.install(request),
    proposeProject: (value) => projectSetups.propose(value),
    proposeSetting: (action, value) => settingPress.propose(action, value),
    changeProject: (action, value, actor) => projectChanges.request(action, value, actor),
  });
  let letsWait = letRowsWait?.() !== undefined;
  runbooks.subscribe(() => {
    if (letsWait === (letRowsWait?.() !== undefined)) return;
    letsWait = !letsWait;
    firstmate.toolsChanged();
  });
  settingPress.attachFirstmate((facts) => firstmate.notifyOp({ facts }, "agent"));
  askToConfirmDirections({ knowledge, inbox, notify: (wake) => firstmate.notifyOp(wake, "agent") });
  const untilTask = new DirectionsUntilTask({
    directions: knowledge.directions,
    tasks,
    notify: (wake) => firstmate.notifyOp(wake, "agent"),
  });
  untilTask.watch(tasks);
  untilTask.settle();
  const holdsBehind = new HoldsBehind({
    tasks,
    notify: (wake) => firstmate.notifyOp(wake, "agent"),
  });
  holdsBehind.watch(tasks);
  holdsBehind.settle();
  startHomeCrewReportFiles({
    paths,
    settings,
    claudeLoginFolders: () => claudeLoginFoldersOf(vault),
    ticker,
  });
  return firstmate;
}
