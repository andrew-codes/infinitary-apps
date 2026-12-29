import { basename, join, relative, sep } from "node:path";
import { claudeSessionFolders } from "../claude/claudeTranscript";
import { kindAt } from "../files/noFollow";
import { ClaudeFiles, sessionIdsIn, textFilesUnder } from "../integrations";
import { PASTED_TEXT_TAG } from "../overflow";
import { appPathsFor, crewmateSessionsDir, firstmateConversationDirs } from "../paths";
import { PANEL_READS_FILE } from "../personal/panelOutsideData";
import { MOVED_AWAY_DIR } from "./record";
import { foldersIn } from "./setAsideTasks";

/** A first mate's own record a move, join or takeover set aside, which no first mate opens where it is. */
export type SetAsideRecord = {
  /** Tells it from a task's folder (`SetAsideTask`). */
  taskId?: undefined;
  dir: string;
  /** Its place under `moved-away/`, by `/`, apart from every task's (`SetAsideTask.at`). */
  at: string;
};

/**
 * Every first mate's record set aside under a main data folder: the one a
 * move's folder holds (`setAsideRecord`), and what was made again in its
 * place before that move was undone (`restoreAside`).
 */
export async function setAsideRecords(homeData: string): Promise<SetAsideRecord[]> {
  const away = join(homeData, MOVED_AWAY_DIR);
  const found: SetAsideRecord[] = [];
  for (const move of await foldersIn(away)) {
    const made = (await foldersIn(join(away, move))).includes("made-since");
    for (const place of made ? [[move], [move, "made-since"]] : [[move]])
      found.push({ dir: join(away, ...place), at: [...place, "firstmate"].join("/") });
  }
  return found;
}

/** The text files of a set-aside record: its conversations and long outputs. A text the person pasted is their own message and stays. */
export async function recordFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  const paths = appPathsFor(dir);
  for (const folder of [...firstmateConversationDirs(paths), paths.overflowDir]) {
    let at = dir;
    let real = true;
    for (const name of relative(dir, folder).split(sep)) {
      at = join(at, name);
      real &&= (await kindAt(at)) === "folder";
    }
    if (real)
      files.push(
        ...textFilesUnder(at).filter((file) => !basename(file).startsWith(`${PASTED_TEXT_TAG}-`)),
      );
  }
  return files;
}

/** Where a set-aside record says which panels read words from outside; absent when none did. */
export async function recordPanelReads(dir: string): Promise<string | undefined> {
  const file = join(appPathsFor(dir).integrationsDir, PANEL_READS_FILE);
  return (await kindAt(file)) === "file" ? file : undefined;
}

/** Where a set-aside record holds the files its panels kept; absent when none did. */
export async function recordPanelFiles(dir: string): Promise<string | undefined> {
  const folder = appPathsFor(dir).panelFilesDir;
  return (await kindAt(folder)) === "folder" ? folder : undefined;
}

/** The Claude sessions a set-aside record holds copies of. */
export function recordSessions(dir: string): string[] {
  return sessionIdsIn(appPathsFor(dir).firstmateClaudeDir);
}

/** The Claude client on this computer, as a pass over what was set aside needs it. */
export type ClaudeClient = {
  /** The terminal's Claude folder; each account's own is beside it. */
  terminalFolder: () => string;
  /**
   * The session the first mate living here is in, which its record may hold
   * no copy of yet; absent where none lives.
   */
  currentSession?: () => string | null;
  /**
   * Whether the first mate living here cleans this task's conversation on
   * this computer; absent where none lives. For a task that runs on another
   * computer it asks that one, and its folder here is only a copy.
   */
  cleansHere?: (taskId: string) => boolean;
  /** Whether a first mate lives here or is arriving, whose own app then cleans; absent where the pass is that app's. */
  firstMateHere?: () => boolean;
};

/**
 * The Claude client's own files for conversations set aside on this
 * computer. A move copies them to the new home and leaves these, in every
 * login's folder. One live here too, such as that of a first mate that came
 * back or a task that runs here, is left to that conversation's own pass.
 */
export class LeftClaudeFiles {
  private listed: Promise<ClaudeFiles> | undefined;

  constructor(
    private readonly homeData: string,
    private readonly client: ClaudeClient,
  ) {}

  /** The files of these sessions of a task, or of the first mate with no `taskId`. */
  async of(sessions: readonly string[], taskId?: string): Promise<string[]> {
    const files: string[] = [];
    for (const session of new Set(sessions)) {
      // Listed once, when a folder first needs it: a login holds thousands of project folders.
      this.listed ??= ClaudeFiles.list(claudeSessionFolders(this.client.terminalFolder()));
      files.push(...(await this.listed).filesOf(session));
    }
    return files;
  }

  /** The sessions among these that are live here, whose files their own pass cleans. */
  live(sessions: readonly string[], taskId?: string): string[] {
    const paths = appPathsFor(this.homeData);
    const folders =
      taskId === undefined
        ? [paths.firstmateClaudeDir]
        : [
            ...(this.client.cleansHere?.(taskId) ? [crewmateSessionsDir(paths, taskId)] : []),
            join(this.homeData, "work", "tasks", taskId, "sessions"),
          ];
    const held = new Set(folders.flatMap((folder) => sessionIdsIn(folder)));
    const current = this.client.currentSession?.();
    return sessions.filter((session) => session === current || held.has(session));
  }

  /** Whether files read for these sessions may no longer be written, asked with nothing between it and the write. */
  taken(sessions: readonly string[], taskId?: string): boolean {
    return this.client.firstMateHere?.() === true || this.live(sessions, taskId).length > 0;
  }
}
