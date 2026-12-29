import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import type { LocalDoorRun } from "@core/connection/localDoor";
import { agentRunExit } from "@core/helper/background";
import { bootedAt } from "@core/helper/lock";
import { forgetRunAgentFiles, restartOwnJob } from "@core/helper/runAgent";
import { type RunPipes, watchRunForce } from "@core/helper/runForce";
import { userUnitsDir } from "@core/helper/serviceLifecycle";
import { RunStops, stopRequested, UNASKED_STOP_EXIT } from "@core/helper/unaskedStop";
import { type RunInstance, watchRunStop } from "@core/helper/windowsTask";
import { configureSettingsPath } from "@core/hostEnv";
import { ownWindowsBirth } from "@core/placed/windowsProcesses";
import { restClock } from "@core/restClock";
import type { StartsAgain } from "@core/silence/messages";
import {
  guardLogOf,
  type ServerGuard,
  silenceGuardHost,
  startServerGuard,
} from "@core/silence/serverSide";
import { clearPrivateTemp, type DataFolderPrivacy } from "@core/storage/ownerOnly";
import { computerTrustSettled } from "@core/trustedRoots";
import { runLabelOf } from "@shared/codeNames";
import { settingFrom } from "@shared/envSettings";
import type { FmEvent } from "@shared/events";
import { app } from "electron";
import { hostPlatform } from "../core/platform";
import { readElectronKeychainStatus } from "./host/electronKeychain";
import { keepServerUnpaused } from "./host/macPauseMark";
import { createSilenceGuardSpawner } from "./host/silenceGuardProcess";
import { runningProgram } from "./installedCopy";
import {
  followInstalledProgram,
  markRunning,
  RUN_SETTINGS_EXIT,
  RUN_UPDATED_EXIT,
  RUN_WORDS,
  type RunEnd,
  type RunOptions,
  unaskedTimes,
} from "./runCommand";
import {
  type RunEnvironment,
  readKeychainLock,
  runEnvironment,
  startedByAgent,
} from "./runEnvironment";
import { readRunSettings } from "./runSettings";
import { onStopSignals, STOP_SIGNALS } from "./stopSignals";
import type { UserDataChoice } from "./userDataDir";
import type { WorkContext } from "./workContext";

/** How often a run reads whether the installed app was updated. */
const PROGRAM_READ_EVERY_MS = 60_000;

/** Records why an owned run ended and removes its live marker. */
let leaveRun: (end?: RunEnd) => void = () => {};

/**
 * The code a run exits with for an end with `code`: `code` itself until
 * `RunLife.hold` reads whether its own agent started it (`agentRunExit`).
 */
let exitOf: (code: number) => number = (code) => code;

/**
 * Ends a run that cannot go on: its lines reach whoever reads its output
 * before the process ends, with `code`, which its record keeps too. A run a
 * Mac's own agent started ends a refusal only a person clears with 0
 * instead, so launchd does not start it again ten seconds later
 * (`agentRunExit`).
 */
export function endRun(code: number, lines: readonly string[]): void {
  const exit = exitOf(code);
  leaveRun({ reason: "start-failed", exitCode: exit, lines: [...lines] });
  // An exit while the certificate list's reading thread starts crashes Electron on Linux.
  process.stderr.write(`${lines.join("\n")}\n`, () => {
    void computerTrustSettled().finally(() => app.exit(exit));
  });
}

/** What a run reads as it notes that it holds the folder (`RunLife.hold`), from `startApp`. */
export type RunHold = {
  /** Where the main build lives (out/main). */
  mainDir: string;
  run: { agentMark?: string } | null;
  options: RunOptions;
  isDev: boolean;
  ownDisplay: boolean;
  work: WorkContext;
  isolatedUserDataDir: string | undefined;
  userDataChoice: UserDataChoice;
  privacy: DataFolderPrivacy | null;
  /**
   * The stop and force stop a run reads once its folder and saved data are
   * accepted, before its first mate finishes starting (`accepted`, in `startApp`).
   */
  readers: (() => void)[];
};

/**
 * A run's own life (docs/run.md): the note that it holds the folder, the
 * stops it reads, and the reason and code it ends with once its core stopped.
 * `startApp` (./app.ts) keeps one for every start; only a run's is ever
 * stopped through it, since a window ends as Electron quits.
 */
