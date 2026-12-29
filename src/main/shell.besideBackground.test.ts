import { COMMAND_NOTICE_WORDS } from "@shared/commandNotice";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import { besideShell, commandRun, JOINED, stopped } from "../../tests/helpers/besideShell";
import { stopEachTest } from "../../tests/helpers/shellStandIns";

/**
 * Start it here once the background start did not last (docs/run.md, "When the command stops";
 * issue #2940): on a Mac whose background run failed to launch or kept being ended, the button
 * asked launchd for the same start again and the person never reached their first mate. It lets the
 * job go, then runs the first mate in this window, and the notice names macOS's own setting.
 */

stopEachTest();

const run = (pid: number) => ({ pid, startedAt: new Date(Date.now() + pid).toISOString() });
const holds = (of: ReturnType<typeof run>) => ({ running: true, run: of, lastStop: null }) as const;
const gone = { running: false, run: null, lastStop: null } as const;
/** As a run reads that took its note away and still holds the folder's lock. */
const unknown = { running: null, run: null, lastStop: null } as const;

/** A window that asked for a start on a Mac, whose command never opens its door. */
function started(options: Parameters<typeof besideShell>[1] = {}) {
  const command = commandRun();
  const at = besideShell(command.doorDir, {
    starts: true,
    startedAt: Date.now(),
    records: gone,
    readyMs: 300,
    ownedRun: (status) => status.run,
    kick: vi.fn(async () => "started" as const),
    ...options,
  });
  return { command, at };
}

const notice = (at: ReturnType<typeof started>["at"]) => {
  const here = at.shell.thisMac();
  return here.role === "home" ? (here.command ?? null) : null;
};

