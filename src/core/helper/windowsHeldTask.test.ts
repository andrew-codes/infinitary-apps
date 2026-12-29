import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  agentProbe,
  type BackgroundContext,
  backgroundState,
  pauseInBackground,
  readInstalled,
  restartInBackground,
  resumeInBackground,
  startInBackground,
  stopInBackground,
} from "./background";
import { lockFolder } from "./lock";
import { waitBesideHeldStart } from "./windowsHeldTask";
import { RUN_STOP_FILE, type Schtasks, watchWorkRunStop } from "./windowsTask";

/**
 * Outside request #2404: on a Windows 11 PC that runs work, Task Scheduler
 * took each start, answered success and kept the task Queued, and the app
 * read that as running. The stand-in answers as it did there: success to
 * every ask, the task listed, state 2 with no instance. The PowerShell that
 * reads the state and starts the work is Windows' own to show
 * (windowsHeldTask.windows.integration.test.ts).
 */

const LAUNCHER = { executable: "C:\\Programs\\Infinitary\\Infinitary.exe", args: [] };
const releases: (() => void)[] = [];
afterEach(() => {
  for (const release of releases.splice(0)) release();
});

function queuedPc(options: { keeperStarts: boolean }) {
  const dataDir = join(scratchDir("infinitary-held-"), "work");
  const events: string[] = [];
  const kept: { label: string; dataDir: string; after: number | undefined }[] = [];
  const hold = () => {
    const release = lockFolder(dataDir);
    releases.push(release);
    return release;
  };
  const schtasks: Schtasks = Object.assign(
    async (args: readonly string[]) => {
      events.push(args[0] === "/Change" ? `/Change ${args.at(-1)}` : `${args[0]}`);
      return { ok: true, output: "SUCCESS", code: 0 };
    },
    {
      startWaitMs: 0,
      held: {
        read: async () => "held" as const,
        keep: async (task: { label: string; dataDir: string }, after?: number) => {
          events.push(existsSync(join(dataDir, RUN_STOP_FILE)) ? "keep after the stop" : "keep");
          kept.push({ ...task, after });
          if (options.keeperStarts && after === undefined) hold();
          return true;
        },
        letGo: async (label: string) => {
          events.push(`letGo ${label}`);
        },
      },
    },
  );
  const context: BackgroundContext = {
    flavor: "dev",
    dataDir,
    homeDir: scratchDir("infinitary-held-home-"),
    uid: -1,
    schtasks,
    account: "WINPC\\ada",
  };
  const start = () => startInBackground(context, { launcher: LAUNCHER, env: {}, app: null });
  const service = () => {
    const { service: recorded } = readInstalled(dataDir);
    if (!recorded) throw new Error("no task recorded");
    return recorded;
  };
  return { dataDir, context, events, kept, hold, start, service };
}

describe("a start Task Scheduler takes and keeps Queued", () => {
  it("never reads as running while no run holds the work folder, at set up or later", async () => {
    const pc = queuedPc({ keeperStarts: false });
    expect(await pc.start()).toBe("held");
    expect(await backgroundState(pc.context, pc.service())).toBe("held");
    expect(await agentProbe(pc.context, pc.service())()).toBe("failed");
    // Set up again, as Try again does, it is asked of the keeper again.
    expect(await pc.start()).toBe("held");
    expect(pc.kept).toHaveLength(2);
  });

  it("reads as running once the run the keeper started holds the folder", async () => {
    const pc = queuedPc({ keeperStarts: true });
    expect(await pc.start()).toBe("running");
    expect(pc.kept).toEqual([{ label: pc.service().label, dataDir: pc.dataDir, after: undefined }]);
    expect(await backgroundState(pc.context, pc.service())).toBe("running");
  });

  it("is told from a slow start, which gets no second start and reads as starting", async () => {
    const pc = queuedPc({ keeperStarts: true });
    if (!("schtasks" in pc.context) || !pc.context.schtasks.held) throw new Error("no stand-in");
    pc.context.schtasks.held.read = async () => "clear";
    expect(await pc.start()).toBe("starting");
    expect(pc.kept).toEqual([]);
  });

  it("gets the work going after a pause too, and leaves the keeper to start a restarted run", async () => {
    const pc = queuedPc({ keeperStarts: true });
    await pc.start();
    pc.events.length = 0;
    await pauseInBackground(pc.context, pc.service());
    releases.pop()?.();
    await resumeInBackground(pc.context, pc.service());
    expect(pc.events).toEqual([
      "/Change /DISABLE",
      `letGo ${pc.service().label}`,
      "/Change /ENABLE",
      "/Run",
      "keep after the stop",
    ]);

    const other = queuedPc({ keeperStarts: true });
    await other.start();
    // The keeper waits for the live run's end, so it is there before that run is asked to stop.
    expect(await restartInBackground(other.context, other.service())).toBe("running");
    expect(other.kept.at(-1)?.after).toBe(process.pid);
    expect(other.events.at(-1)).toBe("keep");
    expect(existsSync(join(other.dataDir, RUN_STOP_FILE))).toBe(true);
  });

  it("takes the sign-in start away with the task, and asks the run the app started to stop", async () => {
    const pc = queuedPc({ keeperStarts: true });
    await pc.start();
    const { label } = pc.service();
    pc.events.length = 0;
    await stopInBackground(pc.context, pc.service());
    expect(pc.events).toEqual(["/Delete", `letGo ${label}`]);
    expect(existsSync(join(pc.dataDir, RUN_STOP_FILE))).toBe(true);
  });
});

describe("the task's own run, once Windows starts it beside the run the app started", () => {
  /** The work folder held by another live process, as the run the app started is: this one's parent. */
  const workingRun = (dataDir: string) => {
    const pid = process.ppid;
    const release = lockFolder(dataDir, { pid });
    releases.push(release);
    return { pid, release };
  };

  // The keeper may take its note away before the task's run looks for it: none is here.
  it("waits for that run to let the folder go, whether or not the keeper's note is there", async () => {
    const pc = queuedPc({ keeperStarts: true });
    const never = new Promise(() => {});
    const { release } = workingRun(pc.dataDir);
    let looks = 0;
    // The other run goes for three looks, then ends.
    const sleep = async () => {
      looks += 1;
      if (looks === 3) release();
    };
    await waitBesideHeldStart(pc.dataDir, never, sleep);
    expect(looks).toBe(3);
  });

  // The investigation of #2404: a pause, a removal and a stop still end a run the app started.
  it.each([
    ["pause", pauseInBackground],
    ["restart", restartInBackground],
    ["removal", stopInBackground],
  ] as const)("leaves a %s to the run that works, though it reads first", async (_ask, ask) => {
    const pc = queuedPc({ keeperStarts: false });
    await pc.start();
    const working = workingRun(pc.dataDir);
    const stopped: string[] = [];
    const began = new Date(Date.now() - 1_000);
    const endWaiting = watchWorkRunStop(pc.dataDir, began, () => stopped.push("waiting"));
    releases.push(endWaiting);
    await ask(pc.context, pc.service());
    // The waiting run looks as soon as the request is there: a second one of its own reads at once.
    releases.push(watchWorkRunStop(pc.dataDir, began, () => stopped.push("waiting")));
    expect(stopped).toEqual([]);
    releases.push(watchWorkRunStop(pc.dataDir, began, () => stopped.push("working"), working.pid));
    expect(stopped).toEqual(["working"]);
    expect(existsSync(join(pc.dataDir, RUN_STOP_FILE))).toBe(false);
  });
});
