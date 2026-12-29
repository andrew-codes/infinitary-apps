import { delimiter, win32 } from "node:path";
import { SETTING_PREFIXES } from "../shared/envSettings";
import { hostPlatform } from "./platform";
import type { TaskShell } from "./session/session";
import { DEV_STARTER_SETTING } from "./update/devStarter";
import { installerDirs, type LoginShellMiss, readLoginShellPath } from "./userBin";
import { windowsGit } from "./windowsGit";
import { readWindowsSavedPath } from "./windowsSavedPath";

/**
 * The environment every child the core starts runs with.
 *
 * An app macOS opened from the Dock or Finder inherits launchd's search
 * path - on a stock Mac only /usr/bin:/bin:/usr/sbin:/sbin - so a crewmate's
 * shell, a dependency install, git, and Claude's client (and every shell
 * that client runs) could not see node, pnpm, gh, or anything
 * else the person installed. The person's own shell knows where those live,
 * so the core asks it ONCE per process (`captureLoginPath`) and every spawn
 * site builds its environment from `hostEnv`. Never re-run per spawn.
 *
 * The question goes to `$SHELL -ilc` first, because nvm and most version
 * managers are set up in the interactive startup file (.zshrc), which a
 * plain login shell never reads. When that times out, fails or prints
 * nothing readable, `-lc` (asked alongside, so the fallback costs no extra
 * wait) answers; when both miss, the process path stands alone. The
 * outcome is recorded once (`loginPathCapture`, plus one log line).
 *
 * A run started with a settings file (`<app> run --settings`, docs/run.md)
 * names its folders instead (`configureSettingsPath`): then no shell is
 * asked at all, since nobody may be logged in to answer.
 *
 * Windows has no such shell to ask. There a program sees the folders that
 * were saved in its `Path` when it started, and an installer that adds one
 * later (WinGet, Scoop, Chocolatey, the Path editor) reaches only programs
 * started after it, while closing the window leaves the app running. So on
 * Windows each child's search path reads the saved `Path` again
 * (`windowsSavedPath.ts`), at most once every `SAVED_PATH_REREAD_MS`, and
 * merges it where a Mac merges the shell's answer: a program installed
 * while the app runs is found by the next spawn or locator read.
 */

export type LoginPathSource = "interactive" | "login" | "process" | "settings";

export type LoginPathCapture = {
  /**
   * Which ask produced the entries; `process` means neither did, and
   * `settings` that a settings file named them and no shell was asked.
   */
  source: LoginPathSource;
  entries: readonly string[];
  /**
   * The shell's Claude Code keys (`CLAUDE_KEYS_COMMAND` in `userBin.ts`),
   * from the same ask. Never logged: a header key holds a token.
   */
  claudeKeys?: Readonly<Record<string, string>>;
  interactiveMiss?: LoginShellMiss;
  /** Why the login-only ask did not answer, when it was needed and did not. */
  loginMiss?: LoginShellMiss;
};

let captured: LoginPathCapture | undefined;
let capturing: Promise<LoginPathCapture> | undefined;

/**
 * Ask the person's shell for its search path, once per process: a second
 * call returns the first call's answer. Never throws; a miss is recorded
 * and leaves the process path in charge.
 */
export function captureLoginPath(env: NodeJS.ProcessEnv = process.env): Promise<LoginPathCapture> {
  if (captured) return Promise.resolve(captured);
  capturing ??= runCapture(env).then((result) => {
    captured = result;
    capturing = undefined;
    console.info(`[host-env] ${describeCapture(result)}`);
    return result;
  });
  return capturing;
}

/**
 * The folders a settings file names, in its order (`<app> run --settings`,
 * docs/run.md), in place of the shell's answer, set before anything asks:
 * every later `captureLoginPath` returns them and no shell is ever asked.
 * Children then search these folders first and the process path after them,
 * with no installer guesses (`hostPath`); Claude's locator asks no shell
 * either (`claudeCli.ts`).
 */
export function configureSettingsPath(entries: readonly string[]): void {
  captured = { source: "settings", entries: [...entries] };
  capturing = undefined;
  console.info(`[host-env] ${describeCapture(captured)}`);
}

/**
 * Ask again, for a caller that knows the answer changed (an install the app
 * ran on the person's behalf). Nothing calls it yet. A settings file's
 * folders stay: there is no shell to ask.
 */
export function refreshLoginPath(env: NodeJS.ProcessEnv = process.env): Promise<LoginPathCapture> {
  if (captured?.source === "settings") return Promise.resolve(captured);
  captured = undefined;
  capturing = undefined;
  return captureLoginPath(env);
}

