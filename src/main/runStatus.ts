import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { runIdentity } from "@core/helper/runAgent";
import { type MemoryStop, memoryStopWords, readMemoryStop } from "@core/memoryStop";
import { LAST_RUN_FILE, type NotedRun, RUN_NOTE_FILE, readNotedRun } from "@core/runNote";
import type { z } from "zod";
import {
  lockHolder,
  processAlive,
  RUN_LAST_STOP,
  RUN_MARKER,
  type RunMarker,
  RunMarkerSchema,
  type RunStop,
  RunStopSchema,
} from "./runCommand";
import type { RunEnvironment } from "./runEnvironment";
import { commandWords } from "./workCommand";

export const STATUS_WORDS = {
  usage: [
    "Usage: infinitary status [--json]",
    "Reads the command's status without starting Infinitary.",
  ],
  running: "A command is running Infinitary here.",
  stopped: "No command is running Infinitary here.",
  unknown: "Infinitary could not read whether a command is running here.",
  noStop: "No previous stop was recorded.",
  lastStop: "Last recorded stop:",
  interrupted:
    "The last command ended without recording why. Its stop time and exit code are unknown.",
  unreadable: "The command's saved status could not be read.",
  otherProcess: "Another process holds this folder; its status is not recorded by the run command.",
  noEnvironment: "No environment reading was recorded.",
  environment: "Environment when the command started (not a live check):",
  display: {
    own: "Hidden pages use Infinitary's own display.",
    session: "A display was named by the login session.",
    none: "No display was available for hidden pages.",
    unknown: "Whether hidden pages can draw here is unknown.",
  },
  keychain: {
    locked: "This account's login Keychain was locked; sign-ins kept there may be unavailable.",
    unlocked: "This account's login Keychain was unlocked; this does not check any sign-in.",
    absent: "This account had no login Keychain.",
    unknown: "This account's login Keychain's lock state was not available.",
    "not-applicable": "The macOS Keychain is not used on this system.",
  },
  voice: "Voice is not prepared when a command starts Infinitary.",
  notifications: "Delivery of notifications in this session has not been checked.",
} as const;

export function statusCommand(argv: readonly string[], defaultApp: boolean): string[] | null {
  const words = commandWords(argv, defaultApp);
  return words?.[0] === "status" ? words.slice(1) : null;
}

