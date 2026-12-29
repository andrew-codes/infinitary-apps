import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { HostChildProcess, HostChildSpawner } from "../host";
import { ownInterval, type Repeat, restClock } from "../restClock";
import { type FromGuard, fromGuardSchema, type StartsAgain, type ToGuard } from "./messages";
import type { SilenceEvent } from "./record";
import { SILENCE_TIMES, type SilenceTimes, silenceTimesAt } from "./rule";

/**
 * The server's side of its guard (docs/run.md, "When the system pauses it"):
 * it starts the guard's process, refreshes a beat from its main thread, and
 * keeps a second thread ticking, so a main thread that is stuck still leaves
 * a server that uses processor time.
 */
export type SilenceGuardHost = {
  spawner: HostChildSpawner;
  /** How many times faster than real a development run's guard counts; absent in an installed app. */
  speed?: number;
  /** When this app may start a process of its own, where it cannot yet. */
  ready?: Promise<unknown>;
};

export type ServerGuard = {
  /**
   * Who Activity's lines go to, from now on; true once one is kept. A line
   * told nobody stays in the guard's record for the next `deliver`.
   */
  tells: (tell: (event: SilenceEvent) => boolean | Promise<boolean>) => void;
  /** Tries the kept lines again, as when the home is back in reach. */
  deliver: () => void;
  stop: () => void;
};

/** How long a guard that ended by itself is left before it is started again. */
const GUARD_AGAIN_MS = 60_000;

/** The second thread: it counts, in memory the main thread reads, and does nothing else. */
const TICKER = `
const { workerData } = require("node:worker_threads");
const ticks = new Int32Array(workerData.ticks);
setInterval(() => Atomics.add(ticks, 0, 1), workerData.every);
`;

/**
 * Which guard this app starts: an installed app always has one, and a
 * development run only where it sets how fast its guard counts
 * (`INFINITARY_SILENCE_GUARD`, 1 for real time).
 */
export function silenceGuardHost(
  spawner: HostChildSpawner,
  build: { packaged: boolean; setting: string | undefined },
): SilenceGuardHost | undefined {
  if (build.packaged) return { spawner };
  const speed = Number(build.setting);
  return speed >= 1 ? { spawner, speed } : undefined;
}

export function startServerGuard(options: {
  host: SilenceGuardHost;
  dataDir: string;
  /** This server's start, as its record names it. */
  run: string;
  startsAgain: StartsAgain | null;
  log: string;
}): ServerGuard {
  const { host, dataDir, run, startsAgain, log } = options;
  const times: SilenceTimes = host.speed ? silenceTimesAt(host.speed) : SILENCE_TIMES;
  const every: Repeat = host.speed ? ownInterval : restClock.every;
  const ticks = new Int32Array(new SharedArrayBuffer(4));
  let ticker: Worker | undefined;
  try {
    ticker = new Worker(TICKER, {
      eval: true,
      workerData: { ticks: ticks.buffer, every: times.beat },
      resourceLimits: { maxOldGenerationSizeMb: 8, maxYoungGenerationSizeMb: 1, stackSizeMb: 1 },
    });
    // Without its ticks the guard only wakes this server and never ends it.
    ticker.on("error", () => {});
    ticker.unref();
  } catch {
    ticker = undefined;
  }
  let child: HostChildProcess | undefined;
  let again: NodeJS.Timeout | undefined;
  let stopped = false;
  let untold: SilenceEvent[] = [];
  const telling = new Set<string>();
  let tell: ((event: SilenceEvent) => boolean | Promise<boolean>) | undefined;

  const post = (message: ToGuard) => child?.postMessage(message);
  const beat = () => post({ type: "beat", tick: Atomics.load(ticks, 0) });
  const deliver = () => {
    if (!tell) return;
    for (const event of untold) {
      if (telling.has(event.id)) continue;
      telling.add(event.id);
      void Promise.resolve()
        .then(() => tell?.(event) ?? false)
        .catch(() => false)
        .then((kept) => {
          telling.delete(event.id);
          if (!kept) return;
          untold = untold.filter((other) => other.id !== event.id);
          post({ type: "told", id: event.id });
        });
    }
  };
  const start = () => {
    if (stopped) return;
    const started = host.spawner.spawn();
    child = started;
    started.onMessage((message) => {
      const read = fromGuardSchema.safeParse(message);
      if (!read.success) return;
      untold = [...(read.data as FromGuard).events];
      deliver();
    });
    started.onExit(() => {
      if (child === started) child = undefined;
      if (stopped) return;
      again = setTimeout(start, GUARD_AGAIN_MS);
      again.unref();
    });
    post({ type: "guard", pid: process.pid, dataDir, run, startsAgain, times, log });
    beat();
  };
  if (host.ready) void host.ready.then(start);
  else start();
  const unbeat = every(times.beat, beat);
  return {
    tells: (next) => {
      tell = next;
      deliver();
    },
    deliver,
    stop: () => {
      stopped = true;
      unbeat();
      clearTimeout(again);
      void ticker?.terminate();
      child?.kill();
    },
  };
}

/** The guard's own notes, beside the server's data. */
export function guardLogOf(dataDir: string): string {
  return join(dataDir, "guard.log");
}
