import { join, sep } from "node:path";
import { LOCAL_DOOR_FOLDER } from "../shared/connection";
import { PHONE_DOOR_FOLDER } from "../shared/phoneLink";

/** The personal workspace's fleet-root name; the repo registry refuses it for anything else. */
export const PERSONAL_WORKSPACE_NAME = "personal";

/**
 * Where a task browser's download that holds a key stays whole for the
 * captain, in the task's evidence folder (docs/task-browser.md, "A key in a
 * download"). Inside that folder it crosses with the task when the task
 * moves to another computer: a site shows many keys once, so a lost
 * original could not be had again.
 */
export const HELD_DOWNLOADS_DIR = ".held-downloads";

/**
 * Every app-scoped location under Electron's userData dir. Pi is pointed
 * exclusively at these paths - it never reads ~/.pi (docs/architecture.md
 * section 5).
 */
export type AppPaths = {
  userData: string;
  /** Provider credentials (0600) and custom model definitions. */
  authDir: string;
  authPath: string;
  modelsPath: string;
  /** The account-keyed store matrix: accounts/<providerId>/<accountId>/. */
  accountsDir: string;
  /**
   * The app's own sign-ins where projects live (git integration PR 1.2):
   * one 0700 directory per host, never the account vault's tree.
   */
  forgesDir: string;
  /**
   * Integrations' own settings (docs/integrations.md): one 0700 folder
   * written only by `IntegrationsService`; no sign-in is kept there.
   */
  integrationsDir: string;
  /**
   * Pairing (docs/devices.md): the home's key and the list of paired
   * devices, 0700 with every file 0600, written only by `DevicePairing`.
   */
  devicesDir: string;
  /**
   * The website sign-ins the captain saved on this Mac for task browsers
   * (docs/task-browser.md, "Signed-in sites"): 0700, one 0600 file per site,
   * written only by `WebSignIns`.
   */
  webSignInsDir: string;
  /**
   * The captain's private sites list for task browsers on every computer
   * (docs/task-browser.md, "Private sites"): one 0600 file, written only by
   * `PrivateSites`.
   */
  privateSitesFile: string;
  /**
   * The freeze recorder's bounded record (docs/freeze-recorder.md): one
   * JSON line per main thread stall, written only by its watchdog thread.
   */
  freezeRecordPath: string;
  /**
   * The freeze recorder's per-version tally (docs/freeze-recorder.md, "The
   * per-version tally"): every stall of each installed version, written
   * only by the main thread.
   */
  freezeTallyPath: string;
  /**
   * The freeze recorder's minute pass record (docs/freeze-recorder.md, "The
   * minute pass's steps"): one JSON line per pass with each step's timing,
   * written only by its watchdog thread.
   */
  passRecordPath: string;
  /**
   * The freeze recorder's memory reading (docs/freeze-recorder.md, "The
   * memory reading"): one JSON line per reading of the main process's memory.
   */
  memoryRecordPath: string;
  /**
   * The panels' log (docs/personal-panels.md, "The panel log"): every line a
   * panel's code logs or prints and the host's own lines about panels,
   * appended only by `PanelLog`, moved aside to `panels.old.log` past its
   * bound.
   */
  panelLogPath: string;
  /**
   * The voice log (docs/architecture.md section 8, "Where speech runs"):
   * where this computer transcribes and what it read to decide, and each
   * failure of the speech library, the voice helper or a request. Never
   * audio or words; appended only by the main process's `PanelLog` for it,
   * moved aside to `voice.old.log` past its bound; never sent.
   */
  voiceLogPath: string;
  /** Each Claude sign-in renewal on this computer, newest last (`claudeRenewalRecord.ts`); never sent. */
  claudeRenewalRecordPath: string;
  /** Each failed try at a direct Mac copy's update on this computer, newest last (`macUpdateFailures.ts`); never sent. */
  updateFailureRecordPath: string;
  /** The call traces on the first mate's computer (`callTrace.ts`), kept a week; never sent. */
  callTracesDir: string;
  /**
   * What Hear it played (docs/live-voice/hear-it.md): one file of a voice
   * reading the app's own line for each voice and pace, written only by
   * `VoiceSamples`, so hearing one again costs nothing.
   */
  voiceSamplesDir: string;
  /**
   * The task channel's keys (docs/axi-commands.md, "The channel"): 0700,
   * one 0600 file per task granted a command, emptied each time the app
   * opens and closes the channel, written only by `AxiChannel`.
   */
  taskChannelDir: string;
  /**
   * The app's git endpoint (docs/forge.md, "Crew git through the app"):
   * 0700, its keys in `keys/` (one 0600 file per task, emptied at each
   * open) and `created.json`, the branches each open task created through
   * it, written only by `GitEndpoint`.
   */
  gitEndpointDir: string;
  /**
   * The phone's door (docs/devices.md, "A phone that joins by its address"):
   * 0700, its loopback address and key in two 0600 files, emptied each time
   * the app opens and closes the door, written only by `PhoneDoor`. Its name
   * is `PHONE_DOOR_FOLDER`, where the phone's fixed command looks.
   */
  phoneDoorDir: string;
  /**
   * The local door (docs/connection.md, "The local door"): 0700, the
   * connection's loopback address, the pin of the door's own TLS key and a
   * key in three 0600 files, written each time the connection starts and removed when it
   * closes, only by the connection. The window on this computer reads them.
   */
  localDoorDir: string;
  /** Pi's agentDir: app-scoped config root, never ~/.pi/agent. */
  piAgentDir: string;
  /** Per-crewmate session dirs: crewmates/<taskId>/sessions/. */
  crewmatesDir: string;
  /** Worktree-per-task area (decision D-8). */
  worktreesDir: string;
  /**
   * Retired worktrees awaiting deletion: moved here in one rename so a
   * settle never waits on deleting the tree; emptied in the background.
   */
  worktreeTrashDir: string;
  /**
   * Kept working files: a closed task's evidence, temporary folder and other
   * crewmate leftovers, moved here instead of deleted while the person keeps
   * them longer than a week (docs/task-retention.md, "Keeping working files
   * longer"). One folder per task key; never the task's record, and not the
   * kept running jobs' `kept/`.
   */
  keptFilesDir: string;
  /**
   * Warm working copies between tasks (the worktree pool): a closed task's
   * tree, saved and reset clean with its dependencies kept, parked here
   * until the next task on the same repository takes it. Same volume as
   * the worktrees area, so parking and taking one are renames.
   */
  worktreePoolDir: string;
  /** Same volume as the worktrees area, since a clone cannot cross disks (`workspace/worktreeSeeds.ts`). */
  worktreeSeedsDir: string;
  /**
   * The app-owned fleet root: the canonical home/index for every managed
   * repo. Clone/init create real directories here; adopt links an in-place
   * external repo from here.
   */
  fleetDir: string;
  /**
   * The personal workspace (talk-to-personalize Step 2): a git repo the app
   * seeds and keeps healthy, holding the captain's personal extensions. It
   * sits in the fleet root so it is a project like any other, under a name
   * the repo registry reserves for it.
   */
  personalWorkspaceDir: string;
  /** Compiled personal-extension modules, content-addressed, served to panel frames. */
  personalCacheDir: string;
  /**
   * The files the captain's own panels keep for their pages to show
   * (docs/personal-panels.md, "Files a panel shows"): a folder per panel.
   */
  panelFilesDir: string;
  /**
   * The installed plugins (one plugin vehicle, Phase A): one directory per
   * plugin the captain consented to, pinned at install. The app writes it
   * only through the installer; nothing an installed plugin ships runs in
   * the core or the main process.
   */
  pluginsDir: string;
  /** Installs waiting on the captain's consent card, one directory per plugin id. */
  pluginsStagingDir: string;
  /**
   * An installed panel's compiled graph, content-addressed like the personal
   * cache. The frame realm (Phase A item 4) serves it, as it does every panel.
   */
  installedCacheDir: string;
  /** The public list of shared panels and runbooks as last read, written only by `ListingIndex`. */
  listingsFile: string;
  /** The app-managed default local-only repo for repo-less tasks. */
  defaultWorkspaceDir: string;
  /** The Firstmate agent's neutral cwd - never a project or worktree. */
  firstmateHomeDir: string;
  /** The Firstmate agent's rolling session dir (captain decision Q4). */
  firstmateSessionsDir: string;
  /** The Claude-served seat's own transcript copies and sidecars (W1 S6). */
  firstmateClaudeDir: string;
  /**
   * The Antigravity-served seat's own folder for the program (its
   * `--gemini-dir`): its custom agent, its tool server's config with the
   * key, and the program's own copy of the conversation.
   */
  firstmateAntigravityDir: string;
  /** The supervision session's neutral cwd (design B) - never a project. */
  supervisionHomeDir: string;
  supervisionSessionsDir: string;
  /** Full text spilled here when a message-length cap truncates it (capWithOverflow). */
  overflowDir: string;
  /** Message-owned copies of an accepted message's pictures (`src/core/attachments.ts`). */
  attachmentsDir: string;
  /**
   * The experimental knowledge collection (docs/knowledge.md): its own
   * database, opened only by an alpha or development build. A stable build
   * never opens, reads or deletes it.
   */
  knowledgeDir: string;
};

