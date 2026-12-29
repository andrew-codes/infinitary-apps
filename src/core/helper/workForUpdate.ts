import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { writePrivate } from "../devices/identity";
import { hostEnv } from "../hostEnv";
import { type BackgroundContext, launchctlOf, readInstalled } from "./background";
import { folderHolder, processAlive } from "./lock";
import { type Agent, launchdLifecycle, reloadAgent } from "./serviceLifecycle";

/**
 * This Mac's own update of the installed app while its work runs from that
 * same app (docs/view.md, "Its work while its app updates"). macOS's
 * installer replaces no app a process still runs from, so the work saves
 * what it does and ends before the window quits, and starts again however
 * the update went:
 *
 * - the next launch, of the new version or the old one, sets it up again
 *   while `STOPPED_FOR_UPDATE_FILE` is there, before its home answers;
 * - a quit that did not happen starts it again at once (`startAgain`);
 * - with neither, a shell outside the app loads the agent again after
 *   `START_AGAIN_AFTER_S`.
 *
 * Work that runs from a copy of its own (`installed.json` names it) never
 * stands in the installer's way and is left alone.
 */

/** Kept in the work folder from the stop until a run takes the folder again. */
export const STOPPED_FOR_UPDATE_FILE = "stopped-for-update.json";
const noteSchema = z.object({ version: z.literal(1), id: z.string().min(1) });

/** How long the shell outside the app waits: past the seconds an installer needs to replace it. */
const START_AGAIN_AFTER_S = 300;

/** How long the stop waits for the run to be gone: past launchd's own 20 s force. */
const GONE_WAIT_MS = 30_000;
const GONE_LOOK_MS = 100;

/** Whether the work here was stopped for this Mac's own update and no run took its folder since. */
export async function stoppedForUpdate(dataDir: string): Promise<boolean> {
  try {
    const text = await readFile(join(dataDir, STOPPED_FOR_UPDATE_FILE), "utf8");
    return noteSchema.safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}

/** A run that took the folder is the work started again. */
export async function startedAfterUpdate(dataDir: string): Promise<void> {
  await rm(join(dataDir, STOPPED_FOR_UPDATE_FILE), { force: true });
}

export type WorkForUpdate = {
  /**
   * Ends the work that runs from the installed app and answers true once
   * launchd let its agent go and its process is gone; false when none stands
   * in the installer's way. Throws, with the work started again, when it
   * does not end.
   */
  stop(): Promise<boolean>;
  /** Starts the work again after a stop the app was not replaced after. */
  startAgain(): Promise<void>;
  /** Whether work stopped for an update still waits for its start here. */
  stopped(): Promise<boolean>;
};

export type WorkForUpdateOptions = {
  /** Loads the agent again later from outside the app; a stand-in launchctl with no program starts none. */
  later?: (command: readonly [string, ...string[]]) => void;
  /** Whether a process still runs. */
  alive?: (pid: number) => boolean;
  waitMs?: number;
};

/** The work of this Mac's window, as its update stops and starts it. */
export function workForUpdate(
  context: BackgroundContext,
  options: WorkForUpdateOptions = {},
): WorkForUpdate {
  const { dataDir, uid } = context;
  const launchctl = launchctlOf(context);
  const launchd = launchdLifecycle(launchctl, uid);
  const alive = options.alive ?? processAlive;
  const holder = () => {
    const pid = folderHolder(dataDir, alive);
    return pid === process.pid ? null : pid;
  };
  const note = (id: string) =>
    writePrivate(
      join(dataDir, STOPPED_FOR_UPDATE_FILE),
      `${JSON.stringify({ version: 1, id }, null, 2)}\n`,
    );
  // A removed computer keeps no grant, and its work never starts again.
  const joined = () =>
    access(join(dataDir, "home.json")).then(
      () => true,
      () => false,
    );

  async function startAgain(): Promise<void> {
    if (!(await stoppedForUpdate(dataDir))) return;
    const { service } = readInstalled(dataDir);
    if (!service || !(await joined())) return startedAfterUpdate(dataDir);
    if (!(await reloadAgent(launchctl, uid, service)))
      // i18n-exempt: a line of the app's own log, never shown
      console.warn("[work] launchd did not start the work again after an update that did not run");
  }

  return {
    async stop() {
      const { service, app } = readInstalled(dataDir);
      if (!service || app !== null) return false;
      const run = holder();
      if (
        run === null &&
        !(await stoppedForUpdate(dataDir)) &&
        !(await launchd.holds(service.label))
      )
        return false;
      // The note comes first, so the run it stops saves its turns, and the
      // later start is armed before anything stops, so a crash here leaves
      // the work stopped for minutes, never for good.
      const id = randomUUID();
      note(id);
      armStart(service, id);
      await launchd.stop(service.label);
      const until = Date.now() + (options.waitMs ?? GONE_WAIT_MS);
      for (;;) {
        const ended = run === null || !alive(run);
        // Its home moved the work to a copy of its own meanwhile, which holds nothing up.
        if (ended && readInstalled(dataDir).app !== null) return true;
        if (ended && holder() === null && !(await launchd.holds(service.label))) break;
        if (Date.now() >= until) {
          await startAgain();
          // i18n-exempt: the update's own failure record; the window says its typed problem
          throw new Error("The work running from this app did not end for its update.");
        }
        await new Promise((resolve) => setTimeout(resolve, GONE_LOOK_MS));
      }
      // A run launchd started between the note and the stop took the first note away.
      note(id);
      return true;
    },
    startAgain,
    stopped: async () => (await stoppedForUpdate(dataDir)) && (await joined()),
  };

  function armStart(service: Agent, id: string): void {
    const { program } = launchctl;
    const later = options.later ?? (program ? runLater : undefined);
    later?.(startLaterCommand(program ?? "launchctl", context, service, id));
  }
}

/**
 * Loads the agent again after `afterS`, for the system's own shell: only
 * while the note still names this stop, so one left from an earlier try
 * never starts the work during a later install.
 */
export function startLaterCommand(
  program: string,
  context: Pick<BackgroundContext, "dataDir" | "uid">,
  service: Agent,
  id: string,
  afterS = START_AGAIN_AFTER_S,
): [string, ...string[]] {
  // i18n-exempt: a shell script for the system's own shell, never words a person reads.
  const script = `sleep "$1"; /usr/bin/grep -qF "$2" "$3" 2>/dev/null && [ -e "$4" ] && exec "$0" bootstrap "$5" "$6"`;
  return [
    "/bin/sh",
    "-c",
    script,
    program,
    String(afterS),
    id,
    join(context.dataDir, STOPPED_FOR_UPDATE_FILE),
    join(context.dataDir, "home.json"),
    `gui/${context.uid}`,
    service.file,
  ];
}

/** In a session of its own, away from the app's folder, so it neither ends with the app nor holds it. */
function runLater([shell, ...args]: readonly [string, ...string[]]): void {
  const child = spawn(shell, args, {
    detached: true,
    stdio: "ignore",
    cwd: "/",
    env: hostEnv(),
  });
  child.on("error", (error) =>
    // i18n-exempt: a line of the app's own log, never shown
    console.warn(`[work] could not arm the work's later start: ${error.message}`),
  );
  child.unref();
}