export class RunLife {
  /** This run as its record names it, for its local door to name it too; none without a command. */
  ownRun: LocalDoorRun | undefined;
  progress?: (step: import("@shared/startStep").StartStep) => void;
  /** Asks the run to stop: nothing until it holds the folder (`hold`). */
  stop: () => void = () => {};
  /** Whether the run was asked to stop, which then alone ends it (`stop`). */
  stopping = false;
  /** 0 for a stop someone asked for; an update and a stop nobody asked for end the run with a code its starter starts again on. */
  exitCode = 0;
  /** What the run ends with once its core stopped: its reason, its code and its last lines. */
  end: RunEnd = { reason: "quit", exitCode: 0, lines: [RUN_WORDS.stopped] };
  private endedUpdated = false;
  /** What a run its own agent started heard of its stop; null for one started by hand and on Windows. */
  private stops: RunStops | null = null;
  /**
   * The agent that started this run (`startedByAgent`), by its label and where its files are, read
   * once it holds the folder; null for a run started by hand.
   */
  private agent: Parameters<typeof forgetRunAgentFiles>[0] | null = null;

  /** The guard outside this run (docs/run.md, "When the system pauses it"), once its saved data is accepted. */
  private guard: ServerGuard | undefined;

  constructor(private readonly resets: { forgetRunEntries: () => void }) {}

  /** Whether this app's own agent started the run, read once it holds the folder. */
  get startedByAgent(): boolean {
    return this.agent !== null;
  }

  // The installed program was replaced, by its package or by this run's
  // own updater: the run stops its crew as a quit does and ends with the
  // code its starter starts the new version on.
  // A run that ends to start its first mate again here ends the same
  // way, with words of its own (docs/devices.md, "Moving the first mate").
  endToStartAgain(reason: "updated" | "restart"): void {
    // A run already stopping keeps the end it has: this code would start a stopped one again.
    if (this.endedUpdated || this.stopping) return;
    this.endedUpdated = true;
    const lines = reason === "updated" ? RUN_WORDS.updated : RUN_WORDS.restart;
    process.stdout.write(`${lines.join("\n")}\n`);
    this.exitCode = RUN_UPDATED_EXIT;
    this.end = { reason, exitCode: RUN_UPDATED_EXIT, lines: [...lines] };
    this.stop();
  }

  readonly endUpdated = () => this.endToStartAgain("updated");

  /** A run whose first mate moved away or was reset ends with 0, and nothing starts it again here. */
  endForGood(line: string): void {
    this.resets.forgetRunEntries();
    process.stdout.write(`${line}\n`);
    this.stops?.told();
    this.end = { reason: "quit", exitCode: 0, lines: [line] };
    this.stop();
  }

  /**
   * Ends a run on a folder that controls a first mate on another computer,
   * which has nothing to run here. One its own agent started would only end
   * this way at every start, and launchd and systemd start a run that failed
   * again ten seconds later, so it takes that agent's files away, as a run
   * whose first mate moved does, and ends with 0, which nothing starts again.
   * The files go by the agent's label, which names the one agent that started
   * it, whatever data folder that agent's run opens. One started by hand ends
   * with 1, saying why.
   */
  endControls(): void {
    if (!this.agent) {
      endRun(1, RUN_WORDS.controls);
      return;
    }
    forgetRunAgentFiles(this.agent);
    endRun(0, RUN_WORDS.controls);
  }

  /**
   * A stop signal nobody asked for ends the run with a failure, so its
   * starter starts it again, or with 0 once too many came
   * (docs/run.md, "A stop nobody asked for"). Read last, once the crew
   * stopped, so a Stop pressed meanwhile counts.
   */
  private settleSignal(): void {
    const end = this.stops?.end();
    if (!end || end.asked) return;
    const { signal, held } = end.stop;
    this.exitCode = held ? 0 : UNASKED_STOP_EXIT;
    this.end = {
      reason: "signal",
      exitCode: this.exitCode,
      lines: held ? RUN_WORDS.unaskedHeld(signal) : RUN_WORDS.unasked(signal),
      unasked: end.stop,
      unaskedTimes: end.times,
    };
    process.stdout.write(`${this.end.lines.join("\n")}\n`);
  }

