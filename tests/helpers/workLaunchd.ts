import { existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type BackgroundContext,
  serviceLabel,
  writeInstalled,
} from "../../src/core/helper/background";
import { lockFolder } from "../../src/core/helper/lock";
import type { LaunchctlResult } from "../../src/core/helper/serviceLifecycle";
import { STOPPED_FOR_UPDATE_FILE } from "../../src/core/helper/workForUpdate";
import { scratchDir } from "./scratchDirs";

/**
 * launchd as a Mac's work meets it over its app's update, in this process:
 * it holds the agent or not, its run takes the real work folder as `work
 * run` does, a bootout answers before the run it ends is gone, and a
 * bootstrap while that run still ends answers 5 and loads nothing. No test
 * loads a real agent.
 */

/** How the run takes its stop: at once, a moment later, or only once launchd forces it, past the update's wait. */
export type RunEnds = "at-once" | "later" | "forced";

/** A live process that is not this one, as the folder's lock names the run. */
const RUN_PID = process.ppid;
const LATER_MS = 30;
/** The update's own wait here, and launchd's force after it. */
export const STOP_WAIT_MS = 150;
const FORCED_MS = 300;

export function workLaunchd(options: { app?: string | null } = {}) {
  const dataDir = join(scratchDir("infinitary-work-launchd-"), "work");
  const label = serviceLabel("dev");
  const service = {
    label,
    file: join(dirname(dataDir), "Library", "LaunchAgents", `${label}.plist`),
  };
  writeInstalled(dataDir, { service, app: options.app ?? null });
  const note = join(dataDir, STOPPED_FOR_UPDATE_FILE);
  const asked: string[] = [];
  let ends: RunEnds = "at-once";
  let held = false;
  let pid = RUN_PID;
  /** The process launchd starts at once in place of the run a bootout ends. */
  let next: number | null = null;
  let release: (() => void) | null = null;
  let starts = 0;
  const NOT_HELD: LaunchctlResult = { ok: false, output: "Could not find service", code: 113 };
  const names = (job: string | undefined) => job === `gui/502/${label}`;
  const start = () => {
    held = true;
    starts += 1;
    release = lockFolder(dataDir, { pid, alive: () => true });
    rmSync(note, { force: true });
  };
  const gone = () => {
    release?.();
    release = null;
    held = false;
  };
  const context: BackgroundContext = {
    flavor: "dev",
    dataDir,
    homeDir: dirname(dataDir),
    uid: 502,
    launchctl: async (args) => {
      asked.push(String(args[0]));
      switch (args[0]) {
        case "bootout":
          if (!held || !names(args[1])) return NOT_HELD;
          if (ends === "at-once") {
            gone();
            if (next !== null) {
              pid = next;
              start();
            }
          } else setTimeout(gone, ends === "later" ? LATER_MS : FORCED_MS);
          return { ok: true, output: "" };
        case "bootstrap":
          if (held) return { ok: false, output: "Input/output error", code: 5 };
          start();
          return { ok: true, output: "" };
        case "print":
          return !args[1]?.includes("/com.") || (held && names(args[1]))
            ? { ok: true, output: "" }
            : NOT_HELD;
        default:
          return { ok: true, output: "" };
      }
    },
  };
  return {
    context,
    dataDir,
    service,
    asked,
    /** Whether launchd holds the agent or its run holds the folder. */
    running: () => held || release !== null,
    starts: () => starts,
    /** The run of a computer that joined, as its login starts it. */
    joinedAndRunning: () => {
      writeFileSync(join(dataDir, "home.json"), "{}\n");
      start();
    },
    start,
    /** Whether the work was stopped for an update and no run took its folder since. */
    noted: () => existsSync(note),
    pid: () => pid,
    startsAgainAs: (process: number) => {
      next = process;
    },
    endsRun: (how: RunEnds) => {
      ends = how;
    },
    /** Whether the folder's holder still runs, for a holder this stand-in made up. */
    alive: (asked: number) => asked === pid && release !== null,
  };
}
