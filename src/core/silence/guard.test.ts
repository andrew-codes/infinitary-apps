import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type GuardPorts, SilenceGuard } from "./guard";
import { SILENCE_RECORD_FILE, type SilenceEvent, SilenceRecordFile } from "./record";
import { SILENCE_TIMES } from "./rule";

/**
 * The guard around its rule (INF-17278's approved plan, builder's spec 2).
 * The server here is a paused program as macOS leaves one: its processor
 * time stands still, and a wake moves it only where a case says so. The
 * record is the real file in a scratch folder.
 */

const START = Date.parse("2026-12-24T08:00:00.000Z");
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const guards: SilenceGuard[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  for (const guard of guards.splice(0)) guard.stop();
  vi.useRealTimers();
});

/** A server that ran for 30 seconds beside its guard. */
async function guarded(
  options: {
    dataDir?: string;
    run?: string;
    ticks?: boolean;
    clockMoves?: boolean;
    ports?: (server: Server) => Partial<GuardPorts>;
  } = {},
) {
  const dataDir = options.dataDir ?? scratchDir("infinitary-silence-");
  const restarts = () =>
    JSON.parse(readFileSync(join(dataDir, SILENCE_RECORD_FILE), "utf8")).restarts as number[];
  const server: Server = {
    used: 1,
    wakes: 0,
    killed: false,
    startAsked: false,
    onWake: () => {},
  };
  const told: SilenceEvent[] = [];
  const notes: string[] = [];
  const guard = new SilenceGuard(
    {
      server: {
        read: async () => (server.killed ? "gone" : { used: `${server.used}`, held: false }),
        wake: async () => {
          server.wakes += 1;
          server.onWake();
        },
        kill: async () => {
          server.restartsAtKill = restarts();
          server.notesAtKill = [...notes];
          server.killed = true;
          return true;
        },
      },
      record: await SilenceRecordFile.open(dataDir, options.run ?? "2026-12-24T07:00:00.000Z"),
      folder: async () => true,
      startsAgain: startOf(server),
      tell: (events) => told.splice(0, told.length, ...events),
      done: () => {},
      clock: Date.now,
      now: Date.now,
      // As a file takes a line: some moments after it is asked to.
      log: async (line) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        notes.push(line);
      },
      ...options.ports?.(server),
    },
    SILENCE_TIMES,
  );
  guards.push(guard);
  let tick = 0;
  const beat = async () => {
    if (options.clockMoves !== false) server.used += 1;
    if (options.ticks !== false) tick += 1;
    guard.beat(tick);
    await vi.advanceTimersByTimeAsync(SILENCE_TIMES.beat);
  };
  for (let i = 0; i < 6; i++) await beat();
  return { dataDir, server, told, guard, beat, restarts };
}
type Server = {
  used: number;
  wakes: number;
  killed: boolean;
  /** Whether something waits to start it again once it is gone. */
  startAsked: boolean;
  onWake: () => void;
  /** The restarts on disk at the moment it was ended. */
  restartsAtKill?: number[];
  /** The guard's own notes kept by then. */
  notesAtKill?: string[];
};

const startOf = (server: Server, meanwhile = () => {}) => ({
  ready: async () => {
    server.startAsked = true;
    meanwhile();
    return true;
  },
  withdraw: async () => {
    server.startAsked = false;
  },
});

it("wakes a paused server once after a minute, and Activity hears how long it was silent", async () => {
  const { server, told, guard, beat } = await guarded();
  server.onWake = () => {
    server.used += 1;
  };
  await vi.advanceTimersByTimeAsync(50 * SECOND);
  expect(server.wakes).toBe(0);
  // Between two looks, so the beat below meets none half done.
  await vi.advanceTimersByTimeAsync(8 * SECOND);
  expect(server.wakes).toBe(1);
  await beat();
  expect(told).toEqual([
    { id: expect.any(String), outcome: "woken", silentMs: 60_000, run: "2026-12-24T07:00:00.000Z" },
  ]);
  guard.told(told[0]?.id ?? "");
  await beat();
  expect(server).toMatchObject({ wakes: 1, killed: false });
});

it("ends a server that no wake brought back, once, and leaves the next within the hour to the person", async () => {
  const first = await guarded();
  await vi.advanceTimersByTimeAsync(4 * MINUTE);
  expect(first.server).toMatchObject({ killed: false, wakes: 4 });
  await vi.advanceTimersByTimeAsync(90 * SECOND);
  // The minute's fifth wake was the last: ending it wakes nothing that could come back to be ended.
  expect(first.server).toMatchObject({ killed: true, wakes: 5 });
  // On disk before the end, so a guard that goes with its server still counts it.
  expect(first.server.restartsAtKill).toHaveLength(1);
  expect(first.server.notesAtKill?.at(-1)).toContain("and is ended");

  // The server that took its place hears of it, and is itself paused for good.
  const next = await guarded({ dataDir: first.dataDir, run: "2026-12-24T08:06:00.000Z" });
  expect(next.told).toMatchObject([{ outcome: "restarted", run: "2026-12-24T07:00:00.000Z" }]);
  await vi.advanceTimersByTimeAsync(50 * MINUTE);
  expect(next.server.killed).toBe(false);
  expect(next.server.wakes).toBeGreaterThan(40);
  // Past the hour, its five minutes begin.
  await vi.advanceTimersByTimeAsync(20 * MINUTE);
  expect(next.server.killed).toBe(true);
});

/** Each way "100% sure" fails: the server is only woken, and no restart is kept. */
const LEFT_ALONE: Record<string, Parameters<typeof guarded>[0]> = {
  "nothing would start it again": {
    ports: () => ({ startsAgain: { ready: async () => false, withdraw: async () => {} } }),
  },
  "a person started it by hand": { ports: () => ({ startsAgain: null }) },
  "its folder takes no file": { ports: () => ({ folder: async () => false }) },
  "its second thread was not ticking before": { ticks: false },
  "it runs again as it is about to be ended": {
    ports: (server) => ({
      startsAgain: startOf(server, () => {
        server.used += 1;
      }),
    }),
  },
};
it.each(Object.entries(LEFT_ALONE))("never ends a paused server when %s", async (_why, options) => {
  const { server, told, restarts, beat } = await guarded(options);
  await vi.advanceTimersByTimeAsync(8 * MINUTE);
  expect(server.killed).toBe(false);
  // A start still waiting would start a server the person stops a moment later.
  expect(server.startAsked).toBe(false);
  expect(server.wakes).toBeGreaterThan(3);
  await beat();
  expect(told).toMatchObject([{ outcome: "woken" }]);
  expect(restarts()).toEqual([]);
});

it("neither wakes nor ends a server whose processor time was never seen to move while it ran", async () => {
  const { server } = await guarded({ clockMoves: false });
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  expect(server).toMatchObject({ wakes: 0, killed: false });
});

it("restarts nothing beside a record it cannot read, and leaves a newer version's as it is", async () => {
  const newer = JSON.stringify({ version: 2, restarts: "another shape" });
  for (const text of ["{ cut off", newer]) {
    const dataDir = scratchDir("infinitary-silence-");
    const path = join(dataDir, SILENCE_RECORD_FILE);
    writeFileSync(path, text);
    const { server } = await guarded({ dataDir });
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(server.killed).toBe(false);
    if (text === newer) expect(readFileSync(path, "utf8")).toBe(newer);
  }
});
