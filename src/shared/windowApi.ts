import type { AddedPanelView, AddedUpdateAnswer } from "./addedItems";
import type { AdminOffer, AdminResult, AdminSource } from "./adminStep";
import type { ApprovalMode, CrewActionsView } from "./approvalMode";
import type { ChosenFile, DroppedPath, SentPictureOwner, SentPictureRead } from "./attachments";
import type {
  AutomationList,
  AutomationNotes,
  AutomationPreviewOptions,
  AutomationRule,
  AutomationSave,
  AutomationSpec,
  AutomationWatchPreview,
  AutomationWatchPreviewOptions,
} from "./automation";
import type { BatchAnswer } from "./batches";
import type { CallAsk, SharedCall } from "./callShare";
import type { CaptureKinds, CaptureStarted } from "./capture";
import type { CardDraft, CardDraftChange, CardDraftChanged } from "./cardDrafts";
import type {
  CardFileSaved,
  CardFilesSaved,
  OpenCardFileResult,
  PictureSaveSource,
  SavedCardFiles,
  TaskFileRef,
} from "./cardFiles";
import type { CardLinkInput, CardLinkInputCounts, CardLinkNoteRemoved } from "./cardLinkInput";
import type {
  CardLinkEndResult,
  CardLinkResult,
  CardLinksView,
  CardShareState,
  LinkPost,
  ShareChoices,
  ShareLook,
  SharePreviewResult,
} from "./cardLinks";
import type { CardNote } from "./cardNotes";
import type {
  Card,
  CardActionSource,
  CardAnswer,
  CardSubmission,
  CardThread,
  DropTaskReview,
  PastCard,
  TaskLifecycleOp,
  TaskMoveFrom,
  TurnImage,
} from "./cards";
import type {
  Idle,
  OpenExternalResult,
  Presence,
  WindowControl,
  WindowState,
} from "./channels/shell";
import type { ClaudeCrewMode } from "./claudeCrewMode";
import type { ConversationPage, ConversationPageRequest } from "./conversation";
import type { AppCostLimitView, CostLimit } from "./costLimit";
import type { CrewSpeed } from "./crewSpeed";
import type { CrewPicture, CrewResultText, CrewSendResult } from "./crewTranscript";
import type { DecisionModelId, DecisionsSettings, DecisionsView } from "./decisions";
import type { DecisionUseRequest } from "./decisionUses";
import type { AbilityAnswer, DeviceAbility } from "./deviceAbilities";
import type { DeviceRestartResult } from "./deviceRestart";
import type {
  DeviceAddresses,
  DeviceCarryOn,
  DeviceInvite,
  DeviceInviteRequest,
  DeviceRemoveWhen,
  DeviceView,
  JoinOutcome,
  OwnComputerNames,
  ReachAtAnswer,
  ThisMac,
} from "./devices";
import type { DictationSettings } from "./dictation";
import type { CrewCounts, FmEvent } from "./events";
import type { FeedLine } from "./feed";
import type { FileViewAnswer } from "./fileViewer";
import type { MoveLeave } from "./firstMateRoles";
import type { FirstMatesView, ShowFirstMateAnswer } from "./firstMates";
import type { CrewWord, FirstRunView } from "./firstRun";
import type { GenerationSettingsApi } from "./generationSettings";
import type { SecretAsk, ShownSecret } from "./hiddenSecrets";
import type { HomeAtAnswer, HomeAtOptions } from "./homeAt";
import type { HomeMoveProgress, HomeMoveReady } from "./homeMove";
import type { HomeUpdate } from "./homeUpdate";
import type { HookFileText, HooksChange, HooksView } from "./hooks";
import type { AppInfo, InvokeResponse, RecordedKey } from "./ipc";
import type { JoinAtAnswer, JoinAtOptions, SetUpHere, SetUpReads } from "./joinByAddress";
import type { KeptJobsView, KeptJobView, KeptRemoveResult } from "./keptJobs";
import type { MainCommandId, PanelCommand, PanelCommandId, ShellCommandId } from "./keyboard";
import type { KeymapSnapshot, SavedKeymap } from "./keymap";
import type { LastTurn } from "./lastTurn";
import type { ShareRequest, ShareStart } from "./listingShare";
import type { ListingsApi } from "./listings";
import type {
  CallLive,
  CallMoved,
  CallStarted,
  LiveVoicePick,
  LiveVoiceSet,
  LiveVoiceView,
} from "./liveVoice";
import type { LiveVoiceSample } from "./liveVoiceSample";
import type { LiveVoiceStyleSet } from "./liveVoiceStyle";
import type { SchedulerAnswer } from "./loadScheduler";
import type { LocalOrchestratorSetting, LocalOrchestratorView } from "./localOrchestrator";
import type { LocalYesAnswer, LocalYesState, LocalYesWorkState } from "./localYes";
import type { MacPrompt, MacQuestion } from "./macosQuestions";
import type { ManagedPolicy } from "./managedPolicy";
import type { ModelCheck } from "./modelCheck";
import type { ModelSlotsView, ReasoningChoice, Slot } from "./modelSlots";
import type { SwitchOptions } from "./modelSwitch";
import type { NearbyMacsView } from "./nearbyMacs";
import type { ObserveSessionDetail, ObserveSessionSummary } from "./observe";
import type { OwnList, OwnListRemoval } from "./ownList";
import type { UpdateAsked } from "./ownWindow";
import type {
  PanelIntegrationsRequest,
  PanelIntegrationsResponse,
  PersonalInvokeOptions,
  PersonalInvokeResult,
  PersonalSnapshot,
  PersonalStoreChange,
  PersonalStoreRequest,
  PersonalStoreResponse,
} from "./personal/manifest";
import type { PanelMounts } from "./personal/mounts";
import type { OffPanel, PanelRemoveAnswer } from "./personal/panelRemoval";
import type { ComputerDirected } from "./placement";
import type { MediatedFetchCall, MediatedFetchResult } from "./plugins/fetch";
import type { FrameWindowApi } from "./plugins/frameWindowApi";
import type {
  Appearance,
  Layout,
  LayoutMove,
  PersonalPanels,
  ShellPreferences,
} from "./preferences";
import type { PrivateSiteChange, PrivateSitesView } from "./privateSites";
import type { ProjectPanelView } from "./projectPanels";
import type {
  ModelsCatalogView,
  PiModelRefView,
  QuotaSnapshotView,
  RoutingSettings,
} from "./quota";
import type { ReadArgs, ReadGrant, ReadName, ReadResult } from "./reads";
import type { ReleaseNotesView, ShownReleaseNote, StarView } from "./releaseTracking";
import type {
  PackageUpdateAddressQuestion,
  RemoteLoginAddAnswer,
  RemoteLoginAddOptions,
  RemoteLoginConfirmQuestion,
  RemoteLoginPasswordQuestion,
  RemoteLoginRefusedAnswer,
  RemoteLoginUpdateOptions,
} from "./remoteLogin";
import type {
  FolderOffer,
  ProjectAccountRef,
  ProjectsFolderView,
  RepoMoveResult,
  RepoMoveTarget,
  RepoPolicyPatch,
  RepoRemoval,
  RepoSetupResult,
  RepoSetupSpec,
  RepoView,
} from "./repos";
import type { ResetAnswer, ResetScope } from "./reset";
import type { ComputerResourcesView } from "./resources";
import type { RetentionApi } from "./retentionApi";
import type { ReviewModels } from "./reviewModels";
import type { RunbookView } from "./runbooks";
import type { SecretBringAnswer, SecretBringInput } from "./secretBring";
import type {
  SecretAction,
  SecretEntryInput,
  SecretKeep,
  SecretKeepInput,
  SecretRehearsal,
  SecretRehearsalInput,
  SecretsView,
} from "./secrets";
import type { SharingAskAnswer, SharingChannel, SharingPreview, SharingView } from "./sharing";
import type { DeviceSignInEvent, DeviceSignIns } from "./signIns";
import type { SignInsApi } from "./signInsWindowApi";
import type { StandbyReady, StandbyViews } from "./standby";
import type { SummaryPoint, SummaryPointView } from "./summaryPoint";
import type { TagCheckChange, TagCheckRead, TagCheckView } from "./tagCheck";
import type { TagSuggestionRequest, TagSuggestionResult } from "./tagSuggestion";
import type { ProjectTagChange, ProjectTagChangeResult } from "./tags";
import type { DeviceTailscale, TailscaleStatus } from "./tailscale";
import type { TakeBackResult } from "./takeBack";
import type {
  BrowserMenuPick,
  SavedSignInsView,
  TaskBrowserAskAnswer,
  TaskBrowserCommandResult,
  TaskBrowserFrame,
  TaskBrowserHandle,
  TaskBrowserInput,
  TaskBrowserInputResult,
  TaskBrowserPlaces,
  TaskBrowserReturn,
  TaskBrowserSize,
} from "./taskBrowser";
import type {
  MoveAnswer,
  MoveOptions,
  ProjectView,
  TaskBoard,
  TaskBoardDelta,
  TaskBoardRead,
  TaskDetail,
} from "./tasks";
import type {
  PresenceSettings,
  UpdateChannel,
  UpdateInstallOptions,
  UpdateInstallResult,
  UpdateStatus,
} from "./update";
import type {
  UsageConnectionSave,
  UsageConnectionSaved,
  UsageConnectionView,
} from "./usageConnection";
import type { UsageWrappedQuery, UsageWrappedRefusal } from "./usageWrapped";
import type {
  MicAccess,
  RecognizerFailure,
  RecognizerPlace,
  VoiceDownloadProgress,
  VoiceStatus,
} from "./voice";
import type { SearchService, WebSearchAdded, WebSearchRow, WebSearchView } from "./webSearch";
import type { WorkHours } from "./workHours";