export function loginPathCapture(): LoginPathCapture | undefined {
  return captured;
}

export function resetLoginPathForTests(): void {
  captured = undefined;
  capturing = undefined;
  savedPath = undefined;
}

/**
 * How long one reading of Windows' saved search path serves the spawns and
 * locator reads after it. A reading costs no program start
 * (`windowsSavedPath.ts`), and Settings' Intelligence tab reads the
 * locators every ten seconds while it is open, so an install shows there
 * within one of its reads.
 */
export const SAVED_PATH_REREAD_MS = 2_000;

let savedPath: { readAt: number; entries: readonly string[] } | undefined;
let savedPathMissLogged = false;

/**
 * Windows' saved `Path`, split into folders, from the newest reading. A
 * reading Windows refused counts as no folders, so the search path is the
 * process path as before, and is tried again after the same wait.
 */
function windowsSavedEntries(): readonly string[] {
  const now = Date.now();
  if (savedPath && now - savedPath.readAt < SAVED_PATH_REREAD_MS) return savedPath.entries;
  const value = readWindowsSavedPath();
  if (value === undefined && !savedPathMissLogged) {
    savedPathMissLogged = true;
    console.info(
      "[host-env] Windows' saved search path could not be read; children search the process path",
    );
  }
  savedPath = {
    readAt: now,
    entries: (value ?? "").split(win32.delimiter).filter((entry) => entry.length > 0),
  };
  return savedPath.entries;
}

/** One folder on a Windows search path, as Windows compares it: any case, no trailing backslash. */
function windowsFolderKey(entry: string): string {
  return win32.normalize(entry).replace(/\\+$/, "").toLowerCase();
}

async function runCapture(env: NodeJS.ProcessEnv): Promise<LoginPathCapture> {
  if (hostPlatform() === "win32") return { source: "process", entries: [] };
  const interactive = readLoginShellPath(env, "interactive");
  const login = readLoginShellPath(env, "login");
  const first = await interactive;
  if ("entries" in first) {
    // The fallback's shell is still running; its answer is not needed.
    void login;
    return { source: "interactive", entries: first.entries, claudeKeys: first.claudeKeys };
  }
  const second = await login;
  if ("entries" in second) {
    return {
      source: "login",
      entries: second.entries,
      claudeKeys: second.claudeKeys,
      interactiveMiss: first.miss,
    };
  }
  return { source: "process", entries: [], interactiveMiss: first.miss, loginMiss: second.miss };
}

/** The one log line a capture leaves, after `[host-env] `. */
export function describeCapture(result: LoginPathCapture): string {
  const misses = [
    result.interactiveMiss ? `interactive shell: ${result.interactiveMiss}` : "",
    result.loginMiss ? `login shell: ${result.loginMiss}` : "",
  ].filter(Boolean);
  const why = misses.length > 0 ? ` (${misses.join("; ")})` : "";
  return `children search the ${result.source} path, ${result.entries.length} entries${why}`;
}

/**
 * The search path a child gets. First whatever the process path carries
 * that the person's shell does not - an addition whoever launched the app
 * made on purpose (a terminal's own tweak, a test's stand-in) keeps its
 * precedence - then the shell's path in its own order, then the installer
 * directories it lacks, then anything left. A Dock launch's process path
 * is only system folders the shell's path already holds, so there the
 * child sees exactly what the person's terminal would. `key` says when two
 * entries name one folder: the same text by default, any case on Windows.
 */
export function mergeSearchPath(
  loginEntries: readonly string[],
  processPath: string | undefined,
  installers: readonly string[],
  key: (entry: string) => string = (entry) => entry,
): string {
  const processEntries = (processPath ?? "").split(delimiter).filter((entry) => entry.length > 0);
  const login = new Set(loginEntries.map(key));
  const merged: string[] = [];
  const seen = new Set<string>();
  const add = (entry: string) => {
    const folder = key(entry);
    if (seen.has(folder)) return;
    seen.add(folder);
    merged.push(entry);
  };
  for (const entry of processEntries) if (!login.has(key(entry))) add(entry);
  for (const entry of loginEntries) add(entry);
  for (const entry of installers) add(entry);
  for (const entry of processEntries) add(entry);
  return merged.join(delimiter);
}

/**
 * The search path a child gets when a settings file named the folders: the
 * file's folders in its order, then whatever the process path holds that the
 * file does not, so the system folders a starter sets stay reachable behind
 * them. Nothing is guessed: the installer directories count only when the
 * file or the process path names them.
 */
