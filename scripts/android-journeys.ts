/**
 * Runs the Android emulator journeys one class at a time on the connected device, each against its own disposable
 * test home (docs/testing.md, "The Android check on request"). A journey's join link works once and the cards a
 * control raises stay, so a class that shared a home with another would read the other's leftovers.
 *
 *   ANDROID_SHAPE=<shape> node scripts/android-journeys.ts <class>[,<class>...]
 *
 * First build once with `:app:fetchJourneyInputs` and the two APKs, install the instrumented test APK and push a copy
 * of it for the loopback bridge. Then stop the emulator's keyboard correcting typed keys, and end the run in plain words
 * if it still does (`requireTypedKeysAsSent`). Then for each class: start `scripts/phone-test-home.ts`, ask it for a join
 * link, and run the class on the emulator detached from the adb link (`runOnDevice`, scripts/android-instrument.ts): the
 * app is installed fresh, so no earlier join survives, and the class runs with `joinLink` and `control` as instrumentation
 * arguments beside a bridge that carries the link's ports, the control's and its stand-in push relay's from the
 * emulator's 127.0.0.1 to the computer's over the emulator's network, never through adb, so an adb drop leaves the class
 * running and its home in reach. A part that joins a second computer (`secondHome` in scripts/android-test-plan.ts) has
 * the test home start it first, so its link's and control's ports are carried too; the journey's own `second-home`
 * then answers with that same computer. A part that starts a computer that keeps a copy (`standby`) learns its port only
 * once the journey starts it, so the bridge reads `standby-state` each half second and carries each port it lists, and
 * a move's reach part (`reach`) does the same with `reach-listens`. A part that is a kit test (`kit`) installs no app:
 * the class runs as a JVM test on this computer with its home's control address in `PHONE_TEST_HOME`, and a test of it
 * that skipped fails the part. `ANDROID_SHAPE` names the
 * emulator shape the job runs on (scripts/android-devices.ts; the base `compact` when unset): each class is told what the
 * shape is and the lowest scene level it must hold, and a device control (scripts/android-device-control.ts) is carried
 * for the journeys that fold the emulator. The last lines name the build's milliseconds and each class's; a class's are
 * the times `scripts/android-part-times.json` keeps. A run with a failed class then names the failed classes and prints
 * each failed test's words from its JUnit report, so the job's log keeps them once the reports' artifact expires.
 * While a class runs on the device, the runner follows the adb server's device list (`watchLink`). A class whose run saw
 * the device leave that list, or whose test run ended before every test reported, keeps the device's and the adb
 * server's own record of that moment (`keepLinkRecord`), and the log names what happened, whether the class passed.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { adb as consoleAdb, startDeviceControl } from "./android-device-control.ts";
import {
  ANDROID_SHAPE_SPECS,
  type AndroidShape,
  BASE_SHAPE,
  FOLD_STATES_FILE,
  foldStatesFromZero,
} from "./android-devices.ts";
import {
  type AdbAnswer,
  adbAsync,
  adbThroughDrop,
  BACK_MS,
  type DeviceList,
  type LinkWatch,
  watchLink,
} from "./android-adb-link.ts";
import { keepAndroidJourneyPass, readAndroidJourneyPasses } from "./android-journey-passes.ts";
import {
  DEVICE_BRIDGE_APK,
  DEVICE_RUN,
  deviceScript,
  instrumentPassed,
  instrumentReport,
  readInstrumentOutput,
} from "./android-instrument.ts";
import { ANDROID_PARTS, type AndroidPartRow } from "./android-test-plan.ts";

const REPO = resolve(import.meta.dirname, "..");
const PACKAGE = "com.getinfinitary.app";

/**
 * The ports an `infinitary://join` link and a control address name, which the emulator must reach at 127.0.0.1: the
 * link's own address and each `also` address, and the control's.
 */
export function portsOf(link: string, control: string): number[] {
  const query = new URL(link).searchParams;
  const named = [...(query.get("at") ?? "").split(","), ...(query.get("also") ?? "").split(",")].filter(Boolean);
  const ports = [...named.map((address) => Number(address.split(":").at(-1))), Number(new URL(control).port)];
  if (named.length === 0 || ports.some((port) => !Number.isInteger(port) || port <= 0))
    throw new Error(`The link ${link} or control ${control} names no port`);
  return [...new Set(ports)];
}