describe("the window whose background start did not last", () => {
  it("offers Start it here after two runs ended unwelcomed, and keeps offering it as a third starts", async () => {
    const { at } = started({ readyMs: 60_000 });
    void at.shell.start();
    const kept = { state: "stopped", ending: "crashed", byWindow: true, background: "mac" };
    for (const pid of [51, 52]) {
      expect(notice(at)?.state).not.toBe("stopped");
      at.command.records = holds(run(pid));
      // Longer than the window's one second between readings, so it sees each run and each end.
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      at.command.records = gone;
      await new Promise((resolve) => setTimeout(resolve, 1_100));
    }
    expect(notice(at)).toEqual(kept);
    at.command.records = holds(run(53));
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(notice(at)).toEqual(kept);
    expect(at.starter.start).not.toHaveBeenCalled();
  }, 15_000);

  // Real launchd starts a killed run again after ten seconds, and each new one welcomes the window
  // within one: ended seconds later every time, the window only ever offered Quit.
  it("runs here after two runs welcomed it and crashed within seconds, and not after two that lasted a minute", async () => {
    const crashedAt = async (livedMs: number) => {
      const { command, at } = started({ readyMs: 60_000 });
      void at.shell.start();
      for (const pid of [58, 59]) {
        const welcoming = { pid, startedAt: new Date(Date.now() - livedMs).toISOString() };
        at.command.records = holds(welcoming);
        const welcomes = command.there.here;
        await command.open(welcoming).settled();
        await expect.poll(() => command.there.here, { timeout: 8_000 }).toBe(welcomes + 1);
        expect(notice(at)).toBeNull();
        at.command.records = gone;
        await command.stop();
        await new Promise((resolve) => setTimeout(resolve, 1_500));
      }
      return at;
    };
    const [seconds, minute] = await Promise.all([crashedAt(4_000), crashedAt(61_000)]);
    const kept = { state: "stopped", ending: "crashed", byWindow: true, background: "mac" };
    expect(notice(seconds)).toEqual(kept);
    expect(notice(minute)?.state).not.toBe("stopped");
    // The job's next run is up and has not welcomed the window yet: the button is still there.
    seconds.command.records = holds(run(60));
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(notice(seconds)).toEqual(kept);
    seconds.starter.stop.mockImplementation(async () => {
      seconds.command.records = gone;
      return undefined;
    });
    expect(seconds.shell.startHere()).toBe(true);
    await expect.poll(() => seconds.relaunch.mock.calls).toEqual([[{ startHere: true }]]);
    expect(seconds.starter.start).not.toHaveBeenCalled();
  }, 30_000);

  // macOS 27.2 stops a run it no longer lets run in the background this way: a stop signal, exit 0.
  it("runs here after a run stopped cleanly by a signal before it welcomed the window", async () => {
    const { at } = started({ readyMs: 60_000 });
    void at.shell.start();
    const ended = run(56);
    at.command.records = holds(ended);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    at.command.records = {
      ...gone,
      lastStop: {
        ...ended,
        ...stopped("signal", 0).lastStop,
        pid: ended.pid,
        startedAt: ended.startedAt,
        stoppedAt: new Date(Date.now() + 1_000).toISOString(),
      },
    } as typeof at.command.records;
    await expect
      .poll(() => notice(at), { timeout: 5_000 })
      .toEqual({ state: "stopped", ending: "signal", byWindow: true, background: "mac" });
    expect(at.shell.startHere()).toBe(true);
    await expect.poll(() => at.relaunch.mock.calls).toEqual([[{ startHere: true }]]);
  }, 10_000);

  it("lets the job go before it starts here, and starts only once the job's run let the folder go", async () => {
    const { at } = started({ stopWaitMs: 10_000 });
    await at.start();
    await expect.poll(() => notice(at), { timeout: 5_000 }).toMatchObject({ background: "mac" });
    // The job's next run took the folder just before the press, and takes a while to end.
    const last = run(54);
    at.starter.stop.mockImplementation(async () => {
      at.command.records = holds(last);
      return undefined;
    });
    expect(at.shell.startHere()).toBe(true);
    expect(at.shell.startHere()).toBe(false);
    await expect.poll(() => at.starter.stopped).toEqual([last]);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(at.relaunch).not.toHaveBeenCalled();
    at.command.records = gone;
    await expect
      .poll(() => at.relaunch.mock.calls, { timeout: 3_000 })
      .toEqual([[{ startHere: true }]]);
    expect(at.starter.stop.mock.calls).toEqual([[{ forget: false, run: null }]]);
    expect(at.starter.start).not.toHaveBeenCalled();
  }, 15_000);

  it("starts nothing, and stops waiting, where the job's run never lets the folder go", async () => {
    const { at } = started({ stopWaitMs: 1_000 });
    await at.start();
    await expect.poll(() => notice(at), { timeout: 5_000 }).toMatchObject({ background: "mac" });
    at.starter.stop.mockImplementation(async () => {
      at.command.records = holds(run(55));
      return undefined;
    });
    expect(at.shell.startHere()).toBe(true);
    expect(notice(at)).toMatchObject({ state: "waiting" });
    // That run is waited for as any start is: it may still welcome the window.
    await expect.poll(() => notice(at), { timeout: 5_000 }).toBeNull();
    expect(at.relaunch).not.toHaveBeenCalled();
  });

  it("offers Start it here again once records that could not be read say the folder is free", async () => {
    const { at } = started({ stopWaitMs: 1_000 });
    await at.start();
    await expect.poll(() => notice(at), { timeout: 5_000 }).toMatchObject({ background: "mac" });
    at.starter.stop.mockImplementationOnce(async () => {
      at.command.records = unknown;
      return undefined;
    });
    expect(at.shell.startHere()).toBe(true);
    // Past the one wait for the records, 1 s.
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(at.relaunch).not.toHaveBeenCalled();
    at.command.records = gone;
    await expect.poll(() => notice(at), { timeout: 5_000 }).toMatchObject({ state: "stopped" });
    expect(at.shell.startHere()).toBe(true);
    await expect
      .poll(() => at.relaunch.mock.calls, { timeout: 3_000 })
      .toEqual([[{ startHere: true }]]);
  }, 20_000);

  it("has the window starting here let go a job launchd would not", async () => {
    const { at } = started();
    await at.start();
    await expect.poll(() => notice(at), { timeout: 5_000 }).toMatchObject({ background: "mac" });
    at.starter.stop.mockRejectedValue(new Error("launchd did not stop the agent"));
    expect(at.shell.startHere()).toBe(true);
    await expect
      .poll(() => at.relaunch.mock.calls)
      .toEqual([[{ startHere: true, letGoJob: true }]]);
  });

  // The never-ran notice already said "Start it here to run it in this window", and the press did not.
  it("runs here once macOS never ran the start it was asked for after an end", async () => {
    const command = commandRun();
    await command.open().settled();
    const at = besideShell(command.doorDir, {
      starts: true,
      readyMs: 300,
      kick: vi.fn(async () => "never-ran" as const),
    });
    await at.start();
    at.command.records = stopped("updated", 75);
    await command.stop();
    await expect
      .poll(() => notice(at), { timeout: 5_000 })
      .toMatchObject({ macStartDiagnostic: { kind: "never-ran" } });
    expect(at.shell.startHere()).toBe(true);
    await expect.poll(() => at.relaunch.mock.calls).toEqual([[{ startHere: true }]]);
    expect(at.starter.start).not.toHaveBeenCalled();
  });

  it("names no macOS setting where another service manager starts it, and still runs here", async () => {
    const { at } = started({ kick: undefined });
    await at.start();
    await expect.poll(() => notice(at), { timeout: 5_000 }).toMatchObject({ background: "other" });
    expect(at.shell.startHere()).toBe(true);
    await expect.poll(() => at.relaunch.mock.calls).toEqual([[{ startHere: true }]]);
  });

  it("asks for the background again after a clean stop, and after one crash of a run that welcomed it", async () => {
    for (const records of [stopped("quit", 0), { ...gone, lastStop: null }]) {
      const command = commandRun();
      await command.open().settled();
      const at = besideShell(command.doorDir, {
        starts: true,
        readyMs: 300,
        kick: vi.fn(async () => "failed" as const),
      });
      await at.start();
      expect(at.command.records.run).toMatchObject(JOINED);
      at.command.records = records;
      await command.stop();
      await expect.poll(() => notice(at), { timeout: 5_000 }).toMatchObject({ state: "stopped" });
      expect(notice(at)).not.toHaveProperty("background");
      expect(at.shell.startHere()).toBe(true);
      expect(at.starter.start).toHaveBeenCalledTimes(1);
      expect(at.relaunch).not.toHaveBeenCalled();
    }
  });

  // Two first mates never hold one data folder. Every case there is: launchd's two answers to
  // letting the job go, by what the records then say of its run and for how long; the folder's lock
  // decides against any other holder.
  it("opens here only once the run it stopped let the folder go, whatever launchd answers", async () => {
    const answers = ["let go", "refused"] as const;
    const next = {
      "holds nothing": { reads: gone, forMs: 0 },
      "ends after a while": { reads: holds(run(57)), forMs: 1_500 },
      "never ends": { reads: holds(run(57)), forMs: null },
      "cannot be read for a while": { reads: unknown, forMs: 500 },
      "can never be read": { reads: unknown, forMs: null },
    } as const;
    const cases = answers.flatMap((answer) =>
      (Object.keys(next) as (keyof typeof next)[]).map((then) => ({ answer, then })),
    );
    const opened = await Promise.all(
      cases.map(async ({ answer, then }) => {
        const { at } = started({ stopWaitMs: 1_000 });
        await at.start();
        await expect
          .poll(() => notice(at), { timeout: 8_000 })
          .toMatchObject({ background: "mac" });
        const heldAtOpen: boolean[] = [];
        at.relaunch.mockImplementation(() => {
          heldAtOpen.push(at.command.records.running !== false);
        });
        at.starter.stop.mockImplementation(async () => {
          const { reads, forMs } = next[then];
          at.command.records = reads;
          if (forMs)
            setTimeout(() => {
              at.command.records = gone;
            }, forMs);
          if (answer === "refused") throw new Error("launchd did not stop the agent");
          return undefined;
        });
        expect(at.shell.startHere()).toBe(true);
        // Past both waits for the run to end, 1 s each.
        await new Promise((resolve) => setTimeout(resolve, 3_500));
        return { answer, then, heldAtOpen };
      }),
    );
    expect(opened).toEqual(
      cases.map((of) => ({
        ...of,
        heldAtOpen: next[of.then].forMs === null ? [] : [false],
      })),
    );
  }, 20_000);

  it("names the setting only on a Mac, and says this window runs the first mate", () => {
    const base = { state: "stopped", ending: "crashed", byWindow: true } as const;
    const mac = { ...base, background: "mac" } as const;
    expect(COMMAND_NOTICE_WORDS.line(mac)).toBe(m.commandNoticeWindowBackground());
    expect(COMMAND_NOTICE_WORDS.setting(mac)).toBe(m.commandNoticeMacSetting());
    const neverRan = { ...base, macStartDiagnostic: { kind: "never-ran" } } as const;
    expect(COMMAND_NOTICE_WORDS.setting(neverRan)).toBe(m.commandNoticeMacSetting());
    const other = { ...base, background: "other" } as const;
    expect(COMMAND_NOTICE_WORDS.line(other)).toBe(m.commandNoticeWindowBackground());
    expect(COMMAND_NOTICE_WORDS.setting(other)).toBeNull();
    expect(COMMAND_NOTICE_WORDS.setting(base)).toBeNull();
  });
});