function settingsSearchPath(
  settingsEntries: readonly string[],
  processPath: string | undefined,
): string {
  const processEntries = (processPath ?? "").split(delimiter).filter((entry) => entry.length > 0);
  return [...new Set([...settingsEntries, ...processEntries])].join(delimiter);
}

/**
 * Git that never prompts, and reaches a code host the app signs in to only
 * through the app's git endpoint (`docs/forge.md`, "Crew git through the
 * app"). Every child the core starts - host git, a crewmate's shell,
 * Claude's client and whatever it runs - carries:
 *
 * - `GIT_TERMINAL_PROMPT=0`: no child ever waits on a terminal nobody sees.
 * - `GIT_CONFIG_PARAMETERS`, read at each spawn, so a sign-in made since
 *   counts:
 *   - for each host with a sign-in here, `url.<endpoint>/forge/<host>/.insteadOf`
 *     `https://<host>/`, so git sends that host's requests to the endpoint,
 *     which adds the sign-in in the app's process;
 *   - `http.<endpoint>/.proxy` empty, since a proxy the person set for git
 *     or in `http_proxy`/`HTTPS_PROXY` cannot reach this computer's loopback;
 *   - every credential helper emptied for the endpoint, then the shipped
 *     helper (`resources/git-credential-infinitary`), which prints only the
 *     key in the file `INFINITARY_GIT_KEY` names: a person's own helper
 *     would otherwise save that key, or prompt;
 *   - the credential helpers emptied for each host git answers with the
 *     app's sign-in alone (`ForgeSignIns.gitHosts`), so neither the
 *     keychain's helper nor another program's sign-in answers for one the
 *     app has no sign-in to yet, and git fails at once instead.
 *   Every other host keeps the person's own helpers; an SSH origin is the
 *   person's own agent, untouched.
 * - `CARGO_NET_GIT_FETCH_WITH_CLI=true`, so Cargo fetches with git, and so
 *   through the same route, instead of its own library.
 *
 * No child gets the sign-in, a helper that prints it, or the folder it is
 * kept in. The key file is the task's (`TaskShell`), one pushing
 * operation's of the app's own git (`workspace/git.ts`), or, for every
 * other child, one that only fetches.
 *
 * Unset until the composition root opens the endpoint (a unit test's child
 * gets none of it).
 */
export type GitRoute = {
  /** The endpoint's base, `http://127.0.0.1:<port>`. */
  endpoint: string;
  /** The shipped credential helper's path. */
  helper: string;
  /**
   * Of the hosts `resetHosts` read, those git reaches through the endpoint:
   * each with a sign-in here. Given that reading, so one spawn reads the
   * hosts once.
   */
  hosts: (resetHosts: readonly string[]) => readonly string[];
  /** The hosts whose own credential helpers are set aside (`ForgeSignIns.gitHosts`). */
  resetHosts: () => readonly string[];
  /** A task's key file, kept while the task runs here. */
  taskKey: (taskId: string) => string;
  /** The key file every other child carries: it fetches and pushes nothing. */
  fetchKey: () => string;
  /** A key for one operation of the app's own git that may push `refs` (`workspace/git.ts`). */
  operationKey: (
    refs: ReadonlySet<string> | "any",
    operation: string,
  ) => { file: string; done: () => void };
};

let gitRoute: GitRoute | undefined;

export function configureGitRoute(config: GitRoute | undefined): void {
  gitRoute = config;
}

/** Sets the route aside once its endpoint closes, unless another endpoint's route replaced it. */
export function clearGitRoute(endpoint: string): void {
  if (gitRoute?.endpoint === endpoint) gitRoute = undefined;
}

/** The variable naming a child's key file for the endpoint (`resources/git-credential-infinitary`). */
export const GIT_KEY_ENV = "INFINITARY_GIT_KEY";

/** Variables an app started from another app's shell must not hand on: a route to that app's sign-in or key. */
const INHERITED_GIT_ROUTE = ["INFINITARY_GIT_SIGNIN_DIR", GIT_KEY_ENV];

/** One `GIT_CONFIG_PARAMETERS` entry, quoted as git reads them. */
function configEntry(key: string, value: string): string {
  return `'${`${key}=${value}`.replace(/'/g, "'\\''")}'`;
}

