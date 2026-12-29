import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import { RUN_MARKER, RunMarkerSchema, stopRunningCommand } from "../../src/main/runCommand";
import { runLabelOf } from "../../src/shared/codeNames";
import { scratchDir } from "../helpers/scratchDirs";
import { endCommands, run, runEnv } from "./commandRun";
import { GITHUB_STUB_KEY, type GitHubStub, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { unlessReplaced, untilWelcomed } from "./replacedPage";
import {
  afterStandIn,
  type ServiceManagerStandIn,
  serviceManagerStandIn,
} from "./serviceManagerStandIn";

/**
 * Following along beside a command (docs/view.md, "Following along"; the review of INF-5409):
 * when the computer where the first mate lives adds this one by its address, it leaves a grant in
 * this computer's work folder, and a window beside an empty command's first mate follows along,
 * stopping that command, only when the command is the one its own starter owns, and offers no join
 * beside one started by hand. Data: a home app
 * on this computer, each window's throwaway data folder and HOME, and a stand-in for this
 * account's service manager that really runs the command the window's agent starts
 * (tests/e2e/serviceManagerStandIn.ts); a command started by hand is the built app's `run`, as a
 * terminal starts it. The grant is the one an address add leaves, written by the same join the
 * work's own setup runs. Completion: the process each command runs as, whether it still runs,
 * the shell's own answer on following along, and whether the window became that home's view.
 * A grant written before either process starts is taken by the window alone: its command, run
 * with no window, never takes one, so a fresh home follows along once with no restart, and a home
 * where a sign-in was saved stays home, its command running on after the window quits. A run
 * the agent's job starts again while the window lets it go, after the window named the earlier
 * run, is the job's own: ending the job ends it, while a run started by hand keeps going.
 */

const LABEL = runLabelOf("dev");
const user = { name: userInfo().username, uid: userInfo().uid };

let standIn: ServiceManagerStandIn | null = null;

/**
 * The work folder named for the work this window sets up once it follows along: a window whose
 * data folder a test isolated keeps its work inside it, and the work service it sets up carries a
 * named work folder (`HELPER_DATA_DIR`) but never the window's own, so the service opens this one.
 */
function namedWork(userDataDir: string): { INFINITARY_HELPER_DATA_DIR: string } {
  return { INFINITARY_HELPER_DATA_DIR: join(userDataDir, "work") };
}

test.afterEach(() => {
  const testInfo = test.info();
  const kept = standIn;
  standIn = null;
  // A failed run, or one whose service manager did not stop, keeps that manager's records and each
  // command's output with its results; each cleanup runs whatever another's fails.
  afterStandIn(
    kept,
    testInfo.status !== testInfo.expectedStatus,
    () => testInfo.outputPath("service-manager"),
    [endCommands],
  );
});

/** The command that holds the data folder now, by the note it keeps there. */
function commandPid(userDataDir: string): number {
  return RunMarkerSchema.parse(JSON.parse(readFileSync(join(userDataDir, RUN_MARKER), "utf8"))).pid;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** What the window's role is now, or null while it starts over. */
function roleOf(page: Page): Promise<string | null> {
  return unlessReplaced(
    page.evaluate(() => window.infinitary.devices.thisMac().then((mac) => mac.role)),
    null,
  );
}

test("a window follows along beside the command its agent started, and never stops one started by hand", async () => {
  test.skip(
    process.platform === "win32",
    "the service manager stand-in runs a Mac's launchd or Linux's systemd",
  );
  test.setTimeout(300_000);
  const pro = await launchApp({
    env: { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_JOINS_FROM_ANOTHER_MAC: "1" },
  });
  /** What the home leaves in `workDir` once it adds this computer by its address. */
  const addedByAddress = async (workDir: string) => {
    const link = (await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" })))
      .link;
    const joined = await joinHome({
      text: link,
      dataDir: workDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: "Mac mini", user },
      timeoutMs: 10_000,
    });
    if (!joined.ok) throw new Error(joined.reason);
    return joined.grant.deviceId;
  };
  let air: LaunchedApp | undefined;
  let enterprise: GitHubStub | undefined;
  try {
    await test.step("reopened beside a command started by hand with a grant waiting, the window stays and the command keeps running", async () => {
      const userDataDir = scratchDir("infinitary-follow-hand-");
      const homeDir = scratchDir("infinitary-follow-hand-home-");
      standIn = serviceManagerStandIn(homeDir);
      const byHand = run(await runEnv(userDataDir));
      await byHand.started();
      const pid = commandPid(userDataDir);
      expect(pid).toBe(byHand.child.pid);
      await addedByAddress(join(userDataDir, "work"));
      air = await launchApp({
        userDataDir,
        homeDir,
        env: {
          ...standIn.env,
          INFINITARY_WINDOW_STARTS_RUN: "1",
          INFINITARY_DEVICE_NAME: "Mac mini",
        },
      });
      await untilWelcomed(air.page);
      // Beside a command it did not start, the window keeps no starter: it neither follows nor joins.
      expect(await air.page.evaluate(() => window.infinitary.devices.followAdded())).toEqual({
        followed: false,
        follows: false,
        joins: false,
        pastes: false,
        outside: true,
      });
      expect(await roleOf(air.page)).toBe("home");
      expect(alive(pid)).toBe(true);
      expect(byHand.child.exitCode).toBeNull();
      expect(standIn.runs(LABEL)).toEqual([]);
      await air.close();
      air = undefined;
      standIn.stopAll();
      endCommands();
    });

    await test.step("its window started the command, which ended, and one started by hand took its place: the window stays beside it", async () => {
      const userDataDir = scratchDir("infinitary-follow-replaced-");
      const homeDir = scratchDir("infinitary-follow-replaced-home-");
      standIn = serviceManagerStandIn(homeDir);
      air = await launchApp({
        userDataDir,
        homeDir,
        env: {
          ...standIn.env,
          INFINITARY_WINDOW_STARTS_RUN: "1",
          INFINITARY_DEVICE_NAME: "Mac mini",
        },
      });
      const { page } = air;
      await untilWelcomed(page);
      const owned = commandPid(userDataDir);
      expect(standIn.runs(LABEL)).toEqual([owned]);
      // The app's own Stop ends the command the window started, so its agent starts no other: a bare
      // signal is another program's, which the run comes back from.
      expect(stopRunningCommand(userDataDir)).toBe(true);
      await expect.poll(() => alive(owned), { timeout: 30_000 }).toBe(false);
      const byHand = run(await runEnv(userDataDir));
      await byHand.started();
      const replaced = commandPid(userDataDir);
      expect(replaced).toBe(byHand.child.pid);
      await untilWelcomed(page);
      await addedByAddress(join(userDataDir, "work"));
      // The window still holds its starter, but this run is not the one it owns: it neither
      // follows along nor offers a join, either of which would stop the run started by hand.
      expect(await page.evaluate(() => window.infinitary.devices.followAdded())).toEqual({
        followed: false,
        follows: false,
        joins: false,
        pastes: false,
        outside: true,
      });
      expect(await roleOf(page)).toBe("home");
      expect(alive(replaced)).toBe(true);
      expect(byHand.child.exitCode).toBeNull();
      expect(standIn.runs(LABEL)).toEqual([owned]);
      await air.close();
      air = undefined;
      standIn.stopAll();
      endCommands();
    });

    await test.step("reopened beside the command its agent started with a grant waiting, the window follows along and stops that command", async () => {
      const userDataDir = scratchDir("infinitary-follow-agent-");
      const homeDir = scratchDir("infinitary-follow-agent-home-");
      standIn = serviceManagerStandIn(homeDir);
      const env = {
        ...standIn.env,
        INFINITARY_WINDOW_STARTS_RUN: "1",
        INFINITARY_DEVICE_NAME: "Mac mini",
        ...namedWork(userDataDir),
      };
      air = await launchApp({ userDataDir, homeDir, env });
      await untilWelcomed(air.page);
      const owned = commandPid(userDataDir);
      expect(standIn.runs(LABEL)).toEqual([owned]);
      // The window quits alone; its command keeps running.
      await air.close();
      air = undefined;
      expect(alive(owned)).toBe(true);
      const deviceId = await addedByAddress(join(userDataDir, "work"));
      // Following along starts the window over, which can come while the launch picks its keys.
      air = await launchApp({ userDataDir, homeDir, env, startsOver: true });
      const { page } = air;
      // The window's own first launch asks the shell every few seconds; nothing was done here.
      await expect.poll(() => roleOf(page), { timeout: 60_000 }).toBe("view");
      await expect.poll(() => alive(owned), { timeout: 30_000 }).toBe(false);
      // Its agent let go, so nothing starts that command again.
      await expect.poll(() => standIn?.running(LABEL)).toBe(false);
      expect(standIn.runs(LABEL)).toEqual([owned]);
      // The window is that home's view, under the grant the add left.
      await expect
        .poll(
          async () =>
            (await pro.page.evaluate(() => window.infinitary.devices.list())).some(
              (device) => device.id === deviceId && device.inReach,
            ),
          // The work service starts this app's work in a program of its own, which then dials the home.
          { timeout: 60_000 },
        )
        .toBe(true);
      await air.close();
      air = undefined;
      standIn.stopAll();
      endCommands();
    });

    await test.step("its agent's job starts the run again as the window lets it go: ending the job ends that run too, and nothing starts another", async () => {
      const userDataDir = scratchDir("infinitary-follow-managed-");
      const homeDir = scratchDir("infinitary-follow-managed-home-");
      standIn = serviceManagerStandIn(homeDir);
      air = await launchApp({
        userDataDir,
        homeDir,
        env: {
          ...standIn.env,
          INFINITARY_WINDOW_STARTS_RUN: "1",
          INFINITARY_DEVICE_NAME: "Mac mini",
          ...namedWork(userDataDir),
        },
      });
      const { page } = air;
      await untilWelcomed(page);
      const first = commandPid(userDataDir);
      expect(standIn.runs(LABEL)).toEqual([first]);
      // The window names this run when it follows along; just before the job's stop takes effect,
      // the run fails and the job starts it again as another process, which the window never named.
      standIn.restartOnStop(LABEL);
      const deviceId = await addedByAddress(join(userDataDir, "work"));
      await expect.poll(() => roleOf(page), { timeout: 90_000 }).toBe("view");
      await expect.poll(() => standIn?.runs(LABEL).length, { timeout: 30_000 }).toBe(2);
      const second = standIn.runs(LABEL)[1] as number;
      expect(second).not.toBe(first);
      // Ending the agent's job ends the run it started again, and starts no third.
      await expect.poll(() => alive(second), { timeout: 30_000 }).toBe(false);
      await expect.poll(() => standIn?.running(LABEL)).toBe(false);
      expect(standIn.runs(LABEL)).toEqual([first, second]);
      await expect
        .poll(
          async () =>
            (await pro.page.evaluate(() => window.infinitary.devices.list())).some(
              (device) => device.id === deviceId && device.inReach,
            ),
          // The work service starts this app's work in a program of its own, which then dials the home.
          { timeout: 60_000 },
        )
        .toBe(true);
      await air.close();
      air = undefined;
      standIn.stopAll();
      endCommands();
    });

    await test.step("a grant waiting before either starts: the window opens as the home's view at once, and nothing starts its command", async () => {
      const userDataDir = scratchDir("infinitary-follow-cold-");
      const homeDir = scratchDir("infinitary-follow-cold-home-");
      standIn = serviceManagerStandIn(homeDir);
      const deviceId = await addedByAddress(join(userDataDir, "work"));
      air = await launchApp({
        userDataDir,
        homeDir,
        env: {
          ...standIn.env,
          INFINITARY_WINDOW_STARTS_RUN: "1",
          INFINITARY_DEVICE_NAME: "Mac mini",
          ...namedWork(userDataDir),
        },
      });
      const { page } = air;
      await expect.poll(() => roleOf(page), { timeout: 90_000 }).toBe("view");
      // A grant waiting at launch takes the window's starter away, so its agent starts no command.
      expect(standIn.runs(LABEL)).toEqual([]);
      expect(standIn.running(LABEL)).toBe(false);
      await expect
        .poll(
          async () =>
            (await pro.page.evaluate(() => window.infinitary.devices.list())).some(
              (device) => device.id === deviceId && device.inReach,
            ),
          // The work service starts this app's work in a program of its own, which then dials the home.
          { timeout: 60_000 },
        )
        .toBe(true);
      await air.close();
      air = undefined;
      standIn.stopAll();
      endCommands();
    });

    await test.step("a grant waiting before either starts, beside a sign-in saved here: the window still opens as the home's view, and nothing starts its command", async () => {
      const userDataDir = scratchDir("infinitary-follow-kept-");
      const homeDir = scratchDir("infinitary-follow-kept-home-");
      standIn = serviceManagerStandIn(homeDir);
      // A GitHub Enterprise sign-in saved here before any database: something was done here.
      seedGitHubSignIn(userDataDir, GITHUB_STUB_KEY, "git.example.com");
      // Its host stands in on loopback, so nothing here reaches outside.
      enterprise = await startGitHubStub({ host: "git.example.com" });
      await addedByAddress(join(userDataDir, "work"));
      air = await launchApp({
        userDataDir,
        homeDir,
        env: {
          ...enterprise.env,
          ...standIn.env,
          INFINITARY_WINDOW_STARTS_RUN: "1",
          INFINITARY_DEVICE_NAME: "Mac mini",
        },
      });
      const { page } = air;
      // A computer added while its window was closed opens as its home's view, whatever was done here.
      await expect.poll(() => roleOf(page), { timeout: 90_000 }).toBe("view");
      expect(standIn.runs(LABEL)).toEqual([]);
      await air.close();
      air = undefined;
      expect(standIn.running(LABEL)).toBe(false);
    });
  } finally {
    await air?.close();
    await enterprise?.close();
    await pro.close();
  }
});
