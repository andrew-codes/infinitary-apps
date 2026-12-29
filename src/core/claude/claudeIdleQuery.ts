import { type ChildProcess, spawn } from "node:child_process";
import type {
  Options,
  Query,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE_CLIENT_MISSING_TEXT } from "@shared/claudeClient";
import { atUtilityQos } from "../utilityQos";
import { accessForClient, type ClaudeAccessSettings, carriedAccess } from "./claudeAccess";
import { claudeEnvFor, resolveClaudeExecutable } from "./claudeCli";
import { ClaudeClientExit } from "./claudeClientProcess";
import {
  type ClaudeNetwork,
  readClaudeNetwork,
  withClaudeNetwork,
  withoutProxyAddresses,
} from "./claudeNetwork";
import { handedSettings } from "./claudeSettingsFile";

/**
 * One idle session of the installed Claude client: opened over an input
 * stream that never yields, so the client answers control requests and no
 * turn ever starts, asked one thing, and closed on every path, the time
 * limit included. Model discovery, plan usage and idle sign-in renewal use
 * it (`claudeModelCatalog.ts`, `claudeUsageRead.ts`).
 *
 * It runs under the production credential boundary: the installed
 * executable (or INFINITARY_CLAUDE_CLI), the account's own folder named in
 * CLAUDE_CONFIG_DIR (or, with none given, the machine's default login with
 * it unset), no ambient key, none of the person's own Claude settings but
 * their access and network setup, and none of their connectors.
 */

export type IdleClaudeQueryFactory<Q extends Pick<Query, "close">> = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => Q;

export type IdleClaudeQueryOptions<Q extends Pick<Query, "close">> = {
  cwd?: string;
  timeoutMs: number;
  /** What the time limit's failure says. */
  timeoutText: string;
  factory?: IdleClaudeQueryFactory<Q>;
  /** Run the client at utility QoS: background work. */
  utilityQos?: boolean;
  /** The account's own folder; absent, the machine's default login. */
  configDir?: string;
  /** The person's own token command, address and gateway headers, as a session is handed them (`claudeAccess.ts`). */
  settings?: ClaudeAccessSettings;
  /** The person's proxy and certificate authority; absent, read from their settings file (`claudeNetwork.ts`). */
  network?: () => Promise<ClaudeNetwork>;
  /**
   * Laid over the child's environment after the credential boundary, as
   * `RunClaude`'s `env` is. Only tests set it, to box a client into scratch
   * folders.
   */
  env?: NodeJS.ProcessEnv;
  /**
   * Hands this run's error and debug output to the caller as it arrives.
   * The client then writes its debug lines to stderr (`--debug-to-stderr`)
   * rather than to a debug file in the account's folder. Without it the
   * client's stderr is not read.
   */
  output?: (text: string) => void;
  /**
   * Ends the session early when it aborts, failing it with
   * `IdleClaudeQueryStopped`. Given, the session settles only once the
   * client process has exited (`CLIENT_EXIT_WAIT_MS`), on every path: the
   * model list read holds its account's store until then
   * (`claudeStoreLease.ts`).
   */
  stop?: AbortSignal;
};

/** The time limit ended the session before `ask` settled. */
export class IdleClaudeQueryTimeout extends Error {}

/** `stop` ended the session before `ask` settled. */
export class IdleClaudeQueryStopped extends Error {}

/**
 * How long a closed client may take to exit before it is killed, and again
 * after the kill before the session settles regardless.
 */
export const CLIENT_EXIT_WAIT_MS = 5_000;

/** No Claude client is installed here; its message is `CLAUDE_CLIENT_MISSING_TEXT`. */
export class ClaudeClientMissing extends Error {
  constructor() {
    super(CLAUDE_CLIENT_MISSING_TEXT);
  }
}

export async function withIdleClaudeQuery<Q extends Pick<Query, "close">, T>(
  options: IdleClaudeQueryOptions<Q>,
  ask: (query: Q) => Promise<T>,
): Promise<T> {
  const executable = resolveClaudeExecutable();
  if (!options.factory && !executable) {
    throw new ClaudeClientMissing();
  }
  // Loaded when first asked for: loading the library sets a process-wide
  // environment variable, which a module that only imports the Claude
  // sign-in (claudeAuth.ts, through the renewal step) must not do. The SDK's
  // own factory is typed for the whole Query; a test's narrower stand-in
  // satisfies Q alone.
  const factory =
    options.factory ??
    ((await import("@anthropic-ai/claude-agent-sdk"))
      .query as unknown as IdleClaudeQueryFactory<Q>);
  const network = await (options.network ?? readClaudeNetwork)();
  // The account's own login, or the machine's default, and nothing
  // ambient - the same boundary a crewmate session runs under (claudeCli.ts).
  const env = {
    ...withClaudeNetwork(claudeEnvFor(undefined, options.configDir), network),
    ...options.env,
  };
  const access = carriedAccess(await accessForClient(options.settings, env));
  const flags = await handedSettings(access.settings);
  try {
    // Stopped before its client spawned: start none while a sign-in waits.
    if (options.stop?.aborted) throw new IdleClaudeQueryStopped();
    return await askIdleClient(options, ask, factory, {
      env: { ...env, ...access.env, ...options.env },
      ...(Object.keys(access.settings).length > 0 ? { settings: flags.settings } : {}),
      ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
    });
  } finally {
    await flags.remove();
  }
}

