import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readStandIns } from "../src/core/standIns";
import { PHONE_PUSH_RELAY } from "../src/shared/phonePush";
import { builtAppDir, finishAfterExit, hermeticEnv } from "./e2e/launch";
import { scratchDir } from "./helpers/scratchDirs";

const temporaryDirs: string[] = [];

function temporaryCheckout() {
  const dir = scratchDir("infinitary-e2e-launch-");
  temporaryDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("e2e Electron launch guard", () => {
  it("refuses an unbuilt worktree before Electron can show its missing-app dialog", () => {
    const worktree = temporaryCheckout();

    expect(() => builtAppDir(worktree)).toThrow(/E2E requires a built Electron app/);
    expect(() => builtAppDir(worktree)).toThrow(/pnpm test:e2e/);
  });

  it("accepts a checkout with electron-vite's main output", () => {
    const worktree = temporaryCheckout();
    const main = join(worktree, "out", "main");
    mkdirSync(main, { recursive: true });
    writeFileSync(join(main, "index.js"), "// built main entry");

    expect(builtAppDir(worktree)).toBe(worktree);
  });

  it("makes the e2e command build before starting Playwright", () => {
    const packageJson = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };

    expect(packageJson.scripts["test:e2e"]).toMatch(/^pnpm build && playwright test$/);
  });
});

/**
 * The hermetic launch's rule that no journey sends a copied phone push to a
 * real service (docs/e2e-contracts.md, INF-9451): without an explicit
 * stand-in, phone pushes go to a loopback port nothing listens on (9,
 * discard). Every other address is held closed by the network fence
 * (tests/helpers/networkFence.test.ts).
 */
describe("the hermetic environment", () => {
  it("sends phone pushes to the dead loopback relay instead of Infinitary's relay", () => {
    const dir = temporaryCheckout();
    const env = hermeticEnv({ userDataDir: dir, homeDir: dir, loopbackPort: "40123" });

    const asked = readStandIns(false, env).pushRelayUrl ?? PHONE_PUSH_RELAY;

    expect(asked).toBe("http://127.0.0.1:9/v1/push");
  });
});

/**
 * INF-19637, from INF-19035's finding: on a Mac a program the app leaves
 * running keeps the app's crash handler alive, which holds the app's pipes
 * and so Playwright's close; the harness then waited two seconds of load time,
 * about seven on a busy Mac. The pipes here are in-memory streams nothing
 * ends, and Playwright's close finishes once every one of them has closed, as
 * a process's `close` event does.
 */
describe("closing an app whose pipes another process still holds", () => {
  const LOAD_CLOCK = Symbol.for("infinitary.loadClock");
  const scope = globalThis as { [LOAD_CLOCK]?: unknown };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete scope[LOAD_CLOCK];
  });

  /** The ended app, its pipes still held, and the close that waits for them. */
  function endedApp() {
    const stdout = new PassThrough();
    const stdio = [new PassThrough(), stdout, new PassThrough()];
    const closed = Promise.all(stdio.map((pipe) => once(pipe, "close"))).then(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    return { child: { stdio } as unknown as ChildProcess, stdout, closed };
  }

  it("lets go of them on a Mac after a quarter of a second, however little load time passed", async () => {
    const { child, stdout, closed } = endedApp();
    // A Mac too busy to give the harness any load time: this clock's timers never fire.
    scope[LOAD_CLOCK] = {
      now: () => 0,
      timer: () => {
        const stopped = { cancel: () => {}, unref: () => stopped };
        return stopped;
      },
    };

    const finished = finishAfterExit(child, closed, "darwin");
    await vi.advanceTimersByTimeAsync(249);
    expect(stdout.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stdout.destroyed).toBe(true);
    // Its wait past the pipes never times out here, so it ends only because the close did.
    await finished;
  });

  it("keeps the two seconds on Linux, where the debugging connection is held too", async () => {
    const { child, stdout, closed } = endedApp();

    const finished = finishAfterExit(child, closed, "linux");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(stdout.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stdout.destroyed).toBe(true);
    await finished;
  });
});
