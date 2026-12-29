import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The note's file, in the data folder of the process that writes it. */
export const RUN_NOTE_FILE = "run-note.json";
/** The note of the run before the one working from the folder, or of the last one while none does. */
export const LAST_RUN_FILE = "last-run.json";

/** A run as its note names it. */
export type NotedRun = {
  pid: number;
  startedAt: number;
  /** The systemd units its programs were in as it started; empty off Linux and in an older note. */
  units: string[];
  /** When it stopped in order; undefined while it runs and after any other end. */
  endedAt?: number;
};

export type RunNote = {
  /**
   * The last run in this folder ended without stopping in order: a crash,
   * a kill or a power loss left its note behind (docs/inbox.md, "A turn the
   * app stops under twice").
   */
  endedUnexpectedly: boolean;
  /** The run before this one, however it ended; undefined on the folder's first run. */
  previous: Promise<NotedRun | undefined>;
  /** This run stops in order: the next start reads a clean end. Safe to call twice. */
  end: () => void;
};

/**
 * Notes that a process started, in its own data folder, and tells whether the
 * previous run there stopped in order (docs/inbox.md, "A turn the app stops
 * under twice"). The home's `createServices` and the work mode's
 * `startHelper` each call it once, before anything they hold can deliver a
 * turn, and call `end` once what they hold has let go, so the note means the
 * same on every computer. Each data folder has one process at a time (the
 * single-instance lock, `running.lock`), so the note has one writer.
 *
 * The note is written exclusively, so a start that finds one already there
 * knows the last run never removed it; it is then rewritten for this run.
 * Either way the last run's note goes on as `LAST_RUN_FILE`, so this start and
 * `infinitary status` can ask the system why that run ended (`memoryStop.ts`).
 *
 * A folder the note cannot be written in reads as a clean end: the breaker
 * it feeds only ever holds work, so a missing fact keeps today's rule.
 */
export function beginRunNote(
  dir: string,
  options: {
    log?: (line: string) => void;
    pid?: number;
    now?: () => number;
    units?: string[];
  } = {},
): RunNote {
  const path = join(dir, RUN_NOTE_FILE);
  const now = options.now ?? Date.now;
  const run: NotedRun = {
    pid: options.pid ?? process.pid,
    startedAt: now(),
    units: options.units ?? runningUnits(),
  };
  let endedUnexpectedly = false;
  let written = false;
  for (let attempt = 0; attempt < 2 && !written; attempt += 1) {
    try {
      writeFileSync(path, noteText(run), { flag: "wx", mode: 0o600 });
      written = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        // i18n-exempt: a log line, never shown
        options.log?.(`could not write the run note: ${(error as Error).message}`);
        break;
      }
      try {
        keepAndRemove(dir);
      } catch (removing) {
        // Such as a note another program holds open on Windows: like a note
        // that cannot be written, it reads as a clean end.
        // i18n-exempt: a log line, never shown
        options.log?.(`could not replace the run note: ${(removing as Error).message}`);
        break;
      }
      endedUnexpectedly = true;
    }
  }
  let ended = !written;
  return {
    endedUnexpectedly,
    previous: readNotedRun(join(dir, LAST_RUN_FILE)),
    end: () => {
      if (ended) return;
      ended = true;
      try {
        keepAndRemove(dir, { ...run, endedAt: now() });
      } catch (error) {
        // i18n-exempt: a log line, never shown
        options.log?.(`could not remove the run note: ${(error as Error).message}`);
      }
    },
  };
}

/**
 * Takes the note away, keeping its run as the last one first. Only the
 * removal can fail the caller: a last run that could not be kept, as on a
 * full disk, costs the next start its cause, never a note that reads as a crash.
 */
function keepAndRemove(dir: string, ended?: NotedRun): void {
  const path = join(dir, RUN_NOTE_FILE);
  const last = join(dir, LAST_RUN_FILE);
  try {
    if (ended) writeFileSync(last, noteText(ended), { mode: 0o600 });
    else copyFileSync(path, last);
  } catch {}
  rmSync(path, { force: true });
}

function noteText(run: NotedRun): string {
  return `${JSON.stringify(run)}\n`;
}

/**
 * The systemd units this process and the programs it started are in. A window
 * is in two: Chromium moves the main process to a scope of its own and leaves
 * its helpers in the one that launched the app (a desktop entry's, a terminal
 * tab's), and the app cannot live without either. No crew program runs yet
 * when the note is written. Read at once, so the note names them from its first
 * write: nothing writes it again before a kill.
 */
function runningUnits(): string[] {
  const units = new Set<string>();
  const read = (path: string): string => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return "";
    }
  };
  const children = read(`/proc/self/task/${process.pid}/children`).split(" ").filter(Boolean);
  for (const pid of ["self", ...children]) {
    const unit = read(`/proc/${pid}/cgroup`).trim().split("/").at(-1);
    if (unit && /\.(scope|service)$/.test(unit)) units.add(unit);
  }
  return [...units];
}

/** The run a note names, or undefined where there is none to read. */
export async function readNotedRun(path: string): Promise<NotedRun | undefined> {
  try {
    const note = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    const { pid, startedAt, units, endedAt } = note;
    if (typeof pid !== "number" || typeof startedAt !== "number") return undefined;
    return {
      pid,
      startedAt,
      units: Array.isArray(units) ? units.filter((unit) => typeof unit === "string") : [],
      ...(typeof endedAt === "number" ? { endedAt } : {}),
    };
  } catch {
    return undefined;
  }
}
