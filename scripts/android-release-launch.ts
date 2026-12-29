/**
 * The release launch check (docs/android-build.md, "The release launch check"), plain Node with no install.
 *
 *   node scripts/android-release-launch.ts <app-release.aab> <bundletool.jar> <output-folder>
 *
 * On the connected emulator, bundletool (its release jar, which android-release-launch.yml pins) makes the APKs Play
 * would serve that device from the release bundle and installs them, signed with the app's public debug key, since Play
 * signs what it serves with its own. The app then starts, and
 * the check walks a person's first steps through the sample, pressing what the app tags with adb: Look around a sample,
 * Home, the next card and Tasks. The first screen draws before Home, the cards, Tasks and the sample's data are read, so
 * a shrinker fault in any of them shows only on the way. Then the check asks WorkManager for its diagnostics, which runs
 * one one-time work in the app's process, and reads the device once at least `HOLD_MS` have passed since the start.
 * It fails when the process died or was replaced, a step never showed, the crash buffer holds anything but a crash of
 * the uiautomator runs the check reads the screen with, an ANR names the app, or WorkManager gave no success for that
 * work. The output folder keeps what each step printed, the screen and window after each step and the system's logs.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const REPO = resolve(import.meta.dirname, "..");
export const PACKAGE = "com.getinfinitary.app";
const ACTIVITY = `${PACKAGE}/.MainActivity`;

/** The least time between the start and the final reading: WorkManager's start-up work and the first loads run within it. */
export const HOLD_MS = 30_000;
/** How long a step waits for what it should show. */
export const STEP_MS = 30_000;
/** How long the check waits for the diagnostics work's result; WorkManager runs unconstrained work in the open process at once. */
const WORK_WAIT_MS = 60_000;
/** WorkManager's own diagnostics request (`DiagnosticsReceiver`), which the shell may send since it holds DUMP. */
export const DIAGNOSTICS_ACTION = "androidx.work.diagnostics.REQUEST_DIAGNOSTICS";
/** The tag every sample card's face carries, ahead of the card's id (PhoneSample.kt). */
const SAMPLE_CARD = "card-sample-";
/** What Android logs, under the run's own process id, as `uiautomator` starts. */
const UIAUTOMATOR_START = "AndroidRuntime: Calling main entry com.android.commands.uiautomator.Launcher";

export type StepReading = {
  name: string;
  shown: boolean;
  /** Why a step that did not show stopped: the press it had nothing for, or what uiautomator last said. */
  said?: string;
};

export type LaunchReading = {
  /** The app's process id once the start returned, or empty. */
  pidAtStart: string;
  /** The app's process id at the final reading, or empty. */
  pidAtEnd: string;
  /** Milliseconds from the start to the final reading. */
  heldMs: number;
  steps: StepReading[];
  /** The crash buffer (`logcat -b crash`), cleared just before the start. */
  crash: string;
  /** The device log's line for each `uiautomator` start (`uiautomatorStarts`). */
  uiautomator: string;
  /** The events buffer (`logcat -b events`). */
  events: string;
  /** The app process's own log lines after the diagnostics request (`logcat --pid`). */
  work: string;
};

const quoted = (text: string, lines: number) => text.split("\n").filter(Boolean).slice(0, lines).join("\n");

export const uiautomatorStarts = (log: string) => log.split("\n").filter((line) => line.includes(UIAUTOMATOR_START)).join("\n");

/** The process that wrote a log line in `threadtime`, the format logcat writes unasked. */
const writer = (line: string) => /^\S+ \S+ +(\d+) +\d+ [A-Z] /.exec(line)?.[1] ?? "";

/**
 * The crash buffer's lines, uiautomator's own crashes apart. A run that has written its window can still be sent an
 * accessibility event as it shuts down, and it then crashes on the binder it just closed.
 * A line is uiautomator's only when its writer is a process the device log shows starting uiautomator, or the helper
 * that wrote such a process's native crash, and no crash gives that id to another process: Android names the process of
 * every app's crash and of every native one. Any crash this cannot place stays with the app's.
 */
