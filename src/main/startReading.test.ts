import type { HomeLink } from "@core/devices/homeLink";
import { START_STEPS } from "@shared/startStep";
import { expect, it, vi } from "vitest";
import { besideShell, commandRun, JOINED, silentRun } from "../../tests/helpers/besideShell";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { stopEachTest } from "../../tests/helpers/shellStandIns";
import { ownedRunOf } from "./runCommand";
import { startDetails } from "./startDetails";
import { startReading } from "./startReading";

stopEachTest();

// Startup recovery: progress buys time until one step takes 30 seconds or the whole start takes three minutes.
it("waits for moving steps below both limits, but not at either limit", () => {
  const now = Date.now();
  const ago = (ms: number) => new Date(now - ms).toISOString();
  for (const step of START_STEPS) {
    if (step === "connected") continue;
    for (const total of [29_999, 30_000, 30_001, 179_999, 180_000, 180_001]) {
      for (const age of [0, 1, 29_999, 30_000, 30_001]) {
        if (age > total) continue;
        const run = {
          pid: process.pid,
          startedAt: ago(total),
          progress: { step, since: ago(age) },
        };
        const phase = startReading(run, now, 30_000, total, 0)?.phase;
        const expected = age < 30_000 ? (total < 180_000 ? "moving" : "long") : "stalled";
        expect(phase, `${step}: ${age} of ${total}`).toBe(expected);
      }
    }
  }
});

// A previously running first mate gets a fresh connection wait, not a startup diagnosis.
it("counts time without a connection from the later of the door and the window", () => {
  const now = Date.now();
  const ago = (ms: number) => new Date(now - ms).toISOString();
  for (const door of [0, 29_999, 30_000, 180_000]) {
    for (const window of [0, 29_999, 30_000, 180_000]) {
      const run = {
        pid: process.pid,
        startedAt: ago(360_000),
        progress: { step: "connected", since: ago(door) },
      } as const;
      const reading = startReading(run, now, 30_000, window, 0);
      expect(reading?.phase).toBe(door < 30_000 || window < 30_000 ? "connecting" : "unreachable");
    }
  }
});

// The approved public draft must never receive the copied log or private paths.
it("limits the GitHub problem form to the startup facts", () => {
  const reading = {
    step: "personal-workspace",
    phase: "stalled",
    elapsed: 54,
    onStep: 30,
    restarts: 1,
    log: process.cwd(),
  } as const;
  const draft = new URL(startDetails(reading, "0.8.19", "macOS 15", "arm64").url);
  expect(draft.pathname).toBe("/infinitary-labs/infinitary-apps/issues/new");
  expect(Object.fromEntries(draft.searchParams)).toEqual({
    template: "bug.yml",
    title: "Infinitary startup: personal-workspace",
    version: "0.8.19",
    system: "macOS 15 (arm64)",
    "what-happened":
      "Infinitary 0.8.19\nmacOS 15 (arm64)\nstalled: personal-workspace\n54 s · 30 s on step\nRestarts: 1",
  });
});

// A late press must not interrupt new progress. Only a replacement stuck on the same step gets the fallback first.
it("checks the live step before restarting and recognizes the same stall in a different run", async () => {
  const since = new Date(Date.now() - 31_000).toISOString();
  const run = {
    pid: process.pid,
    startedAt: since,
    agent: true,
    recovers: true,
    progress: { step: "personal-workspace", since },
  } as const;
  const at = besideShell(scratchDir("startup-door-"), {
    records: { running: true, run, lastStop: null },
    starts: true,
    ownedRun: ownedRunOf,
    readyMs: 1,
  });
  await at.start();
  expect(at.shell.thisMac()).toMatchObject({
    command: { state: "stopped", byWindow: true, start: { phase: "stalled", restarts: 0 } },
  });
  at.command.records.run = {
    ...run,
    progress: { step: "task-channel", since: new Date().toISOString() },
  };
  expect(at.shell.restartCommand()).toBe(false);
  expect(at.shell.startHere()).toBe(false);
  expect(at.starter.restart).not.toHaveBeenCalled();
  at.command.records.run = run;
  expect(at.shell.restartCommand()).toBe(true);
  at.command.records.run = { ...run, pid: process.ppid };
  await expect
    .poll(() => at.shell.thisMac(), { timeout: 5_000 })
    .toMatchObject({
      command: {
        state: "stopped",
        byWindow: true,
        start: { phase: "stalled", restarts: 1, repeat: true },
      },
    });
});