function adb(...args: string[]) {
  const result = spawnSync("adb", args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`adb ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

/**
 * Gives the foldable emulator's device states the numbers its system image maps to postures (`foldStatesFromZero`), then
 * restarts the framework so the device state service reads them. Root is needed to read and write the service's file,
 * and each command takes it from the Google APIs image's `su 0` rather than `adb root`, which restarts adbd: that restart
 * can drop the connection before `adb root` hears adbd's answer, and it then fails with "closed" though adbd went root.
 * `sys.boot_completed` is cleared first so the wait sees this start, not the first boot.
 */
async function alignFoldStates(scratch: string) {
  const xml = adb("shell", `su 0 cat ${FOLD_STATES_FILE}`);
  const aligned = foldStatesFromZero(xml);
  if (aligned === xml) return;
  const local = join(scratch, "device_state_configuration.xml");
  const staged = "/data/local/tmp/device_state_configuration.xml";
  writeFileSync(local, aligned);
  adb("push", local, staged);
  adb("shell", `su 0 cp ${staged} ${FOLD_STATES_FILE}`);
  adb("shell", "su 0 sh -c 'setprop sys.boot_completed 0 && stop && start'");
  for (let waited = 0; waited < 180_000; waited += 2000) {
    await sleep(2000);
    const booted = spawnSync("adb", ["shell", "getprop", "sys.boot_completed"], { encoding: "utf8" }).stdout.trim() === "1";
    if (booted && /mCommittedState=Optional\[DeviceState\{identifier=\d/.test(adb("shell", "dumpsys", "device_state"))) {
      console.log("The foldable's device states now count from 0");
      return;
    }
  }
  throw new Error("The framework did not come back within 3 minutes after the foldable's device states were renumbered");
}

/** The emulator image's keyboard, and the setting that stops it correcting a physical keyboard's words. */
const KEYBOARD = "com.google.android.inputmethod.latin";
const KEYBOARD_SETTINGS = `/data/user_de/0/${KEYBOARD}/shared_prefs/${KEYBOARD}_preferences.xml`;
const KEY_CORRECTION = "pref_key_pk_auto_correction";
const KEY_CORRECTION_OFF = `<boolean name="${KEY_CORRECTION}" value="false" />`;
/** Types misspelled words and reads them back, before any journey does. */
const TYPED_KEYS_CHECK = "com.getinfinitary.app.journeys.TypedKeysCheck";

/**
 * Stops the emulator's keyboard correcting what a journey types: `adb shell input text` arrives as a physical keyboard's
 * keys, whose words Gboard corrects by a setting of its own, apart from the on-screen keys' one, that is on until it is
 * set. The setting has no command, so it goes into Gboard's file as root. Gboard is held still meanwhile, since it writes
 * the whole file from memory, and a write it was held in the middle of leaves the last whole file beside it as `.bak`.
 * It is then ended, and Android starts it again with what the file says.
 */
function leaveTypedKeysAsSent(scratch: string) {
  const local = join(scratch, "keyboard.sh");
  const staged = "/data/local/tmp/keyboard.sh";
  const lines = [
    `f=${KEYBOARD_SETTINGS}`,
    "waited=0",
    'while [ ! -e "$f" ] && [ $waited -lt 60 ]; do sleep 1; waited=$((waited+1)); done',
    `[ -e "$f" ] || { echo "The emulator's keyboard, ${KEYBOARD}, keeps no settings at $f" >&2; exit 1; }`,
    `keyboard=$(pidof ${KEYBOARD})`,
    '[ -z "$keyboard" ] || kill -STOP $keyboard',
    '[ ! -e "$f.bak" ] || mv "$f.bak" "$f"',
    `sed -i -e '/"${KEY_CORRECTION}"/d' -e 's#</map>#    ${KEY_CORRECTION_OFF}\\n</map>#' "$f"`,
    '[ -z "$keyboard" ] || kill -KILL $keyboard',
  ];
  writeFileSync(local, `${lines.join("\n")}\n`);
  adb("push", local, staged);
  adb("shell", `su 0 sh ${staged}`);
}

/**
 * Fails the run before its first journey unless the keyboard kept the setting and leaves typed keys as they were sent, so
 * a system image that renames the setting says so here instead of garbling a journey's words now and then.
 */
async function requireTypedKeysAsSent(deviceControl: number, scratch: string) {
  const started = Date.now();
  const kept = classResults(TYPED_KEYS_CHECK);
  const watch = watchLink();
  const run = { testClass: TYPED_KEYS_CHECK, arguments: {}, ports: [deviceControl], follow: [] };
  const code = await runOnDevice(TYPED_KEYS_CHECK, run, watch, kept, scratch);
  await watch.stop();
  // Read after the check, which had the keyboard up: a keyboard that dropped the setting has written its file by then.
  const missing = !adb("shell", `su 0 cat ${KEYBOARD_SETTINGS}`).includes(KEY_CORRECTION_OFF);
  if (code === 0 && !missing) {
    console.log(`The emulator's keyboard leaves typed keys as they were sent (checked in ${Date.now() - started} ms)`);
    return;
  }
  if (code !== 0) for (const line of failureLines(TYPED_KEYS_CHECK, keptReports(kept))) console.error(line);
  throw new Error(
    `No journey ran, since the emulator's keyboard can rewrite what a journey types: ${
      missing ? `Gboard did not keep the setting ${KEY_CORRECTION}`
      : `Gboard kept the setting ${KEY_CORRECTION}, but the check that types misspelled words failed (above)`
    }. This system image's Gboard may name the setting another way (docs/testing/typed-keys.md).`,
  );
}

