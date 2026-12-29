import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { TaskDetail } from "@shared/tasks";
import electronPath from "electron";
import { joinHome } from "../../src/core/helper/join";
import { STOPPED_RUN_WAIT_MS } from "../../src/core/helper/lock";
import { HOST_CARD_PRIORITY } from "../../src/core/orchestrator/hostCards";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { SAVED_DATA_REFUSAL_TITLE } from "../../src/core/storage/savedDataCompatibility";
import { LET_GO_JOB_ARG, START_HERE_ARG } from "../../src/main/besideRun";
import {
  RUN_MARKER,
  RUN_WORDS,
  RunMarkerSchema,
  windowProfileDir,
} from "../../src/main/runCommand";
import { TOLD_THE_PERSON } from "../../src/main/runReopen";
import { COMMAND_STOP_WORDS } from "../../src/renderer/src/settings/commandStopWords";
import { runLabelOf } from "../../src/shared/codeNames";
import { COMMAND_NOTICE_WORDS } from "../../src/shared/commandNotice";
import { setCurrentLanguage } from "../../src/shared/i18n/current";
import { SOURCE_LANGUAGE } from "../../src/shared/i18n/languages";
import * as m from "../../src/shared/i18n/messages.generated";
import { defaultLanguage } from "../../src/shared/i18n/start";
import "../helpers/everyLanguage";
import { claimedPort } from "../helpers/claimedPort";
import { recordNewerMigration } from "../helpers/database";
import { scratchDir } from "../helpers/scratchDirs";
import { seedMockModelCatalog } from "./accountFixtures";
import {
  builtAppDir,
  defaultClaudeStubDir,
  hermeticEnv,
  type LaunchedApp,
  launchApp,
} from "./launch";
import { resizeWindow } from "./layout";
import { writeMockClaudeClient } from "./mockClaudeClient";
import { mockModelsJson } from "./mockModels";
import { SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { windowShot } from "./pictures";
import { promptInput } from "./prompt";
import { activityFrame, expandDock } from "./rails";
import { joinByLink, untilWelcomed } from "./replacedPage";
import {
  HELD_MOVE_TURN_MARKER,
  HELD_MOVE_TURN_REPORT,
  heldMoveTurn,
} from "./scenarios/heldMoveTurn";
import {
  afterStandIn,
  type ServiceManagerStandIn,
  serviceManagerStandIn,
} from "./serviceManagerStandIn";
import { settingRow, settingsSection } from "./settings";
import { showCard, shownCard } from "./stack";
import { MAC_ONLY_TAG } from "./tags";
import { virtualMacSwitches } from "./virtualMac";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * The window starts the command itself (docs/run.md, "The window starts
 * it" and "Quit and Stop"; INF-1352's plan, piece 7, the captain's answers
 * quit=window-only and starter=login-agent). Data: a throwaway data folder
 * with one card in its record, the mock provider's model list, and a
 * stand-in for this account's service manager that really runs the job the
 * window gives it (tests/e2e/serviceManagerStandIn.ts), so no test loads a
 * real agent or starts a real service.
 */

const LABEL = runLabelOf("dev");
const CARD_TITLE = "A card the first mate in its own program shows";

let standIn: ServiceManagerStandIn | null = null;
test.afterEach(() => {
  const testInfo = test.info();
  const kept = standIn;
  standIn = null;
  // A failed run, or one whose service manager did not stop, keeps that manager's records and each
  // command's output with its results.
  afterStandIn(kept, testInfo.status !== testInfo.expectedStatus, () =>
    testInfo.outputPath("service-manager"),
  );
});

function seededDataDir(port: number): string {
  const userDataDir = scratchDir("infinitary-window-starts-run-");
  seedMockModelCatalog(userDataDir, mockModelsJson(port));
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: "run-card",
      author: "host",
      priority: HOST_CARD_PRIORITY,
      title: CARD_TITLE,
      meta: "Infinitary",
      body: "<p>Shown by the first mate the window started in a program of its own.</p>",
      actions: [],
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }
  return userDataDir;
}

/** The command that holds the data folder now, by the note it keeps there. */
function commandPid(userDataDir: string): number {
  return RunMarkerSchema.parse(JSON.parse(readFileSync(join(userDataDir, RUN_MARKER), "utf8"))).pid;
}

/**
 * Freezes the command numbered `pid` once its note says a force stop can end it (`recovers`), so
 * the window's recovery is armed before it, and confirms through the supervisor that started it
 * that the run is suspended.
 */
