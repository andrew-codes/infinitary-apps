import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import koffi from "koffi";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleGuard } from "../../../tests/helpers/guardBundle";
import { canPause, pausesOf, WAKE_LIFTS_A_PAUSE } from "../../../tests/helpers/pausedProcess";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { silenceTimesAt } from "./rule";
import { serverProcess } from "./serverProcess";

/**
 * INF-17278's approved plan, builder's spec 2, on this system's own pause,
 * processor time and kill: a server paused by the system "is woken by a
 * guard outside its process", except on Linux, which pauses no single
 * program (tests/helpers/pausedProcess.ts), one that stays paused is ended
 * once, and "a stuck main thread and a busy one must never be restarted".
 * The guard and the server are real programs; the guard counts ten times as
 * fast.
 */

// Each case waits out the guard's five minutes, which take half a minute here.
vi.setConfig({ testTimeout: 300_000, hookTimeout: 120_000 });

const SPEED = 10;
const TIMES = silenceTimesAt(SPEED);
/** Past the end of a paused server by half as long again. */
const PAST_THE_END = 1.5 * TIMES.endAfter;
const POSIX = process.platform !== "win32";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let built: { guard: string; server: string };
beforeAll(async () => {
  built = await bundleGuard();
});

/** Keeps each start asked of it, as Windows' own `schtasks` would be asked for the home's entry. */
function taskScheduler(dataDir: string): string {
  const program = join(dataDir, "schtasks.cmd");
  writeFileSync(program, `@echo %*>>"%~dp0starts.txt"\r\n`);
  return program;
}

const servers: ChildProcess[] = [];
afterAll(() => {
  for (const server of servers.splice(0)) server.kill("SIGKILL");
});

async function guarded(dataDir = scratchDir("infinitary-guarded-"), speed = SPEED) {
  const child = fork(built.server, [
    built.guard,
    dataDir,
    String(speed),
    new Date().toISOString(),
    ...(POSIX ? [] : [taskScheduler(dataDir)]),
  ]);
  servers.push(child);
  const lines: { outcome: string; silentMs: number }[] = [];
  child.on("message", (message: { outcome?: string; silentMs?: number }) => {
    if (message.outcome) lines.push(message as (typeof lines)[number]);
  });
  await once(child, "message");
  const answers: unknown[] = [];
  child.on("message", (message: { answer?: unknown }) => answers.push(message.answer));
  // Its guard sees it run before anything goes wrong.
  await sleep(6 * silenceTimesAt(speed).beat);
  const pid = child.pid ?? -1;
  const note = join(dataDir, "guard.log");
  return {
    child,
    pid,
    dataDir,
    lines,
    noted: () => (existsSync(note) ? readFileSync(note, "utf8") : ""),
    running: () => child.exitCode === null && child.signalCode === null,
    pauses: () => pausesOf(pid, (source) => child.send(source)),
    /** Whether it still runs what it is sent, once it does. */
    answers: async () => {
      child.send("7 * 6");
      // Not `expect.poll`, which refuses a case that runs beside others.
      await vi.waitFor(() => expect(answers).toContain(42), { timeout: 60_000, interval: 100 });
    },
  };
}

describe.runIf(canPause())("a server the system pauses", () => {
  it.runIf(WAKE_LIFTS_A_PAUSE)(
    "is woken in the same process and says how long it was silent",
    async () => {
      const server = await guarded();
      server.pauses().once();
      await expect.poll(() => server.lines, { timeout: 60_000 }).toHaveLength(1);
      expect(server.lines[0]?.outcome).toBe("woken");
      expect(server.lines[0]?.silentMs).toBeGreaterThanOrEqual(TIMES.wakeAfter);
      await server.answers();
      expect(server.running()).toBe(true);
    },
  );

  it("is ended once when no wake brings it back, and the next one within the hour is not", async () => {
    const first = await guarded();
    first.pauses().held();
    await expect.poll(first.running, { timeout: 180_000 }).toBe(false);
    if (POSIX) expect(first.child.signalCode).toBe("SIGKILL");
    else {
      const starts = join(first.dataDir, "starts.txt");
      await expect
        .poll(() => (existsSync(starts) ? readFileSync(starts, "utf8") : ""), { timeout: 60_000 })
        .toContain(`/Run /TN "Infinitary guard's test"`);
    }
    expect(first.noted().match(/is woken/g)?.length).toBeGreaterThanOrEqual(3);

    const next = await guarded(first.dataDir);
    await expect.poll(() => next.lines).toMatchObject([{ outcome: "restarted" }]);
    const pauses = next.pauses();
    pauses.held();
    await sleep(PAST_THE_END);
    expect(next.running()).toBe(true);
    if (pauses.letGo()) await next.answers();
  });

  // The captain's "100% sure", where it is decided: past the last wake, one look before the end.
  it("is not ended when it comes back between the last wake and the end", async () => {
    // Slow enough that this test lets it go well inside the ten seconds between the two.
    const speed = 4;
    const server = await guarded(undefined, speed);
    const pauses = server.pauses();
    pauses.heldUntilLetGo();
    await vi.waitFor(() => expect(server.noted()).toContain("is woken (5)"), {
      timeout: 180_000,
      interval: 50,
    });
    expect(pauses.letGo(), `let go while its guard had noted:\n${server.noted()}`).toBe(true);
    await server.answers();
    await sleep(6 * silenceTimesAt(speed).every);
    expect(server.noted()).not.toMatch(/is ended/);
    expect(server.running()).toBe(true);
    expect(server.lines).toMatchObject([{ outcome: "woken" }]);
  });
});

/** What a server that runs but does not answer is doing, longer than a paused one would last. */
const NOT_ANSWERING = {
  "a main thread stuck in a wait": `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${PAST_THE_END})`,
  "a busy main thread": `{ const until = Date.now() + ${PAST_THE_END}; while (Date.now() < until); }`,
};
it.concurrent.each(Object.entries(NOT_ANSWERING))(
  "never ends a server with %s",
  async (_what, source) => {
    const server = await guarded();
    server.child.send(source);
    await sleep(PAST_THE_END);
    await server.answers();
    expect(server.noted()).not.toMatch(/is ended/);
  },
);

it.runIf(POSIX).concurrent("leaves a server a person stopped with a signal stopped", async () => {
  const server = await guarded();
  server.child.kill("SIGSTOP");
  await sleep(PAST_THE_END);
  expect(server.noted()).toBe("");
  expect(await (await serverProcess(server.pid))?.read()).toMatchObject({ held: true });
  server.child.kill("SIGCONT");
  await server.answers();
});

it.runIf(!POSIX)("reads a program a debugger holds as held", async () => {
  const server = await guarded();
  const kernel32 = koffi.load("kernel32.dll");
  const attach = kernel32.func("int32_t __stdcall DebugActiveProcess(uint32_t pid)");
  const detach = kernel32.func("int32_t __stdcall DebugActiveProcessStop(uint32_t pid)");
  const reader = await serverProcess(server.pid);
  expect(await reader?.read()).toMatchObject({ held: false });
  expect(attach(server.pid)).not.toBe(0);
  expect(await reader?.read()).toMatchObject({ held: true });
  detach(server.pid);
});

it("counts no server for the one it began with once that one ended", async () => {
  const server = await guarded();
  const reader = await serverProcess(server.pid);
  server.child.kill("SIGKILL");
  await once(server.child, "exit");
  expect(await reader?.read()).toBe("gone");
  expect(await reader?.kill()).toBe(false);
});
