import { type ChildProcess, spawn } from "node:child_process";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { processRoots } from "../placed/processRoots";
import { asTaskProgram } from "../taskPrograms";

/**
 * The Claude client a session's query runs, spawned by the app through the
 * SDK's supported `spawnClaudeCodeProcess` hook, so its session knows when
 * it has exited (docs/claude-client.md, "The client's process"). The SDK's
 * close ends the client's input and sends SIGTERM only 2 s on, but ends its
 * message stream after at most 2 s, whether the client has gone or not; a
 * session that let go of its store there could leave a client still running
 * on it (INF-3500).
 */

/**
 * The system's codes for a start refused for want of room for one more
 * program: a full process table, memory, or open files. They pass, so a
 * turn whose client met one goes again; a missing or refused program
 * (ENOENT, EACCES) does not, and keeps its own handling.
 */
const START_SHORTAGES: ReadonlySet<string> = new Set(["EAGAIN", "ENOMEM", "EMFILE", "ENFILE"]);

/** Where a session learns when the clients its query spawned have exited. */
export class ClaudeClientExit {
  private pending: Promise<void> | undefined;
  private refused: string | undefined;

  /** Watches a client the hook spawned until it exits. */
  watch(child: ChildProcess): void {
    const exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      // A client that never started has nothing to wait for.
      child.once("error", (error: NodeJS.ErrnoException) => {
        if (child.pid !== undefined) return;
        if (error.code !== undefined && START_SHORTAGES.has(error.code)) this.refused = error.code;
        resolve();
      });
    });
    const before = this.pending;
    const all = before ? Promise.all([before, exited]).then(() => undefined) : exited;
    this.pending = all;
    void all.then(() => {
      if (this.pending === all) this.pending = undefined;
    });
  }

  /** The shortage code of a client the system refused to start, if one was. */
  startShortage(): string | undefined {
    return this.refused;
  }

  /** Resolves once every client watched has exited; undefined when none still runs. */
  running(): Promise<void> | undefined {
    return this.pending;
  }
}

/** How a coding client is named when the system holds or stops it (`asTaskProgram`). */
// i18n-exempt: a product name.
const CLAUDE_CLIENT_LABEL = "Claude Code";

/**
 * The hook: the executable, arguments, already-filtered environment and late
 * abort signal the SDK names, unchanged, on piped streams without a terminal.
 * The client's stderr goes to the host log. With an owner, the process started
 * is that task's process root until it exits (docs/helper.md, "Running
 * tasks' resource use"): the client, or on Linux the keeper above it
 * (docs/helper/leftover-parent.md). It starts as a task's program, which
 * Linux's out-of-memory killer picks before the app (`asTaskProgram`).
 */
export function claudeClientSpawn(input: {
  stderr?: (data: string) => void;
  owner?: string;
  exit?: ClaudeClientExit;
}): NonNullable<Options["spawnClaudeCodeProcess"]> {
  return (options) => {
    const command =
      input.owner !== undefined
        ? asTaskProgram(options.command, options.args, undefined, {
            owner: input.owner,
            label: CLAUDE_CLIENT_LABEL,
          })
        : { file: options.command, args: options.args };
    const child = spawn(command.file, command.args, {
      cwd: options.cwd,
      // The SDK received the session’s already-filtered hostEnv; do not re-add ambient switches or credentials.
      env: options.env,
      signal: options.signal,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    input.exit?.watch(child);
    if (input.owner !== undefined && child.pid) {
      const release = processRoots.add(child.pid, input.owner, "session");
      child.once("exit", release);
    }
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (data: string) => input.stderr?.(data));
    return child;
  };
}