export function crashLines({ crash, uiautomator }: Pick<LaunchReading, "crash" | "uiautomator">) {
  const lines = crash.split("\n").filter((line) => line.trim() && !line.startsWith("--------- beginning of"));
  const runs = new Set(uiautomator.split("\n").filter(Boolean).map(writer));
  const others = new Set([""]);
  for (const line of lines) {
    const [native, pid = "", name] = / F DEBUG +: pid: (\d+), .* >>> (.*) <<</.exec(line) ?? [];
    if (name === "uiautomator" && runs.has(pid)) runs.add(writer(line));
    else if (native || line.includes(" AndroidRuntime: Process: ")) others.add(writer(line)).add(pid);
  }
  const ownRun = (line: string) => runs.has(writer(line)) && !others.has(writer(line));
  return { app: lines.filter((line) => !ownRun(line)), uiautomator: lines.filter(ownRun) };
}

/** What keeps the release bundle from going to Play: nothing when the list is empty. */
export function launchFindings(reading: LaunchReading): string[] {
  const findings: string[] = [];
  const seconds = Math.round(reading.heldMs / 1000);
  if (!reading.pidAtStart) findings.push("The app's process was not running once its start returned.");
  else if (!reading.pidAtEnd) findings.push(`The app's process (${reading.pidAtStart}) was gone ${seconds} seconds after its start.`);
  else if (reading.pidAtEnd !== reading.pidAtStart)
    findings.push(`The app's process was replaced within ${seconds} seconds of its start: ${reading.pidAtStart} became ${reading.pidAtEnd}.`);
  for (const step of reading.steps.filter((step) => !step.shown)) {
    findings.push(`${step.name} did not show within ${STEP_MS / 1000} seconds${step.said ? `: ${step.said}` : "."}`);
  }
  const crash = crashLines(reading).app;
  if (crash.length > 0) findings.push(`The crash buffer is not empty:\n${quoted(crash.join("\n"), 40)}`);
  const anr = reading.events.split("\n").filter((line) => /\bam_anr\b/.test(line) && line.includes(PACKAGE));
  if (anr.length > 0) findings.push(`The app stopped responding:\n${anr.join("\n")}`);
  const result = /WM-WorkerWrapper: Worker result (\w+) for Work \[ id=[\w-]+, tags=\{ androidx\.work\.impl\.workers\.DiagnosticsWorker \} \]/.exec(reading.work);
  if (result?.[1] !== "SUCCESS") {
    const said = reading.work.split("\n").filter((line) => / [EW] WM-/.test(line) || line.includes("WM-WorkerWrapper"));
    findings.push(
      `WorkManager gave ${result ? `the result ${result[1]}` : "no result"} for its diagnostics work${said.length ? `:\n${said.join("\n")}` : "."}`,
    );
  }
  return findings;
}

type Node = { tag: string; bounds: [number, number, number, number] };

/** The nodes of a `uiautomator dump` window, with the tag Compose publishes as each one's resource name. */
export function windowNodes(xml: string): Node[] {
  const nodes: Node[] = [];
  for (const node of xml.match(/<node\b[^>]*>/g) ?? []) {
    const box = /\bbounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    if (!box) continue;
    const [left, top, right, bottom] = box.slice(1).map(Number) as [number, number, number, number];
    if (right <= left || bottom <= top) continue;
    nodes.push({ tag: /\bresource-id="([^"]*)"/.exec(node)?.[1] ?? "", bounds: [left, top, right, bottom] });
  }
  return nodes;
}

const middle = ({ bounds: [left, top, right, bottom] }: Node): [number, number] => [Math.round((left + right) / 2), Math.round((top + bottom) / 2)];
const tagged = (xml: string, tag: string) => windowNodes(xml).find((node) => node.tag === tag);

/**
 * The sample card whose face spans the window's middle, by its id. The card row shows a strip of each neighbouring
 * card at its edges, which never reaches the middle.
 */