export function appPathsFor(userData: string): AppPaths {
  return {
    userData,
    authDir: join(userData, "auth"),
    authPath: join(userData, "auth", "auth.json"),
    modelsPath: join(userData, "auth", "models.json"),
    accountsDir: join(userData, "accounts"),
    forgesDir: join(userData, "forges"),
    integrationsDir: join(userData, "integrations"),
    devicesDir: join(userData, "devices"),
    webSignInsDir: join(userData, "web-sign-ins"),
    privateSitesFile: join(userData, "private-sites.json"),
    freezeRecordPath: join(userData, "freezes.jsonl"),
    freezeTallyPath: join(userData, "freeze-tally.json"),
    passRecordPath: join(userData, "minute-passes.jsonl"),
    memoryRecordPath: join(userData, "memory.jsonl"),
    panelLogPath: join(userData, "logs", "panels.log"),
    voiceLogPath: join(userData, "logs", "voice.log"),
    claudeRenewalRecordPath: join(userData, "logs", "claude-renewals.jsonl"),
    updateFailureRecordPath: join(userData, "logs", "update-failures.jsonl"),
    callTracesDir: join(userData, "logs", "call-traces"),
    voiceSamplesDir: join(userData, "voice-samples"),
    taskChannelDir: join(userData, "task-channel"),
    gitEndpointDir: join(userData, "git-endpoint"),
    phoneDoorDir: join(userData, PHONE_DOOR_FOLDER),
    localDoorDir: join(userData, LOCAL_DOOR_FOLDER),
    piAgentDir: join(userData, "pi-agent"),
    crewmatesDir: join(userData, "crewmates"),
    worktreesDir: join(userData, "worktrees"),
    worktreeTrashDir: join(userData, "worktree-trash"),
    keptFilesDir: join(userData, "kept-files"),
    worktreePoolDir: join(userData, "worktree-pool"),
    worktreeSeedsDir: join(userData, "worktree-seeds"),
    fleetDir: join(userData, "fleet"),
    personalWorkspaceDir: join(userData, "fleet", PERSONAL_WORKSPACE_NAME),
    personalCacheDir: join(userData, "cache", "personal"),
    panelFilesDir: join(userData, "panel-files"),
    pluginsDir: join(userData, "plugins"),
    pluginsStagingDir: join(userData, "plugins-staging"),
    installedCacheDir: join(userData, "cache", "installed"),
    listingsFile: join(userData, "cache", "listings.json"),
    defaultWorkspaceDir: join(userData, "default-workspace"),
    firstmateHomeDir: join(userData, "firstmate", "home"),
    firstmateSessionsDir: join(userData, "firstmate", "sessions"),
    firstmateClaudeDir: join(userData, "firstmate", "claude"),
    firstmateAntigravityDir: join(userData, "firstmate", "antigravity"),
    supervisionHomeDir: join(userData, "supervision", "home"),
    supervisionSessionsDir: join(userData, "supervision", "sessions"),
    overflowDir: join(userData, "overflow"),
    attachmentsDir: join(userData, "attachments"),
    knowledgeDir: join(userData, "knowledge"),
  };
}

