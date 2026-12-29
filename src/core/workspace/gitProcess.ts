import { saidPart } from "@shared/i18n/said";
import { SaidError } from "@shared/i18n/saidError";
import { processRoots } from "../placed/processRoots";
import { hostPlatform } from "../platform";
import { type ProgramEnd, startProgram, startProgramInline } from "../programThread";

/** A git that had not answered within the `limitMs` its caller gave it, and was stopped. */
export class GitTookTooLong extends SaidError {
  override readonly name = "GitTookTooLong";
  constructor() {
    super(saidPart("crewmateGitTookTooLong"));
  }
}

/**
 * One git process the host runs (`git.ts`), on the programs' thread
 * (`programThread.ts`), and its output: the whole of stdout, at most
 * `maxBuffer` bytes a stream. A failure carries `stdout`, `stderr`, `cmd`,
 * the exit `code`, the `signal` that ended it and `killed` once the time
 * limit stopped it, as `execFile`'s did; an abort rejects with an
 * `AbortError`.
 *
 * A run that can be stopped - a time limit or an abort signal - leads a
 * process group of its own, and a stop ends the whole group. Git starts
 * its remote helpers as its own children: `git remote-http` and the
 * `git-remote-http` under it for an http origin, `ssh` for an ssh one.
 * Stopping git alone left them running with no parent, holding the host's
 * connection until the host dropped it, two more for every stopped attempt
 * (INF-3158). A program that put itself in a session of its own, as git's
 * detached maintenance does, is not stopped. Windows has no process group
 * to signal: there a stop ends git alone, as before.
 *
 * `timeoutMs` counts on the calling thread, from the call. `limitMs` counts
 * where git runs, from its start, so time the app's own thread is held is
 * never git's (#2707); past it the run fails with `GitTookTooLong`.
 *
 * `ownGroup` asks for such a group for a run nothing here stops, so a Ctrl-C
 * in the terminal that started the app does not reach it either.
 *
 * Nothing ends such a group with the app, so `onStart` hears git's number
 * before the app does anything else, for a caller that has to end it after
 * a restart; when it throws, git is stopped and the run fails with that.
 * Such a git starts on the calling thread, since a number sent from another
 * thread would come after the app had gone on.
 */
export async function runGitProcess(
  file: string,
  args: readonly string[],
  options: {
    env: NodeJS.ProcessEnv;
    maxBuffer: number;
    timeoutMs?: number;
    limitMs?: number;
    input?: string;
    signal?: AbortSignal;
    ownGroup?: boolean;
    onStart?: (pid: number) => void;
  },
): Promise<string> {
  const { env, maxBuffer, timeoutMs, limitMs, input, signal, onStart } = options;
  const cmd = [file, ...args].join(" ");
  if (signal?.aborted) throw Object.assign(abortError(signal), { cmd, stdout: "", stderr: "" });
  const program = {
    file,
    args,
    env,
    maxBuffer,
    ownGroup:
      (options.ownGroup || Boolean(timeoutMs) || Boolean(limitMs) || signal !== undefined) &&
      hostPlatform() !== "win32",
    ...(input === undefined ? {} : { input }),
    ...(limitMs ? { limitMs } : {}),
  };
  const here = onStart && startProgramInline(program);
  const run = here ?? startProgram(program);
  // One on the programs' thread needs no mark: that thread says what it runs (`programsRunning`).
  const unmark = here?.pid === undefined ? undefined : processRoots.addOwnWork(here.pid);
  let asked = false;
  let why: Error | undefined;
  const stop = (reason?: Error): void => {
    if (asked) return;
    asked = true;
    why = reason;
    run.stop();
  };
  const timer = timeoutMs ? setTimeout(() => stop(), timeoutMs) : undefined;
  const onAbort = () => stop(signal && abortError(signal));
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    if (here?.pid !== undefined) onStart?.(here.pid);
  } catch (caught) {
    stop(caught instanceof Error ? caught : new Error(String(caught)));
  }
  const end = await run.ended;
  unmark?.();
  if (timer) clearTimeout(timer);
  signal?.removeEventListener("abort", onAbort);
  const failure = gitError(cmd, end, why);
  if (failure) throw failure;
  return end.stdout;
}

/** The failure an end stands for, or undefined for a git that did its work; `why` is the reason it was stopped, which a time limit has none of. */
function gitError(cmd: string, end: ProgramEnd, why: Error | undefined): Error | undefined {
  const { stdout, stderr, code, signal, stopped, late, over } = end;
  let error = end.error;
  if (over)
    error = Object.assign(new RangeError(`${over} maxBuffer length exceeded`), {
      code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
    });
  else if (late) error = new GitTookTooLong();
  else if (stopped) error ??= why;
  if (!error) {
    if (code === 0 && signal === null) return undefined;
    error = Object.assign(new Error(`Command failed: ${cmd}\n${stderr}`), {
      code,
      killed: stopped,
      signal,
    });
  }
  return Object.assign(error, { cmd, stdout, stderr });
}

function abortError(signal: AbortSignal): Error {
  return Object.assign(new Error("The operation was aborted", { cause: signal.reason }), {
    name: "AbortError",
    code: "ABORT_ERR",
  });
}