async function freeze(userDataDir: string, standIn: ServiceManagerStandIn, pid: number) {
  await expect
    .poll(
      () => {
        const marker = RunMarkerSchema.parse(
          JSON.parse(readFileSync(join(userDataDir, RUN_MARKER), "utf8")),
        );
        return marker.pid === pid && marker.recovers === true;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  expect(await standIn.signal(LABEL, "SIGSTOP", pid)).toBe("sent");
  await expect.poll(() => standIn.state(LABEL, pid), { timeout: 30_000 }).toBe("stopped");
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function openGeneral(opened: LaunchedApp): Promise<void> {
  await runFromSearch(opened.app, opened.page, "settings.open");
  await expect(settingsSection(opened.page, "general")).toBeVisible();
}

const noticeOver = (page: Page) => page.locator("[data-command-stopped]");

/**
 * Promised result: opening Infinitary with no command running starts
 * `<app> run` through this account's service manager and opens beside it,
 * showing that first mate's card. Settings → General offers Stop and moves
 * Start at login to the command. Quit closes only the window: the command
 * keeps running, and the window opened again joins the same one. Stop ends
 * it, and the service manager does not start it again; Start it here
 * starts it again. When the program is replaced, the command ends for the
 * update, the service manager starts the new one, and the window follows
 * it. Completion: the service manager's own record of each run, the
 * command's note in the data folder, the window's card and notice.
 */
test("the window starts the command in the background, quits alone, and stops it from Settings", async () => {
  test.setTimeout(240_000);
  const provider = await startMockProvider();
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    const program = join(scratchDir("infinitary-window-starts-run-program-"), "Infinitary");
    writeFileSync(program, "this version\n");
    const env = {
      ...standIn.env,
      INFINITARY_WINDOW_STARTS_RUN: "1",
      INFINITARY_RUN_PROGRAM: program,
      INFINITARY_RUN_PROGRAM_EVERY_MS: "200",
    };
    const open = () => launchApp({ userDataDir, homeDir, env });

    // Section: opening the window starts the command, and the window opens beside it.
    let opened = await open();
    let first: number;
    try {
      const { page } = opened;
      // The window draws before the command it started welcomes it (docs/run.md, "Drawn before
      // the first welcome"): the card follows once that command holds the data folder and
      // welcomes the window, which takes seconds on a busy runner.
      await expect(
        shownCard(page, CARD_TITLE)
          .or(page.getByRole("button", { name: "Next card" }))
          .first(),
      ).toBeVisible({ timeout: 60_000 });
      await showCard(page, CARD_TITLE);
      await expect(shownCard(page, CARD_TITLE)).toBeVisible();
      expect(standIn.runs(LABEL)).toHaveLength(1);
      first = commandPid(userDataDir);
      expect(standIn.runs(LABEL)).toEqual([first]);
      expect(await page.evaluate(() => window.infinitary.devices.thisMac())).toEqual({
        role: "home",
        left: null,
        byCommand: true,
      });

      // Section: Settings → General offers Stop, and Start at login is the command's.
      await openGeneral(opened);
      await expect(settingRow(page, "stop-command")).toContainText(COMMAND_STOP_WORDS.title);
      await expect(settingRow(page, "start-at-login")).toContainText(
        COMMAND_STOP_WORDS.startAtLogin,
      );
      const login = settingRow(page, "start-at-login").getByRole("switch");
      // The switch stays disabled until it has read the saved setting, which
      // beside the command is a question to the command; its off before then
      // is a placeholder, not the setting.
      await expect(login).toBeEnabled();
      await expect(login).toHaveAttribute("aria-checked", "false");
      await focusOn(login);
      await pressKey(login, "Space");
      await expect(login).toHaveAttribute("aria-checked", "true");
      const loginEntry =
        process.platform === "linux"
          ? join(homeDir, ".config", "systemd", "user", "default.target.wants", `${LABEL}.service`)
          : join(homeDir, "Library", "LaunchAgents", `${LABEL}.plist`);
      await expect.poll(() => existsSync(loginEntry)).toBe(true);
    } finally {
      // Section: Quit closes only the window.
      await opened.close();
    }
    expect(alive(first)).toBe(true);
    expect(standIn.running(LABEL)).toBe(true);

    // Section: the window opened again joins the same command, and Stop ends it.
    opened = await open();
    try {
      const { page } = opened;
      await showCard(page, CARD_TITLE);
      expect(standIn.runs(LABEL)).toEqual([first]);
      await openGeneral(opened);
      const stop = settingRow(page, "stop-command").getByRole("button");
      // A first press arms it, as Purge does; the second stops the command.
      await expect(stop).not.toContainText(COMMAND_STOP_WORDS.confirm);
      await pressKey(stop, "Enter");
      await expect(stop).toContainText(COMMAND_STOP_WORDS.confirm);
      await pressKey(stop, "Enter");
      await expect(noticeOver(page)).toHaveAttribute("data-command-stopped", "stopped", {
        timeout: 60_000,
      });
      // Beside the program this window started, the notice speaks of the person's first mate.
      await expect(noticeOver(page).getByRole("alertdialog")).toContainText(
        COMMAND_NOTICE_WORDS.line({ state: "stopped", ending: "quit", byWindow: true }),
      );
      await expect.poll(() => alive(first)).toBe(false);
      expect(standIn.exits(LABEL)).toEqual([0]);
      expect(standIn.running(LABEL)).toBe(false);

      // Section: Start it here starts the command again through the service manager.
      const startHere = noticeOver(page).getByRole("button", {
        name: COMMAND_NOTICE_WORDS.startHere,
      });
      await pressKey(startHere, "Enter");
      await expect(noticeOver(page)).toHaveCount(0, { timeout: 60_000 });
      // The window waits with no notice while the new command starts, which
      // takes seconds on a busy runner: the card follows once that command
      // holds the data folder and welcomes the window.
      await expect.poll(() => standIn?.runs(LABEL).length, { timeout: 60_000 }).toBe(2);
      const second = standIn.runs(LABEL)[1];
      await expect
        .poll(() => (existsSync(join(userDataDir, RUN_MARKER)) ? commandPid(userDataDir) : null), {
          timeout: 60_000,
        })
        .toBe(second);
      await expect(noticeOver(page)).toHaveCount(0);
      await expect(shownCard(page, CARD_TITLE)).toBeVisible({ timeout: 60_000 });

      // Section: an update replaces the program; the service manager starts the new
      // command and the window follows it, which an isolated window does by ending.
      const windowEnded = new Promise<void>((resolve) =>
        opened.app.process().once("exit", () => resolve()),
      );
      writeFileSync(`${program}.new`, "the new version\n");
      renameSync(`${program}.new`, program);
      await expect.poll(() => standIn?.runs(LABEL).length, { timeout: 60_000 }).toBe(3);
      expect(standIn.exits(LABEL)).toEqual([0, 75]);
      await windowEnded;
    } finally {
      await opened.close();
    }
    opened = await open();
    try {
      await showCard(opened.page, CARD_TITLE);
      await expect(noticeOver(opened.page)).toHaveCount(0);
      expect(standIn.runs(LABEL)).toHaveLength(3);
    } finally {
      await opened.close();
    }
  } finally {
    await provider.close();
  }
});

/**
 * The approved plan for a stop signal nobody asked for (docs/run.md, "A stop nobody asked for"):
 * a program that stops everything on a port stopped Infinitary with it, and it stayed down.
 * Promised result: after a stop signal the app did not ask for, the run ends with 143, its service
 * manager starts it again and the window beside it joins the new one; the first mate hears once of
 * each stop, with the turn it cut; the third within an hour stays stopped, the window says why, and
 * Start it here starts it again. Data: the throwaway data folder above, and a crewmate whose first
 * step the mock provider holds open (heldMoveTurn). Completion: the service manager's record of
 * each run and exit, the first mate's requests, Activity and the notice.
 */
test("a stop signal nobody asked for is followed by a new start, and the third in an hour stays stopped", async () => {
  test.setTimeout(300_000);
  const provider = await startMockProvider({ scenarios: [heldMoveTurn] });
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    const manager = standIn;
    const env = { ...manager.env, INFINITARY_WINDOW_STARTS_RUN: "1" };
    const title = `${HELD_MOVE_TURN_MARKER} on the release checklist`;
    const opened = await launchApp({ userDataDir, homeDir, env });
    try {
      const { page } = opened;
      await resizeWindow(opened.app, page, { width: 1280, height: 900 });
      await showCard(page, CARD_TITLE);

      // Section: a crewmate's turn runs, and another program signals the run.
      const input = promptInput(page);
      await expect(input).toBeEnabled();
      await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await input.press("Enter");
      await expect.poll(() => provider.heldRequests(), { timeout: 60_000 }).toBeGreaterThan(0);
      const signalled = async (run: number) => {
        await expect
          .poll(() => (existsSync(join(userDataDir, RUN_MARKER)) ? commandPid(userDataDir) : 0), {
            timeout: 60_000,
          })
          .toBe(manager.runs(LABEL)[run - 1]);
        // Each run says so once its first mate has started. The notice and the card below cannot tell
        // for a run Start it here began, since that press takes the notice away at once, and a signal
        // that comes before Electron is ready ends the run as a quit does, with 0.
        await expect
          .poll(
            () =>
              manager
                .said(LABEL)
                .split("\n")
                .filter((line) => line === RUN_WORDS.started).length,
            { timeout: 60_000 },
          )
          .toBe(run);
        await expect(noticeOver(page)).toHaveCount(0, { timeout: 60_000 });
        await expect(shownCard(page, CARD_TITLE)).toBeVisible({ timeout: 60_000 });
        const pid = manager.runs(LABEL)[run - 1] ?? 0;
        expect(await manager.signal(LABEL, "SIGTERM", pid)).toBe("sent");
        await expect.poll(() => manager.exits(LABEL).length, { timeout: 60_000 }).toBe(run);
      };
      await signalled(1);
      expect(manager.exits(LABEL)).toEqual([143]);

      // Section: the service manager starts it again, and the first mate hears what was cut.
      await expect.poll(() => manager.runs(LABEL).length, { timeout: 60_000 }).toBe(2);
      const STOP_WORDS = "A stop signal (SIGTERM) ended Infinitary on this computer";
      const told = () =>
        provider
          .requestBodies()
          .filter((body) => body.includes(STOP_WORDS))
          .at(-1) ?? "";
      await expect.poll(told, { timeout: 60_000 }).toContain("It was number 1 within an hour");
      expect(told()).toMatch(
        /It cut these turns, whose guidance runs again by itself: [^.]*on the release checklist/,
      );
      await expandDock(page, "activity");
      await expect(activityFrame(page).getByText(m.feedStopUnasked())).toBeVisible({
        timeout: 60_000,
      });

      // Section: the second comes back too; the third stays stopped, and the window says why.
      await signalled(2);
      await expect.poll(() => manager.runs(LABEL).length, { timeout: 60_000 }).toBe(3);
      await signalled(3);
      expect(manager.exits(LABEL)).toEqual([143, 143, 0]);
      await expect(noticeOver(page)).toHaveAttribute("data-command-stopped", "stopped", {
        timeout: 60_000,
      });
      await expect(noticeOver(page).getByRole("alertdialog")).toContainText(
        m.commandNoticeWindowHeld(),
      );
      await windowShot(page, test.info().outputPath("held-after-three-stops.png"));
      expect(manager.running(LABEL)).toBe(false);
      expect(manager.runs(LABEL)).toHaveLength(3);

      // Section: Start it here starts it, and the count starts anew.
      await pressKey(
        noticeOver(page).getByRole("button", { name: COMMAND_NOTICE_WORDS.startHere }),
        "Enter",
      );
      await expect.poll(() => manager.runs(LABEL).length, { timeout: 60_000 }).toBe(4);
      await signalled(4);
      expect(manager.exits(LABEL)).toEqual([143, 143, 0, 143]);
      await expect.poll(() => manager.runs(LABEL).length, { timeout: 60_000 }).toBe(5);
      await expect(noticeOver(page)).toHaveCount(0, { timeout: 60_000 });
    } finally {
      await opened.close();
    }
  } finally {
    await provider.close();
  }
});

/**
 * The captain's answer on the review of the window-first launch ("Check the service manager
 * first, then open once there"): where this user's systemd cannot be asked, as in a container
 * with no user manager, a window launch asks no start and runs its own first mate in that one
 * launch, never opening beside a start that fails and starting the app again (docs/run.md, "The
 * window starts it"). Completion: the stand-in's asks, its runs, the relaunch note and the card
 * the window's own first mate shows.
 */
test("a window whose user systemd cannot be asked runs its own first mate in one launch", async () => {
  test.skip(process.platform !== "linux", "only Linux asks systemd whether it can take the start");
  test.setTimeout(120_000);
  const provider = await startMockProvider();
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    standIn.noUserManager();
    const relaunchNote = join(
      scratchDir("infinitary-window-starts-run-relaunch-"),
      "relaunch.json",
    );
    const opened = await launchApp({
      userDataDir,
      homeDir,
      env: {
        ...standIn.env,
        INFINITARY_WINDOW_STARTS_RUN: "1",
        INFINITARY_RELAUNCH_NOTE: relaunchNote,
      },
    });
    try {
      const { page } = opened;
      await showCard(page, CARD_TITLE);
      await expect(shownCard(page, CARD_TITLE)).toBeVisible();
      const thisMac = await page.evaluate(() => window.infinitary.devices.thisMac());
      expect(thisMac).not.toMatchObject({ byCommand: true });
    } finally {
      await opened.close();
    }
    expect(existsSync(relaunchNote)).toBe(false);
    expect(existsSync(join(userDataDir, RUN_MARKER))).toBe(false);
    expect(standIn.runs(LABEL)).toEqual([]);
    // The window read whether systemd can be asked, and asked it to start nothing.
    expect(standIn.asks()).toContain("--user show-environment");
    expect(standIn.asks().filter((ask) => /\b(start|restart)\b/.test(ask))).toEqual([]);
  } finally {
    await provider.close();
  }
});

