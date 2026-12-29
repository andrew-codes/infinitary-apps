import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hostPlatform } from "../core/platform";
import { computerTrustSettled, trustComputerRootsInBackground } from "../core/trustedRoots";
import { appExecutable } from "./appExecutable";
import { keepFaultSignalsFatal } from "./faultSignals";
import { preferHybridKeyExchange } from "./hybridKeyExchange";
import { linkCommand, runLinkCommand } from "./linkCommand";
import { hasNoScreen, NO_SCREEN_WORDS } from "./noScreen";
import { personWordArg } from "./personWordArg";
import { errorText, installMainProcessErrorHandlers } from "./processErrors";
import { resetCommand } from "./reset/command";
import { askLoginShellEarly, RUN_WORDS, runCommand } from "./runCommand";
import { takeRunAgentMark } from "./runEnvironment";
import { statusCommand } from "./runStatus";
import { helpCommand, startAtBootCommand } from "./startAtBoot";
import { windowStartFailed } from "./startFailed";
import { commandWords, workCommand } from "./workCommand";

/**
 * The main entry: it decides which app this process is, and loads only
 * that one. Started as `<app> work ...`, it runs work for another Mac's
 * Firstmate with no window (./work.ts, docs/helper.md); started as
 * `<app> run`, it is the app itself with no window (./runCommand.ts,
 * docs/run.md); `<app> status` and `<app> link` read that app's status or ask
 * it for a link, and start nothing (./runStatus.ts, ./linkCommand.ts);
 * `<app> allow [name]` answers a managed local approval in the running core;
 * `<app> start-at-boot` sets that run up to start at boot, and `<app> help`
 * says how to start it (./startAtBoot.ts); `<app> reset` resets Infinitary
 * on this computer once the person confirms (./reset/command.ts); any
 * other start is the app itself, its window and its core (./app.ts). Each is
 * a chunk of its own, so the work mode never evaluates the app's modules.
 */

// A Mac app's start that shows no window runs from the background file beside
// the app's main executable (./appExecutable.ts); every place that starts the
// app again names the main executable, as before.
process.execPath = appExecutable(process.execPath, hostPlatform());

// Own process failures before startup does any work. Electron otherwise
// presents uncaught main-process errors as blocking native dialogs.
installMainProcessErrorHandlers();

// A fatal check in Electron's own code ends the process, whichever module
// loaded later listens for its signal (./faultSignals.ts): a listener would
// freeze it at full processor use instead.
keepFaultSignalsFatal();

// Every mode below, the app, its windowless run and the work mode included,
// makes its TLS contexts after this line, and each reads the default when it
// is made: set here, the hybrid post-quantum key exchange reaches the device
// link and every outbound HTTPS call (./hybridKeyExchange.ts).
preferHybridKeyExchange();

// Both modes set things Electron reads only before the app is ready - the
// privileged schemes, userData, hardware acceleration - and Electron is
// ready once this module has finished, so each load is awaited here, at
// the top level, rather than left to resolve after it.
// A copy that shows one word for a window launch refused the folder's lock (./personWord.ts): it
// asks for no lock and opens nothing else.
const word = personWordArg(process.argv);
const terminal = commandWords(process.argv, Boolean(process.defaultApp));
const work = word ? null : workCommand(process.argv, Boolean(process.defaultApp));
const run = word || work ? null : runCommand(process.argv, Boolean(process.defaultApp));
const status = work || run ? null : statusCommand(process.argv, Boolean(process.defaultApp));
const link = work || run || status ? null : linkCommand(process.argv, Boolean(process.defaultApp));
const boot =
  work || run || status || link
    ? null
    : startAtBootCommand(process.argv, Boolean(process.defaultApp));
const help =
  work || run || status || link || boot
    ? null
    : helpCommand(process.argv, Boolean(process.defaultApp));
const reset =
  work || run || status || link || boot || help
    ? null
    : resetCommand(process.argv, Boolean(process.defaultApp));

/**
 * The data folder `run` opens in this account, chosen as it chooses it but
 * neither made nor opened: status and link read the app running on it.
 */
async function commandDataDir(): Promise<string> {
  return (await commandDataChoice()).dataDir;
}

