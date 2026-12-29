import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { BuildFlavor } from "@shared/userDataFolders";
import { powerShellWord } from "../devices/joinCommand";
import { hostEnv } from "../hostEnv";
import {
  type AccessRun,
  encodedCommand,
  keepOwnerOnly,
  windowsPowerShell,
  windowsPowerShellEnv,
} from "../storage/ownerOnly";

/**
 * A Windows PC's own copy (docs/helper.md, "A Windows PC's own copy"): the
 * work on a Windows PC keeps a copy of Infinitary of its own, apart from the
 * app installed there, as a separate Mac does ("Kept here first"), so its
 * home can update it and the installed app's own installer never ends it.
 *
 * The copies live in one short owner-only folder under `%LOCALAPPDATA%`,
 * never the roaming data folder and never inside `%LOCALAPPDATA%\Programs\Infinitary`:
 * the installer stops every process whose path starts with its own folder's,
 * and a folder named after it with more words, such as `Infinitary Work`
 * beside it, would start with the same text. Each version unpacks from its
 * published zip into a new folder of its own there, and the work's Task
 * Scheduler entry is registered again to start it; nothing renames a copy
 * that may be running. A copy's folder name starts with a short mark of the
 * work folder that keeps it, so one user's two work folders - a release's
 * and a development build's, or a test's - never take each other's copies away.
 */

/** Where the copies are kept and what unpacks them: this PC's own unless a test stands in its own. */
export type WindowsCopies = {
  /** `%LOCALAPPDATA%`, whose folder this user alone reaches. */
  localAppData: string;
  /** Windows' own `tar.exe`, which unpacks a zip. */
  tar: string;
  /**
   * Windows PowerShell, which the trial's watcher runs in, outside the task
   * that started the run (`startOutsideTask`). Null for a test's stand-in,
   * whose watcher runs in the system's own shell.
   */
  powerShell: string | null;
  /** How the copies' folder is made owner-only; Windows' own access lists unless a test stands in. */
  access?: AccessRun;
};

/** The program a Windows zip holds at its top: `electron-builder.win.yml`'s product. */
export const WINDOWS_COPY_EXE = "Infinitary.exe";

/** The copies' folder under `%LOCALAPPDATA%`, by flavor: a development build keeps its own. */
const COPIES_FOLDER: Record<BuildFlavor, string> = {
  release: "InfinitaryWork",
  dev: "InfinitaryWorkDev",
};

/** This PC's own: `%LOCALAPPDATA%`, its system folder's `tar.exe` and Windows PowerShell. Null with no `%LOCALAPPDATA%`. */
export function windowsCopiesOf(env: NodeJS.ProcessEnv): WindowsCopies | null {
  const localAppData = env.LOCALAPPDATA?.trim();
  if (!localAppData) return null;
  const system = env.SystemRoot?.trim() || env.SYSTEMROOT?.trim() || "C:\\Windows";
  return {
    localAppData,
    tar: join(system, "System32", "tar.exe"),
    powerShell: windowsPowerShell(env),
  };
}

export function windowsCopiesRoot(copies: WindowsCopies, flavor: BuildFlavor): string {
  return join(copies.localAppData, COPIES_FOLDER[flavor]);
}

/** The mark every copy one work folder keeps starts with: eight hex digits of its path, any case. */
function markOf(dataDir: string): string {
  return createHash("sha256").update(resolve(dataDir).toLowerCase()).digest("hex").slice(0, 8);
}

/**
 * Whether `app` is a copy this work folder keeps among the copies: its
 * program, in a folder of its own whose name starts with the folder's mark.
 */
export function isWindowsCopy(
  copies: WindowsCopies,
  flavor: BuildFlavor,
  dataDir: string,
  app: string | null,
): boolean {
  if (!app) return false;
  const folder = dirname(app);
  const name = folder.slice(windowsCopiesRoot(copies, flavor).length + 1);
  return (
    dirname(folder).toLowerCase() === windowsCopiesRoot(copies, flavor).toLowerCase() &&
    name.startsWith(`${markOf(dataDir)}-`) &&
    app.slice(folder.length + 1).toLowerCase() === WINDOWS_COPY_EXE.toLowerCase()
  );
}

/**
 * Unpacks a published Windows zip into a new folder among the copies and
 * answers its program. The copies' folder is made owner-only first; one that
 * cannot be keeps nothing. A zip that does not unpack whole, or holds no
 * program at its top, leaves nothing behind.
 */