/**
 * The captain, on INF-4622's fix: "can we not give an option that's force
 * restart the background process?" Promised result: a window opened beside
 * the command it started, which runs and does not answer, offers Restart it
 * on its notice; pressing it ends that command by force (the window lets the
 * frozen command go on, and the command ends itself by its process and
 * start), the service manager starts it again, and the window joins the new
 * one and shows its card. Data: the throwaway data folder above, its command frozen with
 * SIGSTOP (the stand-in for one stuck on its way to answering), and a
 * one-second answer wait for the window over it. Completion: the service
 * manager's record of a second run, the frozen run gone, and the card with no notice.
 */
test("Restart it ends a command that does not answer and the window joins the one started again", async () => {
  test.setTimeout(240_000);
  const provider = await startMockProvider();
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    const env = {
      ...standIn.env,
      INFINITARY_WINDOW_STARTS_RUN: "1",
    };
    const open = () => launchApp({ userDataDir, homeDir, env });
    // Only the window over the frozen command waits one second for an answer. The first launch
    // opens beside the run it has just started, which notes itself before it opens its door: past
    // a wait that short the window says that run is not answering, and once it welcomes the window
    // the window starts over, replacing the page the launch is still reading.
    const openOverFrozen = () =>
      launchApp({ userDataDir, homeDir, env: { ...env, INFINITARY_RUN_ANSWER_WAIT_MS: "1000" } });

    // Section: the window starts the command, then quits; the command is frozen.
    let opened = await open();
    let first: number;
    try {
      await showCard(opened.page, CARD_TITLE);
      first = commandPid(userDataDir);
    } finally {
      await opened.close();
    }
    await freeze(userDataDir, standIn, first);

    // Section: the window opened again says its first mate is not answering, and Restart it restarts it.
    opened = await openOverFrozen();
    try {
      const { page } = opened;
      await expect(noticeOver(page)).toHaveAttribute("data-command-stopped", "stopped", {
        timeout: 60_000,
      });
      await expect(noticeOver(page).getByRole("alertdialog")).toContainText(
        COMMAND_NOTICE_WORDS.line({ state: "stopped", ending: "not-answering", byWindow: true }),
      );
      const restart = noticeOver(page).getByRole("button", { name: COMMAND_NOTICE_WORDS.restart });
      await pressKey(restart, "Enter");
      await expect.poll(() => standIn?.runs(LABEL).length, { timeout: 60_000 }).toBe(2);
      // The frozen run ended, by its supervisor's own record of its exit.
      expect(standIn.exits(LABEL)).toEqual([null]);
      await expect(shownCard(page, CARD_TITLE)).toBeVisible({ timeout: 60_000 });
      await expect(noticeOver(page)).toHaveCount(0);
      expect(commandPid(userDataDir)).toBe(standIn.runs(LABEL)[1]);
    } finally {
      await opened.close();
      // A frozen command acts on no polite stop: one Restart it did not end goes by force, through
      // its supervisor, only while it is still that run.
      expect(await standIn.signal(LABEL, "SIGKILL", first)).not.toBe("timeout");
    }
  } finally {
    await provider.close();
  }
});