async function commandDataChoice() {
  const { app } = await import("electron");
  const { chooseUserDataDir, folderSpellingFor, readPackageJsonAt } = await import("./userDataDir");
  const choice = chooseUserDataDir({
    packaged: app.isPackaged,
    env: process.env,
    hasUserDataDirSwitch: app.commandLine.hasSwitch("user-data-dir"),
    appData: app.getPath("appData"),
    readAppPackageJson: readPackageJsonAt(app.getAppPath()),
    spelling: folderSpellingFor({ packaged: app.isPackaged, env: process.env }),
  });
  return { choice, dataDir: choice.kind === "switch" ? app.getPath("userData") : choice.dir };
}

/**
 * Finishes a reset the person asked before the app quit (./reset/atStart.ts,
 * docs/reset.md), before anything of this start opens the data folder. False
 * when this start goes no further: another start is finishing it, or another
 * program holds the folder, which one box then says. Never awaits readiness, which waits for this module.
 */
async function finishAskedReset(windowless = false): Promise<boolean> {
  try {
    const { choice, dataDir } = await commandDataChoice();
    const { readResetMark } = await import("../core/reset/mark");
    if (!readResetMark(dataDir)) return true;
    const { finishResetAtStart } = await import("./reset/atStart");
    const finished = await finishResetAtStart({ choice, dataDir });
    if (finished.kind === "busy") process.exit(0);
    if (finished.kind !== "held") return true;
    if (windowless) {
      const m = await import("@shared/i18n/messages.generated");
      process.stderr.write(`${m.resetHeldMessage()}. ${m.resetHeldDetail()}\n`, () =>
        process.exit(1),
      );
      return false;
    }
    const { showResetHeld } = await import("./reset/held");
    void showResetHeld();
    return false;
  } catch (error) {
    console.warn(`[reset] could not finish the reset: ${(error as Error).message}`);
    return true;
  }
}

