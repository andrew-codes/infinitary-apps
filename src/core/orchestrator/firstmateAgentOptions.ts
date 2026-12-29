import type { ActionActor, ActionName } from "@shared/actions";
import type { CutOff } from "@shared/authFailure";
import type { TurnFailureReason, TurnTrigger } from "@shared/diagnostics";
import type { FmEvent, FmUsage } from "@shared/events";
import type { ForgeSignInState } from "@shared/forges";
import type { ModelSlotsView } from "@shared/modelSlots";
import type { ModelsCatalogView, QuotaSnapshotView, Slot } from "@shared/quota";
import type { CorrectionCaseRequest } from "../decisions/correctionCases";
import type { StepRunner } from "../freeze/passSteps";
import type { IntegrationsService } from "../integrations";
import type { KnowledgeService } from "../knowledge/knowledgeService";
import type { AppPaths } from "../paths";
import type { AppToolsDelegate } from "../pi/appTools";
import type { MediaProbe, TypefaceProbe } from "../pi/cardImages";
import type { PersonalizeDelegate } from "../pi/personalizeTool";
import type { SecretAskReach } from "../pi/secretTools";
import type { ModelRuntime } from "../pi/types";
import type { PluginInstallRequest } from "../plugins/pluginInstaller";
import type { ShellPreferencesService } from "../preferences/shellPreferences";
import type { RoutingRung } from "../routing/modelSlots";
import type { Runbooks } from "../runbooks/runbooks";
import type { SessionFactories, ThinkingLevel } from "../session/session";
import type { DuplicateResult } from "../storage/cardStore";
import type { MissedEscalationResult, SupervisionOutcome } from "../storage/decisionStore";
import type { InboxStore } from "../storage/inboxStore";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import type { RunningComputerVersion } from "./computerFacts";
import type { CrewSupervisor } from "./crewSupervisor";
import type { Flagship } from "./flagship";
import type { LetWait } from "./heartbeatHandoffs";
import type { LocalOrchestratorSeat } from "./localOrchestrator";
import type { ReportHold } from "./routineWakes";