// These declarations use relative paths so another record nested in the app
// folder (a move or a standby copy) cannot inherit the live record's reach.
const local = appPathsFor(".");

/**
 * The task search's word index, beside the record's own file (docs/task-record.md,
 * "Searching the record by its words"). A commit to the record's file by any
 * connection but the main process's makes that process drop every copy it
 * keeps of the record (`KeptTaskRecords.current`) and build it again, which
 * held the main thread up to 279 ms at once while the index filled; a commit
 * to this file moves nothing that process watches and takes no lock its
 * writes wait on.
 */
export const TASK_SEARCH_FILE = "task-search.db";

/** The word index's file in a data folder, with what SQLite keeps beside it. */
export function taskSearchFilesIn(userData: string): string[] {
  return ["", "-wal", "-shm"].map((suffix) => join(userData, `${TASK_SEARCH_FILE}${suffix}`));
}

export function readableAppPath(path: string): boolean {
  const [top, ...rest] = path.split(sep);
  if (top === "work") return readableWorkPath(rest.join(sep));
  return (
    path === local.updateFailureRecordPath ||
    path === "firstmate.db" ||
    path === "firstmate.db-wal" ||
    path === "firstmate.db-shm" ||
    top === local.fleetDir ||
    readableWorkingData(top, rest, local.crewmatesDir)
  );
}