type Reading<T> = { kind: "read"; value: T } | { kind: "absent" | "unreadable" };
function readRecord<T>(path: string, schema: z.ZodType<T>): Reading<T> {
  try {
    const parsed = schema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? { kind: "read", value: parsed.data } : { kind: "unreadable" };
  } catch (error) {
    return { kind: (error as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "unreadable" };
  }
}

type UnrecordedStop = {
  pid: number;
  startedAt: string;
  stoppedAt: null;
  reason: "unrecorded";
  exitCode: null;
  lines: string[];
};
export type RunStatus = {
  schemaVersion: 1;
  /** null is unreadable, never a false stopped report. This is the run command's status. */
  running: boolean | null;
  run: RunMarker | null;
  lastStop: RunStop | UnrecordedStop | null;
  environment: RunEnvironment | null;
  problems: string[];
};

/**
 * Read-only: no core, lock acquisition, migration, Keychain query, or file
 * creation. The note's run is read by the birth it keeps on Windows
 * (`runIdentity`), as the window's startup reads it (`commandHolding`), so a
 * program that took the number of a run that ended is not that run, and one
 * whose birth cannot be read is not known to be it; a folder whose lock
 * another process holds while its note names no run seen to be live is
 * unknown, never stopped or that run, so no window joins as if nothing ran
 * nor as its owner.
 */
export function readRunStatus(
  dataDir: string,
  alive: (pid: number, birth?: string) => boolean | null = runIdentity,
): RunStatus {
  // Stop precedes marker: a concurrent clean stop writes history before removing the marker.
  let stop = readRecord(join(dataDir, RUN_LAST_STOP), RunStopSchema);
  const marker = readRecord(join(dataDir, RUN_MARKER), RunMarkerSchema);
  const holder = lockHolder(dataDir);
  const problems: string[] = [];
  if (stop.kind === "unreadable" || marker.kind === "unreadable")
    problems.push(STATUS_WORDS.unreadable);
  let running: boolean | null = marker.kind === "unreadable" ? null : false;
  const run = marker.kind === "read" ? marker.value : null;
  // Whether the noted run's exit is not known: its birth cannot be read while the lock is held, so
  // it may be the one holding it. A lock nobody holds is the run gone, read or not.
  let unread = false;
  if (run) {
    const holds = alive(run.pid, run.birth);
    unread = holds === null && holder !== null;
    running = unread ? null : holds === true && (holder === undefined || holder === run.pid);
    // Pick up a stop written while the marker was being read.
    if (!running) stop = readRecord(join(dataDir, RUN_LAST_STOP), RunStopSchema);
  }
  if (!running && marker.kind !== "unreadable") {
    if (
      holder !== null &&
      (holder === undefined || (holder !== run?.pid && alive(holder) !== false))
    ) {
      running = null;
      problems.push(STATUS_WORDS.otherProcess);
    }
  }
  let lastStop: RunStatus["lastStop"] = stop.kind === "read" ? stop.value : null;
  // A run gone without its stop written ended unrecorded; one whose exit is not known keeps the
  // stop written before it, never one made up for it.
  if (
    run &&
    !running &&
    !unread &&
    (lastStop?.pid !== run.pid || lastStop.startedAt !== run.startedAt)
  ) {
    lastStop = {
      pid: run.pid,
      startedAt: run.startedAt,
      stoppedAt: null,
      reason: "unrecorded",
      exitCode: null,
      lines: [STATUS_WORDS.interrupted],
    };
  }
  return {
    schemaVersion: 1,
    running,
    run: running ? run : null,
    lastStop,
    environment: run
      ? (run.environment ?? null)
      : marker.kind === "unreadable"
        ? null
        : ((stop.kind === "read" ? stop.value.environment : null) ?? null),
    problems,
  };
}

/** The run before the one working from the folder, a window's included, or the last one while none does. */
export async function lastNotedRun(dataDir: string): Promise<NotedRun | undefined> {
  const noted = await readNotedRun(join(dataDir, RUN_NOTE_FILE));
  const live = noted && lockHolder(dataDir) === noted.pid && processAlive(noted.pid);
  return noted && !live ? noted : readNotedRun(join(dataDir, LAST_RUN_FILE));
}

/** The last run's stop for memory, as status reports it: ISO time and why (`MemoryStop`). */
export type StatusMemoryStop = { pid: number; stoppedAt: string; by: MemoryStop["by"] };

export function statusText(status: RunStatus & { memoryStop?: StatusMemoryStop | null }): string {
  const lines: string[] = [
    status.running === true
      ? STATUS_WORDS.running
      : status.running === false
        ? STATUS_WORDS.stopped
        : STATUS_WORDS.unknown,
  ];
  const memory = status.memoryStop;
  // A stop on record from another run than the one memory ended came before it, and an unrecorded
  // stop of that same run is the one memory explains.
  const replaced =
    memory && (status.lastStop?.pid !== memory.pid || status.lastStop.reason === "unrecorded");
  const lastStop = replaced ? null : status.lastStop;
  if (lastStop || memory)
    lines.push(
      STATUS_WORDS.lastStop,
      ...(lastStop?.lines ?? []),
      ...(memory ? [memoryStopWords(memory.by, hostname(), memory.stoppedAt)] : []),
    );
  else lines.push(STATUS_WORDS.noStop);
  lines.push(...status.problems);
  const environment = status.environment;
  if (environment)
    lines.push(
      STATUS_WORDS.environment,
      `  ${environment.observedAt}`,
      `  ${STATUS_WORDS.display[environment.display]}`,
      `  ${STATUS_WORDS.keychain[environment.keychain]}`,
      `  ${STATUS_WORDS.voice}`,
      `  ${STATUS_WORDS.notifications}`,
    );
  else lines.push(STATUS_WORDS.noEnvironment);
  return `${lines.join("\n")}\n`;
}

export async function runStatusCommand(
  args: readonly string[],
  dataDir: string,
  readStop: (run: NotedRun) => Promise<MemoryStop | undefined> = readMemoryStop,
): Promise<{ code: number; out: string; error: string }> {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--json")) {
    return { code: 2, out: "", error: `${STATUS_WORDS.usage.join("\n")}\n` };
  }
  const last = await lastNotedRun(dataDir);
  const stop = last && (await readStop(last));
  const status = {
    ...readRunStatus(dataDir),
    memoryStop:
      last && stop
        ? { pid: last.pid, stoppedAt: new Date(stop.at).toISOString(), by: stop.by }
        : null,
  };
  return {
    code: status.running === null || status.problems.length > 0 ? 1 : 0,
    out: args[0] === "--json" ? `${JSON.stringify(status)}\n` : statusText(status),
    error: "",
  };
}
