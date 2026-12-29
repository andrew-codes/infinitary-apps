import { copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { FILE_TIME_SLACK_MS, SIDECAR_SUFFIX, sessionFilesIn } from "../storage/sessionReader";

/**
 * Where Claude's own client keeps a session transcript.
 *
 * A Claude crewmate's `tasks.session_file` is the session id Infinitary minted
 * for the resume token (session.ts), not a file. The client writes
 * the transcript itself, as JSONL, under the account's config folder:
 * `<folder>/projects/<encoded cwd>/<session id>.jsonl`, the folder being
 * `~/.claude` for an account that runs in the terminal's own login. Measured against the vendored client
 * (2026-09-05): the file appears with the first user line, before the
 * first API call.
 *
 * The cwd encoding is the client's, not a contract: every character
 * outside [A-Za-z0-9-] becomes "-". It is tried first because it is one
 * stat; the fallback walks `projects/` for the id, so a future encoding
 * change degrades to a directory scan rather than to a blank pane.
 */
/** How each Claude account's own folder beside the terminal's is named (`ownFolderFor`). */
export const OWN_FOLDER_PREFIX = ".claude-infinitary-";

/**
 * Every Claude Code folder that may hold this computer's sessions: the
 * terminal's own, and each Claude account's own folder beside it.
 */
export function claudeSessionFolders(terminalFolder: string): string[] {
  const parent = dirname(terminalFolder);
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    names = [];
  }
  return [
    terminalFolder,
    ...names
      .filter((name) => name.startsWith(OWN_FOLDER_PREFIX))
      .sort()
      .map((name) => join(parent, name)),
  ];
}

export function encodeClaudeProjectDir(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9-]/g, "-");
}

/** A rolling session's lookup: fast known paths, with no project walk on the main thread. */
export class ClaudeTranscriptLookup {
  private readonly located = new Map<string, string>();
  private readonly pending = new Map<string, Promise<string | null>>();

  constructor(
    readonly configDir: string,
    private readonly cwd: string,
  ) {}

  /** Where the client writes a new session's transcript in this folder. */
  expectedPath(sessionId: string): string {
    return join(this.configDir, "projects", encodeClaudeProjectDir(this.cwd), `${sessionId}.jsonl`);
  }

  /** The client can write after an earlier miss; misses are never cached. */
  read(sessionId: string): string | null {
    const path = this.located.get(sessionId) ?? this.expectedPath(sessionId);
    if (existsSync(path)) return path;
    this.located.delete(sessionId);
    return null;
  }

  /** Overlapping refreshes share discovery, but a later miss is checked again. */
  find(sessionId: string): Promise<string | null> {
    const known = this.read(sessionId);
    if (known) return Promise.resolve(known);
    const pending = this.pending.get(sessionId);
    if (pending) return pending;
    const search = locateClaudeTranscriptAsync({
      configDir: this.configDir,
      cwd: this.cwd,
      sessionId,
    })
      .then((path) => {
        if (path) this.located.set(sessionId, path);
        return path;
      })
      .finally(() => this.pending.delete(sessionId));
    this.pending.set(sessionId, search);
    return search;
  }
}

/**
 * A conversation that last ran in another Claude Code folder - on another
 * account, in the Terminal's folder before its account had one of its own,
 * or before its account's sign-in moved it into its own - has its newest
 * transcript there. Each folder it left keeps a frozen copy, `transcripts`'
 * own folder among them when it ran there before, so the copy written last
 * is the conversation: it is copied to where `transcripts` looks, and the
 * other folders' files are left alone. It answers whether `transcripts`
 * then has a transcript to resume. The app's copy can trail a client by
 * its final lines, so its write time never competes with a client file.
 */