export function cardInMiddle(xml: string): string | undefined {
  const nodes = windowNodes(xml);
  const window = nodes[0];
  if (!window) return undefined;
  const [x] = middle(window);
  return nodes.find((node) => node.tag.startsWith(SAMPLE_CARD) && node.bounds[0] < x && x < node.bounds[2])?.tag.slice(SAMPLE_CARD.length);
}

function run(program: string, args: string[], options: { allowFailure?: boolean } = {}) {
  const result = spawnSync(program, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const said = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status !== 0 && !options.allowFailure) throw new Error(`${program} ${args.join(" ")} exited with ${result.status}:\n${said}`);
  return said;
}

const adb = (...args: string[]) => run("adb", args);
const pidOf = () => run("adb", ["shell", "pidof", PACKAGE], { allowFailure: true }).trim();
const screen = () => spawnSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 * 1024 * 1024 }).stdout;

/** The window in front, as `uiautomator dump` writes it, or empty with what it said instead. */
function frontWindow(): { xml: string; said: string } {
  const file = "/data/local/tmp/release-launch-window.xml";
  // A dump that fails leaves the last file in place, so each one starts from none.
  const said = run("adb", ["shell", `rm -f ${file}; uiautomator dump ${file}`], { allowFailure: true }).trim();
  const read = spawnSync("adb", ["exec-out", "cat", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { xml: read.status === 0 && read.stdout.includes("<hierarchy") ? read.stdout : "", said };
}

/** Runs one bundletool command, keeping what it printed in the output folder whether or not it passed. */
function bundletool(jar: string, out: string, args: [string, ...string[]]) {
  const result = spawnSync("java", ["-jar", jar, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const said = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  writeFileSync(join(out, `${args[0]}.txt`), said);
  if (result.status !== 0) throw new Error(`bundletool ${args[0]} exited with ${result.status}:\n${said}`);
}

/** Walks the sample's first steps, each waiting for what its press should show; the first that never shows ends the walk. */
async function walk(out: string): Promise<StepReading[]> {
  const steps: StepReading[] = [];
  const keep = (window: string) => {
    writeFileSync(join(out, `step-${steps.length}.xml`), window);
    writeFileSync(join(out, `step-${steps.length}.png`), screen());
  };
  const waitFor = async (name: string, shows: (xml: string) => boolean): Promise<string | undefined> => {
    const deadline = Date.now() + STEP_MS;
    let last = { xml: "", said: "" };
    do {
      last = frontWindow();
      if (last.xml && shows(last.xml)) {
        steps.push({ name, shown: true });
        keep(last.xml);
        return last.xml;
      }
      await sleep(1000);
    } while (Date.now() < deadline);
    steps.push({ name, shown: false, ...(last.xml ? {} : { said: `uiautomator said ${JSON.stringify(last.said)}` }) });
    keep(last.xml);
    return undefined;
  };
  const tap = ([x, y]: [number, number]) => adb("shell", "input", "tap", String(x), String(y));
  const press = (xml: string, tag: string, next: string): boolean => {
    const node = tagged(xml, tag);
    if (node) tap(middle(node));
    else steps.push({ name: next, shown: false, said: `nothing tagged ${tag} to press` });
    return node !== undefined;
  };

  let xml = await waitFor("The first screen's Look around a sample", (window) => tagged(window, "open-sample") !== undefined);
  if (!xml || !press(xml, "open-sample", "The sample's tab bar")) return steps;
  xml = await waitFor("The sample's tab bar", (window) => tagged(window, "tab-home") !== undefined);
  if (!xml || !press(xml, "tab-home", "Home with the sample's cards")) return steps;
  xml = await waitFor("Home with the sample's cards", (window) => cardInMiddle(window) !== undefined);
  const first = xml ? cardInMiddle(xml) : undefined;
  if (!xml || !first) return steps;
  // The pager's next chevron is the square button at the right end of its row, as tall as the row.
  const pager = tagged(xml, "card-pager");
  if (!pager) {
    steps.push({ name: "The next card", shown: false, said: "nothing tagged card-pager to press" });
    return steps;
  }
  const [, top, right, bottom] = pager.bounds;
  tap([right - Math.round((bottom - top) / 2), Math.round((top + bottom) / 2)]);
  xml = await waitFor("The next card", (window) => ![undefined, first].includes(cardInMiddle(window)));
  if (!xml || !press(xml, "tab-tasks", "Tasks with the sample's tasks")) return steps;
  await waitFor("Tasks with the sample's tasks", (window) => windowNodes(window).some((node) => node.tag.startsWith("task-sample-")));
  return steps;
}

async function main() {
  const [bundle, jar, folder] = process.argv.slice(2);
  if (!bundle || !jar || !folder)
    throw new Error("usage: node scripts/android-release-launch.ts <app-release.aab> <bundletool.jar> <output-folder>");
  const out = resolve(folder);
  mkdirSync(out, { recursive: true });
  const adbPath = run("sh", ["-c", "command -v adb"]).trim();
  const apks = join(out, "app.apks");
  const keystore = join(REPO, "android/app/debug.keystore");
  bundletool(resolve(jar), out, [
    "build-apks", `--bundle=${resolve(bundle)}`, `--output=${apks}`, "--overwrite", "--connected-device", `--adb=${adbPath}`,
    `--ks=${keystore}`, "--ks-pass=pass:android", "--ks-key-alias=androiddebugkey", "--key-pass=pass:android",
  ]);
  bundletool(resolve(jar), out, ["install-apks", `--apks=${apks}`, `--adb=${adbPath}`]);
  rmSync(apks);
  writeFileSync(join(out, "installed.txt"), adb("shell", "pm", "path", PACKAGE));

  adb("logcat", "-b", "all", "-c");
  writeFileSync(join(out, "start.txt"), adb("shell", "am", "start", "-W", "-n", ACTIVITY));
  const started = Date.now();
  const pidAtStart = pidOf();
  const steps = await walk(out);

  const pid = pidOf();
  writeFileSync(join(out, "diagnostics.txt"), adb("shell", "am", "broadcast", "-a", DIAGNOSTICS_ACTION, "-p", PACKAGE));
  let work = "";
  for (let waited = 0; pid && waited < WORK_WAIT_MS; waited += 2000) {
    await sleep(2000);
    work = run("adb", ["logcat", "-d", "-v", "threadtime", `--pid=${pid}`], { allowFailure: true });
    if (/Worker result \w+ for Work \[ id=[\w-]+, tags=\{ androidx\.work\.impl\.workers\.DiagnosticsWorker \} \]/.test(work)) break;
  }
  const left = HOLD_MS - (Date.now() - started);
  if (left > 0) await sleep(left);

  const reading: LaunchReading = {
    pidAtStart,
    pidAtEnd: pidOf(),
    heldMs: Date.now() - started,
    steps,
    crash: run("adb", ["logcat", "-d", "-b", "crash"], { allowFailure: true }),
    uiautomator: uiautomatorStarts(run("adb", ["logcat", "-d", "-v", "threadtime", "-s", "AndroidRuntime:D"], { allowFailure: true })),
    events: run("adb", ["logcat", "-d", "-b", "events"], { allowFailure: true }),
    work,
  };
  writeFileSync(join(out, "reading.json"), `${JSON.stringify(reading, null, 2)}\n`);
  writeFileSync(join(out, "logcat.txt"), run("adb", ["logcat", "-d", "-v", "threadtime"], { allowFailure: true }));
  writeFileSync(join(out, "screen-end.png"), screen());
  const findings = launchFindings(reading);
  if (findings.length > 0) throw new Error(`The release bundle did not stay running on the emulator:\n\n${findings.join("\n\n")}`);
  console.log(
    `The release bundle started, showed ${steps.map((step) => step.name).join(", ")}, ran WorkManager's diagnostics work and kept process ${pidAtStart} running for ${Math.round(reading.heldMs / 1000)} seconds with no crash of its own.`,
  );
  const readerCrash = crashLines(reading).uiautomator;
  if (readerCrash.length > 0) console.log(`uiautomator, which this check reads the screen with, crashed:\n${quoted(readerCrash.join("\n"), 3)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "The release launch check failed.");
    process.exitCode = 1;
  });
}