export type FirstmateAgentOptions = {
  paths: AppPaths;
  /**
   * Runs each turn's end as a named step for the freeze recorder
   * (docs/freeze-recorder.md, "Work outside the pass"); absent, it only runs.
   */
  step?: StepRunner;
  /**
   * Resolves once everything the app saved before it is asked is on the disk
   * (`OnDisk`), which each of its tools' answers waits for; absent, none waits.
   */
  onDisk?: () => Promise<void>;
  /**
   * Run the answer check on an event-loop turn of its own (`runOnOwnTurn`) once
   * its wait ends; absent, it runs from the wait's own timer.
   */
  ownTurn?: (run: () => void) => () => void;
  /** Live running app versions; null means not known, never the available update. */
  computerVersions?: () => RunningComputerVersion[];
  /** The home's system (`host.app.platform`), whose settings an offered card names; a Mac's unless named. */
  platform?: string;
  /** The window's installed keys (`HostCapabilities.installedKeys`), for the `keyboard.keys` read. */
  installedKeys?: AppToolsDelegate["installedKeys"];
  /**
   * Only the replay harness and the developer evaluations set this: the
   * answer-delivery check judges nothing, so a replayed turn is never given a
   * retry or a notice it did not record.
   */
  answerDelivery?: "observe";
  /** The durable inbox; the agent drains its own "firstmate" lane. */
  inbox: InboxStore;
  /**
   * The host's one clock (the ticker's): what the lane's drains read the
   * inbox's due rows and the coalescing window against. Absent reads
   * `Date.now()`.
   */
  now?: () => number;
  settings: SettingsStore;
  /**
   * The level a captain turn runs at, from the home's settings file
   * (`readFirstmateEffort`); absent, `FIRSTMATE_CAPTAIN_THINKING_LEVEL`.
   */
  captainThinking?: ThinkingLevel;
  runbooks?: Runbooks;
  modelRuntime: ModelRuntime;
  /** The flagship account binding (broker phase 6); absent = base runtime. */
  flagship?: Flagship;
  /**
   * The captain's recheck of the allowance: which login each store names
   * now, then a fresh reading that may ask for access, as Retry does
   * (`recheckAllowance`). Absent reads nothing.
   */
  recheckAllowance?: () => Promise<QuotaSnapshotView | undefined>;
  /**
   * Turn an account's Keep going on credits switch on, on the captain's
   * click on a run-out card (docs/quota.md "Keep going on credits").
   */
  keepGoingOnCredits?: (accountId: string) => void;
  /**
   * A card's Use a saved reset (docs/codex-client.md), by the account's key:
   * `ran` when it started at once, `sign-in` when the account's row is where
   * it goes on, since Codex has to sign in first.
   */
  redeemSavedReset?: (accountKey: string) => "ran" | "sign-in";
  /**
   * The seat's account is spent and no sibling has room, or it keeps going
   * on credits (docs/quota.md, "Saved resets on their own"): a saved reset
   * may be weighed and used on its own, when the account's switch is on.
   */
  savedResetsSpent?: (accountId: string) => void;
  /**
   * A run-out card's Use saved resets on their own, by the account's key:
   * `ran` when it turned on at once, `sign-in` when the account's row is
   * where it goes on, since Codex has to sign in first.
   */
  turnOnSavedResets?: (accountKey: string) => "ran" | "sign-in";
  /**
   * The dev-only local seat (roadmap 1.7) as the boot found it: when set it
   * is the Firstmate's model and runtime outright - no pin, no account, no
   * ladder - and the persisted model pin is left exactly as it was. A later
   * change (the Settings row) arrives through `setLocalOrchestrator`.
   */
  localOrchestrator?: LocalOrchestratorSeat;
  availableModels: () => { provider: string; id: string }[];
  /**
   * Whether nothing but a key set on the computer could ever have served a
   * provider (`onlyComputerKeyServed`, modelRuntime.ts), so a pick saved on it
   * was never the person's. Omitted means every saved pick is theirs (tests).
   */
  onlyComputerKeyServed?: (providerId: string) => boolean;
  /**
   * The listed part of that pool (docs/model-lists.md): what the fallbacks
   * that fall through every slot may pick when nothing else answers, so an
   * unslotted catalog's first id - an old model nobody chose - never
   * becomes the orchestrator. Omitted means the whole pool (tests).
   */
  listedModels?: () => { provider: string; id: string }[];
  /** The slots an offering sits in; omitted means treat as medium. */
  slotsOf?: (ref: { provider: string; id: string }) => Slot[];
  /**
   * Every offered model, listed and by-name (`ModelSlots.view()`), which the
   * model list counts the off ones of; omitted counts none (tests).
   */
  offeredModels?: () => Pick<ModelSlotsView, "models" | "byName">;
  /**
   * Whether routing stands on the person's own placements
   * (`ModelSlots.routable().rung`) or a fallback rung when nothing placed is
   * available; omitted reads as placed (tests).
   */
  routingRung?: () => RoutingRung;
  /**
   * Whether a model reads pictures, from its loaded description; undefined
   * when no description is loaded, which counts as reading them, the rule
   * routing uses. Omitted means every model reads them (tests).
   */
  readsPictures?: (ref: { provider: string; id: string }) => boolean | undefined;
  /** The name a person reads for a model; omitted means its id. */
  modelName?: (ref: { provider: string; id: string }) => string;
  quotaModels: () => ModelsCatalogView | undefined;
  quotaLine: () => string;
  /**
   * The quota line's typed state - which accounts it names, which have run out, are held or
   * on credits, and each reader offer and limit refusal - so the line goes again only when
   * that moves and never for a percentage alone (INF-16819); omitted, the line decides.
   */
  quotaState?: () => unknown;
  repos: RepoRegistry;
  supervisor: CrewSupervisor;
  /** The one task writer: asks, the filed kinds, the index (task-system P1). */
  tasks: TaskService;
  /**
   * Knowledge (docs/knowledge.md): present in every build. Present, the Firstmate holds the knowledge pair and its context
   * says how much is saved, never a saved word; absent, its tools and context are exactly as before.
   */
  knowledge?: KnowledgeService;
  /** The agents' read-only query over the record's views, served as `infinitary-task-axi sql`. */
  agentSql?: import("../sql/agentSql").AgentSql;
  /** The cron-prompt scheduler (R3); absent = no scheduling tools. */
  scheduler?: import("./scheduler").Scheduler;
  /**
   * Saves the heartbeat rows the first mate lets wait. Asked each time the tools are built, and
   * undefined while no Heartbeat runbook is on, when no row ever comes: no let_wait then.
   */
  letRowsWait?: () => ((waits: LetWait[]) => string) | undefined;
  /** Injectable project lookup (G-2); defaults to the real disk locator. */
  locateProject?: (name: string) => string | Promise<string>;
  /**
   * Where projects live (git integration PR 1.2): locate_project's remote
   * half from the app's own sign-in, and the not-signed-in refusal a clone
   * gets when its host needs a sign-in the app lacks. Absent in tests that
   * do not exercise it.
   */
  forges?: {
    remoteProjects: (name: string, foundLocally: boolean) => Promise<string>;
    /**
     * The app's sign-in for a host (PR 1.3): the context's `lives` fact.
     * Undefined where the host offers no sign-in, null where none is on file.
     */
    signInOn: (
      host: string,
      /** The host's number for the account the project records; absent while its host held one. */
      account?: string,
    ) => { name: string; login: string | null; state: ForgeSignInState } | null | undefined;
  };
  /**
   * Integrations (docs/integrations.md): the `integrations` and
   * `use_integration` pair, and the context block's roster line. Absent in
   * tests that do not exercise them.
   */
  integrations?: IntegrationsService;
  /**
   * Asking the captain to keep a secret, or to give one to a connection
   * (docs/secrets.md): the `ask_secret` and `give_secret` tools. Absent in
   * tests that do not exercise them.
   */
  secretAsks?: SecretAskReach;
  broadcastEvent: (event: FmEvent) => void;
  /** Synchronous acceptance witness; applies to main input and card-thread turns alike. */
  onCaptainTurnAccepted?: () => void;
  correctionCase?: (request: CorrectionCaseRequest) => Promise<unknown>;
  /**
   * Hands the first mate's words to a live call as the reply beside message
   * `askId` (`Calls.say`); whether a spoken request took them. Late-bound:
   * calls are built after the first mate.
   */
  sayOnCall?: (askId: string, words: string) => boolean;
  /**
   * The host's decoder and font loader a first mate card's demo, sound clip
   * or font from a task's evidence folder is checked through, as a
   * crewmate's (docs/card-authoring.md "Demo recordings"); absent, a card
   * naming one is refused.
   */
  mediaProbe?: MediaProbe;
  typefaceProbe?: TypefaceProbe;
  /** The Firstmate agent's packaged source tree, named for delegated source tasks. */
  selfSourceDir: string;
  selfSourceFacts?: () => import("../selfSource/resolve").SelfSourceFacts;
  /** Fresh source checks, never during synchronous context rendering (`./sourceFactsRead`). */
  selfSourceFactsAsync?: () => Promise<import("../selfSource/resolve").SelfSourceFacts>;
  /**
   * What a source check depends on, read without walking the files
   * (`selfSourceStamp`): while it holds, a captain's turn takes the newest
   * check's facts at once and checks again when it ends. Without it, every
   * captain's turn waits for a fresh check.
   */
  selfSourceStamp?: () => string;
  /**
   * Settles on a main-thread turn of its own (`afterDueTimers`): a turn's
   * crew rows are then read on such turns before the one that serves its
   * context (`./contextReadAhead`). Without it the context reads everything
   * in the turn that serves it, and no wait joins turn order.
   */
  mainThreadTurn?: () => Promise<void>;
  /**
   * A typed cut-off the seat's turn observed, recorded on its bound account
   * (`AccountVault.noteCutOff`), the same fact crew turns record.
   */
  noteCutOff?: (accountId: string, cutOff: CutOff) => void;
  /** Records the orchestrator's own burn under the "firstmate" surface. */
  recordUsage?: (input: {
    accountId?: string;
    model?: { provider: string; id: string };
    usage: FmUsage;
    /** The kind of message that woke the run, on its first turn request (`wakeKindOf`). */
    wokenBy?: string;
    /** A request no accounting reader had a record for, kept for Observe alone (`FmEvent` `observed`). */
    observed?: true;
    /** The seat's session that made the request, for the usage report (`ModelSession.sessionId`). */
    sessionId?: string;
    /** When the request began: a prompt cache's lifetime counts from there. */
    requestStartedAt?: number;
  }) => void;
  /** When the conversation's last request began, for a late turn's cut; absent, no turn is late. */
  lastRequestAt?: () => number | undefined;
  /**
   * The supervision outcome store's query side (design B): powers the
   * supervision_log tool and the context block's recent-outcomes lines;
   * absent = no supervision session in this build.
   */
  supervisionLog?: (limit: number) => SupervisionOutcome[];
  /**
   * The outcome store's label side (PoC-2 C3): writes a confirmed
   * missed-escalation label the captain has just confirmed in conversation.
   * Absent = no supervision session in this build.
   */
  flagMissedEscalation?: (input: {
    taskId: string;
    note: string;
    outcomeId?: number;
  }) => MissedEscalationResult;
  /**
   * The captain's confirmed duplicate label (WI-14): stamps the card and
   * closes it. Absent = no duplicate tool in this build.
   */
  flagDuplicate?: (input: { cardId: string; duplicateOf: string; note: string }) => DuplicateResult;
  /**
   * Records a task the first mate started with spawn_crewmate's
   * `repairs_batch` as the repair of its project's held batch
   * (docs/forge.md, "A held batch"), saved before it answers, so it commits
   * with the task's row; answers why not in words, or nothing.
   * Absent = nothing is recorded.
   */
  markBatchRepair?: (taskId: string) => string | undefined;
  /**
   * Talk-to-personalize Step 1: the preferences writer and the personal
   * surfaces behind the `personalize` tool and the context block's "your
   * surfaces" section. Absent = no personalize tool in this build.
   */
  personalize?: PersonalizeOptions;
  /**
   * One plugin vehicle, Phase A item 3: the installer behind the
   * `install_plugin` tool. Absent = no install tool in this build.
   */
  installPlugin?: (request: PluginInstallRequest) => Promise<string>;
  /**
   * The setup card behind `app_change project-setup` (docs/fleet.md,
   * "Asking the first mate to add a project"): checks the proposal and puts up
   * the host's card, answering what the Firstmate is told and the card's
   * id. Absent = app_change answers with the line alone.
   */
  proposeProject?: (value: unknown) => Promise<{ text: string; cardId?: string }>;
  /** A setting's own card, whose press changes it (`SettingPressCards.propose`). */
  proposeSetting?: (action: ActionName, value: unknown) => { text: string; cardId: string };
  changeProject?: (
    action: ActionName,
    value: unknown,
    actor: ActionActor,
  ) => Promise<{ text: string; cardId?: string }>;
  /**
   * The session factory per backend that opens the seat preset
   * (`seatSessionSpec`), chosen by the binding's backend. Injectable for
   * tests; production uses the contract-tested Pi factory, and no backend
   * without one can seat the Firstmate.
   */
  seats?: SessionFactories;
  /**
   * A turn settled: who it answered and, when it failed, the coarse kind
   * of failure. Diagnostics' `main_agent_turn_end` / `_failed` listen
   * (`docs/sharing.md`); nothing of the turn's content is passed.
   */
  onTurnSettled?: (outcome: FirstmateTurnOutcome) => void;
  /**
   * The wake-diet coalescing window (WI-13); defaults to `WAKE_COALESCE_MS`.
   * Tests set 0 for immediate drains, or a small value to exercise the window
   * without a real-time wait.
   */
  coalesceMs?: number;
  /**
   * How long routine reports wait while the first mate is busy
   * (`routineWakes.ts`); defaults to `REPORT_HOLD`. Null holds none.
   */
  reportHold?: ReportHold | null;
};

export type FirstmateTurnOutcome =
  | { trigger: TurnTrigger; failed: false }
  | { trigger: TurnTrigger; failed: true; reason: TurnFailureReason };

type PersonalizeOptions = Pick<
  PersonalizeDelegate,
  | "personal"
  | "removePersonal"
  | "uninstallPlugin"
  | "forgetPress"
  | "personalWorkspaceDir"
  | "runbookOwnsLayout"
  | "gates"
  | "mounts"
> & { preferences: ShellPreferencesService };
