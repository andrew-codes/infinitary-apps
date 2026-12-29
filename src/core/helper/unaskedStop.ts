import { join } from "node:path";
import type { UnaskedStop } from "@shared/unaskedStop";
import { RUN_STOP_FOR_FILE, type RunInstance, readJsonFile } from "./windowsTask";

/**
 * A stop signal nobody asked for (docs/run.md, "A stop nobody asked for"):
 * another program ended the first mate's run, as a crewmate's command that
 * stops everything on a port does. The app writes a request naming the run
 * before every stop of its own (`requestRunStop`), so a signal with none is
 * another program's, and the run ends with a failure its starter starts
 * again. The system's own stop - a log out, a shutdown, `launchctl bootout`,
 * `systemctl stop` - leaves no request either, and nothing here can tell it
 * from another program's: launchd and systemd never restart what they stop.
 */

/**
 * The code a run ends with after a stop signal nobody asked for: 128 and
 * SIGTERM's number, whichever signal it was. Never `RUN_UPDATED_EXIT`, which asks
 * launchd to start the job even while launchd is the one stopping it.
 */
export const UNASKED_STOP_EXIT = 143;

/** The unasked stop within `UNASKED_STOP_WINDOW_MS` that stays stopped. */
export const UNASKED_STOP_LIMIT = 3;
export const UNASKED_STOP_WINDOW_MS = 60 * 60_000;

/**
 * Whether a stop was asked of exactly this run. The request stays where it
 * is, for `watchRunStop` to take away. Its time is not read: only a request
 * written after this run started can name its process and start.
 */
export function stopRequested(dataDir: string, run: RunInstance): boolean {
  const request = readJsonFile(join(dataDir, RUN_STOP_FOR_FILE)) as Partial<RunInstance> | null;
  return request?.pid === run.pid && request?.startedAt === run.startedAt;
}

/** The times that still count at `now`: within the hour, and since this computer last started. */
export function countedStops(times: readonly number[], now: number, booted: number): number[] {
  return times.filter((at) => at <= now && now - at <= UNASKED_STOP_WINDOW_MS && at >= booted);
}

/** How a run ends after a stop signal. */
export type SignalEnd =
  | { asked: true }
  | {
      asked: false;
      stop: Omit<UnaskedStop, "stoppedAt">;
      /** The times the next unasked stop counts from. */
      times: number[];
    };

/**
 * What a run heard of its own stop. A signal reads the request, and so does
 * the end just before the run exits: a Stop pressed while an unasked stop is
 * under way is still the person's stop.
 */
export class RunStops {
  private signal: { name: string; at: number } | null = null;
  private asked = false;

  constructor(
    private readonly options: {
      /** Whether a stop was asked of this run (`stopRequested`). */
      requested: () => boolean;
      /** The unasked stops the last runs kept. */
      before: () => readonly number[];
      now: () => number;
      booted: () => number;
    },
  ) {}

  heard(signal: string): void {
    this.signal ??= { name: signal, at: this.options.now() };
    this.asked ||= this.options.requested();
  }

  /** The app or the person asked this run to end: its watch took the request away, or it ends for good. */
  told(): void {
    this.asked = true;
  }

  /** Read just before the run exits; null for an end no signal started. */
  end(): SignalEnd | null {
    if (!this.signal) return null;
    if (this.asked || this.options.requested()) return { asked: true };
    const { name, at } = this.signal;
    const times = [...countedStops(this.options.before(), at, this.options.booted()), at];
    const count = times.length;
    const held = count >= UNASKED_STOP_LIMIT;
    return {
      asked: false,
      stop: { signal: name, at, count, held },
      times: held ? [] : times,
    };
  }
}