/**
 * The review of INF-5409: Start it here over a command that does not answer ends it by force and
 * starts the app again, while the agent's job starts the command again. Promised result: the app
 * started again with Start it here opens beside the command the job started again, as its own,
 * whether that command already noted that it holds the data folder or holds its lock and has not
 * noted it yet; the card is usable, and the service manager starts and stops nothing more. Data:
 * the throwaway data folder above, its command frozen with SIGSTOP, a one-second answer wait for
 * the window over it, and a file the development build's command waits on before it notes that it
 * holds the folder. An isolated window never starts itself again: the development build notes the
 * start it asks for in a file, and the journey starts that. The frozen run is signalled only
 * through the supervisor that started it, while it is still that run. Completion: the service
 * manager's record of each run, exit and start or stop asked of it, the command's note, the
 * folder's lock, the start's own end and what it said, the window's ownership of the command, and
 * the card with no notice.
 */
test("Start it here ends a command that does not answer and opens beside the one its job started again", async () => {
  test.setTimeout(420_000);
  const provider = await startMockProvider();
  const hold = join(scratchDir("infinitary-window-starts-run-hold-"), "hold");
  const relaunchNote = join(scratchDir("infinitary-window-starts-run-relaunch-"), "relaunch.json");
  let waiting: ReturnType<typeof spawn> | null = null;
  try {
    const userDataDir = seededDataDir(provider.port);
    /**
     * The words of the start the app last asked for, which the journey starts: the built app and
     * this data folder, checked and then left for the journey's own launch to add again, and every
     * other word as asked, a mode such as `run` included. Only the switches the journey's own
     * launches add (`launchApp`) are set aside.
     */
    const askedStart = () => {
      const words = JSON.parse(readFileSync(relaunchNote, "utf8")) as string[];
      rmSync(relaunchNote, { force: true });
      const [entry, ...rest] = words.filter((arg) => !launcherSwitch(arg));
      expect(entry).toBe(builtAppDir());
      const folder = (arg: string) => arg.startsWith("--user-data-dir=");
      expect(rest.filter(folder)).toEqual([`--user-data-dir=${userDataDir}`]);
      return rest.filter((arg) => !folder(arg));
    };
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    const env = {
      ...standIn.env,
      INFINITARY_WINDOW_STARTS_RUN: "1",
      INFINITARY_RUN_NOTE_HOLD: hold,
      INFINITARY_RELAUNCH_NOTE: relaunchNote,
    };
    const open = (args: string[] = []) => launchApp({ userDataDir, homeDir, env, args });
    // Only the window over the frozen command waits one second for an answer. Every other launch
    // opens beside a run its job has just started, which notes itself before it opens its door: past
    // a wait that short the window says that run is not answering, and once it welcomes the window
    // the window starts over, replacing the page the launch is still reading.
    const openOverFrozen = () =>
      launchApp({ userDataDir, homeDir, env: { ...env, INFINITARY_RUN_ANSWER_WAIT_MS: "1000" } });
    const gone = join(standIn.dir, "state", `${LABEL}.gone`);
    const noted = () =>
      existsSync(join(userDataDir, RUN_MARKER)) ? commandPid(userDataDir) : null;
    /**
     * Launches the app with `args` while the run the job started holds the folder's lock and has
     * not noted it: the launch waits with no window, past a stopped run's wait, never taking that
     * run for a window, and ends once the run notes itself as `run`. Answers what it said.
     */
    const waitBeside = async (args: string[], run: number) => {
      const started = spawn(
        electronPath as unknown as string,
        [builtAppDir(), `--user-data-dir=${userDataDir}`, ...args],
        {
          env: {
            ...hermeticEnv({ userDataDir, homeDir, loopbackPort: String(await claimedPort()) }),
            INFINITARY_CLAUDE_CLI: writeMockClaudeClient(defaultClaudeStubDir(userDataDir)),
            ...env,
          },
          cwd: scratchDir("infinitary-window-starts-run-cwd-"),
        },
      );
      waiting = started;
      let said = "";
      started.stdout?.on("data", (chunk) => {
        said += String(chunk);
      });
      started.stderr?.on("data", (chunk) => {
        said += String(chunk);
      });
      const ended = new Promise<void>((resolve) => started.once("exit", () => resolve()));
      await new Promise((resolve) => setTimeout(resolve, STOPPED_RUN_WAIT_MS + 2_000));
      expect(started.exitCode).toBeNull();
      expect(started.signalCode).toBeNull();
      rmSync(hold, { force: true });
      await expect.poll(noted, { timeout: 60_000 }).toBe(run);
      await ended;
      return said;
    };

    // Section: the window starts the command, then quits; the command is frozen.
    let opened = await open();
    let first: number;
    let managerAsks: string[] = [];
    try {
      await showCard(opened.page, CARD_TITLE);
      first = commandPid(userDataDir);
    } finally {
      await opened.close();
    }
    await freeze(userDataDir, standIn, first);

    // Section: Start it here ends the frozen command by force; the window starts again, which an
    // isolated window does by ending, and the job starts the command again.
    opened = await openOverFrozen();
    try {
      const { page } = opened;
      const windowEnded = new Promise<void>((resolve) =>
        opened.app.process().once("exit", () => resolve()),
      );
      await expect(noticeOver(page).getByRole("alertdialog")).toContainText(
        COMMAND_NOTICE_WORDS.line({ state: "stopped", ending: "not-answering", byWindow: true }),
        { timeout: 60_000 },
      );
      const startHere = noticeOver(page).getByRole("button", {
        name: COMMAND_NOTICE_WORDS.startHere,
      });
      // Every start or stop asked of the service manager from the press on is compared with this.
      managerAsks = standIn.asks();
      await pressKey(startHere, "Enter");
      await windowEnded;
      // The frozen run ended before any cleanup, by its supervisor's own record of its exit.
      await expect.poll(() => standIn?.exits(LABEL), { timeout: 60_000 }).toEqual([null]);
    } finally {
      await opened.close();
      expect(await standIn.signal(LABEL, "SIGKILL", first)).not.toBe("timeout");
    }
    await expect.poll(() => standIn?.runs(LABEL).length, { timeout: 60_000 }).toBe(2);
    const [, second] = standIn.runs(LABEL) as [number, number];
    // Ended by force, the run asked its service manager for nothing, and the window asked to
    // start again here, letting the job go.
    expect(standIn.asks()).toEqual(managerAsks);
    const restartedWith = askedStart();
    expect(restartedWith).toEqual([START_HERE_ARG, LET_GO_JOB_ARG]);

    // Section: started again with the command's note already there, the app opens beside it,
    // as its own.
    await expect.poll(noted, { timeout: 60_000 }).toBe(second);
    opened = await open(restartedWith);
    try {
      const { page } = opened;
      await showCard(page, CARD_TITLE);
      await expect(noticeOver(page)).toHaveCount(0);
      expect(await page.evaluate(() => window.infinitary.devices.thisMac())).toMatchObject({
        byCommand: true,
      });
      expect(await page.evaluate(() => window.infinitary.devices.followAdded())).toMatchObject({
        followed: false,
        joins: true,
        outside: false,
      });
    } finally {
      await opened.close();
    }
    expect(standIn.asks()).toEqual(managerAsks);
    expect(standIn.runs(LABEL)).toEqual([first, second]);
    expect(standIn.exits(LABEL)).toEqual([null]);
    expect(standIn.running(LABEL)).toBe(true);
    expect(existsSync(gone)).toBe(false);
    expect(noted()).toBe(second);

    // Section: started again while the command the job started holds the folder's lock and has
    // not noted it yet, the start waits with no window, past a stopped run's wait, never taking
    // that command for a window; once the command notes it, the start ends to start again.
    writeFileSync(hold, "");
    expect(await standIn.signal(LABEL, "SIGKILL", second)).toBe("sent");
    await expect.poll(() => standIn?.runs(LABEL).length, { timeout: 60_000 }).toBe(3);
    const [, , third] = standIn.runs(LABEL) as [number, number, number];
    await expect.poll(() => profileHolder(userDataDir), { timeout: 60_000 }).toBe(third);
    expect(noted()).toBe(second);
    let said = await waitBeside([START_HERE_ARG, LET_GO_JOB_ARG], third);
    expect(said).toContain("[app] Start it here found the folder held by a run");
    const startedWith = askedStart();
    expect(startedWith).toEqual([START_HERE_ARG, LET_GO_JOB_ARG]);

    // Section: the start that one asked for opens beside the command the job started again, as
    // its own.
    opened = await open(startedWith);
    try {
      const { page } = opened;
      await showCard(page, CARD_TITLE);
      await expect(noticeOver(page)).toHaveCount(0);
      expect(await page.evaluate(() => window.infinitary.devices.followAdded())).toMatchObject({
        followed: false,
        joins: true,
        outside: false,
      });
    } finally {
      await opened.close();
    }
    // The run the journey ended was started again by its job alone: nothing asked the service
    // manager to start or stop anything.
    expect(standIn.asks()).toEqual(managerAsks);
    expect(standIn.runs(LABEL)).toEqual([first, second, third]);
    expect(standIn.exits(LABEL)).toEqual([null, null]);
    expect(standIn.running(LABEL)).toBe(true);
    expect(existsSync(gone)).toBe(false);
    expect(noted()).toBe(third);

    // Section: an ordinary launch, with no Start it here, while the command the job started again
    // holds the folder's lock and has not noted it yet, waits the same way, never quitting with no
    // window, and starts again once the command notes it.
    writeFileSync(hold, "");
    expect(await standIn.signal(LABEL, "SIGKILL", third)).toBe("sent");
    await expect.poll(() => standIn?.runs(LABEL).length, { timeout: 60_000 }).toBe(4);
    const [, , , fourth] = standIn.runs(LABEL) as [number, number, number, number];
    await expect.poll(() => profileHolder(userDataDir), { timeout: 60_000 }).toBe(fourth);
    expect(noted()).toBe(third);
    said = await waitBeside([], fourth);
    expect(said).toContain("[app] the launch found the folder held by a run");
    const ordinaryWith = askedStart();
    expect(ordinaryWith).toEqual([]);

    // Section: the start that ordinary launch asked for opens a usable window beside the command.
    opened = await open(ordinaryWith);
    try {
      const { page } = opened;
      await showCard(page, CARD_TITLE);
      await expect(noticeOver(page)).toHaveCount(0);
      expect(await page.evaluate(() => window.infinitary.devices.followAdded())).toMatchObject({
        followed: false,
        joins: true,
        outside: false,
      });
    } finally {
      await opened.close();
    }
    // Nothing asked the service manager to start or stop anything for that launch either.
    expect(standIn.asks()).toEqual(managerAsks);
    expect(standIn.runs(LABEL)).toEqual([first, second, third, fourth]);
    expect(standIn.exits(LABEL)).toEqual([null, null, null]);
    expect(standIn.running(LABEL)).toBe(true);
    expect(existsSync(gone)).toBe(false);
    expect(noted()).toBe(fourth);
  } finally {
    rmSync(hold, { force: true });
    // Set only inside `waitBeside`, which the compiler does not follow.
    const left = waiting as ReturnType<typeof spawn> | null;
    if (left && left.exitCode === null && left.signalCode === null) left.kill("SIGKILL");
    await provider.close();
  }
});

