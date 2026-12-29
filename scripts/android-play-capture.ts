/**
 * Captures the localized sample's Play listing pictures in one of Google's Play emulator profiles, for
 * `android-play-pictures.yml` (docs/android.md, "The listing"):
 *
 *   node scripts/android-play-capture.ts <profile> <output folder>
 *
 * The hosted emulator's adb link drops for a moment now and then, and each step reads through a drop as the journeys do
 * (scripts/android-adb-link.ts): the Android CLI gives up its boot wait at a closed link, so the wait is finished here;
 * each language's `PlayListingCapture` runs on the emulator detached from the link; and its pictures arrive as one tar
 * stream that must match the digest the emulator takes of the same stream, read again only when the watch saw a drop.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type AdbLink, adbAsync, adbLink, BACK_MS, throughDrop, watchLink } from "./android-adb-link.ts";
import { LISTING_LANGUAGES } from "./android-release.ts";

const PACKAGE = "com.getinfinitary.app";
const RUNNER = `${PACKAGE}.test/androidx.test.runner.AndroidJUnitRunner`;
/** Where `PlayListingCapture` leaves a language's pictures, under the app's own data folder. */
const PICTURES = "files/play-listing";
/** The emulator folder one language's capture keeps its state in, cleared before each language. */
const DEVICE_RUN = "/data/local/tmp/play-capture";
/** The Android CLI's own boot wait, which the capture finishes when the CLI gave up at a drop. */
export const BOOT_MS = 240_000;

/** One word for the emulator's `sh`, quoted whole. */
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * Waits until the emulator says it has booted (`sys.boot_completed` is 1), through any drop, within `limitMs`. The
 * Android CLI's `emulator start` fails its wait at the first closed link while the emulator boots on, so after that
 * failure this answer is the boot's receipt.
 */
export async function finishBoot(
  link: Pick<AdbLink, "run" | "now">,
  pause: (ms: number) => Promise<unknown> = sleep,
  limitMs = BOOT_MS,
): Promise<void> {
  const until = link.now() + limitMs;
  while (link.now() < until) {
    const answer = await link.run(["shell", "getprop", "sys.boot_completed"], 30_000);
    if (answer.status === 0 && answer.stdout.trim() === "1") return;
    await pause(2000);
  }
  throw new Error(`The emulator did not finish booting within ${limitMs / 1000} s`);
}

/**
 * Reads the pictures one language's capture left, as a tar archive, or none when it left none. The emulator first takes
 * the SHA-256 of the same archive, which tar writes the same way each time for files that have not changed; an archive
 * that arrived cut short or changed is read again only when the watch saw a drop since it was asked for, and otherwise
 * fails the capture.
 */
export async function readPictures(link: AdbLink): Promise<Buffer | undefined> {
  const there = await throughDrop(link, [
    "shell",
    `run-as ${PACKAGE} sh -c ${quoted(`if [ -d ${PICTURES} ]; then echo yes; else echo no; fi`)}`,
  ]);
  if (there.stdout.trim() !== "yes") return undefined;
  const digest = await throughDrop(link, [
    "shell",
    `run-as ${PACKAGE} sh -c ${quoted(`tar -C ${PICTURES} -cf - . | sha256sum`)}`,
  ]);
  const expected = /^[0-9a-f]{64}\b/.exec(digest.stdout.trim())?.[0];
  if (expected === undefined) throw new Error(`The emulator's digest of the pictures was ${JSON.stringify(digest.stdout)}`);
  for (let read = 1; ; read += 1) {
    const sent = link.now();
    const archive = await link.run(["exec-out", "run-as", PACKAGE, "tar", "-C", PICTURES, "-cf", "-", "."]);
    const got = createHash("sha256").update(archive.bytes).digest("hex");
    if (archive.status === 0 && got === expected) return archive.bytes;
    const why = `${archive.bytes.length} bytes with digest ${got}, not the emulator's ${expected} (adb exited ${archive.status})`;
    if (read > 1 || !link.droppedSince(sent)) throw new Error(`The pictures arrived as ${why} while the adb link held`);
    console.log(`The adb link dropped while the pictures were read: ${why}; reading them again once it is back`);
    if ((await link.run(["wait-for-device"], BACK_MS)).status !== 0)
      throw new Error(`The emulator was not back within ${BACK_MS / 60_000} minutes of a drop`);
  }
}

/** The emulator-side script for one language's capture: `mkdir started` refuses a second start of the same run. */
export function captureScript(instrumentArgs: Record<string, string>): string {
  const args = Object.entries(instrumentArgs).flatMap(([name, value]) => ["-e", name, value]);
  return [
    "#!/system/bin/sh",
    `d=${DEVICE_RUN}`,
    'mkdir "$d/started" || exit 0',
    `am instrument -w -r ${args.map(quoted).join(" ")} ${RUNNER} > "$d/instrument.txt" 2>&1`,
    'touch "$d/done"',
    "",
  ].join("\n");
}

/**
 * Runs one language's capture on the emulator detached from the adb link, as a journey class runs
 * (scripts/android-instrument.ts), and answers its raw output once it is done; a drop only fails a question about it.
 */