/** The helper as git runs it: through the shell, so a path with spaces is quoted. */
function helperCommand(path: string): string {
  const posix = path.replace(/\\/g, "/").replace(/(["\\$`])/g, "\\$1");
  return `!sh "${posix}"`;
}

/** The `GIT_CONFIG_PARAMETERS` entries of the app's git route (see `configureGitRoute`). */
export function gitRouteParameters(): string[] {
  if (!gitRoute) return [];
  const { endpoint, helper } = gitRoute;
  const resetHosts = gitRoute.resetHosts();
  return [
    ...resetHosts.map((host) => configEntry(`credential.https://${host}.helper`, "")),
    ...gitRoute
      .hosts(resetHosts)
      .map((host) => configEntry(`url.${endpoint}/forge/${host}/.insteadOf`, `https://${host}/`)),
    configEntry(`http.${endpoint}/.proxy`, ""),
    configEntry(`credential.${endpoint}.helper`, ""),
    configEntry(`credential.${endpoint}.helper`, helperCommand(helper)),
  ];
}

/**
 * The settings the app was started with, less another app's route: an app
 * started from a crewmate's shell (a test run) would otherwise send its
 * children's git to that app's endpoint, since git keeps the first of two
 * equal `insteadOf` matches.
 */
function inheritedParameters(): string[] {
  const inherited = process.env.GIT_CONFIG_PARAMETERS?.trim();
  if (!inherited) return [];
  const entries = inherited.match(/'(?:[^']|'\\'')*'(?:='(?:[^']|'\\'')*')?/g);
  if (!entries || entries.join(" ") !== inherited.replace(/\s+/g, " ")) return [inherited];
  return entries.filter((entry) => !/^'url\.http:\/\/127\.0\.0\.1:\d+\/forge\//.test(entry));
}

/**
 * What a task in a worker environment needs of the route: the endpoint's port,
 * which a relay listens on inside so that every address reads the same there,
 * the task's key file, which stays outside, and git's settings with no helper
 * and no key (docs/worker-environments.md, "Git").
 */
export function environmentGitRoute(
  taskId: string,
): { port: number; keyFile: string; parameters: string[] } | undefined {
  if (!gitRoute) return undefined;
  const { endpoint } = gitRoute;
  return {
    port: Number(new URL(endpoint).port),
    keyFile: gitRoute.taskKey(taskId),
    parameters: [
      ...gitRoute
        .hosts(gitRoute.resetHosts())
        .map((host) => configEntry(`url.${endpoint}/forge/${host}/.insteadOf`, `https://${host}/`)),
      configEntry(`http.${endpoint}/.proxy`, ""),
    ],
  };
}

/**
 * A task's shell with its key for the app's git endpoint laid in: every
 * crewmate's shell, whatever its client, takes its environment through
 * `withTaskShell`, so the key reaches each command the task runs. Unchanged
 * before the endpoint opens.
 */
export function withTaskGitKey(
  shell: TaskShell | undefined,
  taskId: string,
): TaskShell | undefined {
  // Its container's git reaches the endpoint through a relay that holds the key outside.
  if (!gitRoute || shell?.enter) return shell;
  const file = gitRoute.taskKey(taskId);
  return { env: { ...shell?.env, [GIT_KEY_ENV]: file }, path: shell?.path ?? [] };
}

/**
 * The key one push of the app's own git carries, and its close
 * (`gitEndpoint/appOperation.ts`); nothing for any other command, which
 * fetches with the key `gitRouteEnv` gives every child, or before the
 * endpoint opens.
 */
export function gitOperationKey(
  refs: ReadonlySet<string> | "any" | undefined,
  operation: string,
): { env: NodeJS.ProcessEnv; done: () => void } | undefined {
  if (!gitRoute || refs === undefined) return undefined;
  const key = gitRoute.operationKey(refs, operation);
  return { env: { [GIT_KEY_ENV]: key.file }, done: key.done };
}

/**
 * `hostEnv` for a program the person uses themselves, such as a terminal a
 * step opens: their own git, without the app's route, which would refuse
 * them for want of a task's key.
 */
export function personEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = hostEnv(extra);
  if (!gitRoute) return env;
  const own = inheritedParameters();
  if (own.length > 0) env.GIT_CONFIG_PARAMETERS = own.join(" ");
  else delete env.GIT_CONFIG_PARAMETERS;
  delete env[GIT_KEY_ENV];
  for (const name of ["GIT_TERMINAL_PROMPT", "CARGO_NET_GIT_FETCH_WITH_CLI"] as const) {
    if (process.env[name] === undefined) delete env[name];
    else env[name] = process.env[name];
  }
  return env;
}

/**
 * `hostEnv` for a developer script a task's shell runs, such as the
 * evaluation runner, whose git reaches the code host. Such a script opens
 * no route of its own, so `hostEnv` hands on the shell's route settings but
 * drops the task's key, as it must for an app started from that shell, and
 * git through the route then fails for want of a user name. This hands the
 * shell's key on beside the settings, so the script's git answers as the
 * shell's own does. Once this process opens a route, it is `hostEnv`, whose
 * route and key replace the shell's together.
 */
export function shellScriptEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const key = process.env[GIT_KEY_ENV];
  if (gitRoute || !key) return hostEnv(extra);
  return hostEnv({ [GIT_KEY_ENV]: key, ...extra });
}