async function startHome(scratch: string, live: boolean, starts: readonly string[]): Promise<{ child: ChildProcess; control: string }> {
  const output = join(scratch, "home.json");
  rmSync(output, { force: true });
  const child = spawn(process.execPath, ["scripts/phone-test-home.ts", output, ...starts], {
    cwd: REPO,
    stdio: ["ignore", "inherit", "inherit"],
    env: live ? { ...process.env, INFINITARY_LIVE_PUSH_RELAY: "1" } : process.env,
  });
  for (let waited = 0; waited < 180_000; waited += 500) {
    if (child.exitCode !== null) throw new Error(`The test home ended with ${child.exitCode} before it was ready`);
    if (existsSync(output) && readFileSync(output, "utf8").trim() !== "") {
      const { url } = JSON.parse(readFileSync(output, "utf8")) as { url: string };
      return { child, control: url };
    }
    await sleep(500);
  }
  child.kill();
  throw new Error("The test home was not ready in 3 minutes");
}

function stopHome(child: ChildProcess): Promise<void> {
  return new Promise((done) => {
    if (child.exitCode !== null) return done();
    child.once("exit", () => done());
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 15_000).unref();
  });
}

/** Where the workflow keeps each class's results, as the job's `android-journeys-job-<n>` artifact. */
const RESULTS = join(REPO, "android/app/build/journey-results");

/** The folder a class's results are kept in, where the workflow keeps them. */
function classResults(testClass: string): string {
  const kept = join(RESULTS, testClass.split(".").at(-1)!);
  mkdirSync(kept, { recursive: true });
  return kept;
}

/** Gradle rewrites a kit class's results for each class, so each one's are copied where the workflow keeps them. */
function keepResults(testClass: string): string {
  const kept = classResults(testClass);
  const build = join(REPO, "android/kit/build");
  for (const folder of ["reports/tests", "test-results/test"])
    if (existsSync(join(build, folder))) cpSync(join(build, folder), join(kept, folder), { recursive: true });
  return kept;
}

/**
 * The most of one failed test's words the log keeps. A journey's own message holds at most its screen's dump
 * (`DUMP_LIMIT`, 8,000 characters, in Journey.kt) or its page's parts (`PAGE_WORDS_LIMIT`, 6,000, in TalkJourney.kt)
 * beside its reason and frames, so those print whole; a longer one, such as a message carrying a device log, is cut at a
 * line's end.
 */
const FAILURE_WORDS_LIMIT = 12_000;

const XML_ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const xmlText = (text: string) =>
  text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, name: string) =>
    name.startsWith("#x") ? String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    : name.startsWith("#") ? String.fromCodePoint(Number(name.slice(1)))
    : XML_ENTITIES[name]!);

const xmlAttribute = (tag: string, name: string) => {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return value === undefined ? undefined : xmlText(value);
};