export function readableWorkPath(path: string): boolean {
  const [top, ...rest] = path.split(sep);
  return readableWorkingData(top, rest, "tasks");
}

function readableWorkingData(top: string | undefined, rest: string[], tasks: string): boolean {
  if (top === local.worktreesDir || top === local.defaultWorkspaceDir) return true;
  const kept = top === local.keptFilesDir;
  if (!kept && top !== tasks) return false;
  // A download kept whole for the captain, whose key no crewmate is given. A
  // closed task's kept evidence may be named evidence-2, so no parent is asked.
  if (rest.some((part) => part.toLowerCase() === HELD_DOWNLOADS_DIR)) return false;
  if (kept) return true;
  // An Antigravity session has a link to the account token, a hard link on Windows.
  return !(rest[1]?.toLowerCase() === "sessions" && rest[2]?.toLowerCase() === "antigravity");
}

/** Every folder the first mate's conversations are saved in, on every model it ran on, but the ones Antigravity keeps. */
export function firstmateConversationDirs(
  paths: Pick<AppPaths, "firstmateSessionsDir" | "firstmateClaudeDir" | "supervisionSessionsDir">,
): string[] {
  return [paths.firstmateSessionsDir, paths.firstmateClaudeDir, paths.supervisionSessionsDir];
}

export function crewmateSessionsDir(paths: Pick<AppPaths, "crewmatesDir">, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "sessions");
}

/** The name of a task's kept captain's words in its folder (`crewmateCaptainWordsFile`). */
export const CAPTAIN_WORDS_FILE = "captain-words.json";
/** The file the reader writes a task's next words to before they replace them whole (`keepWords`, `crewTranscript.ts`). */
export const CAPTAIN_WORDS_NEXT_FILE = `${CAPTAIN_WORDS_FILE}.next`;

/**
 * The captain's words the merge question last read from a task's sessions, with the revision of
 * the files and record they were read at (`CrewTranscripts.captainSent`):
 * `crewmates/<taskId>/captain-words.json`, 0600. The app derives it and reads it again whenever a
 * session moves, so it goes with the task's leftover files and is never kept longer
 * (`NEVER_KEPT_PARTS`).
 */