/**
 * Whether `arg` is a switch the journey's own launches add (`launchApp`, and Playwright's own
 * debugging switches), which a start the app asks for carries along from its own launch.
 */
function launcherSwitch(arg: string): boolean {
  return (
    [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--enable-gpu-benchmarking",
      "--disable-lcd-text",
      "--disable-gpu",
      ...virtualMacSwitches(),
    ].includes(arg) ||
    /^--(inspect|remote-debugging-port|force-device-scale-factor|host-resolver-rules)=/.test(arg)
  );
}

/** The process holding a browser profile folder, by the lock Chromium keeps there (`<host>-<pid>`). */
function profileHolder(dir: string): number {
  return Number(readlinkSync(join(dir, "SingletonLock")).split("-").at(-1));
}

/**
 * Promised result (INF-1352's plan, piece 7's checked-by item: a journey
 * that closes the window while a task runs, opens it again and finds the
 * task still running): a crewmate's turn the command runs keeps going while
 * the window quits, and the window opened again finds the same task on the
 * same command. The window keeps its own browser profile folder, so the two
 * programs never contend for one. Data: the throwaway data folder above, a
 * crewmate whose first step the mock provider holds open (heldMoveTurn).
 * Completion: the held step still open after Quit and after the reopen, the
 * task's state, and the report once the step is let go.
 */