  /**
   * A run notes that it holds the folder, for a window opened beside it, and
   * stops cleanly on a signal. Answers false when its settings file ended it.
   */
  async hold(deps: RunHold): Promise<boolean> {
    const {
      mainDir,
      run,
      options,
      isDev,
      ownDisplay,
      work,
      isolatedUserDataDir,
      userDataChoice,
      privacy,
      readers,
    } = deps;
    const observed = (keychain: RunEnvironment["keychain"]) =>
      runEnvironment({
        platform: hostPlatform(),
        env: process.env,
        ownDisplay,
        keychain: () => keychain,
      });
    // Scratch data is not a sandbox for the Mac's Keychain. Never query it in an isolated launch.
    // The Keychain's reading needs a utility process, so the app ready; the
    // app is ready only once this start has returned to ./index.ts, so the
    // note is written now and takes the reading when it arrives, never
    // waited for here. Elsewhere there is no Keychain to read, and the
    // reading goes in at once, so a run that ends right away keeps it.
    // A development run may hold its note back while a file it names is there, so a journey sees
    // a run that holds the lock and has not noted it yet (tests/e2e/window-starts-run.spec.ts).
    const noteHold = isDev ? settingFrom(process.env, "RUN_NOTE_HOLD") : undefined;
    while (noteHold && existsSync(noteHold))
      await new Promise((resolve) => setTimeout(resolve, 100));
    const runStartedAt = new Date();
    const ownRun: RunInstance = { pid: process.pid, startedAt: runStartedAt.toISOString() };
    this.ownRun = ownRun;
    const byAgent = startedByAgent({
      mark: run?.agentMark,
      word: options.agent,
      label: runLabelOf(work.place.flavor),
    });
    this.agent = byAgent
      ? {
          label: runLabelOf(work.place.flavor),
          dataDir: app.getPath("userData"),
          homeDir: homedir(),
          unitsDir: userUnitsDir(process.env, homedir()),
        }
      : null;
    if (byAgent && hostPlatform() !== "win32") {
      const dataDir = app.getPath("userData");
      this.stops = new RunStops({
        requested: () => stopRequested(dataDir, ownRun),
        before: () => unaskedTimes(dataDir),
        now: Date.now,
        booted: bootedAt,
      });
    }
    // Read before the settings file below, which a run can end on.
    const agentManager = byAgent ? work.serviceManager : null;
    exitOf = (code) => agentRunExit(code, agentManager);
    // Restart it is offered over this run only while a force stop can end it (`watchRunForce`):
    // on Windows only with the birth a wake goes through, without which a frozen run stays frozen.
    const birth = byAgent && hostPlatform() === "win32" ? ownWindowsBirth() : null;
    let noteRecovers: (can: boolean, pipes?: RunPipes) => void = () => {};
    const finish = markRunning(
      app.getPath("userData"),
      process.pid,
      runStartedAt,
      isolatedUserDataDir || userDataChoice.kind === "switch"
        ? observed("unknown")
        : hostPlatform() !== "darwin"
          ? observed("not-applicable")
          : readKeychainLock(async (path) => {
              await app.whenReady();
              return readElectronKeychainStatus(join(mainDir, "keychainProcessMain.js"), path);
            }).then(observed),
      byAgent,
      birth,
      byAgent && (hostPlatform() !== "win32" || birth !== null)
        ? (note) => {
            noteRecovers = note;
          }
        : undefined,
      (record) => {
        this.progress = record;
      },
    );
    leaveRun = (end) => {
      try {
        finish(end);
      } catch {
        process.stderr.write("[infinitary] Could not record why the command stopped.\n");
      }
    };
    // Noted first, so a launch refused the lock meanwhile reads a run here (`lockHolderKind`).
    if (privacy?.temp) await clearPrivateTemp(privacy.temp);
    // A settings file names where programs are, so no shell is asked
    // before the core starts (./runSettings.ts); one it cannot use ends
    // the run, kept as its last stop for status to read.
    if (options.settings !== undefined) {
      const reading = readRunSettings(options.settings);
      if (!reading.ok) {
        endRun(RUN_SETTINGS_EXIT, RUN_WORDS.settings(reading.file, reading.reason));
        return false;
      }
      configureSettingsPath(reading.settings.path);
    }
    keepServerUnpaused(app.whenReady());
    // Electron quits on the first of these; a module loaded later that
    // listens itself (Pi's sign-in store, through signal-exit) would
    // otherwise take the signal and end the process before the core
    // stops, as it would in the work mode (./work.ts).
    this.stop = () => {
      if (this.stopping) return;
      this.stopping = true;
      app.quit();
    };
    onStopSignals((signal) => {
      if (this.stopping) return;
      this.stops?.heard(signal);
      this.end = {
        reason: "signal",
        exitCode: 0,
        lines: [`Infinitary stopped after ${signal}.`],
      };
      this.stop();
    });
    // Once ready, Electron puts its own handler for these signals in the system's place, which
    // quits as a quit does: a run on a Mac never heard its stop as a stop, and one asked while its
    // first mate started ended as if it controlled another computer. Node asks the system for a
    // signal again only when its first listener comes, so every listener (signal-exit's too) is
    // taken off and put back, in its order, after Electron's: the signal comes here again.
    void app.whenReady().then(() => {
      for (const signal of STOP_SIGNALS) {
        // Raw, so a listener added once stays one that runs once.
        const listeners = process.rawListeners(signal) as (() => void)[];
        process.removeAllListeners(signal);
        for (const listener of listeners) process.on(signal, listener);
      }
    });
    // Windows ends a program another one signals with no clean stop, so a
    // stop is asked through the data folder there (docs/run.md, "On Windows");
    // everywhere, a stop for this run alone is asked so, by its process and
    // start, since a signal's process number may have passed to another.
    // A stop asked of another run by its process leaves this one going.
    readers.push(() =>
      watchRunStop(
        app.getPath("userData"),
        runStartedAt,
        () => {
          // Reading the request took it away, so this is the only word of it.
          this.stops?.told();
          if (this.stopping) return;
          this.end = { reason: "signal", exitCode: 0, lines: [RUN_WORDS.stopAsked] };
          this.stop();
        },
        undefined,
        ownRun,
        hostPlatform() === "win32",
        restClock.every,
      ),
    );
    // Restart it and Start it here end a run that does not answer by asking it to end itself, by
    // its process and start, on a thread a stuck first mate does not hold up (`endRunByForce`).
    // Only a run this app's own agent started is ever asked so; one started by hand reads nothing,
    // and nor does a run on a folder it refuses, which ends in `startApp` with nothing started on it.
    let stopForceWatch = () => {};
    if (byAgent)
      readers.push(() => {
        stopForceWatch = watchRunForce(
          app.getPath("userData"),
          runStartedAt.toISOString(),
          undefined,
          (can, pipes) => noteRecovers(can, pipes),
          undefined,
          restClock.every,
        );
      });
    const guardHost = silenceGuardHost(
      createSilenceGuardSpawner(join(mainDir, "silenceGuardProcess.js")),
      { packaged: !isDev, setting: settingFrom(process.env, "SILENCE_GUARD") },
    );
    if (guardHost)
      readers.push(() => {
        this.guard = startServerGuard({
          host: guardHost,
          dataDir: app.getPath("userData"),
          run: runStartedAt.toISOString(),
          startsAgain: byAgent ? homeStartsAgain(work) : null,
          log: guardLogOf(app.getPath("userData")),
        });
      });
    // The last line once the core stopped, then the process ends with its code.
    let ended = false;
    app.on("will-quit", (event) => {
      if (ended) return;
      ended = true;
      event.preventDefault();
      stopForceWatch();
      this.guard?.stop();
      this.settleSignal();
      leaveRun(this.end);
      const manager = work.serviceManager;
      process.stdout.write(`${RUN_WORDS.stopped}\n`, () => {
        // An update's or restart's end asks launchd for its next start directly, which it may
        // hold when left to KeepAlive (`restartOwnJob`).
        if (this.exitCode === RUN_UPDATED_EXIT && byAgent && manager && "launchctl" in manager)
          restartOwnJob(
            manager.launchctl,
            process.getuid?.() ?? userInfo().uid,
            runLabelOf(work.place.flavor),
            () => app.exit(RUN_UPDATED_EXIT),
          );
        else app.exit(this.exitCode);
      });
    });
    return true;
  }

