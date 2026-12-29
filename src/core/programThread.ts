import { spawn } from "node:child_process";
import { Worker } from "node:worker_threads";
import { hostEnv } from "./hostEnv";

/**
 * The thread that runs the programs the app starts often and reads to their
 * end: its own gits (`workspace/gitProcess.ts`), lsof
 * (`placed/openFiles.ts`) and its regular readings of a Mac, such as sysctl
 * and ps. None of their starts, output or ends costs the main thread more
 * than one message each way.
 *
 * What it is for is the end. On a Mac the kernel tells Node that a child is
 * exiting a moment before the child can be collected, and Node's event loop
 * (libuv's `uv__wait_children`) then collects it with a `waitpid` that
 * blocks until it can. On a busy Mac that moment lasted over half a second,
 * with the window frozen for all of it (INF-19722). A child is collected by
 * the thread that started it, so here only this thread waits.
 *
 * - Every program handed over is answered once, with its own end. When the
 *   thread itself ends, the programs it had not answered fail and the next
 *   one starts a new thread; none is run twice.
 * - Programs are stopped by the thread, which alone knows whether one was
 *   already collected, so a stop never reaches a stranger's process number.
 * - A program is born with a copy of every socket this process has open and
 *   lets go of them as it starts, so a port closed on the main thread
 *   meanwhile stays in use until then; whoever listens there again waits
 *   with `programsStarted` (`connection/listenPastStarts.ts`).
 * - A program that talks both ways while it runs, or whose process number
 *   its caller needs at once, does not fit here and stays with its caller
 *   (docs/freeze-recorder.md, "Waiting to collect an ended program").
 */

/** A program to run to its end. */
export type Program = {
  file: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  /** The most bytes kept of each of stdout and stderr; more stops the program. */
  maxBuffer: number;
  /** What it reads on its standard input. */
  input?: string;
  /** Leads a process group of its own, which a stop then ends whole. */
  ownGroup?: boolean;
  /**
   * How long it may run, in milliseconds, before it is stopped as `late`.
   * Counted where it runs: time the main thread is held is never the
   * program's, and a program that answered meanwhile keeps its answer.
   */
  limitMs?: number;
};

/** How a program ended, and what it wrote. */
export type ProgramEnd = {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Whether its caller's stop reached it while it ran. */
  stopped: boolean;
  /** Set when its own `limitMs` stopped it. */
  late?: true;
  /** The stream that went past `maxBuffer`, which stopped it. */
  over?: "stdout" | "stderr";
  /** Why it could not start, or that the thread ended before it did. */
  error?: Error;
};

export type ProgramRun = {
  /** Its end, a failed one included: this never rejects. */
  ended: Promise<ProgramEnd>;
  /** Ends it with SIGTERM; nothing once it ended or was stopped. */
  stop(): void;
};

type Order = Program & { id: number };
/** An error crosses threads without its own fields, such as `code`, so they go beside it. */
type Answer = ProgramEnd & { id: number; facts?: object; pids?: number[] };

type Programs = {
  /** Starts it and answers its process number, or undefined when it could not start. */
  run(order: Order): number | undefined;
  stop(id: number): void;
  /** The process numbers of the programs that have not ended. */
  pids(): number[];
};

/**
 * The thread's code, as plain JavaScript a worker thread evaluates
 * (`new Worker(..., { eval: true })`), as `src/core/helper/outboxWriter.ts`
 * keeps its writer: the app's main bundle has no built file of its own for a
 * thread.
 */