async function instrumentDetached(link: AdbLink, scratch: string, instrumentArgs: Record<string, string>): Promise<string> {
  const script = join(scratch, "run.sh");
  writeFileSync(script, captureScript(instrumentArgs));
  await throughDrop(link, ["shell", `rm -rf ${DEVICE_RUN} && mkdir -p ${DEVICE_RUN}`]);
  await throughDrop(link, ["push", script, `${DEVICE_RUN}/run.sh`]);
  await throughDrop(link, ["shell", `setsid sh ${DEVICE_RUN}/run.sh < /dev/null > /dev/null 2>&1 &`]);
  for (;;) {
    const asked = await link.run(["shell", `if [ -e ${DEVICE_RUN}/done ]; then echo done; else echo running; fi`], 60_000);
    if (asked.status === 0 && asked.stdout.trim() === "done") break;
    if (asked.status !== 0 && (await link.run(["wait-for-device"], BACK_MS)).status !== 0)
      throw new Error(`The emulator was not back within ${BACK_MS / 60_000} minutes of a drop`);
    await sleep(1000);
  }
  return (await throughDrop(link, ["shell", `cat ${DEVICE_RUN}/instrument.txt`])).stdout;
}

/** The emulator's display id at `index` (from 1) in SurfaceFlinger's list, which names the inner display first. */
export function displayAt(listing: string, index: number): string {
  const display = listing.split(/\r?\n/)[index - 1]?.trim().split(/\s+/)[1];
  if (display === undefined || !/^\d+$/.test(display))
    throw new Error(`SurfaceFlinger lists no display ${index}: ${JSON.stringify(listing)}`);
  return display;
}

function cli(...args: string[]) {
  const result = spawnSync("android", args, { stdio: "inherit" });
  return result.status === 0;
}

async function capture(link: AdbLink, scratch: string, output: string, shape: string, folder: string, displayIndex?: number) {
  const display =
    displayIndex === undefined ? "none"
    : displayAt((await throughDrop(link, ["shell", "dumpsys SurfaceFlinger --display-id"])).stdout, displayIndex);
  for (const [locale, language, catalog] of LISTING_LANGUAGES) {
    await throughDrop(link, ["shell", `pm clear ${PACKAGE}`]);
    await throughDrop(link, ["shell", `cmd locale set-app-locales ${PACKAGE} --user 0 --locales ${language}`]);
    const result = await instrumentDetached(link, scratch, {
      class: "com.getinfinitary.app.store.PlayListingCapture",
      listingShape: shape,
      catalogLanguage: catalog,
      captureDisplay: display,
    });
    console.log(`${locale} ${shape}\n${result}`);
    const target = join(output, "listings", locale, "graphics", folder);
    mkdirSync(target, { recursive: true });
    const pictures = await readPictures(link);
    if (pictures !== undefined) {
      const unpacked = spawnSync("tar", ["-xf", "-", "-C", target], { input: pictures, stdio: ["pipe", "inherit", "inherit"] });
      if (unpacked.status !== 0) throw new Error(`tar could not unpack ${locale}'s ${shape} pictures`);
    }
    // ADB can return success for a failed instrumentation case; the runner's completed case is the receipt.
    if (!/^OK \(1 test\)$/m.test(result)) throw new Error(`${locale}'s ${shape} capture did not pass`);
  }
}

async function main() {
  const [profile, output] = process.argv.slice(2);
  if (!profile || !output) throw new Error("Usage: node scripts/android-play-capture.ts <profile> <output folder>");
  const apks = join(process.env.RUNNER_TEMP ?? tmpdir(), "play-apks");
  const scratch = join(tmpdir(), `play-capture-${profile}`);
  mkdirSync(scratch, { recursive: true });
  if (!cli("emulator", "create", profile)) throw new Error(`The Android CLI could not create ${profile}`);
  try {
    if (!cli("emulator", "start", "--headless", "--cold", profile)) {
      console.log("The Android CLI's boot wait failed; waiting for the boot through the adb link");
      await finishBoot({ run: adbAsync, now: Date.now });
    }
    const watch = watchLink();
    const link = adbLink(watch);
    const shell = (command: string) => throughDrop(link, ["shell", command]);
    try {
      // A locale sweep can outlast the emulator's idle screen timeout between fold postures.
      await shell("svc power stayon true");
      await throughDrop(link, ["install", join(apks, "app-debug.apk")]);
      await throughDrop(link, ["install", join(apks, "app-debug-androidTest.apk")]);
      await shell("cmd uimode night yes");
      await shell("settings put global window_animation_scale 0");
      await shell("settings put global transition_animation_scale 0");
      await shell("settings put global animator_duration_scale 0");
      await shell("settings put system fold_lock_behavior_setting stay_awake_on_fold_key");
      const rotate = (rotation: number) => shell(`wm user-rotation lock ${rotation}`);
      switch (profile) {
        case "medium_phone":
          await rotate(0);
          await capture(link, scratch, output, "phone", "phone-screenshots");
          break;
        case "medium_tablet":
          // The medium-tablet profile is landscape at its natural rotation.
          await rotate(0);
          await capture(link, scratch, output, "tablet", "ten-inch-screenshots");
          break;
        case "foldable_1_1":
          await throughDrop(link, ["emu", "unfold"]);
          await rotate(0);
          await capture(link, scratch, output, "square-inner", "foldable-screenshots", 1);
          break;
        case "foldable_4_3":
          await throughDrop(link, ["emu", "unfold"]);
          await rotate(0);
          await capture(link, scratch, output, "wide-inner", "foldable-screenshots", 1);
          await throughDrop(link, ["emu", "fold"]);
          await shell("input keyevent KEYCODE_WAKEUP");
          await shell("wm dismiss-keyguard");
          await capture(link, scratch, output, "wide-outer", "foldable-screenshots", 2);
          break;
        default:
          throw new Error(`Unknown Play screenshot profile: ${profile}`);
      }
    } finally {
      await watch.stop();
    }
  } finally {
    cli("emulator", "stop", profile);
  }
}

if (process.argv[1] === import.meta.filename) await main();
