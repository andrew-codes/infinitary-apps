import { execFile, spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";

/**
 * macOS's own privacy log (docs/macos-privacy.md, "What the log says"): the
 * one reader every watch on a computer hears, and what its lines mean.
 *
 * Every line it reads is macOS's (tccd's `AUTHREQ_*` lines): a request's
 * context names its service, its attribution names the app macOS holds
 * responsible and the process that reached the data, its prompting line says
 * macOS shows its question, and its result names the answer.
 */

export const SYSTEM_LOG = "/usr/bin/log";

/** What the watch asks the log for: every request line tccd writes, as JSON. */
export const PRIVACY_LOG_ARGS = [
  "stream",
  "--style",
  "ndjson",
  "--predicate",
  'subsystem == "com.apple.TCC" AND category == "access" AND eventMessage BEGINSWITH "AUTHREQ_"',
] as const;

export type PrivacyLogLine =
  /** `preflight` marks a request that only asks whether the permission is held. */
  | { kind: "context"; request: string; service: string; preflight: boolean }
  /** `program` is the file of the process that reached the data. */
  | {
      kind: "attribution";
      request: string;
      /** Absent where macOS names none, as for a process that reached the data for itself. */
      responsible?: number;
      /** The file of the app that started the program, still named once that app has ended. */
      startedBy?: string;
      accessing: number;
      /** The program asked macOS itself; otherwise a system service asked about it. */
      asksItself: boolean;
      program?: string;
    }
  /** macOS shows its question, now or again once the one before it is answered. */
  | { kind: "prompting"; request: string }
  | { kind: "result"; request: string; answer: PrivacyAnswer };

/** macOS's answer to a request: its `authValue`, 0 refused and 2 allowed. */
export type PrivacyAnswer = "allowed" | "refused" | "other";

function messageOf(line: string): string | undefined {
  if (!line.startsWith("{")) return undefined;
  try {
    const parsed = JSON.parse(line) as { eventMessage?: unknown };
    return typeof parsed.eventMessage === "string" ? parsed.eventMessage : undefined;
  } catch {
    return undefined;
  }
}

export function readPrivacyLogLine(line: string): PrivacyLogLine | undefined {
  const message = messageOf(line.trim());
  if (!message) return undefined;
  const request = /^AUTHREQ_[A-Z]+: msgID=([^,\s]+),/.exec(message)?.[1];
  if (!request) return undefined;
  if (message.startsWith("AUTHREQ_CTX:")) {
    const service = /\bservice=([A-Za-z]+)/.exec(message)?.[1];
    if (!service) return undefined;
    return { kind: "context", request, service, preflight: /\bpreflight=yes\b/.test(message) };
  }
  if (message.startsWith("AUTHREQ_ATTRIBUTION:")) {
    const held = /responsible=\{TCCDProcess: ([^}]*)\}/.exec(message)?.[1];
    const responsible = held && /\bpid=(\d+)/.exec(held)?.[1];
    const startedBy = held && /\bresponsible_path=(.+?)(?:, binary_path=|$)/.exec(held)?.[1];
    // A process that asks for itself is named as `requesting` alone.
    const askedAbout = /accessing=\{TCCDProcess: ([^}]*)\}/.exec(message)?.[1];
    const reached = askedAbout ?? /requesting=\{TCCDProcess: ([^}]*)\}/.exec(message)?.[1];
    const accessing = reached && /\bpid=(\d+)/.exec(reached)?.[1];
    if (!accessing) return undefined;
    const program = /\bbinary_path=(.+)$/.exec(reached)?.[1];
    return {
      kind: "attribution",
      request,
      ...(responsible ? { responsible: Number(responsible) } : {}),
      ...(startedBy ? { startedBy } : {}),
      accessing: Number(accessing),
      asksItself: askedAbout === undefined,
      ...(program ? { program } : {}),
    };
  }
  if (message.startsWith("AUTHREQ_PROMPTING:")) return { kind: "prompting", request };
  if (message.startsWith("AUTHREQ_RESULT:")) {
    const value = /\bauthValue=(\d+)/.exec(message)?.[1];
    if (value === undefined) return undefined;
    const answer = value === "2" ? "allowed" : value === "0" ? "refused" : "other";
    return { kind: "result", request, answer };
  }
  return undefined;
}

export type ProcessReader = {
  parent(pid: number): Promise<number | undefined>;
  cwd(pid: number): Promise<string | undefined>;
};

/** What one of macOS's own tools prints, or undefined when it fails or takes too long. */
export function runTool(
  file: string,
  args: readonly string[],
  timeout = 5_000,
): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      file,
      [...args],
      { env: hostEnv(), timeout, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => done(error ? undefined : stdout),
    );
  });
}

