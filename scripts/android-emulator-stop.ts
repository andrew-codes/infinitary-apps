/**
 * Stops a journeys job's emulator within a time limit (docs/testing.md, "The Android check on request"):
 *
 *   node scripts/android-emulator-stop.ts
 *
 * android.yml runs it after `scripts/android-journeys.ts`, whatever that ended with, inside the emulator action's step.
 * The action starts the emulator in the background of a shell whose output it reads, so the emulator and the programs it
 * starts, its crash reporter (`crashpad_handler`) and network simulator (`netsimd`), hold that output open, and the step
 * cannot end until every one of them has exited. The action's own stop asks once (`adb emu kill`) and then waits with no
 * limit, so an emulator that answers the kill and never exits keeps the job until its 45-minute limit, after its journeys
 * passed. This asks the same way, waits `EXIT_WAIT_MS`, then kills every program the SDK's emulator folder still runs.
 * The action's own kill afterwards finds no emulator, and the action logs that error and goes on.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type ProcessRow, processTable } from "../tests/helpers/processTable.ts";

/**
 * How long the emulator has to exit after its kill: a passing job's emulator exits within three seconds, and the emulator
 * itself waits 20 before it kills its own process (its `ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL`), a wait an emulator
 * stuck in its shutdown may never start.
 */
export const EXIT_WAIT_MS = 60_000;

/** How long `adb emu kill` may take: a frozen emulator accepts the console's connection and never answers it. */
export const KILL_ANSWER_MS = 20_000;

/** How long SIGKILL may take to end a program, past which the stop says what still runs. */
const KILLED_WAIT_MS = 10_000;

export type EmulatorProgram = { pid: number; program: string };

/**
 * The programs `ps` lists as started from under `folder`, read from each row's command, whose first word is the program's
 * path: the emulator's `qemu/linux-x86_64/qemu-system-x86_64-headless`, `crashpad_handler` and `netsimd`. A program of
 * the same name elsewhere, such as Electron's own `crashpad_handler`, and an exited program `ps` shows by name in brackets,
 * are not under it.
 */
export function programsUnder(folder: string, table: readonly ProcessRow[]): EmulatorProgram[] {
  const prefix = `${folder.replace(/\/+$/, "")}/`;
  return table.flatMap(({ pid, command }) =>
    command.startsWith(prefix) ? [{ pid, program: prefix + command.slice(prefix.length).split(" ")[0] }] : [],
  );
}

function running(folder: string): EmulatorProgram[] {
  return programsUnder(folder, processTable());
}

async function goneWithin(folder: string, ms: number): Promise<EmulatorProgram[]> {
  const until = Date.now() + ms;
  for (;;) {
    const left = running(folder);
    if (left.length === 0 || Date.now() >= until) return left;
    await sleep(250);
  }
}

const named = (programs: readonly EmulatorProgram[]) => programs.map(({ pid, program }) => `${pid} ${program}`).join(", ");

export type StopResult = "none" | "exited" | "killed" | "still running";

/** Asks the emulator under `folder` to stop and kills what it leaves after `exitWaitMs`; `adb` is the program to ask with. */
export async function stopEmulator(options: {
  folder: string;
  adb?: string;
  exitWaitMs?: number;
  killAnswerMs?: number;
  log?: (line: string) => void;
}): Promise<StopResult> {
  const { folder, adb = "adb", exitWaitMs = EXIT_WAIT_MS, killAnswerMs = KILL_ANSWER_MS, log = console.log } = options;
  const before = running(folder);
  if (before.length === 0) {
    log(`No emulator runs from ${folder}`);
    return "none";
  }
  log(`Stopping the emulator: ${named(before)}`);
  const asked = Date.now();
  // The device is the one ANDROID_SERIAL names, which the emulator action sets for its script.
  const answer = spawnSync(adb, ["emu", "kill"], { encoding: "utf8", timeout: killAnswerMs });
  if (answer.error) log(`adb emu kill ended without an answer within ${killAnswerMs / 1000} s: ${answer.error.message}`);
  else log(`adb emu kill answered: ${`${answer.stdout}${answer.stderr}`.trim() || `exit ${answer.status}`}`);
  const left = await goneWithin(folder, exitWaitMs);
  if (left.length === 0) {
    log(`The emulator exited ${((Date.now() - asked) / 1000).toFixed(1)} s after its kill`);
    return "exited";
  }
  // SIGKILL, not SIGTERM: the emulator takes SIGTERM as the same request to shut down that it did not finish.
  log(`The emulator did not exit within ${exitWaitMs / 1000} s of its kill, so this kills ${named(left)}`);
  for (const { pid } of left) {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
  const stuck = await goneWithin(folder, KILLED_WAIT_MS);
  if (stuck.length === 0) {
    log("The emulator's programs are gone");
    return "killed";
  }
  log(`Still running ${KILLED_WAIT_MS / 1000} s after SIGKILL, so the step waits for the job's limit: ${named(stuck)}`);
  return "still running";
}

if (process.argv[1] === import.meta.filename) {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  if (!sdk) console.log("ANDROID_HOME names no Android SDK, so no emulator is stopped");
  else await stopEmulator({ folder: join(sdk, "emulator") });
}