// At launch the composer owns the keys until the window's first join wait ends (docs/keyboard.md).
it("keeps startup progress off the composer until the initial join wait expires", async () => {
  vi.useFakeTimers();
  try {
    const since = new Date().toISOString();
    const at = besideShell(scratchDir("cold-start-"), {
      records: {
        running: true,
        lastStop: null,
        run: { pid: process.pid, startedAt: since, progress: { step: "door", since } },
      },
    });
    await at.shell.start();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(at.shell.thisMac()).not.toHaveProperty("command");
    await vi.advanceTimersByTimeAsync(1);
    expect(at.shell.thisMac()).toMatchObject({
      command: { state: "waiting", start: { phase: "moving", step: "door", onStep: 10 } },
    });
  } finally {
    vi.useRealTimers();
  }
});

// The per-step wait protects a first connection even if earlier steps took longer in all.
it("keeps waiting when the door opens after a slow start until the first reply is overdue", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const since = new Date(now).toISOString();
    const run = { pid: process.pid, startedAt: since, agent: true, recovers: true } as const;
    const at = besideShell(scratchDir("first-connection-"), {
      records: {
        running: true,
        lastStop: null,
        run: { ...run, progress: { step: "door", since } },
      },
      starts: true,
      ownedRun: ownedRunOf,
      readyMs: 1,
    });
    await at.start();
    expect(at.shell.thisMac()).toMatchObject({ command: { start: { phase: "moving" } } });
    clock.mockReturnValue(now + 31_000);
    at.command.records.run = {
      ...run,
      progress: { step: "connected", since: new Date(now + 31_000).toISOString() },
    };
    await expect
      .poll(() => at.shell.thisMac(), { timeout: 5000 })
      .not.toHaveProperty("command.start.step", "door");
    expect(at.shell.thisMac()).toMatchObject({
      command: { state: "waiting", start: { phase: "connecting", onStep: 0 } },
    });
    expect(at.shell.restartCommand()).toBe(false);
    expect(at.shell.startHere()).toBe(false);
    clock.mockReturnValue(now + 61_000);
    await expect
      .poll(() => at.shell.thisMac(), { timeout: 5000 })
      .toMatchObject({
        command: { state: "stopped", ending: "not-answering" },
      });
    expect(at.shell.thisMac()).not.toHaveProperty("command.start");
  } finally {
    clock.mockRestore();
  }
});

// A short interruption after a welcome must not interrupt work or restart the window.
it("keeps a connected run quiet while the same first mate reconnects", async () => {
  const links: HomeLink[] = [];
  const command = commandRun();
  await command.open().settled();
  const at = besideShell(command.doorDir, {
    links,
    records: {
      running: true,
      lastStop: null,
      run: { ...JOINED, progress: { step: "connected", since: JOINED.startedAt } },
    },
  });
  await at.start();
  await command.stop();
  await expect.poll(() => links[0]?.state().contact).toMatch(/^(lost|closed)$/);
  expect(at.shell.thisMac()).not.toHaveProperty("command");
  await command.open().settled();
  await expect.poll(() => command.there.here, { timeout: 5000 }).toBe(2);
  expect(at.restartWindows).not.toHaveBeenCalled();
});

// Support details must work even for a welcome from a version without startup progress.
it("offers a report without inventing a step after a silent welcome", async () => {
  const command = silentRun();
  await command.open().settled();
  const at = besideShell(command.doorDir, { readyMs: 2000, answerWaitMs: 200 });
  await at.start();
  await expect
    .poll(() => at.shell.thisMac())
    .toMatchObject({ command: { state: "stopped", ending: "not-answering" } });
  const details = at.shell.commandDetails();
  expect(details).toMatchObject({ phase: "not-answering", restarts: 0 });
  if (!details) throw new Error("Missing silent run diagnostics");
  const { facts, url } = startDetails(details, "0.8.19", "macOS 15", "arm64");
  expect(facts).toContain("without a reply");
  expect(facts).not.toContain("undefined");
  expect(new URL(url).searchParams.get("what-happened")).toBe(facts);
});