export async function carryTranscript(
  transcripts: ClaudeTranscriptLookup,
  folders: readonly string[],
  cwd: string,
  sessionId: string,
  saved?: string,
): Promise<boolean> {
  const own = await transcripts.find(sessionId);
  let newest = own === null ? undefined : { path: own, at: writtenAt(own) };
  for (const folder of new Set(folders)) {
    if (folder === transcripts.configDir) continue;
    const source = await new ClaudeTranscriptLookup(folder, cwd).find(sessionId);
    if (!source) continue;
    const at = writtenAt(source);
    if (!newest || at > newest.at) newest = { path: source, at };
  }
  if (!newest && saved && sizeAndTime(saved).size > 0) newest = { path: saved, at: 0 };
  if (!newest) return false;
  if (newest.path === own) return true;
  const target = own ?? transcripts.expectedPath(sessionId);
  try {
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    copyFileSync(newest.path, target);
  } catch {
    return own !== null;
  }
  return transcripts.read(sessionId) !== null;
}

function writtenAt(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

/** Yield between reads: the fallback can visit every project in a login folder. */
export async function locateClaudeTranscriptAsync(input: {
  configDir: string;
  cwd: string;
  sessionId: string;
}): Promise<string | null> {
  const file = `${input.sessionId}.jsonl`;
  const projects = join(input.configDir, "projects");
  const direct = join(projects, encodeClaudeProjectDir(input.cwd), file);
  if (await exists(direct)) return direct;
  let dirs: string[];
  try {
    dirs = await readdir(projects);
  } catch {
    return null;
  }
  for (const dir of dirs) {
    const candidate = join(projects, dir, file);
    if (await exists(candidate)) return candidate;
  }
  return null;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The live copy of a session's transcript across every Claude Code folder
 * (`claudeSessionFolders`). A conversation moved to another account leaves
 * its earlier copy in the folder it left (`carryTranscript`), frozen there,
 * so the copy written last is the one that holds the conversation now.
 */
export function newestClientTranscript(
  terminalFolder: string,
  cwd: string,
  sessionId: string,
): string | null {
  let newest: { path: string; at: number } | null = null;
  for (const folder of claudeSessionFolders(terminalFolder)) {
    const path = clientTranscriptAt(folder, cwd, sessionId);
    if (!path) continue;
    let at: number;
    try {
      at = statSync(path).mtimeMs;
    } catch {
      continue;
    }
    if (!newest || at > newest.at) newest = { path, at };
  }
  return newest?.path ?? null;
}

/**
 * Where the client keeps a session it ran in `cwd`, by the known path
 * alone: the client names the folder after the folder it runs in as the
 * system resolves it, which differs from `cwd` when a link leads there.
 */
export function clientTranscriptAt(
  configDir: string,
  cwd: string,
  sessionId: string,
): string | null {
  let resolved = cwd;
  try {
    resolved = realpathSync(cwd);
  } catch {}
  for (const dir of new Set([cwd, resolved])) {
    const path = join(configDir, "projects", encodeClaudeProjectDir(dir), `${sessionId}.jsonl`);
    if (existsSync(path)) return path;
  }
  return null;
}

/**
 * A Claude seat's session files in its record dir (`SessionRecordStore`),
 * with the client's own transcript of a session in place of the app's copy
 * while the client's holds more: the client writes a turn's tail on its own
 * schedule, after the idle boundary copied it, and a first turn can end
 * before any copy exists. Only a session served after `since` is looked up.
 */
export function seatSessionFiles(
  recordDir: string,
  since: number,
  clientFileOf: (sessionId: string) => string | null,
): string[] {
  const files = sessionFilesIn(recordDir);
  let names: string[];
  try {
    names = readdirSync(recordDir);
  } catch {
    return files;
  }
  for (const name of names) {
    if (!name.endsWith(SIDECAR_SUFFIX)) continue;
    if (sizeAndTime(join(recordDir, name)).at < since - FILE_TIME_SLACK_MS) continue;
    const sessionId = name.slice(0, -SIDECAR_SUFFIX.length);
    const client = clientFileOf(sessionId);
    const copy = join(recordDir, `${sessionId}.jsonl`);
    if (!client || sizeAndTime(client).size <= sizeAndTime(copy).size) continue;
    const at = files.indexOf(copy);
    if (at >= 0) files.splice(at, 1);
    files.push(client);
  }
  return files;
}

function sizeAndTime(path: string): { size: number; at: number } {
  try {
    const stat = statSync(path);
    return { size: stat.size, at: stat.mtimeMs };
  } catch {
    return { size: 0, at: Number.NEGATIVE_INFINITY };
  }
}
