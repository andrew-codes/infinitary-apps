import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { stopEmulator } from "../scripts/android-emulator-stop.ts";
import { longProcessList } from "./helpers/longProcessList";

const started: ChildProcess[] = [];
const folders: string[] = [];
const lists: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const child of started.splice(0))
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  await Promise.all(lists.splice(0).map((end) => end()));
});

/** A program that runs until it is killed, listed by `ps` under `path` as the real one is. */
async function program(
  path: string,
): Promise<{ pid: number; ended: Promise<NodeJS.Signals | null> }> {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    argv0: path,
    stdio: "ignore",
  });
  started.push(child);
  const ended = new Promise<NodeJS.Signals | null>((done) =>
    child.once("exit", (_code, signal) => done(signal)),
  );
  await new Promise((done) => child.once("spawn", done));
  if (child.pid === undefined) throw new Error(`${path} did not start`);
  return { pid: child.pid, ended };
}

/** A stand-in SDK folder whose `adb` answers the emulator's kill as the real one does. */
function sdkFolder(): { sdk: string; adb: string; emulator: string } {
  const sdk = mkdtempSync(join(tmpdir(), "android-sdk-"));
  folders.push(sdk);
  const adb = join(sdk, "adb");
  writeFileSync(adb, "#!/bin/sh\nprintf 'OK: killing emulator, bye bye\\nOK\\n'\n");
  chmodSync(adb, 0o755);
  return { sdk, adb, emulator: join(sdk, "emulator") };
}

/** The state `ps` reads for a process, empty once it is gone and starting with Z while its parent has not reaped it. */
const state = (pid: number) =>
  spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();

// An Android journeys job on the tablet emulator (android.yml run 49801348979, job 153434738703) passed its journeys,
// then `adb emu kill` answered and the emulator never exited: the runner's cleanup found these three programs still
// running when the job reached its 45-minute limit.
it("kills the emulator's programs when it answers its kill and never exits, and nothing else", async () => {
  const { sdk, adb, emulator } = sdkFolder();
  const qemu = await program(join(emulator, "qemu/linux-x86_64/qemu-system-x86_64-headless"));
  const crashpad = await program(join(emulator, "crashpad_handler"));
  const netsim = await program(join(emulator, "netsimd"));
  const electronCrashpad = await program(join(sdk, "electron/crashpad_handler"));

  const lines: string[] = [];
  const result = await stopEmulator({
    folder: emulator,
    adb,
    exitWaitMs: 200,
    log: (line) => lines.push(line),
  });

  expect(result).toBe("killed");
  expect(await Promise.all([qemu.ended, crashpad.ended, netsim.ended])).toEqual([
    "SIGKILL",
    "SIGKILL",
    "SIGKILL",
  ]);
  expect(state(electronCrashpad.pid)).toMatch(/^[^Z]/);
  expect(lines).toContain("adb emu kill answered: OK: killing emulator, bye bye\nOK");
  expect(
    lines.some((line) => line.startsWith("The emulator did not exit within 0.2 s of its kill")),
  ).toBe(true);
});

// INF-16550: on a Mac mini listing 2,721 processes in 1.4 MB, the stop's read of `ps` ended at spawnSync's
// 1 MiB default with 2,242 rows, and the newest processes, which come last, were not among them.
it("finds and kills an emulator started after the process list passed 1 MiB", async () => {
  const list = await longProcessList();
  lists.push(list.end);
  const { adb, emulator } = sdkFolder();
  const qemu = await program(join(emulator, "qemu/linux-x86_64/qemu-system-x86_64-headless"));
  const crashpad = await program(join(emulator, "crashpad_handler"));
  const netsim = await program(join(emulator, "netsimd"));

  const result = await stopEmulator({ folder: emulator, adb, exitWaitMs: 200, log: () => {} });

  expect(result).toBe("killed");
  expect(await Promise.all([qemu.ended, crashpad.ended, netsim.ended])).toEqual([
    "SIGKILL",
    "SIGKILL",
    "SIGKILL",
  ]);
});