const CORE = `
function programs(spawn, answer) {
  const running = new Map();
  function run(order) {
    const written = { stdout: [], stderr: [] };
    const bytes = { stdout: 0, stderr: 0 };
    let child;
    let over;
    let ending = false;
    let stopped = false;
    let late = false;
    let limit;
    let answered = false;
    function settle(code, signal, error) {
      if (answered) return;
      answered = true;
      clearTimeout(limit);
      running.delete(order.id);
      const text = (stream) => Buffer.concat(written[stream]).toString("utf8");
      const end = { id: order.id, stdout: text("stdout"), stderr: text("stderr"), code, signal, stopped };
      if (over) end.over = over;
      if (late) end.late = true;
      if (error) Object.assign(end, { error, facts: { ...error } });
      answer(end);
    }
    // A start refused for want of file descriptors leaves no pipes at all.
    function letGo() {
      for (const stream of ["stdout", "stderr"]) if (child[stream]) child[stream].destroy();
    }
    function end() {
      if (ending || child.exitCode !== null || child.signalCode !== null) return false;
      ending = true;
      // Programs it started hold these pipes too: the run ends when it does.
      letGo();
      try {
        if (order.ownGroup && child.pid !== undefined) process.kill(-child.pid, "SIGTERM");
        else child.kill("SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
      return true;
    }
    try {
      child = spawn(order.file, order.args, { env: order.env, detached: order.ownGroup === true });
    } catch (error) {
      settle(null, null, error);
      return undefined;
    }
    running.set(order.id, {
      child,
      stop() {
        if (end()) stopped = true;
      },
    });
    if (order.limitMs) {
      // A start of another program can hold this thread past the limit. The
      // check after the next poll sees a program that ended in that time.
      limit = setTimeout(() => {
        setImmediate(() => {
          if (!end()) return;
          stopped = true;
          late = true;
        });
      }, order.limitMs);
    }
    child.on("error", (error) => {
      letGo();
      settle(null, null, error);
    });
    child.once("close", (code, signal) => settle(code, signal));
    if (order.input !== undefined && child.stdin) {
      // A program that ended before it read all of it breaks the pipe; its exit says why.
      child.stdin.on("error", () => {});
      child.stdin.end(order.input);
    }
    for (const stream of ["stdout", "stderr"]) {
      if (!child[stream]) continue;
      // Unheard, a pipe that fails would end this thread and every program's run with it.
      child[stream].on("error", () => {});
      child[stream].on("data", (chunk) => {
        const room = order.maxBuffer - bytes[stream];
        bytes[stream] += chunk.length;
        written[stream].push(chunk.length > room ? chunk.subarray(0, Math.max(room, 0)) : chunk);
        if (bytes[stream] > order.maxBuffer) {
          over = over || stream;
          end();
        }
      });
    }
    return child.pid;
  }
  function stop(id) {
    const program = running.get(id);
    if (program) program.stop();
  }
  function pids() {
    return [...running.values()].flatMap(({ child }) =>
      child.pid === undefined || child.exitCode !== null || child.signalCode !== null ? [] : [child.pid],
    );
  }
  return { run, stop, pids };
}
`;

const THREAD = `
const { parentPort } = require("node:worker_threads");
const running = programs(require("node:child_process").spawn, (end) => parentPort.postMessage(end));
parentPort.on("message", (order) => {
  if (order.stop) running.stop(order.id);
  else if (order.sayStarted) parentPort.postMessage({ id: order.id, pids: running.pids() });
  else running.run(order);
});
`;

function received({ id: _id, facts, ...end }: Answer): Omit<Answer, "id" | "facts"> {
  if (end.error && facts) Object.assign(end.error, facts);
  return end;
}

/**
 * Runs a program on the calling thread, for a caller that must act on its
 * process number before anything else happens. Its end is then waited for
 * here, as this file's opening says, so nothing that runs often belongs here.
 */
export function startProgramInline(program: Program): ProgramRun & { pid: number | undefined } {
  // i18n-exempt: the thread's own source, which no person reads
  const make = new Function(`${CORE}\nreturn programs;`)() as (
    start: typeof spawn,
    answer: (end: Answer) => void,
  ) => Programs;
  let settle: (end: ProgramEnd) => void;
  const ended = new Promise<ProgramEnd>((resolve) => {
    settle = resolve;
  });
  const running = make(spawn, (end) => settle(received(end)));
  const pid = running.run({ ...program, id: 0 });
  return { pid, ended, stop: () => running.stop(0) };
}

/** One thread that runs programs; the app keeps a single one (`startProgram`). */
export class ProgramThread {
  private readonly thread: Worker;
  private readonly waiting = new Map<number, (end: ProgramEnd & { pids?: number[] }) => void>();
  private nextId = 1;
  private failure: Error | undefined;

