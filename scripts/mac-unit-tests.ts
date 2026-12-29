// INF-1258's accepted mac-unit-only option: Linux runs the complete Vitest
// suite; the full-check Mac lane runs only cases/readings Linux cannot cover.
// An edited file here keeps three local rounds beside the branch check's three
// on Linux, which skips its Mac cases (scripts/unit-repeats.ts, INF-17739).
// Keep mixed files whole: their platform-independent cases may run twice, but
// their Mac-only cases must not disappear. Mock-only macOS tests stay on Linux.
// This is a reviewed list, not a guess from filenames or test-source strings.
export const MAC_UNIT_FILES = [
  // Native LocalAuthentication; the two scratch Keychain probes keep their
  // existing opt-in gates (listing them does not enable either probe).
  "src/main/host/darwinFreshAuthentication.test.ts",
  // Native NSPasteboard writes for Copy value, on uniquely named pasteboards only.
  "src/main/host/darwinSecretClipboard.test.ts",
  "src/main/host/darwinKeychain.scratch.test.ts",
  "src/main/host/darwinSecretCustody.scratch.test.ts",
  "src/main/host/claudeKeychainAccess.integration.test.ts",
  // macOS's own sample tool reading the test's stuck main thread.
  "src/core/freeze/nativeSample.integration.test.ts",
  // The same tool telling a real program held in open from one that goes on.
  "src/core/privacy/heldInOpen.integration.test.ts",
  // The kernel's answer for whether the test's own main thread is ready to run.
  "src/core/freeze/readyTime.integration.test.ts",
  // The kernel's memory answers beside the vm_stat and sysctl they replace.
  "src/main/host/macMemoryNative.integration.test.ts",
  // The kernel's answer for which file a program runs once an install moved it away.
  "src/main/installedCopy.integration.test.ts",
  // The kernel's physical footprint of a real program, and a heavy run's peak read from it.
  "src/core/placed/processResources.integration.test.ts",
  "src/core/placed/loadPeak.integration.test.ts",
  // The graphics driver's entries beside the ioreg that prints them.
  "src/core/placed/macGraphics.integration.test.ts",
  // APFS cloning and macOS filesystem behavior.
  "src/core/folderMove/copy.test.ts",
  "src/core/folderMove/move.test.ts",
  "tests/install-clones.test.ts",
  "tests/copy-record.integration.test.ts",
  "src/core/tasks/restingTaskFiles.integration.test.ts",
  // lsof's own fields for whether a stand-in virtual machine writes outside a task's folders.
  "src/core/tasks/leftoverPrograms.integration.test.ts",
  "src/core/workspace/sharedFiles.integration.test.ts",
  "src/core/workspace/sharedFiles.bounded.test.ts",
  "src/core/standby/keeperClones.integration.test.ts",
  // macOS's second path to every folder on its data volume (/System/Volumes/Data).
  "src/core/files/fileReach.test.ts",
  // Real macOS tools: taskpolicy, nc, bundled git, and Mac remote commands.
  "src/core/utilityQos.test.ts",
  "src/core/jobs/jobManager.test.ts",
  "src/core/workspace/git.test.ts",
  "src/core/workspace/gitHooksOff.integration.test.ts",
  "src/core/workspace/worktreeSeeds.integration.test.ts",
  "src/core/devices/relay.test.ts",
  "src/core/devices/remoteLogin.test.ts",
  "src/core/devices/remoteLoginDownload.test.ts",
  "src/core/devices/remoteLoginForward.test.ts",
  "src/core/devices/remoteLoginFound.test.ts",
  "src/core/devices/remoteLoginLink.test.ts",
  "src/core/devices/remoteLoginPassword.test.ts",
  "src/core/devices/remoteLoginUbuntu.test.ts",
  "src/core/devices/remoteLoginUpdate.test.ts",
  "src/core/devices/joinCommand.test.ts",
  "src/core/devices/computerUpdate.test.ts",
  "src/core/devices/computerUpdateDownload.test.ts",
  "src/core/devices/computerUpdateTrial.test.ts",
  // The automatic fseventsd restart's reader and its program: the reader answers nothing off
  // macOS, and the program is built only on a Mac (scripts/build-load-supervisor.ts).
  "src/core/placed/fseventsdAutoRestart.integration.test.ts",
  // The folder watch program, which only a Mac builds and watches through.
  "src/core/folderWatch.integration.test.ts",
  // Native same-group fork/exec, macOS birth identities and receipt cancellation.
  "src/core/placed/loadLine.integration.test.ts",
  // The heavy-run wrapper's fork, whose group race only macOS has, under its own bash 3.2.
  "src/core/placed/loadWrapper.integration.test.ts",
  // A waiting run the system refuses a process: bash 3.2 ends at once, where Linux's tries again first.
  "src/core/placed/loadRefusedStart.integration.test.ts",
  // The disk floor reads native descriptors and process stops.
  "src/core/placed/diskBrake.integration.test.ts",
  // The guard's reading, wake and end of a server macOS paused (task_suspend, pid_suspend).
  "src/core/silence/guardProcess.integration.test.ts",
  // Idle disk diagnosis samples native Mac process identities only on demand.
  "src/core/placed/diskWatch.integration.test.ts",
  // The cleanup looks' process reads on a Mac: BSD ps, whose comm column shows a
  // program's own name, lsof's working folder, vmmap and footprint.
  "src/core/runbooks/cleanupProcessReads.integration.test.ts",
  // A word's profile refused by a real macOS access list its mode does not show (chmod +a, ls -le).
  "src/main/personWord.integration.test.ts",
  // The run guard's real lsof readings, including unlinked scratch and /private/tmp.
  "tests/run-temp-root.test.ts",
  // A local phone gate's place in the load line: the gate needs Xcode on a Mac.
  "tests/heavy-run-place-phone.test.ts",
  // The Claude client's sandbox under a policy, which needs macOS Seatbelt (Linux runners lack bubblewrap).
  "src/core/claude/claudeBypassPolicy.integration.test.ts",
  // A configuration profile's managed preferences, read with the Mac's own plutil.
  "src/core/policy/readPolicy.plist.integration.test.ts",
  // The sample configuration profile the docs site serves, read with the Mac's own plutil.
  "src/core/policy/policySamples.plist.integration.test.ts",
  // The real shell's Mac app-folder lookup (Linux uses AppImage paths).
  "src/core/devices/farSystems.test.ts",
  // A packaged core's choice of macOS's own dns-sd to announce a link (Linux uses Avahi).
  "src/core/core.boot.test.ts",
  "tests/starve-check.test.ts",
  // Signing stand-ins, bundle tools and real Homebrew (where installed).
  "tests/local-codesign.test.ts",
  "tests/release-contract.test.ts",
  "tests/cask-consumers.test.ts",
  // ditto: the installed check's byte-tampered copy, made beside the kept signed copies.
  "tests/installer-tampered-copy.test.ts",
  // LaunchServices and Apple's compiler: the app's own executables.
  "tests/mac-app-launcher.test.ts",
  // ImageIO's conversion of the App Store's pictures (scripts/app-store-opaque.swift).
  "tests/app-store-pictures.test.ts",
  // A protected run's start refused with ENOEXEC, which only macOS's posix_spawn returns.
  "src/core/secrets/protected.notStarted.test.ts",
  // The live Mac catalog retains its existing offline/opt-in behavior; a merge
  // batch runs it apart, as a warning (LIVE_CATALOG_PROBE below).
  "src/core/pi/piCatalogProbe.test.ts",
  // The installed Google Chrome with windows, which the engine gives it on a Mac
  // and never on Linux, among them the zoomed window in the Dock, which only a
  // Mac's Chrome reads as maximized.
  "src/main/host/chrome/chromeEngine.integration.test.ts",
  "src/main/host/chrome/chromeEngine.ownBrowser.integration.test.ts",
  "src/main/host/chrome/chromeEngine.profiles.integration.test.ts",
  // The same Chrome; the file skips where it is not installed.
  "src/main/host/chrome/chromeReach.integration.test.ts",
] as const;