// The review of INF-5409: Start it here lets go of the agent's job only once its window opens its own
// first mate on the folder. On saved data from a newer version it opens nothing there, so the job
// its window registered is asked nothing and stays as it was.
test("Start it here on saved data from a newer version asks the background job nothing", async () => {
  test.setTimeout(240_000);
  const provider = await startMockProvider();
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    const env = { ...standIn.env, INFINITARY_WINDOW_STARTS_RUN: "1" };

    // Section: the window registers the job, which starts the command; the window quits and the
    // command is stopped as its service manager stops it, leaving the job registered.
    let opened = await launchApp({ userDataDir, homeDir, env });
    let first: number;
    try {
      await showCard(opened.page, CARD_TITLE);
      first = commandPid(userDataDir);
    } finally {
      await opened.close();
    }
    expect(await standIn.stop(LABEL, first)).toBe("sent");
    await expect.poll(() => standIn?.running(LABEL), { timeout: 60_000 }).toBe(false);
    await expect.poll(() => existsSync(join(userDataDir, RUN_MARKER))).toBe(false);

    // Section: Start it here, letting go of the job, on saved data a newer version wrote.
    const db = openDatabase(userDataDir);
    recordNewerMigration(db);
    db.close();
    const managerAsks = standIn.asks();
    opened = await launchApp({
      userDataDir,
      homeDir,
      env,
      args: [START_HERE_ARG, LET_GO_JOB_ARG],
      shell: false,
    });
    try {
      await expect(
        opened.page.getByRole("heading", { name: SAVED_DATA_REFUSAL_TITLE }),
      ).toBeVisible();
    } finally {
      await opened.close();
    }
    expect(standIn.asks()).toEqual(managerAsks);
    expect(standIn.runs(LABEL)).toEqual([first]);
  } finally {
    await provider.close();
  }
});