/** The one frozen API surface the preload exposes as `window.infinitary`. */
export type FirstmateApi = SignInsApi & {
  secrets: {
    /**
     * Whether this build keeps protected storage; without it Settings offers no Secrets tab.
     * `crewOff` is `secretsCrewOff` of the view (`secrets-crew-off-shown.md`).
     * A Linux startup lock also names the window’s unlock step (`secrets-restart-lock.md`).
     */
    shown: () => Promise<InvokeResponse<"inf:secrets:shown">>;
    view: () => Promise<SecretsView>;
    entry: (input: SecretEntryInput) => Promise<SecretsView>;
    action: (input: SecretAction) => Promise<SecretsView>;
    rehearse: (input: SecretRehearsalInput) => Promise<SecretRehearsal>;
    /** Keep on an ask card: its one-time pass and the values typed into its masked fields. */
    keep: (input: SecretKeepInput) => Promise<SecretKeep>;
    /** Bring into Secrets on a bring card: its pass and the ticked rows, never a value. */
    bring: (input: SecretBringInput) => Promise<SecretBringAnswer>;
    exportHistory: () => Promise<{ saved: boolean }>;
    onChange: (listener: () => void) => () => void;
  };

  /**
   * Files the captain gives the composer (docs/composer.md, "Files"). Only a
   * real File object the captain dropped, or the system picker's own
   * answer, reaches the host - never a path the page writes.
   */
  files: {
    /** Where a dropped File lives on disk, and whether it is a regular file. */
    dropped: (file: File) => Promise<DroppedPath>;
    /** The system file picker; null when cancelled. */
    choose: () => Promise<ChosenFile[] | null>;
  };
  app: {
    healthcheck: () => Promise<AppInfo>;
    /** The first-launch state: the gate, the welcome, the first turn. */
    firstRun: () => Promise<FirstRunView>;
    /** A crewmate state word was shown in full; the core records it once. */
    noteCrewWord: (word: CrewWord) => Promise<FirstRunView>;
    /** Open an https URL, or plain http to loopback or to a name on the Private sites list, in the system browser; reports refusal when the gate declines the address. */
    openExternal: (url: string) => Promise<OpenExternalResult>;
    /** The system's folder picker: the chosen folder, or null when cancelled. */
    chooseFolder: (startAt?: string) => Promise<string | null>;
    /** The system's picker for one file: its path, or null when cancelled. */
    chooseFile: (startAt?: string) => Promise<string | null>;
    /** Wrapped's Save picture: the save sheet, then the PNG (base64) where the person chose; null when cancelled. */
    savePicture: (name: string, png: string) => Promise<{ savedAs: string } | null>;
    /**
     * Start it here, on the notice over a window whose command stopped
     * (`ThisMac.command`): the app starts again as this computer's own
     * first mate. False where nothing offers it.
     */
    startHere: () => Promise<boolean>;
    startDetails: (action: "copy" | "report") => Promise<boolean>;
    /**
     * Restart it, on the notice over a window whose command runs and does
     * not answer (`ThisMac.command`, ending `not-answering`): the command
     * is ended by force and started again. False where nothing offers it.
     */
    restartCommand: () => Promise<boolean>;
    /**
     * Stop, beside Infinitary started by a command (`ThisMac.byCommand`):
     * its first mate and crew stop until the person starts Infinitary again.
     * False where none runs beside this window.
     */
    stopCommand: () => Promise<boolean>;
    /** Quits this window's program. */
    quit: () => Promise<{ ok: true }>;
    /** What Reset Infinitary's question counts: the open tasks it stops (docs/reset.md). */
    resetScope: () => Promise<ResetScope>;
    /**
     * Reset Infinitary, once the person confirmed it: the app quits and its
     * next start wipes this computer's Infinitary and opens on the welcome screen.
     */
    reset: () => Promise<ResetAnswer>;
    /** One of the window's own buttons where the app draws them; answers the window's state after it. */
    controlWindow: (control: WindowControl) => Promise<WindowState>;
    windowState: () => Promise<WindowState>;
    /**
     * The window's own Copy, Paste and Select all, for a right click a task's
     * page left to the browser: the pick, or null when none. Paste pastes
     * into the window, which hears it as its own paste.
     */
    browserMenu: () => Promise<BrowserMenuPick | null>;
    /** The window's own copy command, the one its copy key runs, in the frame holding focus. */
    copy: () => Promise<{ ok: true }>;
    onWindowState: (listener: (state: WindowState) => void) => () => void;
    /**
     * A change is made, but the first mate's disk did not confirm its save: one this window asked,
     * or work a card's press started, whichever window or phone pressed it.
     */
    onSaveUnconfirmed: (listener: () => void) => () => void;
    /** Whether someone is at this computer (docs/ambient-music.md), and each change to it. */
    presence: () => Promise<Presence>;
    onPresence: (listener: (presence: Presence) => void) => () => void;
    /** Seconds since this computer was last touched, for a card's seen report. */
    idle: () => Promise<Idle>;
    /**
     * Resolves once every push sent to this window before it has arrived.
     * Chromium can hand the window an answer ahead of a push sent before it;
     * an answer applied after the fence is applied in push order.
     */
    fence: () => Promise<void>;
  };
  conversation: {
    /** Send one user turn to the Firstmate agent (the orchestrator). Accepts string for backward compat or {text?, images?, visibleCardId?, taskId?} for attachments, the on-screen card, and the task it points at. */
    send: (
      textOrTurn:
        | string
        | {
            text?: string;
            files?: Array<{ text: string }>;
            images?: Array<{
              mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
              data: string;
            }>;
            visibleCardId?: string;
            taskId?: string;
            pastCardId?: string;
            focusedProjectId?: string;
            allProjects?: true;
            replaces?: string;
          },
    ) => Promise<{ ok: true }>;
    /** The captain's newest message and the Firstmate's reply line beside it, or null before the first. */
    lastTurn: () => Promise<LastTurn | null>;
    /** Whether the first mate works now, for a window that missed the pushes saying so. */
    state: () => Promise<{ busy: boolean }>;
    /** One page of the conversation, newest first (docs/composer.md "The conversation"). */
    thread: (request?: ConversationPageRequest) => Promise<ConversationPage>;
    /** Take back the newest message within the window (docs/task-capture.md, "Taking back a message"). */
    takeBack: (askId: string) => Promise<TakeBackResult>;
    /** One picture the captain sent, by a view shape's `sent` owner and its number from 1. */
    sentPicture: (owner: SentPictureOwner, number: number) => Promise<SentPictureRead>;
  };
  task: {
    abort: (taskId: string) => Promise<{ ok: true }>;
    delete: (taskId: string) => Promise<{ ok: true }>;
    /**
     * A lifecycle toggle from the task record's footer or the task board:
     * start, stop, continue, drop, queue or unqueue.
     */
    run: (
      taskId: string,
      op: TaskLifecycleOp,
      review?: DropTaskReview,
      /** The panel whose page the captain moved it from, by its title. */
      from?: TaskMoveFrom,
    ) => Promise<{ ok: true } | { ok: false; text: string }>;
    /** The record's Close as done: close started work as done on the captain's word. */
    closeDone: (taskId: string) => Promise<InvokeResponse<"inf:task:close-done">>;
    /**
     * Pin a task to the top of Tasks, or unpin it with `pinned` false
     * (INF-3127): the Tasks panel, the task board and the task record.
     */
    pin: (
      taskId: string,
      pinned: boolean,
      /** The panel whose page the captain pinned it from, by its title. */
      from?: TaskMoveFrom,
    ) => Promise<{ ok: true } | { ok: false; text: string }>;
    /** The record's Edit tags: the task's tags become exactly these of its project's, by id. */
    tags: (taskId: string, tagIds: string[]) => Promise<{ ok: true } | { ok: false; text: string }>;
    /** Where a started task could move: Move to a computer's choices. */
    moveOptions: (taskId: string) => Promise<MoveOptions>;
    /**
     * Move a started task to a computer, or cancel its waiting move with
     * null; `leaveBehind` moves it off a computer out of reach, leaving
     * what only that computer holds there.
     */
    move: (
      taskId: string,
      to: string | null,
      options?: { leaveBehind: true },
    ) => Promise<MoveAnswer>;
    /** A line the captain typed in the Crewmate tab: his steer on the crewmate's lane. */
    steer: (
      taskId: string,
      text: string,
      /**
       * The notes on the task's running page with their marked pictures, and the pictures and
       * text files given to the box, which leave with the line.
       */
      more?: {
        notes?: CardNote[];
        images?: TurnImage[];
        files?: { text: string; name?: string }[];
      },
    ) => Promise<CrewSendResult>;
    /** ⌃C or Stop in the Crewmate tab: his interrupt of the crewmate's running turn. */
    interrupt: (taskId: string) => Promise<CrewSendResult>;
    /**
     * The record's switch to another model: a named model or a Difficulty
     * level, which waits for a running turn to end; "now" for Switch now,
     * which ends that turn and carries the work on on the new model; or null
     * for Keep.
     */
    switchModel: (
      taskId: string,
      to: { model: string } | { level: Slot } | "now" | null,
    ) => Promise<{ ok: true; text: string } | { ok: false; text: string }>;
    /** What the record's model menu lists: each level's app pick and placed models, with why one cannot take it. */
    switchOptions: (taskId: string) => Promise<SwitchOptions>;
    /**
     * The record's footer for a change of effort waiting for a running turn
     * to end: "now" for Change now, which ends that turn and carries the work
     * on at the new effort, or null for Keep.
     */
    switchEffort: (
      taskId: string,
      to: "now" | null,
    ) => Promise<{ ok: true; text: string } | { ok: false; text: string }>;
  };
  automation: {
    list: () => Promise<AutomationList>;
    /** The next dates a schedule would run; nothing is sent or changed. */
    preview: (
      spec: AutomationSpec,
      options?: AutomationPreviewOptions,
    ) => Promise<{ dates: number[] }>;
    /** A watch's read made once, its first lines; nothing is sent or changed. */
    watchPreview: (
      spec: AutomationSpec,
      options?: AutomationWatchPreviewOptions,
    ) => Promise<AutomationWatchPreview>;
    /** Save a new rule (no id) or an edit; refused with a readable reason. */
    save: (rule: AutomationSave) => Promise<AutomationRule>;
    /** Pause, or resume at the next future occurrence. */
    setState: (id: string, change: "pause" | "resume") => Promise<AutomationRule>;
    /** Apply a file rule's waiting change at the commit shown; null once it removed the rule. */
    apply: (id: string, commit: string) => Promise<AutomationRule | null>;
    /** The captain's edit or clear of a rule's notes; makes no new revision. */
    saveNotes: (id: string, text: string) => Promise<AutomationNotes | null>;
    pauseAll: () => Promise<{ paused: number }>;
    delete: (id: string) => Promise<{ id: string }>;
    /** The jobs kept running past their task's close (docs/leftover-programs.md, "Kept running"). */
    kept: () => Promise<KeptJobsView>;
    /** Runs one kept job's check on its computer and answers it with how it went. */
    checkKept: (id: string) => Promise<KeptJobView>;
    /** Runs one kept job's remove on its computer; a remove that did not finish keeps it listed. */
    removeKept: (id: string) => Promise<KeptRemoveResult>;
    /** Takes a kept job off the list without running its remove; it may still run there. */
    forgetKept: (id: string) => Promise<{ id: string }>;
  };
  repos: {
    setup: (spec: RepoSetupSpec, accounts?: ProjectAccountRef[]) => Promise<RepoSetupResult>;
    /** A folder dropped on the main message box: its setup card goes up, or the project it already is. */
    offerFolder: (path: string) => Promise<FolderOffer>;
    /** The tasks still on a project; any of them blocks `remove`. */
    removal: (repoId: string) => Promise<RepoRemoval>;
    /** Takes the project off the list; its folder stays. Refused while tasks are on it. */
    remove: (repoId: string) => Promise<{ id: string; name: string }>;
    /** Moves repositories into another project, keeping their settings and their tasks' keys (docs/fleet.md). */
    move: (repoIds: string[], target: RepoMoveTarget) => Promise<RepoMoveResult>;
    list: () => Promise<RepoView[]>;
    configure: (repoId: string, changes: RepoPolicyPatch) => Promise<RepoView>;
    /** Apply a waiting change to the repository's own settings file, at the commit shown. */
    applyFileSettings: (repoId: string, commit: string) => Promise<RepoView>;
    /** Answer a held batch of the captain's own approved changes: try again, or send changes back. */
    batchAnswer: (repoId: string, answer: BatchAnswer) => Promise<{ ok: true }>;
    /** Where new projects go. */
    folder: () => Promise<ProjectsFolderView>;
    /** A folder the person chose, or null for the default; refused with a readable reason. */
    setFolder: (path: string | null) => Promise<ProjectsFolderView>;
  };
  /** The window's keys (docs/keyboard.md). */
  keyboard: {
    /**
     * A window command the page runs, heard by the main process wherever
     * focus is: the catalog's, or a panel's by its id.
     */
    onCommand: (
      listener: (heard: {
        command: ShellCommandId | PanelCommandId;
        letter?: true | undefined;
      }) => void,
    ) => () => void;
    /** A movement command's key for the frame named, which the page hands to it while it holds focus. */
    onMove: (
      listener: (heard: { key: import("./keyboard").MoveKey; frame: string }) => void,
    ) => () => void;
    /** The window took a key before the page, which the dictation key counts as one pressed with it. */
    onTaken: (listener: () => void) => () => void;
    /** Runs a window command the main process owns, chosen in command search. */
    run: (command: MainCommandId) => Promise<{ ok: true }>;
    /** The keys the window has installed, and what a person changed. */
    keymap: () => Promise<KeymapSnapshot>;
    onKeymap: (listener: (snapshot: KeymapSnapshot) => void) => () => void;
    /** Saves and installs a change whole, or rejects with the reason. */
    save: (keymap: SavedKeymap) => Promise<KeymapSnapshot>;
    /** Installs the panels' commands the window has now, with the catalog's. */
    setPanels: (panels: PanelCommand[]) => Promise<KeymapSnapshot>;
    /** Offers an unused key from the native focused document, never a command. */
    offer: (press: import("./keyboard").KeyPress, frame?: string) => Promise<{ ok: true }>;
    /** Offers back a card body's send key, and hears whether it sends (`asked` and the person's own press). */
    send: (
      press: import("./keyboard").KeyPress,
      frame: string,
      asked: boolean,
    ) => Promise<{ sent: boolean }>;
    letterCommandRan: () => Promise<{ ok: true }>;
    /** Records keys in Keyboard settings: the window's keys pass to it until it stops. */
    record: (recording: boolean) => Promise<{ ok: true }>;
    onRecorded: (listener: (key: RecordedKey) => void) => () => void;
    /** The key reminder's switch and the keys pressed (docs/keyboard.md, "The key reminder"). */
    reminders: () => Promise<import("./keyReminders").KeyReminders>;
    onReminders: (listener: (value: import("./keyReminders").KeyReminders) => void) => () => void;
    setReminders: (
      change: import("./keyReminders").KeyReminderChange,
    ) => Promise<import("./keyReminders").KeyReminders>;
    /** The two-key shortcuts that may finish the first key the window took, or null once it stopped waiting. */
    onNext: (
      listener: (next: readonly import("./keyboard").NextKey[] | null) => void,
    ) => () => void;
  };
  /**
   * The card overlay (docs/card-overlay.md): its switch and key, this
   * computer's own, and the calls only the overlay's own page makes.
   */
  cardOverlay: {
    settings: () => Promise<import("./cardOverlay").CardOverlay>;
    onSettings: (listener: (value: import("./cardOverlay").CardOverlay) => void) => () => void;
    /** Saves the switch and key, or refuses the change whole with the reason. */
    set: (
      next: import("./cardOverlay").SavedCardOverlay,
    ) => Promise<import("./cardOverlay").CardOverlaySet>;
    /**
     * The card the newest notification on this computer was about, which the
     * overlay shows first, and this opening's message: the window's unsent one,
     * words kept from an earlier overlay, or an empty one.
     */
    start: () => Promise<{
      cardId: string | null;
      lent?: import("./overlayDraft").LentDraft | null;
    }>;
    /** The overlay's message box hands its message back as the overlay goes, to the window or to be kept. */
    handBack: (lent: import("./overlayDraft").LentDraft) => Promise<{ ok: true }>;
    /** The overlay drew its card, or found none waiting. */
    ready: (cards: boolean) => Promise<{ ok: true }>;
    /** The overlay let go: its panel goes. */
    hide: () => Promise<{ ok: true }>;
    /** Whether the pointer is over the card; elsewhere the panel's clicks reach the app behind it. */
    pointer: (over: boolean) => Promise<{ ok: true }>;
    /** On Windows, the boxes the page draws, in its own pixels: the panel takes clicks only there. */
    shape: (boxes: import("./cardOverlay").OverlayBox[]) => Promise<{ ok: true }>;
    /** A card made large: the panel takes the display's whole width while it is. */
    wide: (wide: boolean) => Promise<{ ok: true }>;
    /** The panel is going: settle unsent words, then `hide`. */
    onLeave: (listener: () => void) => () => void;
    /** The window: the overlay asks for its unsent message; answer with `lend`. */
    onLendAsk: (listener: (ask: number) => void) => () => void;
    /** The window lends its unsent message for the overlay's opening `ask`. */
    lend: (lent: import("./overlayDraft").LentDraft) => Promise<{ ok: true }>;
    /** The window: the overlay handed back the message it was lent. */
    onHandBack: (listener: (lent: import("./overlayDraft").LentDraft) => void) => () => void;
    /** The window: the overlay went with words no window lent for; take them into an empty box with `takeKept`. */
    onKept: (listener: () => void) => () => void;
    /** The window: takes the kept words, once, or null when none are kept. */
    takeKept: () => Promise<import("./overlayDraft").MainDraft | null>;
    /** The window: gives back words it could not take, typed in as they came, to be kept for the next opening or an empty box. */
    keep: (draft: import("./overlayDraft").MainDraft) => Promise<{ ok: true }>;
  };
  /** Settings -> Devices (docs/devices.md): the captain's own, on this Mac's window. */
  devices: import("./browsers").PairedBrowsersApi & {
    adminStep: (source: AdminSource) => Promise<AdminOffer | null>;
    runAdminStep: (offer: AdminOffer, password: Uint8Array<ArrayBuffer>) => Promise<AdminResult>;
    macPrompt: (taskId?: string) => Promise<MacPrompt | null>;
    /** How the container apps of the first mate's computer (null) or one that runs work are now; null where it cannot say. */
    containerApps: (deviceId: string | null) => Promise<import("./runsIn").RuntimeFact[] | null>;
    /** Each Mac whose macOS question still stands. */
    macQuestions: () => Promise<MacQuestion[]>;
    stopCommand: (taskId: string, token: string) => Promise<boolean>;
    /** Opens Screen Sharing to the first mate's Mac, or to a Mac that runs work by its id. */
    screenSharing: (computerId?: string) => Promise<boolean>;
    /** Whether this computer offers the Devices tab and device cards. */
    shown: () => Promise<{ shown: boolean }>;
    list: () => Promise<DeviceView[]>;
    /** A one-use ten-minute link, for this window alone. */
    invite: (request: DeviceInviteRequest) => Promise<DeviceInvite>;
    /** Closes an open link before it expires. */
    stop: (linkId: string) => Promise<{ ok: true }>;
    /**
     * Adds the Mac at an address over Remote Login, with the captain's own
     * SSH key; answers it once it joined, or rejects with what happened and
     * what to do. A Mac whose user runs another Firstmate's work answers the
     * question asked once; `{ leave: true }` is the captain's yes to it. A
     * Mac that did not let that key in answers the password question;
     * `{ password }`, typed once, lets Firstmate's own key in there.
     */
    add: (address: string, options?: RemoteLoginAddOptions) => Promise<RemoteLoginAddAnswer>;
    /**
     * Updates Firstmate on a computer added by its address to this Mac's version.
     * An Ubuntu package asks for that account's password once, in the same aside.
     */
    update: (
      deviceId: string,
      options?: RemoteLoginUpdateOptions,
    ) => Promise<
      | DeviceView
      | PackageUpdateAddressQuestion
      | RemoteLoginConfirmQuestion
      | RemoteLoginPasswordQuestion
      | RemoteLoginRefusedAnswer
    >;
    /**
     * Takes a device off the list; it is cut off before this answers. A
     * computer that runs work has its unmerged work brought here first; one
     * out of reach is removed `when-back` or `now`, as the captain chose.
     */
    remove: (deviceId: string, when?: DeviceRemoveWhen) => Promise<DeviceView>;
    /** This computer's own name and the one chosen for it (docs/devices.md, "A name the person chooses"). */
    ownName: () => Promise<OwnComputerNames>;
    /** A device's chosen name, or this computer's as `"this"`; null goes back to its own (docs/devices.md, "A name the person chooses"). */
    rename: (target: string, name: string | null) => Promise<{ ok: true }>;
    /**
     * Turns one of a computer's switches (docs/devices.md, "What a computer
     * can do"); a refusal comes back as an answer, never thrown.
     */
    setAbility: (deviceId: string, ability: DeviceAbility, on: boolean) => Promise<AbilityAnswer>;
    /** A computer's System resource scheduler; null is the first mate's own computer. */
    setScheduler: (
      computerId: string | null,
      on: boolean,
      startWaiting?: boolean,
    ) => Promise<SchedulerAnswer>;
    /** A computer's work hours, or `"this"` for the first mate's own; null is any time. */
    setHours: (target: string, hours: WorkHours | null) => Promise<{ ok: true }>;
    /** Keep it: a computer waiting to be removed once it is back stays. */
    keep: (deviceId: string) => Promise<DeviceView>;
    /**
     * Update later (docs/devices.md, "Saving work before an update"): lets
     * the computer's update go while its crew's work is being saved; false
     * when none is being saved.
     */
    updateLater: (deviceId: string) => Promise<boolean>;
    /**
     * Restart Infinitary (docs/devices.md, "Restarting") on a computer that
     * runs work; answers once it is back or the wait ran out, or why not.
     */
    restart: (deviceId: string) => Promise<DeviceRestartResult>;
    /**
     * Carry its tasks on (docs/devices.md, "Joined again"): the started
     * tasks of a computer out of reach continue on `to`, and it is removed
     * once they have; the answer says each task that stayed, and why.
     */
    carryOn: (from: string, to: string) => Promise<DeviceCarryOn>;
    /** Moving the first mate to a computer that runs work (docs/devices.md, "Moving the first mate"). */
    homeMove: {
      /** The Ready list: each gap on that computer before the move. */
      ready: (deviceId: string, leave?: MoveLeave, address?: string) => Promise<HomeMoveReady>;
      /** The captain's click: answers at once, and progress pushes say the rest. */
      /**
       * `leave` is what this computer keeps on once the first mate left (`MoveLeave`); both when
       * absent. `startAtLogin` is whether the first mate starts when that computer signs in,
       * asked only where its Ready list offers it (`canStartAtLogin`).
       */
      start: (
        deviceId: string,
        leave?: MoveLeave,
        address?: string,
        startAtLogin?: boolean,
      ) => Promise<{ ok: boolean; text: string }>;
      /** Where the running move stands, as its last push said; null with no move running. */
      now: () => Promise<HomeMoveProgress | null>;
      /** Stops a move that has not stopped the first mate yet. */
      cancel: () => Promise<{ ok: boolean; text: string }>;
      /** Starts the first mate here again once the computer it moves to stayed out of reach. */
      startHere: () => Promise<{ ok: boolean; text: string }>;
      /** The captain's Look for space to free under a line short of disk space. */
      lookForSpace: (
        deviceId: string,
        line: "space" | "space-here",
      ) => Promise<{ ok: boolean; text: string }>;
      onProgress: (listener: (progress: HomeMoveProgress) => void) => () => void;
    };
    /** Keeping a copy of the record on computers that run work (docs/devices.md, "Keeping a copy on another computer"). */
    standby: {
      /** Where each computer's copy stands. */
      list: () => Promise<StandbyViews>;
      /** The selected device’s last saved takeover endpoints, available only at home. */
      savedAddresses: (deviceId: string) => Promise<InvokeResponse<"inf:standby:saved-addresses">>;
      /** The captain turning a computer's Can run your first mate on (true) or off (false). */
      name: (deviceId: string, on: boolean) => Promise<{ ok: boolean; text: string }>;
      /** The captain's Keep secrets there: that computer asks the person there to confirm. */
      keepSecrets: (deviceId: string) => Promise<{ ok: boolean; text: string }>;
      /** The Ready to take over list: each gap on that computer before it could take over. */
      ready: (deviceId: string) => Promise<StandbyReady>;
      /** Two homes with one number: keeps this one ("here") or the other, by its id. */
      keepHome: (choice: string) => Promise<{ ok: boolean; text: string }>;
      onViews: (listener: (views: StandbyViews) => void) => () => void;
    };
    /**
     * Try again: this Mac's own SSH connection to the computer, or to every
     * one it stopped trying when none is named, is tried once now.
     */
    tryAgain: (deviceId?: string) => Promise<{ tried: number }>;
    /** Change address: this Mac reaches a computer it added by its address at another one. */
    changeAddress: (
      deviceId: string,
      address: string,
    ) => Promise<DeviceView | RemoteLoginRefusedAnswer>;
    /** Your devices, whole, after any change. */
    onDevices: (listener: (devices: DeviceView[]) => void) => () => void;
    onResources: (listener: (resources: ComputerResourcesView) => void) => () => void;
    /** The computers' readings for a task record's Use cell, which the home may refresh less often than other readers' (`task-use-readings.md`). */
    resourcesForUse: () => Promise<ComputerResourcesView>;
    /** What the standing directions said of each computer, for its row. */
    directions: () => Promise<ComputerDirected[]>;
    /** Macs nearby with Remote Login on: `true` looks for another minute, `false` stops. */
    nearby: (watching: boolean) => Promise<NearbyMacsView>;
    /** Macs nearby, whole, whenever the list reads differently. */
    onNearby: (listener: (nearby: NearbyMacsView) => void) => () => void;
    /** Where devices find this Mac. */
    addresses: () => Promise<DeviceAddresses>;
    /** Where devices find this Mac, whole, after it reads differently: a choice, or this Mac's network moving. */
    onAddresses: (listener: (addresses: DeviceAddresses) => void) => () => void;
    /** Built-in Tailscale device status and controls for the home computer. */
    tailscale: () => Promise<TailscaleStatus>;
    tailscaleDevices: () => Promise<DeviceTailscale[]>;
    setTailscale: (enabled: boolean, deviceId?: string) => Promise<TailscaleStatus>;
    logoutTailscale: (deviceId?: string) => Promise<TailscaleStatus>;
    onTailscale: (listener: (status: TailscaleStatus) => void) => () => void;
    onTailscaleDevices: (listener: (devices: DeviceTailscale[]) => void) => () => void;
    /** Built-in Tailscale device status and controls for this controlling computer. */
    localTailscale: () => Promise<TailscaleStatus>;
    setLocalTailscale: (enabled: boolean) => Promise<TailscaleStatus>;
    logoutLocalTailscale: () => Promise<TailscaleStatus>;
    onLocalTailscale: (listener: (status: TailscaleStatus) => void) => () => void;
    /** One of this Mac's own private addresses, or null to take the first. */
    setAddress: (address: string | null) => Promise<DeviceAddresses>;
    /** Remove on an address a window gave this first mate's computer. */
    removeAddedAddress: (address: string) => Promise<DeviceAddresses>;
    /**
     * Try it under the Controlling row: dials the typed address pinned to
     * the first mate's key, and keeps it only when the first mate answered
     * there (docs/view.md, "Out of reach: another address").
     */
    reachAt: (address: string) => Promise<ReachAtAnswer>;
    /** Where a project's next task starts: a computer that runs work by its id, or null for this Mac. */
    runsOn: (repoId: string, deviceId: string | null) => Promise<RepoView>;
    /** What this app is on its Mac: the one holding Firstmate, or controlling another. */
    thisMac: () => Promise<ThisMac>;
    onThisMac: (listener: (thisMac: ThisMac) => void) => () => void;
    /** Joins Firstmate on another Mac with a pasted link; on success the window starts over. */
    join: (link: string) => Promise<JoinOutcome>;
    /** One step of asking the computer at an address for a link over SSH (`inf:devices:join-at`). */
    joinAt: (address: string, options?: JoinAtOptions) => Promise<JoinAtAnswer>;
    /** Joins with the link `joinAt` held, or forgets it. */
    joinHeld: (choice: "join" | "forget") => Promise<JoinOutcome>;
    /** One step of setting the first mate up on the computer at an address over SSH (`inf:devices:home-at`). */
    homeAt: (address: string, options?: HomeAtOptions) => Promise<HomeAtAnswer>;
    /** Cancel: the setup under way at that address stops at its next step. */
    cancelHomeAt: (address: string) => Promise<{ ok: true }>;
    /**
     * Leaves one kept first mate - the one the window shows, or `id` - and
     * keeps every other (docs/view.md, "Several first mates"): leaving the
     * shown one shows the most recently shown other, else this computer's
     * own, else its first launch.
     */
    leave: (id?: string) => Promise<{ ok: true }>;
    /** The first mates this computer keeps, each with whether its live link answers, read fresh as a list opens. */
    firstMates: () => Promise<FirstMatesView>;
    onFirstMates: (listener: (view: FirstMatesView) => void) => () => void;
    /** Shows another kept first mate, or this computer's own (`own`); a refusal says why. */
    showFirstMate: (id: string) => Promise<ShowFirstMateAnswer>;
    /**
     * Takes over as the first mate's computer from the copy this Mac keeps,
     * once confirmed with Touch ID or the password (docs/devices.md, "Taking over"):
     * the shown first mate's, or the kept one `firstMate` names from its row.
     */
    takeOver: (firstMate?: string) => Promise<{ ok: boolean; text: string }>;
    /**
     * Try again on a Mac whose work could not be set up: checks it and sets
     * it up again now (docs/view.md, "A Mac that runs work"); answers once
     * the check is done, and `onThisMac` says what it found.
     */
    setUpWork: () => Promise<{ ok: true }>;
    /**
     * Set up from your first mate's computer, at the first launch
     * (docs/view.md, "Joining"): this computer's addresses, its Remote
     * Login state and check line; its Sharing settings on a Mac; and
     * following along once that computer added this one, while nothing was
     * done here (`followed` false otherwise).
     */
    setUpHere: (reads: SetUpReads) => Promise<SetUpHere>;
    openSharing: () => Promise<{ ok: true }>;
    followAdded: () => Promise<{
      followed: boolean;
      follows: boolean;
      joins: boolean;
      pastes: boolean;
      outside: boolean;
    }>;
    /** Control it from here, once this computer's Can control is on again there (`ThisMac.workFor`). */
    controlFromHere: () => Promise<{ followed: boolean }>;
    /**
     * Fix it on a Mac's row: its window, connected now, checks its work and
     * sets it up again; `asked` is false when no window of it is connected.
     */
    fixWork: (deviceId: string) => Promise<{ asked: boolean }>;
    /**
     * Update app on the row of an app behind this computer's version: that
     * app, connected now, gets this computer's version and starts again on it
     * (docs/devices.md, "Updating the app open there"); `asked` is false when
     * no app of it is connected.
     */
    updateApp: (deviceId: string) => Promise<{ asked: boolean }>;
    /** Each computer that runs work, with what it last said of its own sign-ins. */
    signIns: () => Promise<DeviceSignIns[]>;
    onSignIns: (listener: (devices: DeviceSignIns[]) => void) => () => void;
    onSignIn: (listener: (event: DeviceSignInEvent) => void) => () => void;
  };
  cards: {
    list: () => Promise<Card[]>;
    act: (
      cardId: string,
      actionId: string,
      source: CardActionSource,
      value?: unknown,
      submission?: CardSubmission,
    ) => Promise<InvokeResponse<"inf:cards:act">>;
    minimize: (cardId: string, minimized: boolean) => Promise<{ ok: true }>;
    /**
     * Bring a card forward (docs/card-threads.md, "Moving a card"): a row brings its
     * automation card, and a crewmate's card held for its close-out shows now.
     */
    show: (cardId: string) => Promise<InvokeResponse<"inf:cards:show">>;
    /** Where every open card stands, with the rows an automation card draws (`inf:cards:places`). */
    places: () => Promise<InvokeResponse<"inf:cards:places">>;
    close: (cardId: string, submission?: CardSubmission) => Promise<{ ok: true }>;
    /**
     * A live note's own button: Done or Got it (INF-2794), with the words
     * left in the card's field as act's chrome value carries them.
     */
    noteDone: (
      cardId: string,
      submission?: CardSubmission,
      value?: { answers: CardAnswer[] },
    ) => Promise<{ ok: true }>;
    onCards: (listener: (cards: Card[]) => void) => () => void;
    /** The stage showed the captain this version (offer) of the card. */
    seen: (cardId: string, offerId: string) => Promise<{ ok: true }>;
    seenUpdate: (cardId: string, lifecycleId: string, updateId: string) => Promise<{ ok: true }>;
    /** The card's thread (cards-as-threads phase 1), oldest message first. */
    thread: (cardId: string) => Promise<CardThread>;
    /**
     * Every open card's unsent draft (docs/card-authoring.md, "Unsent picks
     * follow you"), read at each welcome; absent on an older preload.
     */
    drafts?: () => Promise<CardDraft[]>;
    /** What a review button's model menu lists (docs/delivery-rigor.md, "Choosing the model that reviews"); absent on an older preload. */
    reviewModels?: (cardId: string, actionId: string) => Promise<ReviewModels>;
    /** What this window changed in one card's draft since it last heard it at `change.since`. */
    draft?: (cardId: string, change: CardDraftChange) => Promise<CardDraftChanged>;
    /** The card a click on its notification asked this window to open, once; null for none. */
    takeNotified: () => Promise<{ cardId: string | null }>;
    /** A click on a card's notification: take which card with `takeNotified`. */
    onNotified: (listener: () => void) => () => void;
    /** A closed card as the captain last saw it; null while it is open or unknown. */
    past: (cardId: string) => Promise<PastCard | null>;
    /** Bring a closed card forward as the read-only past card (the shared show-card door). */
    showPast: (cardId: string) => Promise<PastCard>;
    /**
     * Open the page a card's live attachment names from its task's project
     * in that task's own browser, on the captain's click: the browser it
     * opened in, or a refusal in words.
     */
    openPage: (cardId: string) => Promise<{ refusal?: string; browser?: TaskBrowserHandle }>;
    /**
     * A card's kept data file by its minted name, the text its frame asks
     * the bridge for (docs/card-authoring.md, "Data by reference"); a name
     * the home did not mint is refused.
     */
    data: (name: string) => Promise<{ contentType: "application/json"; data: string }>;
    /**
     * A piece of a card's kept binary file by its minted name, base64, with
     * the whole file's size: what its frame asks the bridge for
     * (docs/card-authoring.md, "Code and binary files by reference").
     */
    library: (
      name: string,
      offset: number,
      length: number,
    ) => Promise<{ size: number; data: string }>;
    /**
     * Save a file the card carries into this computer's Downloads, on the
     * captain's click: the name it took there and its full path, or a
     * refusal in words thrown as an error.
     */
    saveFile: (cardId: string, fileId: string) => Promise<CardFileSaved>;
    /**
     * The picture viewer's Save to Downloads: the picture or recording shown,
     * as its own file named for `name`, into this computer's Downloads.
     */
    savePicture: (name: string, source: PictureSaveSource) => Promise<CardFileSaved>;
    /**
     * View on a card file's row: opens the file in the app's own viewer,
     * judged by its own first bytes, or says why it opened none.
     */
    viewFile: (cardId: string, fileId: string) => Promise<FileViewAnswer>;
    /** A PDF's piece, base64, for its view's frame. */
    viewPiece: (viewId: string, offset: number) => Promise<string>;
    /** The viewer closed: its view answers nothing from now on. */
    closeView: (viewId: string) => Promise<{ ok: true }>;
    /** Save all: every named file into one new Downloads folder named `name` (the task's title). */
    saveFiles: (cardId: string, fileIds: string[], name: string) => Promise<CardFilesSaved>;
    /** Only this computer's saved display names, and a folder if Save all made one. */
    savedFiles: (cardId: string, fileIds: string[]) => Promise<SavedCardFiles>;
    /** Open a locally saved card file, or its Save all folder when fileId is null. */
    openSavedFile: (cardId: string, fileId: string | null) => Promise<OpenCardFileResult>;
    /** Save all on a task's Files tab: every named file of its cards into one new Downloads folder named `name`. */
    saveTaskFiles: (taskId: string, files: TaskFileRef[], name: string) => Promise<CardFilesSaved>;
    /** The folder Save all made for exactly these files of the task, if this computer's window made one. */
    savedTaskFiles: (taskId: string, files: TaskFileRef[]) => Promise<SavedCardFiles>;
    /** Open the folder Save all made for the task's files. */
    openTaskFolder: (taskId: string) => Promise<OpenCardFileResult>;
    /**
     * A proof log a merge card names, by its kept file name, for the log
     * reader: its kind and its text as base64 (docs/card-authoring.md "Proof
     * logs"). A view asks the home for it.
     */
    log: (fileName: string) => Promise<{ contentType: string; data: string }>;
    /**
     * A card's own picture by its minted name, as base64: what the window draws
     * the captain's marks on before a reply carries the marked picture
     * (docs/card-threads.md, "Pointing at a place"). A name the home did not
     * mint is refused.
     */
    picture: (name: string) => Promise<InvokeResponse<"inf:cards:picture">>;
    /** The captain's reply, verbatim; the core routes it to the card's author. */
    reply: (
      cardId: string,
      payload:
        | string
        | {
            text?: string;
            files?: Array<{ text: string }>;
            answers?: CardAnswer[];
            images?: Array<{
              mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
              data: string;
            }>;
            focusedProjectId?: string;
            allProjects?: true;
          },
      submission?: CardSubmission,
    ) => Promise<CardThread>;
    onThread: (listener: (thread: CardThread) => void) => () => void;
    /** A card's draft another window changed (`inf:cards:draft`). */
    onDraft?: (listener: (draft: CardDraft) => void) => () => void;
  };
  events: {
    on: (listener: (event: FmEvent) => void) => () => void;
  };
  feed: {
    /** The persisted recent activity lines, oldest first (P10). */
    recent: () => Promise<FeedLine[]>;
  };
  crew: {
    /** Live strip counts; live updates ride inf:event crew_counts. */
    counts: () => Promise<CrewCounts>;
  };
  /**
   * The task protocol (task-system P3): reads. The record's lifecycle
   * toggles are `task.run`; every other write is a conversation.
   */
  tasks: {
    /**
     * The live board a client resyncs from; live updates ride onBoard.
     * `{ closed: false }` reads it without its closed rows (`boardWithoutClosed`).
     */
    board: (read?: TaskBoardRead) => Promise<TaskBoard>;
    /** One record in full: view, intent, brief, outcome, timeline, asks. */
    detail: (taskId: string) => Promise<TaskDetail>;
    /** The captain opened a filing's record. Clears its new mark. */
    opened: (taskId: string) => Promise<{ opened: boolean }>;
    /** One call's whole result in the Crewmate tab, by the ref its line carries. */
    crewmateResult: (taskId: string, ref: string) => Promise<CrewResultText | null>;
    /** One picture a call's result holds in the Crewmate tab, by its ref. */
    crewmatePicture: (taskId: string, ref: string) => Promise<CrewPicture | null>;
    /** The one hidden value a press asks for; null when it is no longer kept (docs/private-details.md). */
    secret: (taskId: string, ask: SecretAsk) => Promise<ShownSecret | null>;
    onBoard: (listener: (board: TaskBoard) => void) => () => void;
    /**
     * The same validated board as `onBoard`, as its JSON text. A string
     * crosses the preload bridge as one value, where a board object is
     * copied value by value on the renderer's main thread - the app's read
     * executor takes this one, parses it once and shares it.
     */
    onBoardJson: (listener: (board: string) => void) => () => void;
    /** Every board change after the first push; `applyTaskBoardDelta` folds one onto a board. */
    onBoardDelta: (listener: (delta: TaskBoardDelta) => void) => () => void;
  };
  /**
   * A task's own browser, as the captain watches it (docs/task-browser.md,
   * "The view"). Its fact rides `tasks.detail`.
   */
  browser: {
    /** Pictures of the task's page start coming to `onFrame`; false when it has no browser here. */
    watch: (taskId: string) => Promise<{ watching: boolean }>;
    unwatch: (taskId: string) => Promise<{ ok: true }>;
    onFrame: (listener: (frame: TaskBrowserFrame) => void) => () => void;
    /** Stop browser: its pages, history and site data go. */
    stop: (taskId: string) => Promise<TaskBrowserCommandResult>;
    /** Open again: a fresh browser at the stopped one's last page, signed in only where the task may use a kept sign-in. */
    reopen: (taskId: string) => Promise<TaskBrowserCommandResult>;
    /** What the page's outline names on screen now, for Point at; read once and nothing is recorded. */
    places: (taskId: string) => Promise<TaskBrowserPlaces>;
    /** Take control of the browser the view shows, once the crewmate's command finishes. */
    take: (taskId: string, handle: TaskBrowserHandle) => Promise<TaskBrowserCommandResult>;
    /** The captain's answer to what the page asks: Allow once or Use passkey, Not now, or Show Chrome window for a passkey let run. */
    ask: (
      taskId: string,
      handle: TaskBrowserHandle,
      id: number,
      answer: TaskBrowserAskAnswer,
    ) => Promise<TaskBrowserCommandResult>;
    /** Return control: the crewmate is woken once to take a fresh look; `remember` saves the site's sign-in. */
    return: (
      taskId: string,
      handle: TaskBrowserHandle,
      options?: TaskBrowserReturn,
    ) => Promise<TaskBrowserCommandResult>;
    /** The signed-in sites each computer keeps, for Settings; `available` false where there are no task browsers. */
    signIns: () => Promise<SavedSignInsView>;
    /** The rule for the shown site: later tasks use it without asking, or ask; `deviceId` names a computer that runs work. */
    allowAutomaticSignIn: (
      site: string,
      id: string,
      automatic: boolean,
      deviceId?: string,
    ) => Promise<TaskBrowserCommandResult>;
    /** Remove a signed-in site: that computer's kept profile signs it out. */
    removeSignIn: (site: string, deviceId?: string) => Promise<TaskBrowserCommandResult>;
    /** Remove every sign-in a computer keeps, listed or not: its kept profile signs out of every site. */
    removeAllSignIns: (deviceId?: string) => Promise<TaskBrowserCommandResult>;
    /** The captain's private sites list, for Settings; `available` false where there are no task browsers. */
    privateSites: () => Promise<PrivateSitesView>;
    /** Add a name or suffix the captain typed or allowed on the app's card. */
    addPrivateSite: (site: string) => Promise<PrivateSiteChange>;
    removePrivateSite: (site: string) => Promise<PrivateSiteChange>;
    /** The list, whole, after every change at the home (a card's links follow it). */
    onPrivateSites: (listener: (view: PrivateSitesView) => void) => () => void;
    /** The captain's own pointer, keys and pasted text, while he has control; recorded nowhere. */
    input: (taskId: string, input: TaskBrowserInput) => Promise<TaskBrowserInputResult>;
    /** The room the maximized view gives the watched page, or null to give it back its own size. */
    size: (taskId: string, size: TaskBrowserSize | null) => Promise<{ ok: true }>;
  };
  projects: {
    /** Scratch plus every project the managed repositories belong to, with live counts. */
    list: () => Promise<ProjectView[]>;
    /** Name a project of several repositories; one of one is named with its repository. */
    rename: (projectId: string, name: string) => Promise<{ id: string; name: string }>;
    /** Add, edit or remove one of a project's tags (docs/task-tags.md). */
    tags: (change: ProjectTagChange) => Promise<ProjectTagChangeResult>;
    /** Each project's Check existing tasks, or the one named, counted for these tags. */
    tagChecks: (read?: TagCheckRead) => Promise<TagCheckView[]>;
    /** Start or stop a project's Check existing tasks. */
    tagCheck: (change: TagCheckChange) => Promise<TagCheckView>;
    /** Ask the first mate to suggest tags for a project that has none (docs/task-tags.md). */
    suggestTags: (request: TagSuggestionRequest) => Promise<TagSuggestionResult>;
  };
  quota: {
    snapshot: () => Promise<QuotaSnapshotView | null>;
    refresh: () => Promise<QuotaSnapshotView | null>;
    /** Subscriptions opened: an allowance read only on a press is read now. */
    opened: () => Promise<QuotaSnapshotView | null>;
    models: () => Promise<ModelsCatalogView | null>;
    onSnapshot: (listener: (snapshot: QuotaSnapshotView) => void) => () => void;
  };
  settings: GenerationSettingsApi & {
    getRouting: () => Promise<RoutingSettings>;
    setRouting: (settings: RoutingSettings) => Promise<RoutingSettings>;
    getFirstmateModel: () => Promise<PiModelRefView | null>;
    setFirstmateModel: (model: PiModelRefView | null) => Promise<PiModelRefView | null>;
    getFirstmateAccount: () => Promise<string | null>;
    setFirstmateAccount: (accountId: string | null) => Promise<string | null>;
    /**
     * The dev-only local seat (roadmap 1.7): the same choice the environment
     * variables make, from Settings. A packaged build answers
     * `available: false` (no section renders) and refuses the write.
     */
    getLocalOrchestrator: () => Promise<LocalOrchestratorView>;
    setLocalOrchestrator: (setting: LocalOrchestratorSetting) => Promise<LocalOrchestratorView>;
    onDictation: (listener: (setting: DictationSettings) => void) => () => void;
    getDictation: () => Promise<DictationSettings>;
    setDictation: (setting: DictationSettings) => Promise<DictationSettings>;
    getRunbooks: () => Promise<RunbookView[]>;
    runbookFiles: (id?: string) => Promise<string[]>;
    readRunbook: (
      id: string | undefined,
      file: string,
      offset: number,
    ) => Promise<InvokeResponse<"inf:runbooks:read">>;
    openRunbooksFolder: () => Promise<{ ok: true }>;
    viewRunbook: (id: string) => Promise<{ ok: true }>;
    setRunbook: (id: string, enabled: boolean) => Promise<RunbookView[]>;
    /** Applies a project runbook's waiting change at the commit shown. */
    applyRunbook: (id: string, commit: string) => Promise<RunbookView[]>;
    /** The panels repositories' own folders bring, by project. */
    getProjectPanels: () => Promise<ProjectPanelView[]>;
    setProjectPanel: (id: string, enabled: boolean) => Promise<ProjectPanelView[]>;
    /** Applies a project panel's waiting change at the commit shown, or puts its add card up when it asks for more. */
    applyProjectPanel: (id: string, commit: string) => Promise<ProjectPanelView[]>;
    removeRunbook: (id: string) => Promise<RunbookView[]>;
    /** Starts the task that shares one of the captain's own panels or runbooks, or takes its listing back (docs/listing-share.md). */
    share: (item: ShareRequest) => Promise<ShareStart>;
    /** What the public list says of an added panel or runbook changed. */
    onAddedChange: (listener: () => void) => () => void;
    /** The panels added from elsewhere, with what the public list last said of each. */
    getAddedPanels: () => Promise<AddedPanelView[]>;
    removeAddedPanel: (id: string) => Promise<AddedPanelView[]>;
    /** Asks for the newest listed version of an added panel or runbook. */
    updateAdded: (id: string) => Promise<AddedUpdateAnswer>;
    /** Turns back on an added panel or runbook a harmful withdrawal stopped. */
    turnAddedOn: (id: string) => Promise<{ ok: true }>;
    getPersonalResources: () => Promise<boolean>;
    setPersonalResources: (enabled: boolean) => Promise<boolean>;
    /** The app's own cost limit for each task (docs/usage.md, "The cost limit"). */
    getCostLimit: () => Promise<AppCostLimitView>;
    setCostLimit: (limit: CostLimit) => Promise<AppCostLimitView>;
    /** The reporting connection the person adds (docs/usage-report.md). */
    getUsageConnection: () => Promise<UsageConnectionView>;
    saveUsageConnection: (input: UsageConnectionSave) => Promise<UsageConnectionSaved>;
    removeUsageConnection: () => Promise<UsageConnectionView>;
    /** Why the home's last Wrapped read of a period failed (docs/usage.md, "Wrapped"). */
    getUsageWrappedRefusal: (query: UsageWrappedQuery) => Promise<UsageWrappedRefusal>;
    /** The person's Crew actions pick and what the policy allows (docs/managed-policy.md). */
    getCrewActions: () => Promise<CrewActionsView>;
    setCrewActions: (pick: ApprovalMode) => Promise<CrewActionsView>;
    /** The person's own hooks for crew work (docs/hooks.md). */
    getHooks: () => Promise<HooksView>;
    changeHooks: (change: HooksChange) => Promise<HooksView>;
    /** A file a listed hook names, by the hook's id and the file's fingerprint. */
    readHookFile: (id: string, sha256: string) => Promise<HookFileText>;
    /** Where long conversations summarize (Settings → Intelligence; INF-6693). */
    getSummaryPoint: () => Promise<SummaryPointView>;
    setSummaryPoint: (point: SummaryPoint) => Promise<SummaryPointView>;
    getWebSearch: () => Promise<WebSearchView>;
    setWebSearch: (row: WebSearchRow, allowed: boolean) => Promise<WebSearchView>;
    /** Keeps the key in Secrets and adds the service to the Web search list. */
    addWebSearchService: (service: SearchService, key: string) => Promise<WebSearchAdded>;
    removeWebSearchService: (service: SearchService) => Promise<WebSearchView>;
    getNotifications: () => Promise<boolean>;
    setNotifications: (enabled: boolean) => Promise<boolean>;
    getAppearance: () => Promise<Appearance>;
    setAppearance: (appearance: Appearance) => Promise<Appearance>;
    /** Removes one own style or theme from the one list, so from every computer. */
    removeOwn: (removal: OwnListRemoval) => Promise<OwnList>;
    /** How the app is arranged: today, which rail panels are collapsed. */
    getLayout: () => Promise<Layout>;
    /** `move` names the one panel the captain moved, for the Activity line. */
    setLayout: (layout: Layout, move?: LayoutMove) => Promise<Layout>;
    /**
     * The host-owned switch over the captain's own panels (Step 5). Off
     * unmounts every one of them and stops their server modules; the
     * reason the app gives for them being off is the core's, so only
     * `enabled` crosses.
     */
    setPanels: (enabled: boolean) => Promise<PersonalPanels>;
    /** All of it, as the one value the host applies; pushed on every write. */
    getPreferences: () => Promise<ShellPreferences>;
    onPreferences: (listener: (preferences: ShellPreferences) => void) => () => void;
    /**
     * The two switches (roadmap 1.4): what may leave this machine for us.
     * Diagnostics - the allowlisted anonymous events with an anonymous
     * install ID (`src/shared/diagnostics.ts`) - is on by default and sends
     * nothing until the person has been shown it once (the first-launch
     * notice or the viewer); contribution is off. The preview is that
     * payload, before and after a send; the ask is the one-time question
     * at local-model enablement, answered once.
     */
    getSharing: () => Promise<SharingView>;
    setSharing: (channel: SharingChannel, enabled: boolean) => Promise<SharingView>;
    markSharingViewed: (channel: SharingChannel) => Promise<SharingView>;
    sharingPreview: () => Promise<SharingPreview>;
    answerSharingAsk: (answer: SharingAskAnswer) => Promise<SharingView>;
    onSharing: (listener: (view: SharingView) => void) => () => void;
  };
  models: {
    /** Re-read model/use/readiness state after any confirmed model mutation. */
    onChanged: (listener: () => void) => () => void;
    available: () => Promise<PiModelRefView[]>;
    /**
     * Check for new models: one account's model list read now, with no model
     * turn, on the computer that runs work `deviceId` names, else this home.
     */
    check: (accountId: string, deviceId?: string) => Promise<ModelCheck>;
    /** The slot-first Settings board. */
    slots: () => Promise<ModelSlotsView>;
    /** Adds or removes one slot from an offering's membership; returns the refreshed view. */
    setSlotMembership: (key: string, slot: Slot, on: boolean) => Promise<ModelSlotsView>;
    setSpeed: (key: string, speed: CrewSpeed) => Promise<ModelSlotsView>;
    setReasoning: (
      key: string,
      slot: Slot,
      level: ReasoningChoice | null,
    ) => Promise<ModelSlotsView>;
    /** Persistent goes as its own request, so a home that knows none refuses it rather than misreading it. */
    setPersistentReasoning: (key: string, slot: Slot) => Promise<ModelSlotsView>;
    /** Reset offerings to the starter map; omit providerId for every provider. */
    resetSlots: (providerId?: string) => Promise<ModelSlotsView>;
    /**
     * The Decisions group (S7b): which model answers typed decisions, and
     * each native option's state. Never a key - it has its own write-only
     * call, and no call here returns one.
     */
    decisions: () => Promise<DecisionsView>;
    setDecisions: (decisions: DecisionsSettings) => Promise<DecisionsView>;
    setDecisionKey: (id: DecisionModelId, key: string) => Promise<DecisionsView>;
    removeDecisionKey: (id: DecisionModelId) => Promise<DecisionsView>;
    /** One decision model use switched; `approve` only after the person agreed in the consent dialog. */
    setDecisionUse: (request: DecisionUseRequest) => Promise<DecisionsView>;
    /** Live voice models (docs/live-voice.md): the pick and the list; the Gemini key is write-only. */
    liveVoice: () => Promise<LiveVoiceView>;
    setLiveVoice: (sent: LiveVoiceSet) => Promise<LiveVoiceView>;
    setLiveVoiceStyle: (sent: LiveVoiceStyleSet) => Promise<LiveVoiceView>;
    /** Hear it (docs/live-voice/hear-it.md): the kept sample, or a new one the voice reads now. */
    hearLiveVoice: (pick: LiveVoicePick) => Promise<LiveVoiceSample>;
    setLiveVoiceKey: (key: string) => Promise<LiveVoiceView>;
    removeLiveVoiceKey: () => Promise<LiveVoiceView>;
  };
  update: {
    status: () => Promise<UpdateStatus>;
    /** Check for updates: the release source now, past the saved answer. */
    check: () => Promise<UpdateStatus>;
    setChannel: (channel: UpdateChannel) => Promise<UpdateStatus>;
    openReleasePage: () => Promise<{ ok: true }>;
    install: (options?: UpdateInstallOptions) => Promise<UpdateInstallResult>;
    /** Update later: lets an update go while it saves the crew's work. */
    later: () => Promise<UpdateStatus>;
    /** Turn off updates with no password (`inf:update:password-free-off`). */
    passwordFreeOff: () => Promise<UpdateStatus>;
    /** A paired view started this computer's update (`inf:update:asked`): its name. */
    onAsked: (listener: (asked: UpdateAsked) => void) => () => void;
    /**
     * Whether this window holds words not yet sent: an app following its
     * home's version waits to start again while one does (docs/view.md,
     * "Following the home's version").
     */
    unsent: (holds: boolean) => Promise<{ ok: true }>;
    /**
     * The first mate's computer's own update, read and started from this Mac
     * while it controls that one (docs/view.md, "Updating the first mate's
     * computer"); asked only where `thisMac` says `homeUpdates`.
     */
    home: {
      status: () => Promise<HomeUpdate>;
      install: (options?: UpdateInstallOptions) => Promise<HomeUpdate>;
      later: () => Promise<HomeUpdate>;
      /** Reads the first mate's computer's release source now (`home-update-check.md`). */
      check: () => Promise<HomeUpdate>;
      /** Sets the first mate's computer's update channel, which every computer follows. */
      setChannel: (channel: UpdateChannel) => Promise<HomeUpdate>;
    };
  };
  /** The release notes the app showed (docs/release-notes.md "Reading a note again"). */
  releaseNotes: {
    list: () => Promise<ReleaseNotesView>;
    /** Brings a shown note forward: the one for `version`, or else the newest that listed changes. */
    show: (version: string | null) => Promise<ShownReleaseNote & { open: boolean }>;
    onChange: (listener: (view: ReleaseNotesView) => void) => () => void;
  };
  /** The public list of shared panels and runbooks, as the first mate's computer keeps it; `fresh` asks for it again first. */
  listings: ListingsApi;
  /** The star on the project, for Settings → Community (docs/release-notes.md "The star ask"). */
  star: {
    get: () => Promise<StarView>;
  };
  /** Cards shared as links (docs/card-links.md): the first mate's computer builds, seals and sends each copy. */
  cardLinks: {
    get: () => Promise<CardLinksView>;
    card: (cardId: string) => Promise<CardShareState>;
    preview: (
      cardId: string,
      choices: ShareChoices | null,
      look: ShareLook,
    ) => Promise<SharePreviewResult>;
    /** The picture and title the card's link would show in posts and chats, drawn on the first mate's computer. */
    post: (cardId: string, choices: ShareChoices, look: ShareLook) => Promise<LinkPost>;
    /** Keeps the switch's state for the next link. */
    postSwitch: (on: boolean) => Promise<{ ok: true }>;
    create: (cardId: string, choices: ShareChoices, look: ShareLook) => Promise<CardLinkResult>;
    update: (linkId: string, choices: ShareChoices, look: ShareLook) => Promise<CardLinkResult>;
    end: (linkId: string) => Promise<CardLinkEndResult>;
    showDecision: (linkId: string, on: boolean) => Promise<CardLinkResult>;
    onChange: (listener: (view: CardLinksView) => void) => () => void;
    /** Votes and notes people left on a card's links; strangers' words, drawn as text. */
    inputCounts: () => Promise<CardLinkInputCounts>;
    input: (cardId: string) => Promise<CardLinkInput>;
    removeNote: (cardId: string, noteId: string) => Promise<CardLinkNoteRemoved>;
    onInput: (listener: (counts: CardLinkInputCounts) => void) => () => void;
  };
  /** The first mate's computer's administrator policy (docs/managed-policy.md). */
  policy: {
    get: () => Promise<ManagedPolicy>;
    onChange: (listener: (policy: ManagedPolicy) => void) => () => void;
    onWorkerChange: (listener: (event: null) => void) => () => void;
  };
  /**
   * The yes at this computer (docs/managed-policy.md, "A yes on this
   * computer"): its own first mate's, answered through its connection, and
   * the work it runs for another first mate's, answered through that run's
   * door. Only the person here answers either.
   */
  localYes: {
    get: () => Promise<LocalYesState>;
    answer: (ask: string, answer: LocalYesAnswer) => Promise<LocalYesState>;
    end: (device?: string) => Promise<LocalYesState>;
    onChange: (listener: (state: LocalYesState) => void) => () => void;
    work: {
      get: () => Promise<LocalYesWorkState>;
      answer: (ask: string, answer: LocalYesAnswer) => Promise<LocalYesWorkState>;
      end: (device?: string) => Promise<LocalYesWorkState>;
      onChange: (listener: (state: LocalYesWorkState) => void) => () => void;
    };
  };
  /** How a Claude Code policy on the first mate's computer sets Claude's mode (docs/harness-policies.md). */
  claudePolicy: {
    get: () => Promise<ClaudeCrewMode | null>;
  };
  presence: {
    get: () => Promise<PresenceSettings>;
    homeLogin: () => Promise<InvokeResponse<"inf:home-login:get">>;
    setHomeLogin: (enabled: boolean) => Promise<InvokeResponse<"inf:home-login:set">>;
    set: (settings: PresenceSettings) => Promise<PresenceSettings>;
  };
  retention: RetentionApi;
  knowledge: {
    /**
     * Whether this build keeps knowledge - an alpha or development build - and
     * whether there is any to show (docs/knowledge.md, "The browser").
     */
    enabled: () => Promise<{ enabled: boolean; held: boolean }>;
  };
  /** A card's camera and microphone, in this window (docs/live-prototype-security.md). */
  capture: {
    begin: (kinds: CaptureKinds) => Promise<CaptureStarted>;
    /** Ends this window's capture, or its wait for a person's answer to macOS. */
    end: () => Promise<{ ok: true }>;
    onEnded: (listener: (ended: { id: number }) => void) => () => void;
  };
  voice: {
    status: () => Promise<VoiceStatus>;
    ensureModel: () => Promise<{ ok: true }>;
    micAccess: () => Promise<{ access: MicAccess }>;
    openMicSettings: () => Promise<{ ok: true }>;
    recognizer: () => Promise<{ where: RecognizerPlace }>;
    warmUp: () => Promise<{ ok: true }>;
    /** Keeps a failure of the window's own recognizer in the voice log. */
    windowFailure: (failure: {
      request: "warm-up" | "transcription";
      message: string;
    }) => Promise<{ ok: true }>;
    transcribe: (audio: Float32Array) => Promise<{ text: string } | { failure: RecognizerFailure }>;
    onProgress: (listener: (progress: VoiceDownloadProgress) => void) => () => void;
    /** Whether calls are offered here (docs/live-voice.md, "Where calls are offered"). */
    callShown: () => Promise<{ shown: boolean }>;
    /**
     * A call with the first mate (docs/live-voice.md): it starts on the
     * picked live voice model with the card in front, hears this window's
     * speech, and says its state and the voice's speech on `onCall`.
     */
    callStart: (input: { cardId?: string }) => Promise<CallStarted>;
    /** A piece of the captain's speech, 16 kHz 16-bit mono as base64. */
    callAudio: (callId: string, pcm: string) => Promise<{ ok: true; heardAt?: number }>;
    callCard: (callId: string, cardId: string | null) => Promise<{ ok: true }>;
    /** What this window's run of a voice move came to (`inf:call:moved`). */
    callMoved: (callId: string, moveId: string, moved: CallMoved) => Promise<{ ok: true }>;
    callEnd: (callId: string) => Promise<{ ok: true }>;
    onCall: (listener: (live: CallLive) => void) => () => void;
    /**
     * One call in every page of this program (docs/live-voice/one-call-in-every-page.md): the call
     * another page holds, its changes, and what this page asks of it; the holder tells how its
     * call stands and hears what other pages, or the mute key, ask.
     */
    sharedCall: () => Promise<SharedCall | null>;
    onSharedCall: (listener: (call: SharedCall | null) => void) => () => void;
    shareCall: (call: SharedCall | null) => Promise<{ ok: true }>;
    askCall: (ask: CallAsk) => Promise<{ ok: true }>;
    onCallAsked: (listener: (ask: CallAsk) => void) => () => void;
  };
  observe: {
    enabled: () => Promise<{ enabled: boolean }>;
    sessions: () => Promise<ObserveSessionSummary[]>;
    detail: (sessionId: string) => Promise<ObserveSessionDetail>;
  };
  /** The plugin host's own needs: the frame vehicle, the read catalog, the fetch seam. */
  plugins: FrameWindowApi & {
    /**
     * Executes one read-catalog entry (src/shared/reads.ts) by name. `grant`
     * is what the plugin host adds from the plugin's manifest (the views a
     * `sql` read may reach); a read without one reaches nothing it grants.
     * `held` names the value the reader holds, for a read that declares it.
     */
    read: <N extends ReadName>(
      name: N,
      args: ReadArgs<N>,
      grant?: ReadGrant,
      held?: string,
    ) => Promise<ReadResult<N>>;
    fetch: (call: MediatedFetchCall) => Promise<MediatedFetchResult>;
    /**
     * Personal extensions (talk-to-personalize Step 2): the snapshot the
     * renderer mounts from, an action call into an extension's `server.ts`,
     * and the extension store. `db` is namespaced by extension id on every
     * call; a panel gets it pre-bound to its own id in its props.
     */
    personal: {
      list: () => Promise<PersonalSnapshot>;
      onSnapshot: (listener: (snapshot: PersonalSnapshot) => void) => () => void;
      /** What the window did with each panel, for `place_panel` and the surfaces list. */
      reportMounts: (mounts: PanelMounts) => Promise<{ ok: true }>;
      /** The captain's Retry on a panel whose background work the app stopped. */
      retry: (extensionId: string, options?: PersonalInvokeOptions) => Promise<boolean>;
      /** The captain's Update panel on a panel whose background work the app refused. */
      update: (extensionId: string) => Promise<boolean>;
      /** The status mark's Allow on a project's panel whose newer version asks for more: puts up its add card. */
      allow: (extensionId: string) => Promise<boolean>;
      /** The captain's Ask the first mate on a panel whose reads keep failing. */
      askFirstmate: (extensionId: string) => Promise<boolean>;
      /**
       * The captain's first press in a panel's page, as the window counts their
       * gestures in a frame: its pages may start sound from their next load on.
       */
      pressed: (extensionId: string) => Promise<boolean>;
      /** The captain's Remove of their own or an added panel, after its question. */
      offPanels: () => Promise<OffPanel[]>;
      remove: (extensionId: string, confirmed?: OffPanel) => Promise<PanelRemoveAnswer>;
      /** The captain's Ask again on a panel's integration call waiting on him or turned down. */
      askAgain: (extensionId: string, integration: string, action: string) => Promise<boolean>;
    };
    /** A panel drawing's call on its integrations, over what its manifest names. */
    integrations: (
      extensionId: string,
      request: PanelIntegrationsRequest,
      options?: PersonalInvokeOptions,
    ) => Promise<PanelIntegrationsResponse>;
    /**
     * A panel's change of a setting its manifest's `actions` grant names, on
     * the captain's press in it (docs/ui-plugins.md, "Changing settings").
     */
    changeSetting: (
      extensionId: string,
      action: string,
      value: Record<string, unknown>,
    ) => Promise<{ ok: true } | { ok: false; text: string }>;
    /**
     * A panel page's Show on a file its server kept (`PanelProps.files.show`,
     * docs/personal-panels.md "Files a panel shows"): opens it in the app's
     * own viewer, judged by its own first bytes, or says why it opened none.
     * Its pieces and Close are the card viewer's (`cards.viewPiece`, `cards.closeView`).
     */
    viewKeptFile: (extensionId: string, fileId: string) => Promise<FileViewAnswer>;
    /** The viewer's Save to Downloads on a panel's kept file, never over another file. */
    saveKeptFile: (extensionId: string, fileId: string) => Promise<CardFileSaved>;
    invoke: (
      extensionId: string,
      action: string,
      input?: unknown,
      options?: PersonalInvokeOptions,
    ) => Promise<PersonalInvokeResult>;
    db: {
      request: (request: PersonalStoreRequest) => Promise<PersonalStoreResponse>;
      onChange: (listener: (change: PersonalStoreChange) => void) => () => void;
    };
  };
};