  /** `ended` hears once that this thread takes no more programs. */
  constructor(ended: () => void) {
    this.thread = new Worker(`${CORE}\n${THREAD}`, { eval: true, env: hostEnv() });
    this.thread.on("message", (answer: Answer) => {
      const settle = this.waiting.get(answer.id);
      if (!settle) return;
      this.waiting.delete(answer.id);
      if (this.waiting.size === 0) this.thread.unref();
      settle(received(answer));
    });
    this.thread.on("error", (error) => {
      this.failure = error;
      ended();
    });
    // Node delivers what the thread still sent before this, so a program
    // that was answered in time keeps its answer.
    this.thread.on("exit", (code) => {
      ended();
      // i18n-exempt: a developer log line.
      const error = new Error(`the programs' thread ended (${code})`, { cause: this.failure });
      const lost = { stdout: "", stderr: "", code: null, signal: null, stopped: false, error };
      for (const settle of this.waiting.values()) settle({ ...lost });
      this.waiting.clear();
    });
    // A program still running keeps the process alive until it is answered,
    // and an idle thread keeps none alive. After the listeners: adding a
    // worker's first "message" listener refs it again in Node.
    this.thread.unref();
  }

  start(program: Program): ProgramRun {
    const id = this.nextId++;
    const ended = this.ask({ ...program, env: { ...program.env }, id });
    return { ended, stop: () => this.thread.postMessage({ stop: true, id }) };
  }

  /**
   * Resolves once every program handed over before this call has started or
   * failed to, or the thread ended. The thread takes its messages in order,
   * and its `spawn` returns only once the system runs the program (libuv's
   * `uv_spawn` waits for the exec), so its answer comes after those starts.
   * It holds the process numbers of those still running, or undefined when
   * the thread ended.
   */
  async started(): Promise<readonly number[] | undefined> {
    return (await this.ask({ sayStarted: true, id: this.nextId++ })).pids;
  }

  private ask(
    order: Order | { sayStarted: true; id: number },
  ): Promise<ProgramEnd & { pids?: number[] }> {
    return new Promise((settle) => {
      this.thread.postMessage(order);
      this.waiting.set(order.id, settle);
      if (this.waiting.size === 1) this.thread.ref();
    });
  }
}

let current: ProgramThread | undefined;

/** Runs a program on the programs' thread, started with the first one. */
export function startProgram(program: Program): ProgramRun {
  if (!current) {
    const started: ProgramThread = new ProgramThread(() => {
      if (current === started) current = undefined;
    });
    current = started;
  }
  return current.start(program);
}

/**
 * Resolves once every program handed to the programs' thread so far has
 * started or failed to; undefined while no such thread runs.
 */
export function programsStarted(): Promise<unknown> | undefined {
  return current?.started();
}

/**
 * The process numbers of the programs the thread runs now, which only it
 * knows; undefined when it ended before it answered, so nothing says which
 * still run. It is asked rather than told at each start, which would cost the
 * main thread one more message for every program.
 */
export async function programsRunning(): Promise<readonly number[] | undefined> {
  return current ? current.started() : [];
}

/**
 * Runs a program on the programs' thread and answers its end, or null once
 * `timeoutMs` passed. The limit stops the program and answers without it,
 * since one stuck in the kernel, as lsof can be on a dead mount, may not end
 * when stopped. It is an `AbortSignal.timeout`, so a unit test reading
 * through it counts it on its load clock (`requestDeadlinesOnLoadClock`) and
 * a loaded computer does not fail it.
 */
export function programEnd(program: Program, timeoutMs: number): Promise<ProgramEnd | null> {
  const run = startProgram(program);
  const limit = AbortSignal.timeout(timeoutMs);
  return new Promise((resolve) => {
    const late = () => {
      run.stop();
      resolve(null);
    };
    limit.addEventListener("abort", late, { once: true });
    void run.ended.then((end) => {
      limit.removeEventListener("abort", late);
      resolve(end);
    });
  });
}

/** What a program printed; rejects with its `programFailure`. */
export async function programOutput(program: Program, timeoutMs: number): Promise<string> {
  const end = await programEnd(program, timeoutMs);
  if (end?.code !== 0 || end.over) throw programFailure(program.file, end);
  return end.stdout;
}

/**
 * Why a program gave no answer, a null `end` being its time limit, with the
 * `code` and `signal` Node's `execFile` puts on its error, so one reader
 * names either (`placed/execFailure.ts`).
 */
export function programFailure(file: string, end: ProgramEnd | null): Error {
  const facts = !end
    ? { code: "ABORT_ERR" }
    : end.over
      ? { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }
      : end.error
        ? { ...end.error }
        : { code: end.code, signal: end.signal };
  // i18n-exempt: a reason no person reads; every reader treats a failed reading as unknown.
  return Object.assign(new Error(`${file} failed`, { cause: end?.error }), facts);
}