/**
 * The live pi.dev catalog probe, which reads a service outside the project:
 * pi.dev serving a newer model fails it with no change at fault. A merge
 * batch runs it in a step of its own that warns and never holds the batch
 * (the captain's pick in the daily velocity review of 2026-12-22, after it
 * held seven approved changes for 49.6 minutes); every other run, an alpha's
 * included, keeps it in the unit step that gates the lane.
 */
export const LIVE_CATALOG_PROBE = "src/core/pi/piCatalogProbe.test.ts";

/**
 * The Mac unit lane's files for one live catalog mode: "gate" is every listed
 * file, "warn" leaves the live catalog probe for its own step, and "only" is
 * that step's file.
 */
export function macUnitFiles(liveCatalog: "gate" | "warn" | "only"): readonly string[] {
  if (liveCatalog === "only") return [LIVE_CATALOG_PROBE];
  if (liveCatalog === "warn") return MAC_UNIT_FILES.filter((file) => file !== LIVE_CATALOG_PROBE);
  return MAC_UNIT_FILES;
}

function liveCatalogMode(args: readonly string[]): "gate" | "warn" | "only" {
  const at = args.indexOf("--live-catalog");
  if (at === -1) return "gate";
  const mode = args[at + 1];
  if (mode === "gate" || mode === "warn" || mode === "only") return mode;
  throw new Error(`--live-catalog takes gate, warn or only, not ${mode ?? "nothing"}`);
}

// Shell command substitution in verify.yml passes these exact file filters to
// the existing runner, preserving each file's cohort, isolation and setup.
if (import.meta.main)
  console.log(macUnitFiles(liveCatalogMode(process.argv.slice(2))).join("\n"));
