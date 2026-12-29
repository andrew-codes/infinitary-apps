import { readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { beginRunNote, type NotedRun } from "@core/runNote";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { markRunning, RUN_LAST_STOP, RUN_MARKER, RUN_UPDATED_EXIT, RUN_WORDS } from "./runCommand";
import {
  accountKeychainPath,
  keychainLockFromFlags,
  readKeychainLock,
  runEnvironment,
} from "./runEnvironment";
import {
  readRunStatus,
  runStatusCommand,
  STATUS_WORDS,
  statusCommand,
  statusText,
} from "./runStatus";

/** INF-1228 piece 2: status reports the command, its last stop and what its environment lacks. */
const started = new Date("2026-10-25T17:00:00Z");
function fixture() {
  const dir = scratchDir("run-status-");
  const end = markRunning(
    dir,
    process.pid,
    started,
    runEnvironment({
      platform: "darwin",
      env: {},
      ownDisplay: false,
      keychain: () => keychainLockFromFlags(0),
      now: started,
    }),
  );
  symlinkSync(`${hostname()}-${process.pid}`, join(dir, "SingletonLock"));
  return { dir, end };
}

describe("the status command", () => {
  it("selects status without consuming work status or a development entry", () => {
    expect(statusCommand(["/app", "status", "--json"], false)).toEqual(["--json"]);
    expect(statusCommand(["/electron", "/repo", "status"], true)).toEqual([]);
    expect(statusCommand(["/app", "--no-sandbox", "status"], false)).toEqual([]);
    expect(statusCommand(["/app", "work", "status"], false)).toBeNull();
    expect(statusCommand(["/electron", "status"], true)).toBeNull();
  });

  it("reports a fresh account without creating its data folder", async () => {
    const dir = join(scratchDir("run-status-fresh-"), "not-created");
    const result = await runStatusCommand(["--json"], dir);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({
      running: false,
      lastStop: null,
      environment: null,
      problems: [],
    });
    expect(() => statSync(dir)).toThrow();
    expect((await runStatusCommand([], dir)).out).toContain(STATUS_WORDS.noStop);
    expect(await runStatusCommand(["--anything"], dir)).toEqual({
      code: 2,
      out: "",
      error: `${STATUS_WORDS.usage.join("\n")}\n`,
    });
  });

  it("reports a live lock holder and its observed limitations without changing either record", async () => {
    const { dir } = fixture();
    const before = readFileSync(join(dir, RUN_MARKER), "utf8");
    const result = await runStatusCommand(["--json"], dir);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({
      running: true,
      run: { pid: process.pid },
      environment: { keychain: "locked", display: "unknown" },
    });
    expect(statusText(readRunStatus(dir))).toContain(STATUS_WORDS.keychain.locked);
    expect(readFileSync(join(dir, RUN_MARKER), "utf8")).toBe(before);
  });

  it("notes a run as running before a Mac's Keychain reading arrives, and adds the reading once it does", async () => {
    // A defect found by INF-1659's check on a disposable Mac: the run waited
    // for that reading, which waits for the app to be ready, which waits for
    // the run's start to return, so a run on the account's own folder never started.
    const dir = scratchDir("run-status-pending-");
    symlinkSync(`${hostname()}-${process.pid}`, join(dir, "SingletonLock"));
    let arrive: (keychain: "unlocked") => void = () => {};
    const reading = new Promise<"unlocked">((resolve) => {
      arrive = resolve;
    }).then((keychain) =>
      runEnvironment({ platform: "darwin", env: {}, ownDisplay: false, keychain: () => keychain }),
    );
    const end = markRunning(dir, process.pid, started, reading);
    expect(readRunStatus(dir)).toMatchObject({ running: true, environment: null });
    arrive("unlocked");
    await reading;
    expect(readRunStatus(dir)).toMatchObject({
      running: true,
      environment: { keychain: "unlocked" },
    });
    expect(statusText(readRunStatus(dir))).toContain(STATUS_WORDS.keychain.unlocked);
    end();
    expect(readRunStatus(dir).lastStop).toMatchObject({ environment: { keychain: "unlocked" } });
  });

  it("writes no note for a Keychain reading that arrives after the run ended", async () => {
    const dir = scratchDir("run-status-late-");
    let arrive: () => void = () => {};
    const reading = new Promise<void>((resolve) => {
      arrive = resolve;
    }).then(() =>
      runEnvironment({ platform: "darwin", env: {}, ownDisplay: false, keychain: () => "locked" }),
    );
    const end = markRunning(dir, process.pid, started, reading);
    end({ reason: "start-failed", exitCode: 1, lines: ["It could not start."] });
    arrive();
    await reading;
    expect(() => statSync(join(dir, RUN_MARKER))).toThrow();
    expect(readRunStatus(dir).lastStop).toMatchObject({ reason: "start-failed" });
  });

  it("keeps the reason and exit code when the live marker is removed", () => {
    const { dir, end } = fixture();
    end({ reason: "updated", exitCode: RUN_UPDATED_EXIT, lines: [...RUN_WORDS.updated] });
    rmSync(join(dir, "SingletonLock"));
    const result = readRunStatus(dir);
    expect(result).toMatchObject({
      running: false,
      lastStop: { reason: "updated", exitCode: RUN_UPDATED_EXIT, startedAt: started.toISOString() },
    });
    expect(statusText(result)).toContain(RUN_WORDS.updated[0]);
    expect(statSync(join(dir, RUN_LAST_STOP)).mode & 0o777).toBe(0o600);
    expect(() => statSync(join(dir, RUN_MARKER))).toThrow();
    end();
    expect(readRunStatus(dir).lastStop?.reason).toBe("updated");
  });

  it("does not pass an earlier clean stop off as the reason for a later forced stop", () => {
    const { dir, end } = fixture();
    end();
    markRunning(dir, process.pid, new Date(started.getTime() + 1000));
    const status = readRunStatus(dir, () => false);
    expect(status).toMatchObject({
      running: false,
      lastStop: { reason: "unrecorded", stoppedAt: null, exitCode: null },
    });
    expect(statusText(status)).toContain(STATUS_WORDS.interrupted);
    // A recycled PID without the lock is no longer this run.
    rmSync(join(dir, "SingletonLock"));
    expect(readRunStatus(dir).running).toBe(false);
  });

  // The review of INF-5409: a run whose Windows birth cannot be read beside a held lock (stood in
  // by a lock link that cannot be read, naming no holder, as Windows' own lock) may be the one
  // holding it. Status says it is unknown and keeps the stop written before, never one made up for
  // that run; once its exit is known, the run ended unrecorded.
  it("keeps the earlier stop while a run's exit is not known", () => {
    const { dir, end } = fixture();
    end({ reason: "updated", exitCode: RUN_UPDATED_EXIT, lines: [...RUN_WORDS.updated] });
    markRunning(dir, 4242, new Date(started.getTime() + 1000), undefined, true, "win:1");
    rmSync(join(dir, "SingletonLock"));
    writeFileSync(join(dir, "SingletonLock"), "held, naming no holder");
    const unread = (pid: number, birth?: string) => (pid !== 4242 ? false : birth ? null : true);
    const unknown = readRunStatus(dir, unread);
    expect(unknown).toMatchObject({
      running: null,
      run: null,
      lastStop: { reason: "updated", startedAt: started.toISOString() },
    });
    expect(statusText(unknown)).toContain(STATUS_WORDS.unknown);
    expect(statusText(unknown)).toContain(RUN_WORDS.updated[0]);
    expect(statusText(unknown)).not.toContain(STATUS_WORDS.interrupted);
    const gone = readRunStatus(dir, () => false);
    expect(gone.lastStop).toMatchObject({ pid: 4242, reason: "unrecorded" });
    expect(statusText(gone)).toContain(STATUS_WORDS.interrupted);
  });

  // #759: after systemd-oomd stopped the app, status said "No previous stop was recorded."
  it("names memory as why the last run ended, a window's run included", async () => {
    const dir = scratchDir("run-status-memory-");
    const units = ["app-infinitary-7074.scope", "app-infinitary-29292.scope"];
    // Killed: a window writes no marker, and its note stays behind.
    beginRunNote(dir, { pid: 7074, now: () => started.getTime(), units });
    const at = Date.parse("2026-10-25T17:01:03.571Z");
    const asked: number[] = [];
    const readStop = async (run: NotedRun) => {
      asked.push(run.pid);
      return run.units.includes(units[1] as string) ? { by: "pressure" as const, at } : undefined;
    };

    const text = (await runStatusCommand([], dir, readStop)).out;
    expect(text).toContain("2026-10-25T17:01:03.571Z");
    expect(text).toContain("systemd-oomd");
    expect(text).not.toContain(STATUS_WORDS.noStop);
    const json = JSON.parse((await runStatusCommand(["--json"], dir, readStop)).out);
    expect(json.memoryStop).toEqual({
      pid: 7074,
      stoppedAt: "2026-10-25T17:01:03.571Z",
      by: "pressure",
    });

    // The next run is up: the run asked about is still the one that was stopped.
    beginRunNote(dir, { pid: process.pid, units: [] });
    symlinkSync(`${hostname()}-${process.pid}`, join(dir, "SingletonLock"));
    expect(JSON.parse((await runStatusCommand(["--json"], dir, readStop)).out)).toMatchObject({
      memoryStop: { pid: 7074 },
    });
    expect(asked).toEqual([7074, 7074, 7074]);
  });

  it("adds memory to the same run's own stop, and drops an older run's", async () => {
    const { dir, end } = fixture();
    end({ reason: "signal", exitCode: 143, lines: ["Infinitary stopped after SIGTERM."] });
    rmSync(join(dir, "SingletonLock"));
    const at = started.getTime() + 60_000;
    const limit = async () => ({ by: "limit" as const, at });
    beginRunNote(dir, { pid: process.pid, now: () => started.getTime(), units: ["a.scope"] });
    const same = (await runStatusCommand([], dir, limit)).out;
    expect(same).toContain("SIGTERM");
    expect(same).toContain("the memory it may use ran out");
    // A later run, which memory ended: the SIGTERM is not its stop.
    beginRunNote(dir, { pid: 999_999, now: () => started.getTime() + 30_000, units: ["a.scope"] });
    const later = (await runStatusCommand([], dir, limit)).out;
    expect(later).not.toContain("SIGTERM");
    expect(later).toContain("the memory it may use ran out");
  });

  // #759: status said the stop's time was unknown, then gave it on the next line.
  it("names memory in place of a killed command's unknown stop", async () => {
    const { dir } = fixture();
    rmSync(join(dir, "SingletonLock"));
    const dead = () => false;
    expect(statusText(readRunStatus(dir, dead))).toContain(STATUS_WORDS.interrupted);
    const text = statusText({
      ...readRunStatus(dir, dead),
      memoryStop: { pid: process.pid, stoppedAt: "2026-10-25T17:01:03.571Z", by: "limit" },
    });
    expect(text).toContain("2026-10-25T17:01:03.571Z");
    expect(text).not.toContain(STATUS_WORDS.interrupted);
  });

  it("keeps malformed, incompatible and unreadable records unknown instead of stopped", async () => {
    const dir = scratchDir("run-status-bad-");
    for (const value of [
      "{",
      "null",
      JSON.stringify({ pid: -1, startedAt: started.toISOString() }),
      JSON.stringify({ pid: process.pid, startedAt: "not a date" }),
    ]) {
      writeFileSync(join(dir, RUN_MARKER), value);
      const result = await runStatusCommand(["--json"], dir);
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out)).toMatchObject({
        running: null,
        problems: [STATUS_WORDS.unreadable],
      });
    }
    rmSync(join(dir, RUN_MARKER));
    writeFileSync(join(dir, RUN_LAST_STOP), "{}");
    expect((await runStatusCommand(["--json"], dir)).code).toBe(1);
  });

  it("does not claim a window's lock is a command, and reads the original marker format", () => {
    const { dir, end } = fixture();
    end(); // An older command must not borrow this newer command's environment reading.
    writeFileSync(
      join(dir, RUN_MARKER),
      JSON.stringify({ pid: process.pid, startedAt: started.toISOString() }),
    );
    expect(readRunStatus(dir)).toMatchObject({ running: true, environment: null });
    rmSync(join(dir, RUN_MARKER));
    expect(readRunStatus(dir)).toMatchObject({
      running: null,
      problems: [STATUS_WORDS.otherProcess],
    });
  });

  it("keeps no screen, an owned display and an unknown Keychain distinct", () => {
    const base = {
      platform: "linux" as const,
      env: {},
      ownDisplay: false,
      keychain: () => {
        throw new Error("Linux must not ask the Mac Keychain");
      },
    };
    expect(runEnvironment(base)).toMatchObject({ display: "none", keychain: "not-applicable" });
    expect(runEnvironment({ ...base, ownDisplay: true })).toMatchObject({ display: "own" });
    expect(runEnvironment({ ...base, env: { DISPLAY: ":99" } })).toMatchObject({
      display: "session",
    });
    // Security.framework's actual bit field: read/write permission bits do not mean unlocked.
    expect(keychainLockFromFlags(2 | 4)).toBe("locked");
    expect(keychainLockFromFlags(1 | 2 | 4)).toBe("unlocked");
  });
});

describe("the Keychain a run reads", () => {
  // INF-1416: started at boot by a system job, the default Keychain was the
  // Mac's System Keychain, unlocked, while the account's own stayed locked.
  it("reads the account's own path through the host and preserves its status", async () => {
    expect(accountKeychainPath("/Users/fm")).toBe("/Users/fm/Library/Keychains/login.keychain-db");
    const missing = accountKeychainPath(scratchDir("run-keychain-"));
    const paths: string[] = [];
    expect(
      await readKeychainLock(async (path) => {
        paths.push(path);
        return "absent";
      }, missing),
    ).toBe(process.platform === "darwin" ? "absent" : "not-applicable");
    expect(paths).toEqual(process.platform === "darwin" ? [missing] : []);
    // The real missing-file reading now belongs to claudeKeychainAccess.integration.test.ts.
  });
});