// The review of INF-5409: Start it here lets go of the agent's job only once its window opens its own
// first mate on the folder. A folder joined to a first mate on another computer opens as a view of
// it and starts nothing here, so Start it here's words on that folder ask the job nothing: the view
// becomes usable and the service manager is asked to stop nothing. Data: a home window and a
// joined one, each on a throwaway folder, and a stand-in service manager for the joined one.
test("Start it here on a folder joined to another computer opens the view and asks the background job nothing", async () => {
  test.setTimeout(240_000);
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({ env: { INFINITARY_DEVICE_NAME: "MacBook Pro" } });
    opened.push(home);
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const userDataDir = scratchDir("infinitary-window-starts-run-joined-");
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    const name = { INFINITARY_DEVICE_NAME: "MacBook Air" };
    const view = await launchApp({ userDataDir, homeDir, env: name });
    opened.push(view);
    await joinByLink(view.page, invite.link);
    await expect(view.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await view.close();
    opened.pop();

    // Section: the joined folder opened with Start it here's words, by a window that would ask the
    // service manager for a job of its own.
    standIn = serviceManagerStandIn(homeDir);
    const before = standIn.asks();
    const again = await launchApp({
      userDataDir,
      homeDir,
      env: { ...name, ...standIn.env, INFINITARY_WINDOW_STARTS_RUN: "1" },
      args: [START_HERE_ARG, LET_GO_JOB_ARG],
    });
    opened.push(again);
    await expect(again.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await again.close();
    opened.pop();
    // With no run agent in place, whatever a view asks of its own, it asks no job to stop.
    const stopped = standIn
      .asks()
      .slice(before.length)
      .filter((ask) => /\b(bootout|stop)\b/.test(ask));
    expect(stopped).toEqual([]);
  } finally {
    for (const app of opened.reverse()) await app.close();
  }
});

/**
 * The files that start the run at this user's login once Start at login is on: a Mac's agent in
 * ~/Library/LaunchAgents, or Linux's user unit and the link its login reads.
 */
function loginEntries(homeDir: string): string[] {
  if (process.platform !== "linux")
    return [join(homeDir, "Library", "LaunchAgents", `${LABEL}.plist`)];
  const units = join(homeDir, ".config", "systemd", "user");
  return [join(units, `${LABEL}.service`), join(units, "default.target.wants", `${LABEL}.service`)];
}

/** Each login entry as it is now, to put back as a later login would find it. */
function keptEntries(homeDir: string): (() => void)[] {
  return loginEntries(homeDir).map((file) => {
    const link = lstatSync(file).isSymbolicLink() ? readlinkSync(file) : null;
    const text = link === null ? readFileSync(file, "utf8") : null;
    return () => {
      mkdirSync(join(file, ".."), { recursive: true });
      if (link !== null) symlinkSync(link, file);
      else writeFileSync(file, text as string);
    };
  });
}

/**
 * This user's login, as the service manager starts the run's entry then: in this user's own
 * environment, the hermetic one every launch here has, with the home that holds the entry.
 */
async function logIn(
  standIn: ServiceManagerStandIn,
  folders: { userDataDir: string; homeDir: string },
  extra: Record<string, string> = {},
): Promise<void> {
  const words =
    process.platform === "linux"
      ? ["--user", "start", LABEL]
      : [
          "bootstrap",
          `gui/${userInfo().uid}`,
          join(folders.homeDir, "Library", "LaunchAgents", `${LABEL}.plist`),
        ];
  const env = {
    ...hermeticEnv({ ...folders, loopbackPort: String(await claimedPort()) }),
    ...extra,
  };
  const program = join(standIn.dir, process.platform === "linux" ? "systemctl" : "launchctl");
  expect(spawnSync(program, words, { env }).status).toBe(0);
}

/**
 * Outside report #1385 and INF-6068's order: with Start at login on, this computer was added to
 * another computer's first mate by its address while the window was closed, as a home's command
 * adds it. The run's login entry stayed, and its run, which has nothing to run beside the view,
 * ended with 1 at every login and its service manager started it again every ten seconds. Now the
 * window that opens as that home's view lets the entry go, and a run the entry still starts once
 * that window has opened as the view (as an earlier version left it) ends once with 0, taking the
 * entry away, and nothing starts it again. Completion:
 * the entry's files, the stand-in's asks, runs and exits (it starts a failed run again after 1 s).
 */
test("a computer added by its address while closed lets the run's Start at login entry go, from the view and from the run", async () => {
  test.setTimeout(360_000);
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({
      env: { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_JOINS_FROM_ANOTHER_MAC: "1" },
    });
    opened.push(home);
    const userDataDir = scratchDir("infinitary-window-starts-run-added-");
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    const env = {
      ...standIn.env,
      INFINITARY_WINDOW_STARTS_RUN: "1",
      INFINITARY_DEVICE_NAME: "Mac mini",
      INFINITARY_HELPER_DATA_DIR: join(userDataDir, "work"),
    };

    // Section: this computer's own first mate, in the command its window started, starts at login.
    const own = await launchApp({ userDataDir, homeDir, env });
    opened.push(own);
    // General reads Start at login only once, so it opens once the command answers the window.
    await untilWelcomed(own.page);
    await openGeneral(own);
    const login = settingRow(own.page, "start-at-login").getByRole("switch");
    await expect(login).toBeEnabled();
    await focusOn(login);
    await pressKey(login, "Space");
    await expect(login).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => loginEntries(homeDir).every((file) => existsSync(file))).toBe(true);
    const entriesBack = keptEntries(homeDir);
    await own.close();
    opened.pop();
    // Logged out: the command ends with every other job.
    standIn.stopAll();
    const ranBefore = standIn.runs(LABEL).length;

    // Section: the home adds this computer by its address while nothing of it runs.
    const joined = await joinHome({
      text: (await home.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" })))
        .link,
      dataDir: join(userDataDir, "work"),
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: "Mac mini", user: { name: userInfo().username, uid: userInfo().uid } },
      timeoutMs: 10_000,
    });
    if (!joined.ok) throw new Error(joined.reason);

    // Section: the window opens as that home's view and lets the run's entry go.
    const asked = standIn.asks().length;
    const view = await launchApp({ userDataDir, homeDir, env });
    opened.push(view);
    await expect(view.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await expect.poll(() => loginEntries(homeDir).some((file) => existsSync(file))).toBe(false);
    const letGo = standIn
      .asks()
      .slice(asked)
      .filter((ask) => /\b(bootout|stop)\b/.test(ask) && ask.includes(LABEL));
    expect(letGo.length).toBeGreaterThan(0);
    await view.close();
    opened.pop();
    expect(standIn.runs(LABEL)).toHaveLength(ranBefore);

    // Section: a login with the entry still in place after the window opened as the view, as an
    // earlier version left it: its run ends once with 0 and takes the entry away, and nothing
    // starts it again.
    for (const putBack of entriesBack) putBack();
    await logIn(standIn, { userDataDir, homeDir });
    await expect
      .poll(() => standIn?.exits(LABEL).slice(ranBefore), { timeout: 60_000 })
      .toEqual([0]);
    expect(loginEntries(homeDir).some((file) => existsSync(file))).toBe(false);
    // Long past the stand-in's 1 s wait before it starts a failed run again.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    expect(standIn.runs(LABEL)).toHaveLength(ranBefore + 1);
    expect(standIn.running(LABEL)).toBe(false);
  } finally {
    for (const app of opened.reverse()) await app.close();
  }
});

/**
 * The captain's answer on the review of #480's fix (refresh-now): a Linux install whose run systemd
 * keeps starting got the new out-of-memory policy only once its window started the run itself.
 * Now the run its own unit starts brings that unit up to this version and has systemd read it,
 * without a restart. Data: the unit this window writes, with the `OOMPolicy=continue` line taken
 * out, which is the unit the version before it wrote. Completion: the unit file and the stand-in's
 * asks after the login.
 */
test("a run started at login brings an earlier version's unit up to this version without a restart", async () => {
  test.skip(
    process.platform !== "linux",
    "only a Linux run's unit carries an out-of-memory policy",
  );
  test.setTimeout(240_000);
  const provider = await startMockProvider();
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    const env = { ...standIn.env, INFINITARY_WINDOW_STARTS_RUN: "1" };
    const unit = join(homeDir, ".config", "systemd", "user", `${LABEL}.service`);

    // Section: the window writes the run's unit and starts it, then the person logs out.
    const opened = await launchApp({ userDataDir, homeDir, env });
    try {
      await expect
        .poll(() => existsSync(join(userDataDir, RUN_MARKER)), { timeout: 60_000 })
        .toBe(true);
    } finally {
      await opened.close();
    }
    standIn.stopAll();
    const current = readFileSync(unit, "utf8");
    expect(current).toContain("OOMPolicy=continue\n");
    // e2e-fixture: mutation -- the unit as the version before this one wrote it, which a login finds.
    writeFileSync(unit, current.replace("OOMPolicy=continue\n", ""));
    const asked = standIn.asks().length;

    // Section: at the next login systemd starts the run under that unit, and the run refreshes it.
    await logIn(standIn, { userDataDir, homeDir }, env);
    await expect.poll(() => readFileSync(unit, "utf8"), { timeout: 60_000 }).toBe(current);
    await expect
      .poll(() => standIn?.asks().slice(asked), { timeout: 30_000 })
      .toContain("--user daemon-reload");
    expect(
      standIn
        .asks()
        .slice(asked)
        .filter((ask) => /\b(restart|stop)\b/.test(ask)),
    ).toEqual([]);
    expect(standIn.running(LABEL)).toBe(true);
  } finally {
    await provider.close();
  }
});