if (word) {
  const { showPersonWord } = await import("./personWord");
  void showPersonWord(word);
} else if (work) {
  // A start that throws ends with its error and exit code 1, so the service manager or
  // command that started it starts it again. Left to Electron, a rejected entry only
  // reaches the uncaught-exception listeners, which log it (./processErrors.ts), and the
  // process stays running with nothing on stdout or in its work log.
  try {
    const { prepareWorkMode, runWorkMode } = await import("./work");
    // On Linux with no display, the work mode's own starts here, before
    // Chromium opens one (./ownDisplay.ts).
    if (await prepareWorkMode(work)) {
      // Its first request trusts this computer's certificates (src/core/trustedRoots.ts). Read
      // only once no early end is left: Electron on Linux can crash with a signal when the
      // process exits while the reading thread is still starting.
      await trustComputerRootsInBackground();
      runWorkMode(work, dirname(fileURLToPath(import.meta.url)));
    }
  } catch (error) {
    await new Promise((done) => process.stderr.write(`${errorText(error)}\n`, done));
    process.exit(1);
  }
} else if (terminal?.[0] === "allow") {
  const { answerLocalYes } = await import("@core/helper/cli");
  const result = await answerLocalYes(
    await commandDataDir(),
    "home-allow",
    terminal.slice(1).join(" ").trim(),
  );
  const stream = result.ok ? process.stdout : process.stderr;
  stream.write(`${result.words.join("\n")}\n`, () => process.exit(result.ok ? 0 : 1));
} else if (status) {
  // Read before readiness: no screen, lock, core, migration or saved-data write.
  const { runStatusCommand } = await import("./runStatus");
  const result = await runStatusCommand(status, await commandDataDir());
  const stream = result.error ? process.stderr : process.stdout;
  stream.write(result.error || result.out, () => process.exit(result.code));
} else if (link) {
  // Asked and answered before readiness, which waits for this module: no
  // screen, Dock icon, lock or core. The running app's door makes the link.
  const { app } = await import("electron");
  if (hostPlatform() === "darwin") app.setActivationPolicy("prohibited");
  const { readManagedPolicy } = await import("../core/policy/managedPolicy");
  const { POLICY_ADDRESS_FOLDER, policyUserAgent } = await import("../core/policy/policyAddress");
  const { readStandIns } = await import("../core/standIns");
  const dataDir = await commandDataDir();
  const result = await runLinkCommand(link, dataDir, undefined, async () => {
    const policy = await readManagedPolicy({
      standIns: readStandIns(app.isPackaged, process.env),
      address: {
        folder: join(dataDir, POLICY_ADDRESS_FOLDER),
        userAgent: policyUserAgent(app.getVersion()),
        loadOnly: true,
      },
    });
    return policy.effective;
  });
  if (result.out) await new Promise((done) => process.stdout.write(result.out, done));
  if (result.error) await new Promise((done) => process.stderr.write(result.error, done));
  process.exit(result.code);
} else if (reset) {
  // Reset Infinitary from a terminal (./reset/command.ts): no Dock icon or
  // window, and readiness awaited off this module's own top level.
  if (hostPlatform() === "darwin") (await import("electron")).app.setActivationPolicy("prohibited");
  const { choice, dataDir } = await commandDataChoice();
  const { runResetCommand } = await import("./reset/commandRun");
  void runResetCommand({ words: reset, choice, dataDir }).then(
    async (result) => {
      if (result.out) await new Promise((done) => process.stdout.write(result.out, done));
      if (result.error) await new Promise((done) => process.stderr.write(result.error, done));
      process.exit(result.code);
    },
    (error: unknown) => {
      process.stderr.write(`${String(error)}\n`, () => process.exit(1));
    },
  );
} else if (boot || help) {
  // Answered before readiness, as link is: no screen, Dock icon, lock or core.
  if (hostPlatform() === "darwin") (await import("electron")).app.setActivationPolicy("prohibited");
  const { answerBootCommand } = await import("./startAtBootContext");
  const result = await answerBootCommand({ boot, help }, await commandDataDir());
  if (result.out) await new Promise((done) => process.stdout.write(result.out, done));
  if (result.error) await new Promise((done) => process.stderr.write(result.error, done));
  process.exit(result.code);
} else if (run) {
  // Started by a command with no window (./runCommand.ts, docs/run.md): the
  // app's own start, which on Linux awaits a display of its own first. The
  // person's login shell is asked now, while the app's code loads.
  // Its agent's mark is taken first, so nothing this run starts inherits it.
  const agentMark = takeRunAgentMark(process.env);
  askLoginShellEarly(run);
  // A start that throws before the app is ready - loading the app's code, its own display's key in
  // the data folder on Linux, keeping the folder private on Windows - ends with its reason and exit
  // code 1, as a start that fails once ready does (`endRun`, ./runLife.ts), so the service manager
  // that started it starts it again. Left to Electron, a rejected entry reaches only the
  // uncaught-exception listeners, which log it (./processErrors.ts), and the run stays up saying
  // nothing. `endRun` itself lives in the app's code, which may be what failed to load.
  try {
    if (await finishAskedReset(true)) {
      // Armed before the app's own code loads; a window arms its own only as it starts its own core.
      (await import("./freezeArming")).armFreezeRecorder();
      const { startApp } = await import("./app");
      await startApp(dirname(fileURLToPath(import.meta.url)), { args: run, agentMark });
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await new Promise((done) =>
      process.stderr.write(`${RUN_WORDS.couldNotStart(reason).join("\n")}\n`, done),
    );
    // An exit while the certificate list's reading thread starts crashes Electron on Linux.
    await computerTrustSettled();
    process.exit(1);
  }
} else if (hasNoScreen(hostPlatform(), process.env, process.argv)) {
  // The window cannot open with no screen: say what to do instead, with no crash.
  process.stderr.write(`${NO_SCREEN_WORDS.join("\n")}\n`);
  process.exit(1);
} else {
  // A start that throws before the app is ready - loading the app's code, or making and keeping
  // the data folder private on Windows - says why and ends with 1 (./startFailed.ts), instead of
  // staying up with no window and, past the folder's lock, taking every later launch.
  try {
    const { leftForInstalledCopy } = await import("./installedCopy");
    if (!(await leftForInstalledCopy()) && (await finishAskedReset())) {
      const { startApp } = await import("./app");
      await startApp(dirname(fileURLToPath(import.meta.url)));
    }
  } catch (error) {
    await windowStartFailed(error, commandDataChoice);
  }
}