export async function unpackWindowsCopy(
  copies: WindowsCopies,
  flavor: BuildFlavor,
  dataDir: string,
  zip: string,
): Promise<string> {
  const root = windowsCopiesRoot(copies, flavor);
  const { kept } = await keepOwnerOnly([root], copies.access);
  const folder = kept[0];
  if (folder?.kind !== "owner-only")
    throw new Error(
      `Infinitary could not keep its own copy in ${root}, which others may reach, so nothing changed.`,
    );
  const into = mkdtempSync(join(root, `${markOf(dataDir)}-`));
  try {
    const code = await new Promise<number | null>((done) => {
      const tar = spawn(copies.tar, ["-xf", zip, "-C", into], {
        env: hostEnv(),
        stdio: "ignore",
        windowsHide: true,
      });
      tar.once("error", () => done(null));
      tar.once("close", done);
    });
    const exe = join(into, WINDOWS_COPY_EXE);
    if (code !== 0 || !existsSync(exe))
      throw new Error("Infinitary's Windows copy did not unpack whole, so nothing changed.");
    return exe;
  } catch (error) {
    rmSync(into, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Takes away every copy this work folder keeps but `keep`'s: those an update
 * replaced, once it is no longer on trial. Windows refuses to delete a file
 * a program still runs, so such a copy may be left partly removed, which
 * harms nothing since no record names it, and a later sweep takes the rest.
 */
export function sweepWindowsCopies(
  copies: WindowsCopies,
  flavor: BuildFlavor,
  dataDir: string,
  keep: string | null,
): void {
  const root = windowsCopiesRoot(copies, flavor);
  const kept = keep ? dirname(keep).toLowerCase() : null;
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    const folder = join(root, name);
    if (!name.startsWith(`${markOf(dataDir)}-`) || folder.toLowerCase() === kept) continue;
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // A file still held: what is left goes at the next sweep.
    }
  }
}

/**
 * Has a Windows PowerShell outside the task that started this run run
 * `script`: Windows ends every program a Task Scheduler task started once
 * its run ends, a child started detached included, so the script is started
 * through Windows' own process service (`Win32_Process.Create`), hidden, as
 * the app's own update hands its installer over. Its text rides this
 * launcher's environment, encoded, never the launcher's command. Answers
 * once Windows started it, or false when it did not, or when the launcher
 * gave no answer in time: a run that ends to be started again waits here.
 */
export function startOutsideTask(
  powerShell: string,
  script: string,
  limitMs = OUTSIDE_TASK_LIMIT_MS,
): Promise<boolean> {
  return new Promise((done) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(powerShell, ["-NoProfile", "-NonInteractive", "-Command", START_OUTSIDE_TASK], {
        env: {
          ...windowsPowerShellEnv(hostEnv(), powerShell),
          INFINITARY_OUTSIDE_TASK: encodedCommand(script),
        },
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      done(false);
      return;
    }
    const answer = (started: boolean) => {
      clearTimeout(limit);
      done(started);
    };
    const limit = setTimeout(() => {
      child.kill();
      answer(false);
    }, limitMs);
    child.once("error", () => answer(false));
    child.once("exit", (code) => answer(code === 0));
  });
}

const OUTSIDE_TASK_LIMIT_MS = 30_000;

// i18n-exempt: a PowerShell script Windows runs, never shown to a person
const START_OUTSIDE_TASK = [
  "$ErrorActionPreference = 'Stop'",
  "$encoded = $env:INFINITARY_OUTSIDE_TASK",
  "$shell = Join-Path $PSHOME 'powershell.exe'",
  "$hidden = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }",
  '$started = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$shell`" -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded"; ProcessStartupInformation = $hidden }',
  "if ($started.ReturnValue -ne 0) { exit 1 }",
].join("\n");

/**
 * A removal's last step for a copy the run removing it runs from (`cleanUp`):
 * Windows keeps a running program's files, so a PowerShell outside the run
 * waits up to a minute for this process to end, then takes the copy's folder
 * away, and the copies' folder too once it holds nothing.
 */
export function removeCopyAfterExit(
  copies: WindowsCopies,
  app: string,
  pid: number = process.pid,
): Promise<boolean> {
  if (!copies.powerShell) return Promise.resolve(false);
  const q = powerShellWord;
  // i18n-exempt: a PowerShell script Windows runs, never shown to a person
  const script = [
    `$old = Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
    "if ($old) { [void]$old.WaitForExit(60000) }",
    `$folder = ${q(dirname(app))}`,
    "for ($n = 0; $n -lt 30 -and (Test-Path -LiteralPath $folder); $n++) {",
    "  Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue",
    "  if (Test-Path -LiteralPath $folder) { Start-Sleep -Seconds 1 }",
    "}",
    `$root = ${q(dirname(dirname(app)))}`,
    "if (-not (Get-ChildItem -LiteralPath $root -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $root -Force -ErrorAction SilentlyContinue }",
  ].join("\n");
  return startOutsideTask(copies.powerShell, script);
}