/** The git half of every child's environment (see `configureGitRoute`). */
export function gitRouteEnv(): NodeJS.ProcessEnv {
  if (!gitRoute) return {};
  const parameters = [...inheritedParameters(), ...gitRouteParameters()];
  return { ...gitRouteVariables(), GIT_CONFIG_PARAMETERS: parameters.join(" ") };
}

/** `gitRouteEnv` less `GIT_CONFIG_PARAMETERS`, for a child that names its own. */
function gitRouteVariables(): NodeJS.ProcessEnv {
  if (!gitRoute) return {};
  return {
    GIT_TERMINAL_PROMPT: "0",
    CARGO_NET_GIT_FETCH_WITH_CLI: "true",
    // Git started by any child - a hook, a Git LFS download in a checkout, a
    // package manager's git dependency - fetches; a task's shell and a
    // pushing operation of the app's git name their own key over this one.
    [GIT_KEY_ENV]: gitRoute.fetchKey(),
  };
}

/**
 * The app's own git (git integration phase 2, `workspace/bundledGit.ts`):
 * the binary every host git runs, the environment that git is told where
 * its parts are with, and the directory whose one file is the `git` a
 * crewmate's shell finds first. Unset until the composition root resolves
 * it, and unset for good when this build carries none - then every git is
 * the one the search path finds.
 */
export type BundledGit = {
  /** The git tree for this architecture. */
  dir: string;
  binary: string;
  env: Readonly<Record<string, string>>;
  shimDir: string;
};

let bundled: BundledGit | undefined;

export function configureBundledGit(config: BundledGit | undefined): void {
  bundled = config;
}

export function bundledGit(): BundledGit | undefined {
  return bundled;
}

/**
 * The search path every child runs with (see `mergeSearchPath`, or
 * `settingsSearchPath` when a settings file named the folders), with the
 * app's git directory ahead of everything when there is one: `git` in a
 * crewmate's shell is the app's, and every other program the Mac has stays
 * visible behind it. On Windows, Windows' saved `Path` stands where a Mac's
 * shell answer does (`windowsSavedEntries`), and the Git for Windows the app
 * chose (`windowsGit.ts`) adds its `cmd` folder after the rest when the path
 * lacks it, as an install made since the app started does.
 */
export function hostPath(): string {
  const merged = withWindowsGit(
    captured?.source === "settings"
      ? settingsSearchPath(captured.entries, process.env.PATH)
      : hostPlatform() === "win32"
        ? mergeSearchPath(
            windowsSavedEntries(),
            process.env.PATH,
            installerDirs(process.env),
            windowsFolderKey,
          )
        : mergeSearchPath(captured?.entries ?? [], process.env.PATH, installerDirs(process.env)),
  );
  if (!bundled) return merged;
  const rest = merged.split(delimiter).filter((entry) => entry !== bundled?.shimDir);
  return [bundled.shimDir, ...rest].join(delimiter);
}

function withWindowsGit(path: string): string {
  const git = windowsGit();
  if (!git) return path;
  const cmd = win32.join(git.root, "cmd");
  const entries = path.split(delimiter).filter((entry) => entry.length > 0);
  const has = entries.some((entry) => win32.normalize(entry).toLowerCase() === cmd.toLowerCase());
  return has ? path : [...entries, cmd].join(delimiter);
}

/**
 * What a shell that answers within a limit tells the commands it runs: the
 * milliseconds before a command still running becomes a background job (the
 * app's own shell for a Pi session, `jobs/jobManager.ts`). A task command
 * answers within it (docs/axi-commands.md). Absent or 0: no limit.
 */
export const SHELL_CAP_ENV = "INFINITARY_SHELL_CAP_MS";