  /** Once its core started: Activity hears each wake and restart its guard made. */
  guardTells(broadcastEvent: (event: FmEvent) => void): void {
    this.guard?.tells(({ outcome, silentMs }) => {
      broadcastEvent({ type: "server_silent", outcome, silentMs });
      return true;
    });
  }

  /** Once its first mate started: follows its installed program and says it started. */
  started(isDev: boolean): void {
    // Both a run and the app a person updates are this one installed
    // program: once it is replaced, the run stops its crew as a quit does
    // and ends, so its starter starts the new version.
    followInstalledProgram({
      path:
        (isDev && settingFrom(process.env, "RUN_PROGRAM")) ||
        process.env.APPIMAGE ||
        process.execPath,
      every:
        (isDev && Number(settingFrom(process.env, "RUN_PROGRAM_EVERY_MS"))) ||
        PROGRAM_READ_EVERY_MS,
      running: runningProgram(),
      updated: this.endUpdated,
    });
    process.stdout.write(`${RUN_WORDS.started}\n`);
  }
}

/**
 * How the agent's run starts again once its guard ended it: launchd and
 * systemd start one that did not end cleanly by themselves, and Task
 * Scheduler only when asked. Null where nothing would.
 */
function homeStartsAgain(work: WorkContext): StartsAgain | null {
  const manager = work.serviceManager;
  if (!manager) return null;
  if (!("schtasks" in manager)) return { by: "itself" };
  const program = manager.schtasks.program;
  return program ? { by: "asked", schtasks: program, label: runLabelOf(work.place.flavor) } : null;
}