export function crewmateCaptainWordsFile(
  paths: Pick<AppPaths, "crewmatesDir">,
  taskId: string,
): string {
  return join(paths.crewmatesDir, taskId, CAPTAIN_WORDS_FILE);
}

/**
 * The host's copies of the pictures a crewmate's cards show (card pictures,
 * phase 2): `crewmates/<taskId>/cards/`, served by the frame scheme's
 * `images` host. It lives and dies with the task's folder: the removal of a
 * closed task's leftover files keeps it (`tasks/closedTaskFiles.ts`), and
 * only the Settings purge takes it.
 */
export function crewmateCardPicturesDir(paths: AppPaths, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "cards");
}

/**
 * The app's copies of what a crewmate drafted to share (docs/listing-share.md,
 * "What is kept"): `crewmates/<taskId>/share/`, a folder a draft, outside the
 * working copy, so the click publishes the files its card showed.
 */
export function crewmateShareDir(paths: Pick<AppPaths, "crewmatesDir">, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "share");
}

/**
 * A crewmate's evidence folder: `crewmates/<taskId>/evidence/`, on this
 * machine and outside every project. Pictures, transcripts and logs the
 * crewmate gathers live here, never in its working copy, so none of it can
 * be committed; a card may show a picture from it by absolute path, and
 * keeps its own copy. It goes a week after the task closes, unless live
 * work still builds on the task (`tasks/closedTaskFiles.ts`).
 */
export function crewmateEvidenceDir(paths: AppPaths, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "evidence");
}

/**
 * A task's temporary folder: `crewmates/<taskId>/temp/`, beside evidence.
 * Bulk working material goes here. The app removes a folder it provisioned
 * when the task closes; evidence keeps its own week (`tasks/taskTemp.ts`).
 */
export function crewmateTempDir(paths: AppPaths, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "temp");
}

/**
 * The working folder of an unsafe data reader with no project:
 * `crewmates/<taskId>/reader/`, made empty when it starts. It holds none
 * of the default workspace's files, which other tasks' work leaves there,
 * and goes with the task's other leftover files (`tasks/closedTaskFiles.ts`).
 */
export function crewmateReaderDir(paths: AppPaths, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "reader");
}

/**
 * The verified copies of the files a task's reports hand on (INF-992):
 * `crewmates/<taskId>/handover-out/`, each 0600, kept past the task's close
 * for every steer that hands them, and removed with its other leftover files
 * a week on, or later while live work builds on it (`tasks/closedTaskFiles.ts`).
 */
export function crewmateHandoverDir(paths: AppPaths, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "handover-out");
}

/**
 * What the home keeps about a crewmate's conversation held on a computer that
 * runs work (src/core/placed/): `crewmates/<taskId>/placed/`, with the answer
 * to every callback it asked (`calls.jsonl`), change ids synced before their
 * effects (`begun.jsonl`), and the newest event the home keeps (`state.json`).
 */
export function crewmatePlacedDir(paths: AppPaths, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "placed");
}

/** Author-editable card bodies, separate from host picture copies and evidence. */
export function crewmateCardBodiesDir(paths: AppPaths, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "card-bodies");
}

/** The task's folders its container shares beside its clone; nothing else of the task crosses. */
export function containedFolders(paths: AppPaths, taskId: string): string[] {
  return [
    crewmateEvidenceDir(paths, taskId),
    crewmateTempDir(paths, taskId),
    crewmateCardBodiesDir(paths, taskId),
    crewmateHandoverDir(paths, taskId),
    crewmateSourceCardsDir(paths, taskId),
  ];
}

/**
 * The cards a crewmate's brief hands it from the tasks its work is grounded
 * in or was discovered from (FI3-700): `crewmates/<taskId>/source-cards/`,
 * one whole card body per source task, written when the brief is minted and
 * named in it, so the brief carries a path instead of the card's HTML.
 */
export function crewmateSourceCardsDir(paths: AppPaths, taskId: string): string {
  return join(paths.crewmatesDir, taskId, "source-cards");
}
