import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { TranscriptDialect } from "@shared/observe";
import type { BackendId } from "@shared/providers";
import { clientTranscriptAt, locateClaudeTranscriptAsync } from "../claude/claudeTranscript";
import { recordNameOf } from "../session/session";
import { tokenFileName } from "../session/tokenFile";
import { sessionDialectAt } from "../storage/sessionReader";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import type { TaskRecord } from "../storage/taskRecords";

/**
 * Which file, if any, holds a crewmate's transcript. `tasks.session_file`
 * is the backend's opaque resume token: a Pi JSONL path for Pi crewmates,
 * but a session id for Claude - which is why treating it as a path
 * rendered every Claude crewmate as a blank pane. A Claude crewmate's
 * transcript is read from the app's own copy, beside a Pi crewmate's file
 * in its task's record dir, which outlives the client's 30-day sweep; from
 * the client's own file before the first copy lands, and while it holds a
 * turn's tail the copy has not caught up with yet.
 */
export type CrewmateTranscriptSource = {
  /**
   * The dialect of the task's record: its backend's, Pi for an Antigravity
   * crewmate, whose record the app writes in the Pi dialect; null when its
   * account is gone.
   */
  backend: TranscriptDialect | null;
  /** A file the matching parser can read, or null when none exists (yet). */
  path: string | null;
};

export type CrewmateTranscriptResolver = (task: TaskRecord) => CrewmateTranscriptSource;

/** The default when no broker is wired: every session file is Pi's. */
export const piOnlyTranscriptResolver: CrewmateTranscriptResolver = (task) => ({
  backend: "pi",
  path: task.sessionFile,
});

export function createCrewmateTranscriptResolver(deps: {
  backendOf: (accountId: string) => BackendId | undefined;
  /** The account's own config dir when its backend keeps one. */
  configDirOf: (accountId: string) => string | undefined;
  /** Where the app keeps a task's session records (`crewmates/<task>/sessions/`). */
  recordDirOf: (taskId: string) => string;
}): CrewmateTranscriptResolver {
  const clients = new Map<string, ClientFileSearch>();
  return (task) => {
    // A crewmate on another computer: its token names that computer's file,
    // so this Mac reads the copy it keeps of the record, by the same name.
    if (task.deviceId) {
      const path = placedCopyOf(deps.recordDirOf(task.id), task.sessionFile);
      // Its account belongs to that computer, not this Mac's broker. Read
      // the copied record's dialect, just as the task's Activity does.
      const backend = path ? (sessionDialectAt(path) ?? "pi") : "pi";
      return { backend, path };
    }
    if (!task.accountId) return piOnlyTranscriptResolver(task);
    const backend = deps.backendOf(task.accountId);
    if (!backend) return { backend: null, path: null };
    if (backend === "pi") return { backend, path: task.sessionFile };
    // The app writes an Antigravity conversation's record itself, in the Pi
    // dialect, under the task's record folder (docs/antigravity-client.md).
    if (backend === "antigravity") {
      if (!task.sessionFile) return { backend: "pi", path: null };
      return {
        backend: "pi",
        path: appCopyOf(deps.recordDirOf(task.id), recordNameOf(task.sessionFile)),
      };
    }
    if (backend !== "claude" || !task.sessionFile) return { backend, path: null };
    const copy = appCopyOf(deps.recordDirOf(task.id), task.sessionFile);
    const client = clientFileOf(task, task.accountId, task.sessionFile);
    // The copy is the client's file up to the session's last copy, so the
    // client's holds more only while a turn's tail waits for the next one.
    if (copy && client) return { backend, path: sizeOf(client) > sizeOf(copy) ? client : copy };
    return { backend, path: copy ?? client };
  };

  // Every crew task read, the list poll's included, resolves on the main
  // thread, and an account's store can hold thousands of project folders. So
  // a read checks only the folders the client names after the worktree; the
  // walk for a session under any other name runs after the read, once for
  // each session in each store, and a later read takes what it found. A
  // located transcript never moves, and a walk that found nothing is not
  // repeated: a closed task's file is gone for good, and a running task's
  // client writes under the worktree's own folder, which every read checks.
  function clientFileOf(task: TaskRecord, accountId: string, sessionId: string): string | null {
    const configDir = deps.configDirOf(accountId);
    if (!configDir) return null;
    const cwd = task.worktreeDir;
    let search = clients.get(task.id);
    if (
      !search ||
      search.configDir !== configDir ||
      search.cwd !== cwd ||
      search.sessionId !== sessionId
    ) {
      search = { configDir, cwd, sessionId, walked: false, found: null };
      clients.set(task.id, search);
    }
    if (search.found) {
      if (existsSync(search.found)) return search.found;
      search.found = null;
    }
    const known = clientTranscriptAt(configDir, cwd, sessionId);
    if (known) return known;
    if (!search.walked) {
      search.walked = true;
      const started = search;
      void locateClaudeTranscriptAsync({ configDir, cwd, sessionId }).then((path) => {
        started.found = path;
      });
    }
    return null;
  }
}

/** One task's search for its Claude session in the client's store. */
type ClientFileSearch = {
  configDir: string;
  cwd: string;
  sessionId: string;
  /** Set when the walk of every project folder starts, not when it ends. */
  walked: boolean;
  found: string | null;
};

function sizeOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/** This Mac's copy of a record a computer that runs work holds, once it has one. */
function placedCopyOf(dir: string, token: string | null): string | null {
  if (!token) return null;
  // A Pi token is that computer's file; a Claude or Antigravity token names the copy by its id.
  const path = token.endsWith(".jsonl")
    ? join(dir, tokenFileName(token))
    : appCopyOf(dir, recordNameOf(token));
  return path && existsSync(path) ? path : null;
}

/** The app's copy of a Claude session's transcript in a record dir, once it holds one. */
function appCopyOf(dir: string, sessionId: string): string | null {
  const store = new SessionRecordStore(dir);
  try {
    return store.has(sessionId) ? store.transcriptPath(sessionId) : null;
  } catch {
    // Not a session id the app would have copied under.
    return null;
  }
}