// The review of INF-5409: a launch refused the folder's lock by a window from before windows
// answered a launch tells it by what it runs as and ends, starting nothing. On a Mac it sends that
// window nothing, since macOS reaches one process of several only with the person's consent to
// control the app, so that window hears no reopen; with no window's answer to confirm it, the launch
// tells the person to click Infinitary in the Dock, in the language a launch speaks at its start: English for a German
// computer that chose nothing, and a pseudo-language as itself; a check's hidden launch says those words in its output
// instead of showing them. The older window keeps the folder and its first mate. Only a Mac has a
// Dock to name; elsewhere the launch quits at once, as for any window.
test("a launch refused by a window that answers no launch ends, telling the person where it is", {
  tag: MAC_ONLY_TAG,
}, async () => {
  test.skip(process.platform !== "darwin", "only a Mac has a Dock to name");
  test.setTimeout(180_000);
  const provider = await startMockProvider();
  let launch: ReturnType<typeof spawn> | null = null;
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    const older = await launchApp({
      userDataDir,
      homeDir,
      env: { INFINITARY_ANSWERS_NO_LAUNCH: "1" },
    });
    try {
      await showCard(older.page, CARD_TITLE);
      // What reaches the older window from macOS: a reopen, as a click in the Dock sends, counted.
      await older.app.evaluate(({ app }) => {
        const counted = globalThis as { reopens?: number };
        counted.reopens = 0;
        app.on("activate", () => {
          counted.reopens = (counted.reopens ?? 0) + 1;
        });
      });
      for (const computer of ["de", "en-XA"]) {
        launch = spawn(
          electronPath as unknown as string,
          [builtAppDir(), `--user-data-dir=${userDataDir}`],
          {
            env: {
              ...hermeticEnv({ userDataDir, homeDir, loopbackPort: String(await claimedPort()) }),
              INFINITARY_CLAUDE_CLI: writeMockClaudeClient(defaultClaudeStubDir(userDataDir)),
              INFINITARY_LANGUAGE: computer,
            },
            cwd: scratchDir("infinitary-window-starts-run-cwd-"),
          },
        );
        let said = "";
        launch.stdout?.on("data", (chunk) => {
          said += String(chunk);
        });
        launch.stderr?.on("data", (chunk) => {
          said += String(chunk);
        });
        const started = launch;
        const code = await new Promise<number | null>((resolve) =>
          started.once("exit", (exitCode) => resolve(exitCode)),
        );
        expect(code, said).toBe(0);
        expect(said).toContain("[app] the launch found the folder held by a window");
        setCurrentLanguage(defaultLanguage(computer));
        const dock = `${TOLD_THE_PERSON} ${m.dialogOpenInDock()} ${m.dialogOpenInDockDetail()}`;
        setCurrentLanguage(SOURCE_LANGUAGE);
        expect(said, computer).toContain(dock);
      }
      expect(older.app.process().exitCode).toBeNull();
      expect(profileHolder(userDataDir)).toBe(older.app.process().pid);
      expect(await older.app.evaluate(() => (globalThis as { reopens?: number }).reopens)).toBe(0);
      await showCard(older.page, CARD_TITLE);
    } finally {
      await older.close();
    }
  } finally {
    if (launch && launch.exitCode === null && launch.signalCode === null) launch.kill("SIGKILL");
    await provider.close();
  }
});

test("a task keeps running while the window quits, and the window opened again finds it", async () => {
  test.setTimeout(240_000);
  const provider = await startMockProvider({ scenarios: [heldMoveTurn] });
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-window-starts-run-home-");
    standIn = serviceManagerStandIn(homeDir);
    const env = { ...standIn.env, INFINITARY_WINDOW_STARTS_RUN: "1" };
    const open = () => launchApp({ userDataDir, homeDir, env });
    const title = `${HELD_MOVE_TURN_MARKER} on the release checklist`;
    const taskOn = (page: Page) =>
      page.evaluate(async (wanted) => {
        const task = (await window.infinitary.tasks.board()).tasks.find((t) => t.title === wanted);
        return task ? { id: task.id, status: task.status } : null;
      }, title);

    // Section: beside the command, the window keeps its own profile, and a crewmate starts working.
    let opened = await open();
    let command: number;
    let task: { id: string; status: string } | null;
    try {
      const { page } = opened;
      await showCard(page, CARD_TITLE);
      command = commandPid(userDataDir);
      const profile = await opened.app.evaluate(({ app }) => app.getPath("userData"));
      expect(profile).toBe(windowProfileDir(userDataDir));
      expect(profileHolder(userDataDir)).toBe(command);
      expect(profileHolder(profile)).toBe(opened.app.process().pid);
      const input = promptInput(page);
      await expect(input).toBeEnabled();
      await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await input.press("Enter");
      await expect.poll(() => provider.heldRequests(), { timeout: 60_000 }).toBe(1);
      task = await taskOn(page);
      expect(task?.status).toBe("active");
    } finally {
      // Section: Quit closes only the window, while the crewmate's step is still open.
      await opened.close();
    }
    expect(alive(command)).toBe(true);
    expect(provider.heldRequests()).toBe(1);

    // Section: the window opened again finds the same task still running on the same command.
    opened = await open();
    try {
      const { page } = opened;
      await showCard(page, CARD_TITLE);
      expect(await taskOn(page)).toEqual(task);
      expect(standIn.runs(LABEL)).toEqual([command]);
      expect(provider.heldRequests()).toBe(1);
      provider.releaseHeldCrew();
      const id = task?.id ?? "";
      const outcome = async () =>
        (
          (await page.evaluate(
            (each) => window.infinitary.tasks.detail(each),
            id,
          )) as TaskDetail | null
        )?.outcome ?? "";
      await expect.poll(outcome, { timeout: 60_000 }).toContain(HELD_MOVE_TURN_REPORT);
    } finally {
      await opened.close();
    }
  } finally {
    await provider.close();
  }
});