/** The session itself, on a client started with `start`: closed on every path. */
async function askIdleClient<Q extends Pick<Query, "close">, T>(
  options: IdleClaudeQueryOptions<Q>,
  ask: (query: Q) => Promise<T>,
  factory: IdleClaudeQueryFactory<Q>,
  start: Pick<Options, "env" | "settings" | "pathToClaudeCodeExecutable">,
): Promise<T> {
  const input = idleInput();
  const shown = withoutProxyAddresses(start.env ?? {});
  const write = options.output;
  const output = write ? stderrReader((text) => write(shown(text))) : undefined;
  const exits = options.stop
    ? { exit: new ClaudeClientExit(), children: [] as ChildProcess[] }
    : undefined;
  const query = factory({
    prompt: input,
    options: {
      ...start,
      cwd: options.cwd ?? process.cwd(),
      // The user's own machine-wide Claude configuration is theirs: the
      // client answers as a crewmate run would see it.
      settingSources: [],
      // Only the app's own tool servers, here none: the person's
      // connectors, plugins and project `.mcp.json` never mount.
      strictMcpConfig: true,
      ...(options.output ? { extraArgs: { "debug-to-stderr": null } } : {}),
      ...(options.utilityQos || output || exits
        ? {
            spawnClaudeCodeProcess: (spawned) => {
              const child = spawnClient(spawned, options.utilityQos === true, output);
              if (exits) {
                exits.exit.watch(child);
                exits.children.push(child);
              }
              return child;
            },
          }
        : {}),
    },
  });
  let timer: NodeJS.Timeout | undefined;
  let onStop: (() => void) | undefined;
  try {
    return await Promise.race([
      ask(query),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new IdleClaudeQueryTimeout(options.timeoutText)),
          options.timeoutMs,
        );
      }),
      ...(options.stop
        ? [
            new Promise<never>((_resolve, reject) => {
              onStop = () => reject(new IdleClaudeQueryStopped());
              if (options.stop?.aborted) onStop();
              else options.stop?.addEventListener("abort", onStop, { once: true });
            }),
          ]
        : []),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onStop) options.stop?.removeEventListener("abort", onStop);
    input.end();
    query.close();
    if (exits) await clientsExited(exits.exit, exits.children);
    // The client's last lines can still be in the pipe when the answer
    // settles; the caller reads them right after, so wait for the end.
    await output?.ended();
  }
}

/**
 * How long a closed session's stderr may take to end before its remaining
 * lines are left unread: a child the client started can hold the pipe open
 * after the client itself exits.
 */
export const CLIENT_STDERR_DRAIN_MS = 2_000;

/**
 * Resolves once every client a session spawned has exited: one still running
 * after `CLIENT_EXIT_WAIT_MS` is killed, and the wait ends after one more.
 */
async function clientsExited(exit: ClaudeClientExit, children: ChildProcess[]): Promise<void> {
  const running = exit.running();
  if (!running || (await settlesWithin(running, CLIENT_EXIT_WAIT_MS))) return;
  for (const child of children)
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  await settlesWithin(running, CLIENT_EXIT_WAIT_MS);
}

function settlesWithin(promise: Promise<void>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Forwards a spawned client's stderr to `write`, and says when it ended. */
function stderrReader(write: (text: string) => void) {
  let done: Promise<void> | undefined;
  return {
    write,
    follow(child: ChildProcess) {
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (text: string) => write(text));
      done = new Promise<void>((resolve) => {
        child.stderr?.once("close", resolve);
        child.once("error", () => resolve());
      });
    },
    ended: async () => {
      if (!done) return;
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        done,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, CLIENT_STDERR_DRAIN_MS);
        }),
      ]);
      clearTimeout(timer);
    },
  };
}

/**
 * An input stream that never yields a message, and ends the moment it is
 * released. It is what keeps an idle read free: a session opened over it can
 * answer control requests but has nothing to answer, so no turn starts and
 * no tokens are spent.
 */
function idleInput(): AsyncIterable<SDKUserMessage> & { end: () => void } {
  let finish: (() => void) | undefined;
  return {
    end: () => finish?.(),
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<SDKUserMessage>>((resolve) => {
          finish = () => resolve({ value: undefined as never, done: true });
        }),
    }),
  };
}

/**
 * The SDK's spawn, at utility QoS when asked (`atUtilityQos`, the same
 * treatment git and pnpm get): a background read must never compete with
 * the character's frame. The SDK reads no stderr from a custom spawn such as
 * this one, so this spawn pipes stderr to `output` itself, and only when
 * `output` is given; owning the child lets the session wait for its stderr
 * to end.
 */
function spawnClient(
  options: SpawnOptions,
  utilityQos: boolean,
  output?: ReturnType<typeof stderrReader>,
): ChildProcess & SpawnedProcess {
  const command = utilityQos
    ? atUtilityQos(options.command, options.args)
    : { file: options.command, args: [...options.args] };
  const spawnOptions = {
    ...(options.cwd ? { cwd: options.cwd } : {}),
    env: options.env,
    signal: options.signal,
  };
  if (!output) {
    return spawn(command.file, command.args, {
      ...spawnOptions,
      stdio: ["pipe", "pipe", "ignore"],
    });
  }
  const child = spawn(command.file, command.args, {
    ...spawnOptions,
    stdio: ["pipe", "pipe", "pipe"],
  });
  output.follow(child);
  return child;
}