/** Each test of a JUnit report, with its failure's or error's text when it did not pass. */
function testCases(report: string): { className: string; name: string; words?: string }[] {
  return [...report.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(([, tag, body = ""]) => {
    const failure = /<(failure|error)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
    const words = failure ? xmlText(failure[2] ?? "") : undefined;
    return { className: xmlAttribute(tag!, "classname") ?? "", name: xmlAttribute(tag!, "name") ?? "", words };
  });
}

/** A failure's lines up to `FAILURE_WORDS_LIMIT`, then how many lines the log leaves out. */
function cutWords(words: string): string[] {
  const text = words.trimEnd();
  if (text.length <= FAILURE_WORDS_LIMIT) return text.split("\n");
  const lineEnd = text.lastIndexOf("\n", FAILURE_WORDS_LIMIT);
  const kept = text.slice(0, lineEnd > 0 ? lineEnd : FAILURE_WORDS_LIMIT);
  const left = text.slice(kept.length).replace(/^\n/, "").split("\n").length;
  return [...kept.split("\n"), `… ${left} more lines left out of the log`];
}

/**
 * The log's lines for a class that failed, read from its JUnit reports: each failed test's own words, its assertion
 * message and the frames that name the journey's line. The reports are kept as a three-day artifact, so these lines are
 * the failure's only record after that. A report Gradle left from another class names none of this one's tests.
 */
export function failureLines(testClass: string, reports: readonly string[]): string[] {
  const cases = reports.flatMap(testCases).filter((each) => each.className === testClass);
  if (cases.length === 0) return [`${testClass}: no JUnit result names it`];
  const failures = cases.filter((each) => each.words !== undefined);
  if (failures.length === 0) return [`${testClass}: its JUnit results name no failed test`];
  return failures.flatMap(({ name, words }) => [`${testClass}.${name} failed:`, ...cutWords(words!).map((line) => `  ${line}`)]);
}

/** Every JUnit report under a class's kept results. */
function keptReports(kept: string): string[] {
  return readdirSync(kept, { recursive: true, encoding: "utf8" })
    .filter((path) => /(^|\/)TEST-[^/]*\.xml$/.test(path))
    .map((path) => readFileSync(join(kept, path), "utf8"));
}

/** A device that left the adb server's list or went from `device` to another state while a class ran. */
export type LinkDrop = { serial: string; lostAt: number; state: string; backAt?: number };

/**
 * The first drop in `lists`: a device the first list holds online that a later list holds in another state or leaves
 * out (`gone`), and when a list holds it online again.
 */
export function linkDrop(lists: readonly DeviceList[]): LinkDrop | undefined {
  const online = Object.keys(lists[0]?.devices ?? {}).filter((serial) => lists[0]!.devices[serial] === "device");
  for (const [index, { at, devices }] of lists.entries()) {
    const serial = online.find((each) => devices[each] !== "device");
    if (serial === undefined) continue;
    const back = lists.slice(index + 1).find((later) => later.devices[serial] === "device");
    return { serial, lostAt: at, state: devices[serial] ?? "gone", backAt: back?.at };
  }
  return undefined;
}

/** The lines `device-lists.txt` keeps: each list's time and each device in it, or that the list was empty. */
export function deviceListLines(lists: readonly DeviceList[]): string[] {
  return lists.map(({ at, devices }) => {
    const named = Object.entries(devices).map(([serial, state]) => `${serial} ${state}`);
    return `${new Date(at).toISOString()} ${named.length > 0 ? named.join(", ") : "no device"}`;
  });
}

/**
 * Whether a report of the class holds the Android plugin's own `testRunFailed` test, which it adds when the
 * instrumentation's stream ended before every test reported, as it does when the device's adb link drops mid-test. A
 * report Gradle left from another class names none of this one's tests, so its `testRunFailed` is that class's.
 */
export function runUnfinished(testClass: string, reports: readonly string[]): boolean {
  return reports.map(testCases).some((cases) =>
    cases.some((each) => each.className === testClass) &&
    cases.some((each) => each.className === "android-test" && each.name === "testRunFailed"));
}

/**
 * The line that says what happened to a class's adb link and where its record is kept, or none for a class whose link
 * held, whose watch the adb server kept open and whose tests all reported.
 */
export function linkLines(
  testClass: string,
  watched: { lists: readonly DeviceList[]; endedAt?: number },
  unfinished: boolean,
  record: string,
): string[] {
  const drop = linkDrop(watched.lists);
  const happened: string[] = [];
  if (drop) {
    const back =
      drop.backAt === undefined ? "did not come back while the class ran"
      : `came back ${drop.backAt - drop.lostAt} ms later`;
    const lost = new Date(drop.lostAt).toISOString();
    happened.push(`the adb link to ${drop.serial} dropped at ${lost} (${drop.state}) and ${back}`);
  }
  if (watched.endedAt !== undefined)
    happened.push(`the adb server ended its device list at ${new Date(watched.endedAt).toISOString()}`);
  if (happened.length === 0 && !unfinished) return [];
  if (happened.length === 0)
    happened.push("its test run ended before every test reported, while adb listed the device online throughout");
  const kept = `the device's log and the adb server's log are kept under ${record} in the job's adb link records`;
  return [`${testClass}: ${happened.join("; ")}; ${kept}`];
}

/**
 * Where each class's adb link record is kept, which the workflow keeps as the job's `android-adb-link-job-<n>` whether
 * the class passed or not, since a class runs on through a drop.
 */
const LINK_RECORDS = join(REPO, "android/app/build/adb-link-records");

/** The adb server's own log, where the server's `GetLogFilePath` writes it on Linux and macOS. */
const adbServerLog = () =>
  process.env.ANDROID_ADB_LOG_PATH ?? join(process.env.TMPDIR ?? "/tmp", `adb.${process.getuid?.() ?? 0}.log`);

/**
 * Keeps a class's adb link record in its own folder of `LINK_RECORDS`, so each drop shows its cause: the device lists
 * the watch read, the adb server's log, which names a transport it closed and why, and the device's whole log since boot
 * with its kernel lines. The emulator's log buffers hold a whole job, so this read after the class still holds the moment
 * of the drop. `adb wait-for-device` returns once the server lists the device again; a device not back within three
 * minutes is named as such instead of holding the job.
 */
function keepLinkRecord(record: string, watched: { lists: readonly DeviceList[]; endedAt?: number }) {
  mkdirSync(record, { recursive: true });
  const lines = deviceListLines(watched.lists);
  if (watched.endedAt !== undefined)
    lines.push(`${new Date(watched.endedAt).toISOString()} the adb server ended the device watch`);
  writeFileSync(join(record, "device-lists.txt"), `${lines.join("\n")}\n`);
  const back = spawnSync("adb", ["wait-for-device"], { encoding: "utf8", timeout: 180_000 });
  if (existsSync(adbServerLog())) cpSync(adbServerLog(), join(record, "adb-server.log"));
  if (back.status !== 0) {
    writeFileSync(join(record, "device-log.txt"), `The device was not back within 3 minutes: ${back.error ?? back.stderr}\n`);
    return;
  }
  const log = openSync(join(record, "device-log.txt"), "w");
  try {
    spawnSync("adb", ["logcat", "-d", "-b", "all", "-v", "threadtime"], { stdio: ["ignore", log, log], timeout: 180_000 });
  } finally {
    closeSync(log);
  }
}

/**
 * With no daemon, so Gradle and the Kotlin compiler it starts end with each build: kept, they hold 3 to 4 GB beside an
 * emulator given 8 GB, and a hosted machine of 16 GB runs out while a later journey's home builds its panels
 * (docs/testing/android-journeys-memory.md). `gradlew --stop` would also end the builds of anyone else on the computer.
 */
export function gradle(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
  cwd = join(REPO, "android"),
): Promise<number> {
  const child = spawn("./gradlew", ["--no-daemon", "--stacktrace", ...args], { cwd, stdio: "inherit", env });
  return new Promise((done) => {
    child.once("error", () => done(1));
    child.once("exit", (code) => done(code ?? 1));
  });
}

/** The app and its instrumented test APK, which `:app:fetchJourneyInputs` builds. */
const APP_APK = join(REPO, "android/app/build/outputs/apk/debug/app-debug.apk");
const TEST_APK = join(REPO, "android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk");

/**
 * Runs one instrumented class on the emulator, detached from the adb link (scripts/android-instrument.ts): the app is
 * installed fresh, the class's script starts in a session of its own, and the runner asks each second whether it is
 * done. A drop only fails that question; the runner waits for the emulator to come back and asks again, so the class
 * runs on through it and is never run twice. Its raw output and the bridge's log are kept beside its JUnit report, and
 * a class that failed keeps its pictures there too (`keepJourneyPictures`).
 */
async function runOnDevice(
  testClass: string,
  run: Parameters<typeof deviceScript>[0],
  watch: LinkWatch,
  kept: string,
  scratch: string,
): Promise<number> {
  const script = join(scratch, "run.sh");
  writeFileSync(script, deviceScript(run));
  let output = "";
  let stopped: string | undefined;
  try {
    // An app still joined to an earlier home opens that home out of reach and never asks to join.
    await adbAsync(["uninstall", PACKAGE]);
    await adbThroughDrop(watch, "install", "-r", "-t", APP_APK);
    await adbThroughDrop(watch, "shell", `rm -rf ${DEVICE_RUN} && mkdir -p ${DEVICE_RUN}`);
    await adbThroughDrop(watch, "push", script, `${DEVICE_RUN}/run.sh`);
    await adbThroughDrop(watch, "shell", `setsid sh ${DEVICE_RUN}/run.sh < /dev/null > /dev/null 2>&1 &`);
    for (;;) {
      const asked = await adbAsync(["shell", `if [ -e ${DEVICE_RUN}/done ]; then echo done; else echo running; fi`], 60_000);
      if (asked.status === 0 && asked.stdout.trim() === "done") break;
      if (asked.status !== 0 && (await adbAsync(["wait-for-device"], BACK_MS)).status !== 0)
        throw new Error(`The emulator was not back within ${BACK_MS / 60_000} minutes of a drop`);
      await sleep(1000);
    }
    output = await adbThroughDrop(watch, "shell", `cat ${DEVICE_RUN}/instrument.txt`);
    const bridge = await adbAsync(["shell", `cat ${DEVICE_RUN}/bridge.log`]);
    if (bridge.status === 0) writeFileSync(join(kept, "bridge.log"), bridge.stdout);
  } catch (error) {
    stopped = error instanceof Error ? error.message : String(error);
  }
  writeFileSync(join(kept, "instrument.txt"), output);
  const read = readInstrumentOutput(output);
  if (stopped !== undefined) read.runFailure = stopped;
  writeFileSync(join(kept, `TEST-${testClass}.xml`), instrumentReport(testClass, read));
  for (const test of read.tests) console.log(`${test.className}.${test.name}: ${outcomeWord(test.code)}`);
  if (read.runFailure) console.error(`${testClass}: ${read.runFailure}`);
  if (instrumentPassed(read)) return 0;
  await keepJourneyPictures(testClass, kept);
  return 1;
}

/** Where `picture(name)` in Journey.kt and StylusJourney.kt writes: the app's external files folder on the emulator. */
const DEVICE_PICTURES = `/sdcard/Android/data/${PACKAGE}/files/journey-pictures`;

/**
 * Copies a failed class's pictures off the emulator into `journey-pictures` beside its report, so the job's
 * `android-journeys-job-<n>` artifact holds them. It runs before the next class's reinstall, which deletes the app's
 * external files. A class that took no picture leaves no folder; a copy that fails is named in the log and fails nothing.
 */
export async function keepJourneyPictures(
  testClass: string,
  kept: string,
  run: (args: readonly string[]) => Promise<AdbAnswer> = adbAsync,
): Promise<number> {
  const listed = await run(["shell", `ls ${DEVICE_PICTURES} 2>/dev/null`]);
  const names = listed.status === 0 ? listed.stdout.split(/\s+/).filter((name) => name.endsWith(".png")) : [];
  if (names.length === 0) return 0;
  const pulled = await run(["pull", DEVICE_PICTURES, kept]);
  if (pulled.status !== 0) {
    console.error(`${testClass}: its ${names.length} pictures could not be copied off the emulator: ${pulled.stderr.trim()}`);
    return 0;
  }
  console.log(`${testClass}: kept ${names.length} pictures in ${join(kept, "journey-pictures")}`);
  return names.length;
}

const outcomeWord = (code?: number) =>
  code === 0 ? "passed"
  : code === -3 ? "ignored"
  : code === -4 ? "assumption failed"
  : code === -2 ? "failed"
  : code === -1 ? "error"
  : "never finished";

/** Gradle's arguments for one kit class. It tracks no environment, so without `--rerun` a new home could read as done. */
const kitTest = (testClass: string) => [":kit:test", "--rerun", "--tests", testClass];

/** Whether a JUnit report shows every test of a class run: a kit class that met no home skips its tests and passes. */
export function everyTestRan(report: string): boolean {
  const suite = /<testsuite [^>]*>/.exec(report)?.[0] ?? "";
  return Number(/ tests="(\d+)"/.exec(suite)?.[1] ?? 0) > 0 && / skipped="0"/.test(suite);
}

/**
 * A kit class beside its home, offline: an online Gradle run checks again for each file it recorded missing a day or
 * more ago, and on a runner Maven Central refuses, that check waits out the job's seven tries, about five minutes, before
 * Gradle goes on with what it holds. The build before the first class fetched every file this reads, so offline it
 * waits for none.
 */
async function runKitClass(testClass: string, control: string): Promise<number> {
  const code = await gradle(["--offline", ...kitTest(testClass)], { ...process.env, PHONE_TEST_HOME: control });
  if (code !== 0) return code;
  if (everyTestRan(readFileSync(join(REPO, `android/kit/build/test-results/test/TEST-${testClass}.xml`), "utf8"))) return 0;
  console.error(`${testClass} skipped a test beside its home`);
  return 1;
}

/**
 * What a class is told about the emulator it runs on: the shape's name and, for a tier, the memory, refresh rate and width
 * class the emulator was made with and the lowest scene level the run must hold, so a journey fails when the emulator is
 * not the shape it was dealt (docs/android.md, "What a pass proves").
 */
export function shapeArguments(shape: AndroidShape, deviceControl: string): Record<string, string | number> {
  const args: Record<string, string | number> = { shape, deviceControl };
  if (shape === "compact") return args;
  const spec = ANDROID_SHAPE_SPECS[shape];
  Object.assign(args, { memoryMb: spec.memoryMb, refreshHz: spec.refreshHz, wide: spec.wide });
  Object.assign(args, { sceneFloor: spec.emulatorScene, workP95BudgetUs: spec.workP95BudgetUs });
  return args;
}

async function main() {
  const classes = (process.argv[2] ?? "").split(",").filter(Boolean);
  if (classes.length === 0) throw new Error("usage: node scripts/android-journeys.ts <class>[,<class>...]");
  const building = Date.now();
  const rowOf = (testClass: string): AndroidPartRow | undefined => ANDROID_PARTS.find((part) => part.test === testClass);
  const { PHONE_TEST_HOME: _, ...homeless } = process.env;
  // A kit class with no home skips its tests, so running it once here only fetches and builds what it reads.
  const onDevice = classes.some((each) => !rowOf(each)?.kit);
  let built = !onDevice || (await gradle([":app:fetchJourneyInputs", ":app:assembleDebug", ":app:assembleDebugAndroidTest"])) === 0;
  for (const each of classes) if (rowOf(each)?.kit) built = built && (await gradle(kitTest(each), homeless)) === 0;
  if (!built) {
    console.error("The journeys' build failed, so no journey ran");
    process.exit(1);
  }
  const buildMs = Date.now() - building;
  // The emulator's own words about its postures, so a run's log shows what the installed emulator offers a foldable.
  if (process.env.ANDROID_SHAPE === "foldable") {
    try {
      console.log(`emulator postures: ${consoleAdb("emu", "posture")}`);
    } catch (error) {
      console.log(`emulator postures: ${error}`);
    }
  }
  const shape = (process.env.ANDROID_SHAPE ?? BASE_SHAPE) as AndroidShape;
  if (shape !== BASE_SHAPE && !(shape in ANDROID_SHAPE_SPECS)) throw new Error(`No emulator shape is named ${shape}`);
  const scratch = mkdtempSync(join(tmpdir(), "android-journeys-"));
  if (shape === "foldable") await alignFoldStates(scratch);
  if (onDevice) leaveTypedKeysAsSent(scratch);
  const deviceControl = await startDeviceControl();
  // The test APK stays installed for every class, and the bridge runs from a copy of it the app's reinstall leaves alone.
  if (onDevice) {
    adb("install", "-r", "-t", TEST_APK);
    adb("push", TEST_APK, DEVICE_BRIDGE_APK);
    await requireTypedKeysAsSent(deviceControl.port, scratch);
  }
  const times: Record<string, number> = {};
  const failed: string[] = [];
  const failureWords: string[] = [];
  const fail = (testClass: string, kept: string, linkWords: readonly string[] = []) => {
    failed.push(testClass);
    failureWords.push(...linkWords, ...failureLines(testClass, keptReports(kept)));
  };
  const passRecord = process.env.ANDROID_JOURNEY_PASSES;
  const passed = passRecord ? readAndroidJourneyPasses(passRecord) : new Set<string>();
  const recordPass = (testClass: string, code: number) => {
    if (passRecord) keepAndroidJourneyPass(passRecord, passed, testClass, code);
  };
  for (const testClass of classes) {
    const started = Date.now();
    const row = rowOf(testClass);
    const starts = [...(row?.settings ? ["--settings"] : []), ...(row?.call ? ["--call"] : [])];
    const { child, control } = await startHome(scratch, row?.live === true, starts);
    let watch: LinkWatch | undefined;
    try {
      if (row?.kit) {
        const code = await runKitClass(testClass, control);
        recordPass(testClass, code);
        const kept = keepResults(testClass);
        if (code !== 0) fail(testClass, kept);
        times[testClass] = Date.now() - started;
        continue;
      }
      const answer = await fetch(`${control}/link`, { method: "POST" });
      const { link } = (await answer.json()) as { link: string };
      // The stalled endpoint a `link-with-unreachable` names is the home's own for its whole life, so asking once
      // forwards it for every journey that later asks for that link.
      const stalled = (await (await fetch(`${control}/link-with-unreachable`, { method: "POST" })).json()) as { link: string };
      const ports = [...portsOf(link, control), ...portsOf(stalled.link, control)];
      // The push journey's app posts to the home's stand-in relay as it would to Infinitary's.
      const { relay } = (await (await fetch(`${control}/push-state`)).json()) as { relay: string };
      ports.push(Number(new URL(relay).port));
      if (row?.live) adb("push", join(REPO, "scripts/android-doze-post.sh"), "/data/local/tmp/doze-post.sh");
      if (row?.secondHome) {
        const second = (await (await fetch(`${control}/second-home`, { method: "POST" })).json()) as { control: string };
        const secondLink = (await (await fetch(`${second.control}/link`, { method: "POST" })).json()) as { link: string };
        ports.push(...portsOf(secondLink.link, second.control));
      }
      ports.push(deviceControl.port);
      const follow = [row?.standby ? "standby-state" : "", row?.reach ? "reach-listens" : ""]
        .filter(Boolean)
        .map((path) => ({ control, path }));
      const deviceArguments = { joinLink: link, control, ...shapeArguments(shape, `http://127.0.0.1:${deviceControl.port}`) };
      watch = watchLink();
      const kept = classResults(testClass);
      const run = { testClass, arguments: deviceArguments, ports: [...new Set(ports)], follow };
      const code = await runOnDevice(testClass, run, watch, kept, scratch);
      const watched = await watch.stop();
      recordPass(testClass, code);
      const unfinished = runUnfinished(testClass, keptReports(kept));
      const record = join(LINK_RECORDS, testClass.split(".").at(-1)!);
      const linkWords = linkLines(testClass, watched, unfinished, testClass.split(".").at(-1)!);
      if (linkWords.length > 0) {
        keepLinkRecord(record, watched);
        for (const line of linkWords) console.error(line);
        if (code === 0) console.error(`${testClass} passed through it`);
      }
      if (code !== 0) fail(testClass, kept, linkWords);
    } finally {
      await watch?.stop();
      await stopHome(child);
      await adbAsync(["shell", "pkill -f com.getinfinitary.kit.EmulatorLoopbackBridge"], 60_000);
    }
    times[testClass] = Date.now() - started;
  }
  rmSync(scratch, { recursive: true, force: true });
  deviceControl.server.close();
  console.log(`journey shape ${shape}`);
  console.log(`journey build ${buildMs} ms`);
  for (const [name, ms] of Object.entries(times)) console.log(`journey time ${name} ${ms} ms`);
  if (failed.length > 0) {
    console.error(`Failed journeys: ${failed.join(", ")}`);
    for (const line of failureWords) console.error(line);
    process.exit(1);
  }
}

if (process.argv[1] === import.meta.filename) await main();