/**
 * When that shell started, epoch milliseconds from `Date.now()`, the clock
 * the channel compares against (`jobs/jobManager.ts`). Pi counts its limit
 * from this moment, so a task command does too (docs/axi-commands.md).
 * Absent: the channel counts from when the request arrives.
 */
export const SHELL_STARTED_ENV = "INFINITARY_SHELL_STARTED_MS";

/**
 * That shell's own id, which a task command passes on, so the channel can
 * tell the shell that its command reached the app and its answer is on the
 * way back (`JobManager.answering`, docs/axi-commands.md). Absent: no shell
 * is told.
 */
export const SHELL_ID_ENV = "INFINITARY_SHELL_ID";

/**
 * An environment with a session's shell laid over it (`SessionSpec.shell`):
 * its variables, and its folders first on the search path.
 */
export function withTaskShell(
  env: NodeJS.ProcessEnv,
  shell: { env: Readonly<Record<string, string>>; path: readonly string[] } | undefined,
): NodeJS.ProcessEnv {
  if (!shell) return env;
  const rest = (env.PATH ?? "")
    .split(delimiter)
    .filter((entry) => entry && !shell.path.includes(entry));
  return { ...env, ...shell.env, PATH: [...shell.path, ...rest].join(delimiter) };
}

/**
 * The variables that tell git which repository, index, object store or
 * settings file to use instead of the one it finds from its folder: the
 * names `git rev-parse --local-env-vars` lists, which git itself clears
 * when it moves into another repository (a submodule), and the one an older
 * git listed beside them (`GIT_INTERNAL_SUPER_PREFIX`). Like git, the app
 * keeps the two that carry `-c` settings, `GIT_CONFIG_PARAMETERS` and
 * `GIT_CONFIG_COUNT`.
 *
 * A `git bisect run` step, a hook or a `rebase --exec` in a linked working
 * copy runs with `GIT_DIR` set. An app started there must not hand it on:
 * its own git would then commit into that repository and write its identity
 * into the settings every working copy of it reads, and a crewmate's git
 * would answer for that repository instead of its own working copy.
 */
export const REPOSITORY_GIT_VARIABLES = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_INTERNAL_SUPER_PREFIX",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
] as const;

/**
 * The process environment with the git environment and `extra` laid over
 * it, and the host search path. Every spawn site in the core builds its
 * child's environment here. `INFINITARY_GIT_DIR` tells the app's `git` on the
 * search path (`git-bin/git`, `scripts/git-launcher.c`) which tree to run.
 * Nothing that chooses a repository is inherited
 * (`REPOSITORY_GIT_VARIABLES`); a caller that wants one, such as a scratch
 * index, names it in `extra`.
 */
export function hostEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  // An app started from a Pi shell inherits that shell's limit and id. A
  // child that is not itself that shell — the Claude client among them —
  // must not keep them: JobManager sets them again through `extra` for the
  // shells it starts.
  const inherited = { ...process.env };
  delete inherited[SHELL_CAP_ENV];
  delete inherited[SHELL_STARTED_ENV];
  delete inherited[SHELL_ID_ENV];
  delete inherited.FM3000_SHELL_CAP_MS; // the older name still reads as this limit
  // `pnpm dev`'s starter folder names this app's own starter: an app a child
  // starts, such as a crewmate's test run, never reads its session or asks it to update.
  for (const prefix of SETTING_PREFIXES) delete inherited[`${prefix}${DEV_STARTER_SETTING}`];
  for (const name of REPOSITORY_GIT_VARIABLES) delete inherited[name];
  for (const name of INHERITED_GIT_ROUTE) delete inherited[name];
  // Electron writes this into its own environment on a Linux computer with no session
  // bus. Podman takes any address for a session, and then no container of it starts.
  if (inherited.DBUS_SESSION_BUS_ADDRESS === "disabled:") delete inherited.DBUS_SESSION_BUS_ADDRESS;
  // An older app's helper printed its sign-in; a child of this one never names it.
  if (/git-askpass$/.test(inherited.GIT_ASKPASS ?? "")) delete inherited.GIT_ASKPASS;
  return {
    ...inherited,
    // The route's settings read its host lists from the sign-ins folder and
    // the projects table at each call; `extra` naming its own replaces them,
    // so they are not read for nothing (the app's own git, `workspace/git.ts`).
    ...("GIT_CONFIG_PARAMETERS" in extra ? gitRouteVariables() : gitRouteEnv()),
    ...(bundled ? { INFINITARY_GIT_DIR: bundled.dir } : {}),
    ...extra,
    PATH: hostPath(),
  };
}