/** macOS's own `ps` and `lsof`, which read a process of this user without a password. */
export const systemProcessReader: ProcessReader & {
  command(pid: number): Promise<string | undefined>;
} = {
  parent: async (pid) => {
    const out = await runTool("/bin/ps", ["-o", "ppid=", "-p", String(pid)]);
    const parent = Number(out?.trim());
    return Number.isInteger(parent) && parent > 0 ? parent : undefined;
  },
  // `-ww` keeps ps from cutting a long command line short.
  command: (pid) => runTool("/bin/ps", ["-ww", "-o", "args=", "-p", String(pid)]),
  cwd: async (pid) => {
    const out = await runTool("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
    return out
      ?.split("\n")
      .find((line) => line.startsWith("n"))
      ?.slice(1);
  },
};

/** A live task and the folder its crewmate works in. */
export type TaskPlace = { taskId: string; dir: string };

/**
 * The task whose process reached the data: the process, or the nearest of
 * its parents, works inside that task's working copy. A crewmate's own
 * program starts there and so does every command it runs, so a command
 * that moved elsewhere is still found through its parent. The walk stops
 * at this app, which is every crewmate's parent. macOS names a folder by
 * its real path (`/private/var/...` for `/var/...`), so a task's folder is
 * compared by its real path too.
 */
export async function taskOfProcess(
  pid: number,
  options: { reader: ProcessReader; places: readonly TaskPlace[]; self: number },
): Promise<string | undefined> {
  if (options.places.length === 0) return undefined;
  const places = await Promise.all(
    options.places.map(async (place) => ({
      ...place,
      dir: await realpath(place.dir).catch(() => resolve(place.dir)),
    })),
  );
  const seen = new Set<number>();
  let at: number | undefined = pid;
  while (at !== undefined && at > 1 && at !== options.self && !seen.has(at)) {
    seen.add(at);
    const cwd = await options.reader.cwd(at);
    if (cwd) {
      const folder = resolve(cwd);
      const found = places.find(
        (place) => folder === place.dir || folder.startsWith(place.dir + sep),
      );
      if (found) return found.taskId;
    }
    at = await options.reader.parent(at);
  }
  return undefined;
}

/** One run of the log reader: each line it prints, then its end. */
export type PrivacyLogRun = (heard: { line: (text: string) => void; ended: () => void }) => {
  stop: () => void;
};

/** Runs the log reader (`SYSTEM_LOG`, or a development run's stand-in) with the watch's arguments. */
export function runPrivacyLog(program: string): PrivacyLogRun {
  return (heard) => {
    let ended = false;
    const child = spawn(program, [...PRIVACY_LOG_ARGS], {
      env: hostEnv(),
      stdio: ["ignore", "pipe", "ignore"],
    });
    let rest = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (ended) return;
      const lines = (rest + chunk).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) heard.line(line);
    });
    const end = () => {
      if (ended) return;
      ended = true;
      heard.ended();
    };
    child.on("error", end);
    child.on("close", end);
    return {
      stop: () => {
        ended = true;
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      },
    };
  };
}

/** How soon an ended log reader is begun again: 5 seconds, doubling to 5 minutes. */
const RESTART_FIRST_MS = 5_000;
const RESTART_MOST_MS = 5 * 60_000;

/**
 * One reader of macOS's log for every watch on a computer. A reader that ends
 * is begun again, since a program could open a device unseen while none
 * runs. An account that may not read the log ends it at once every time, so
 * the wait doubles until a reader has lasted as long as the longest wait.
 */
export function sharedPrivacyLog(run: PrivacyLogRun): PrivacyLogRun {
  const listeners = new Set<Parameters<PrivacyLogRun>[0]>();
  let running: { stop: () => void } | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  let wait = RESTART_FIRST_MS;
  const begin = (): void => {
    again = undefined;
    const began = Date.now();
    running = run({
      line: (text) => {
        for (const heard of listeners) heard.line(text);
      },
      ended: () => {
        running = undefined;
        if (Date.now() - began >= RESTART_MOST_MS) wait = RESTART_FIRST_MS;
        again = setTimeout(begin, wait);
        again.unref();
        wait = Math.min(wait * 2, RESTART_MOST_MS);
        for (const heard of listeners) heard.ended();
      },
    });
  };
  return (heard) => {
    listeners.add(heard);
    if (!running && !again) begin();
    return {
      stop: () => {
        listeners.delete(heard);
        if (listeners.size > 0) return;
        clearTimeout(again);
        again = undefined;
        running?.stop();
        running = undefined;
      },
    };
  };
}

/**
 * This computer's privacy log, or undefined where the system keeps none: a
 * test's or a development run's stand-in for the reader where it names one, so
 * no test reads the Mac it runs on (docs/macos-privacy.md, "Stand-ins").
 */
export function privacyLogHere(standIn: string | undefined): PrivacyLogRun | undefined {
  const program = standIn || (hostPlatform() === "darwin" ? SYSTEM_LOG : undefined);
  return program ? sharedPrivacyLog(runPrivacyLog(program)) : undefined;
}
