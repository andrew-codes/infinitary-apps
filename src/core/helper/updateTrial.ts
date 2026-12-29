import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { UPDATE_RETURN_MS } from "@shared/workUpdate";
import { z } from "zod";
import { writePrivate } from "../devices/identity";
import { powerShellWord } from "../devices/joinCommand";
import { shellWord } from "../devices/shellWord";
import { hostEnv } from "../hostEnv";
import type { BackgroundContext, Service } from "./background";
import { reloadAgentCommand } from "./serviceLifecycle";
import { startOutsideTask } from "./windowsCopy";
import { heldTaskFile, heldTaskScript } from "./windowsHeldTask";

/**
 * A copy that does not start (docs/helper.md, "A copy that does not start").
 * An update over the connection keeps the copy it replaces beside the new
 * one (`<app>.previous`) and writes a trial (`app/trial.json`). The new
 * copy's run ends the trial the first time it reaches the home: the
 * previous copy goes. Should it not reach the home within the update's
 * wait (`UPDATE_RETURN_MS`) - it exits at start, or starts and never
 * connects - a watcher the old run left behind puts the previous copy back
 * at the same path, keeps what failed (`app/went-back.json`) and has the
 * service manager start the background again, now from the previous copy.
 * That run's hello tells the home that the copy it sent did not start here,
 * once: the home names its own version, the one it sent.
 *
 * A Mac's first update, an update across the rename and an update over
 * Remote Login rewrite more than the copy: they set aside what they replace
 * (`setAside`, in `app/before-update`) and the watcher puts each thing back,
 * takes away what the new copy set up and has the service manager read the
 * agent anew (`TrialRestore`).
 *
 * The watcher and helper claim the same unique file by rename. The record
 * still signals an active trial until restoration has finished.
 */

const TRIAL_FILE = "trial.json";
const WENT_BACK_FILE = "went-back.json";
const PREVIOUS = ".previous";
const SET_ASIDE = "before-update";
const PACKAGE_ROUTE = "package-route";
const KEPT_COPY_REFUSED = "kept-copy-refused";

const trialSchema = z.strictObject({
  version: z.literal(1),
  id: z.uuid().optional(),
  packageInstaller: z.number().int().positive().optional(),
  /** The copy the background starts: the new one while the trial lasts. */
  app: z.string().min(1),
  /** The copy it replaced, kept until the new one reached the home. */
  previous: z.string().min(1),
});
type Trial = z.infer<typeof trialSchema>;

export function previousOf(app: string): string {
  return `${app}${PREVIOUS}`;
}

/** Where the trial is written: gone once the new copy reached the home, or the watcher went back. */
export function trialPathOf(dataDir: string): string {
  return trialPath(dataDir);
}

export function trialInProgress(dataDir: string): boolean {
  const path = trialPath(dataDir);
  return existsSync(path) || existsSync(`${path}.going`) || existsSync(`${path}.ending`);
}

function trialPath(dataDir: string): string {
  return join(dataDir, "app", TRIAL_FILE);
}

function wentBackPath(dataDir: string): string {
  return join(dataDir, "app", WENT_BACK_FILE);
}

function claimPath(path: string, trial: Trial | null): string {
  return trial?.id ? `${path}.${trial.id}` : path;
}

function readTrial(path: string): Trial {
  return trialSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

export function beginTrial(
  dataDir: string,
  app: string,
  previous = previousOf(app),
  packageInstaller?: number,
): void {
  if (trialInProgress(dataDir)) throw new Error("An update is already on trial.");
  const trial: Trial = { version: 1, id: randomUUID(), app, previous, packageInstaller };
  const path = trialPath(dataDir);
  const claim = claimPath(path, trial);
  const text = `${JSON.stringify(trial, null, 2)}\n`;
  writePrivate(claim, text);
  try {
    writePrivate(path, text);
  } catch (error) {
    rmSync(claim, { force: true });
    throw error;
  }
}

/** Once reserved, the switch keeps the claim until its last write or the installer exits. */
export function reservePackageSwitch(dataDir: string): () => void {
  const path = trialPath(dataDir);
  const claim = claimPath(path, readTrial(path));
  const switching = `${claim}.switching`;
  renameSync(claim, switching);
  return () => renameSync(switching, claim);
}

function takeTrial(
  dataDir: string,
  finish?: (trial: Trial) => void,
  ownsSwitch = false,
  abandonedRollback = false,
): "ended" | "restoring" | "none" {
  const path = trialPath(dataDir);
  const record = existsSync(path) ? path : `${path}.ending`;
  if (!existsSync(record)) return existsSync(`${path}.going`) ? "restoring" : "none";
  let trial: Trial | null = null;
  try {
    trial = readTrial(record);
  } catch {
    // A record that predates the claim, or is unreadable, uses the record itself.
  }
  const claim = claimPath(path, trial);
  const ending = `${claim}.ending`;
  try {
    renameSync(claim, ending);
  } catch {
    if (!existsSync(ending)) {
      if (!ownsSwitch || !trial?.packageInstaller) return "restoring";
      try {
        renameSync(`${claim}.switching`, ending);
      } catch {
        if (!abandonedRollback) return "restoring";
        try {
          renameSync(`${claim}.going`, ending);
        } catch {
          return "restoring";
        }
      }
    }
  }
  if (trial) finish?.(trial);
  rmSync(path, { force: true });
  rmSync(ending, { force: true });
  return "ended";
}

/** A synchronous rollback owns the trial but still needs its backup. */
export function disarmTrial(dataDir: string, ownsSwitch = false): boolean {
  return takeTrial(dataDir, undefined, ownsSwitch) !== "restoring";
}

function discardBackup(trial: Trial): void {
  rmSync(trial.previous, { recursive: true, force: true });
}

function packageWatcherUnit(trial: Trial): string {
  return `infinitary-update-${trial.id}.service`;
}

/** The package can start after its unit was restored but before the watcher finished. */
export function packageRollbackWatcher(dataDir: string): string | undefined {
  const path = trialPath(dataDir);
  if (!existsSync(path)) return;
  const trial = readTrial(path);
  if (trial.packageInstaller && existsSync(`${claimPath(path, trial)}.going`))
    return packageWatcherUnit(trial);
}

/** A restarted package holds the worker lock: its prior installer cannot still write. */
export function recoverPackageTrial(
  dataDir: string,
  unit: string,
  abandonedRollback = false,
): boolean {
  const path = trialPath(dataDir);
  if (!existsSync(path) || !readTrial(path).packageInstaller) return false;
  return (
    takeTrial(
      dataDir,
      (trial) => {
        putBack(
          savedFiles(trial.previous, [unit, join(dataDir, "installed.json")]),
          trial.previous,
        );
        rmSync(trial.app, { force: true });
        rmSync(packageRoutePath(dataDir), { recursive: true, force: true });
      },
      true,
      abandonedRollback,
    ) === "ended"
  );
}

export function endTrial(dataDir: string): boolean {
  if (takeTrial(dataDir, discardBackup) !== "ended") return false;
  forgetWentBack(dataDir);
  return true;
}

/** Do not remove units while a watcher that won the claim can still restore them. */
export function cancelTrialForRemoval(dataDir: string): boolean {
  if (takeTrial(dataDir, discardBackup) === "restoring") return false;
  forgetWentBack(dataDir);
  return true;
}

/**
 * Whether a watcher went back here from a copy the home sent, which the next
 * hello says until the home has heard it (`forgetWentBack`).
 */
export function readWentBack(dataDir: string): boolean {
  return existsSync(wentBackPath(dataDir));
}

/** The home heard that the copy it sent did not start here: it is not said again. */
export function forgetWentBack(dataDir: string): void {
  rmSync(wentBackPath(dataDir), { force: true });
}

/**
 * What a watcher puts back when it goes back: each thing the update set
 * aside inside the trial's previous, at its own place (`restore`, in order),
 * what the new copy set up that goes (`remove`), and the service manager's
 * commands that start the background again from what was put back (`commands`,
 * run last). A copy kept at the same path puts back that one copy and asks
 * for a restart; an update that rewrote the agent puts its file and record
 * back too and has the agent read anew (`TrialWatch.reload`).
 */
type RestorePair = { from: string; to: string; copy?: true };

export type TrialRestore = {
  restore: readonly RestorePair[];
  remove: readonly string[];
  commands: readonly (readonly string[])[];
  /**
   * A Windows copy's run, which no signal stops (docs/helper.md, "A Windows
   * PC's own copy"): before anything is put back, `pause` keeps Task
   * Scheduler from starting the copy again, a stop is asked of the run on
   * the work folder (`runStop`, `requestRunStop`), and a program still
   * running from the copy's `folder` a while later is ended, so the folder
   * can go. A watcher that fails after its pause still runs `commands`,
   * which register the task anew from the file on disk and start it, so the
   * work is never left turned off, nor on a task the failure left behind.
   */
  stop?: { runStop: string; folder: string; pause: readonly string[] };
};

/** The shell watcher's trap words that register and start a paused task when it exits before going back. */
function resumeOnFailure(restore: TrialRestore, q: (word: string) => string): string {
  if (!restore.stop || !restore.commands.length) return "";
  const commands = restore.commands.map((command) => `${command.map(q).join(" ")} >/dev/null 2>&1`);
  // i18n-exempt: shell words in a trap, never shown to a person
  return `; if [ -n "$paused" ]; then ${commands.join("; ")}; fi`;
}

/** The line a watcher's script holds right after its claim, where a check splits it in two. */
export const WATCHER_CLAIMED = "# claimed";

/**
 * Before its wait, the watcher waits up to a minute for the run that kept
 * the copy to end (`pid`), then runs `command`: Task Scheduler's own start of
 * the work's task, so the new copy starts at once rather than at its next minute.
 */
export type WatcherStart = { pid: number; command: readonly string[] };

/**
 * A start Windows holds back (./windowsHeldTask.ts), for a Windows PC's
 * watcher alone: the keeper's `note`, and the keeper itself (`keep`), which
 * the watcher goes on as once it put the earlier copy back.
 */
type HeldStart = { note: string; keep: string };

/**
 * The watcher, in the system's own shell so it needs nothing of the copy it
 * watches: it waits while the trial is open, up to its seconds; a trial
 * still open then is taken (one rename), each thing set aside is put back at
 * its place without first deleting the current copy, what the new copy set
 * up goes, the trial is kept as what went back,
 * and the service manager's own commands run last.
 */
export function watcherScript(
  at: {
    trial: string;
    claim: string;
    previous: string;
    back: string;
    seconds: number;
    packageInstaller?: number;
    lostWatcher?: true;
    startAfter?: WatcherStart;
    heldStart?: HeldStart;
  },
  restore: TrialRestore,
): string {
  const q = shellWord;
  const trial = q(at.trial);
  const claim = q(at.claim);
  const going = q(`${at.claim}.going`);
  const switching = q(`${at.claim}.switching`);
  // i18n-exempt: shell condition; the second claim check covers a switch that just released it.
  const pending = at.packageInstaller
    ? `{ [ -e ${claim} ] || [ -e ${switching} ] || [ -e ${claim} ]; }`
    : `[ -e ${claim} ]`;
  // i18n-exempt: a shell script for the system's own shell, never words a person reads.
  const lines = [
    ...(at.startAfter
      ? [
          "n=0",
          `while kill -0 ${at.startAfter.pid} 2>/dev/null && [ "$n" -lt 60 ]; do sleep 1; n=$((n+1)); done`,
          `${at.startAfter.command.map(q).join(" ")} >/dev/null 2>&1`,
        ]
      : []),
    "i=0",
    `while ${pending} && [ "$i" -lt ${Math.max(0, Math.floor(at.seconds))} ]; do sleep 1; i=$((i+1)); done`,
    ...(at.lostWatcher
      ? [
          `[ -e ${going} ] || mv ${claim} ${going} 2>/dev/null || mv ${switching} ${going} 2>/dev/null || exit 0`,
        ]
      : at.packageInstaller
        ? [
            `while ! mv ${claim} ${going} 2>/dev/null; do`,
            `  if [ ! -e ${switching} ]; then mv ${claim} ${going} 2>/dev/null || exit 0; break; fi`,
            `  if ! kill -0 ${at.packageInstaller} 2>/dev/null; then mv ${switching} ${going} 2>/dev/null || exit 0; break; fi`,
            "  sleep 1",
            "done",
          ]
        : [`mv ${claim} ${going} 2>/dev/null || exit 0`]),
    WATCHER_CLAIMED,
    ...(at.packageInstaller || at.lostWatcher
      ? []
      : [
          `trap ${q(`rm -f ${trial} ${going}${resumeOnFailure(restore, q)}`)} EXIT`,
          `if [ ! -e ${q(at.previous)} ]; then exit 0; fi`,
        ]),
    ...(restore.stop
      ? [
          `${restore.stop.pause.map(q).join(" ")} >/dev/null 2>&1`,
          "paused=1",
          `printf '{"at":"%s"}\\n' "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" > ${q(restore.stop.runStop)}`,
        ]
      : []),
  ];
  for (const { from, to, copy } of restore.restore) {
    if (copy) {
      // i18n-exempt: shell commands; stage on the destination filesystem before replacing a file.
      lines.push(
        `if [ -e ${q(from)} ]; then`,
        `  tmp=$(mktemp ${q(join(dirname(to), ".infinitary-restore.XXXXXX"))}) || exit 1`,
        `  if ! cp -p ${q(from)} "$tmp" || ! mv -f "$tmp" ${q(to)}; then rm -f "$tmp"; exit 1; fi`,
        "fi",
      );
      continue;
    }
    const failed = q(`${to}.failed`);
    // i18n-exempt: shell lines.
    lines.push(
      `if [ -e ${q(from)} ]; then`,
      `  rm -rf ${failed}`,
      `  if [ -e ${q(to)} ]; then mv ${q(to)} ${failed} || exit 1; fi`,
      `  mv ${q(from)} ${q(to)} || { mv ${failed} ${q(to)}; rm -f ${going}; exit 1; }`,
      `  rm -rf ${failed}`,
      "fi",
    );
  }
  // i18n-exempt: shell lines.
  for (const path of restore.remove) lines.push(`rm -rf ${q(path)}`);
  // i18n-exempt: shell lines.
  lines.push(
    `rm -rf ${q(at.previous)}`,
    `rm -f ${trial}`,
    `mv ${going} ${q(at.back)}`,
    "trap - EXIT",
  );
  for (const command of restore.commands) lines.push(command.map(q).join(" "));
  return lines.join("\n");
}

/**
 * The watcher for a Windows copy (docs/helper.md, "A Windows PC's own
 * copy"), in Windows PowerShell, doing what `watcherScript` does in the same
 * order: it waits while the trial is open, takes a trial still open then by
 * one rename, asks the copy's run to stop and ends a program still running
 * from the copy's folder, puts each thing set aside back, takes away what
 * the new copy set up, keeps the trial as what went back and runs Task
 * Scheduler's commands last. A copy Windows never started, by the keeper's
 * note, goes back and is not kept as gone back, so the home may send it
 * again; the note is read before the pause, which ends the keeper and takes
 * it away. A failure part way leaves the trial ended with
 * nothing kept as gone back, as the shell's watcher does.
 */
export function windowsWatcherScript(
  at: Parameters<typeof watcherScript>[0],
  restore: TrialRestore,
): string {
  const q = powerShellWord;
  const run = (command: readonly string[]) => `& ${command.map(q).join(" ")} *> $null`;
  const going = `${at.claim}.going`;
  // i18n-exempt: a PowerShell script Windows runs, never shown to a person
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    ...(at.startAfter
      ? [
          `$old = Get-Process -Id ${at.startAfter.pid} -ErrorAction SilentlyContinue`,
          "if ($old) { [void]$old.WaitForExit(60000) }",
          `try { ${run(at.startAfter.command)} } catch {}`,
        ]
      : []),
    "$i = 0",
    `while ((Test-Path -LiteralPath ${q(at.claim)}) -and $i -lt ${Math.max(0, Math.floor(at.seconds))}) { Start-Sleep -Seconds 1; $i++ }`,
    `try { [System.IO.File]::Move(${q(at.claim)}, ${q(going)}) } catch { exit 0 }`,
    WATCHER_CLAIMED,
    ...(at.heldStart
      ? [
          `$held = $false; try { $held = [System.IO.File]::ReadAllText(${q(at.heldStart.note)}).Contains('"held"') } catch {}`,
        ]
      : ["$held = $false"]),
    "$done = $false",
    "$paused = $false",
    "try {",
    `  if (-not (Test-Path -LiteralPath ${q(at.previous)})) { return }`,
  ];
  if (restore.stop) {
    const { runStop, folder, pause } = restore.stop;
    // i18n-exempt: PowerShell lines.
    lines.push(
      `  try { ${run(pause)} } catch {}`,
      "  $paused = $true",
      `  [System.IO.File]::WriteAllText(${q(runStop)}, '{"at":"' + (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'") + '"}')`,
      `  $folder = ${q(`${folder}\\`)}`,
      "  function Under { try { @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($folder, [System.StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { $_.ProcessId }) } catch { @() } }",
      "  for ($n = 0; $n -lt 30 -and @(Under).Count -gt 0; $n++) { Start-Sleep -Seconds 1 }",
      "  foreach ($id in @(Under)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }",
      "  for ($n = 0; $n -lt 10 -and @(Under).Count -gt 0; $n++) { Start-Sleep -Seconds 1 }",
    );
  }
  for (const { from, to, copy } of restore.restore) {
    if (copy) {
      // i18n-exempt: PowerShell lines; staged beside the file before it replaces it.
      lines.push(
        `  if (Test-Path -LiteralPath ${q(from)}) {`,
        `    $staged = Join-Path ${q(dirname(to))} ('.infinitary-restore-' + [guid]::NewGuid().ToString('N'))`,
        `    try { Copy-Item -LiteralPath ${q(from)} -Destination $staged; Move-Item -LiteralPath $staged -Destination ${q(to)} -Force } catch { Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue; throw }`,
        "  }",
      );
      continue;
    }
    const failed = `${to}.failed`;
    // i18n-exempt: PowerShell lines.
    lines.push(
      `  if (Test-Path -LiteralPath ${q(from)}) {`,
      `    Remove-Item -LiteralPath ${q(failed)} -Recurse -Force -ErrorAction SilentlyContinue`,
      `    if (Test-Path -LiteralPath ${q(to)}) { Move-Item -LiteralPath ${q(to)} -Destination ${q(failed)} }`,
      `    try { Move-Item -LiteralPath ${q(from)} -Destination ${q(to)} } catch { Move-Item -LiteralPath ${q(failed)} -Destination ${q(to)}; throw }`,
      `    Remove-Item -LiteralPath ${q(failed)} -Recurse -Force -ErrorAction SilentlyContinue`,
      "  }",
    );
  }
  // i18n-exempt: PowerShell lines; a file a program let go of a moment ago may still be held.
  for (const path of restore.remove)
    lines.push(
      `  for ($n = 0; $n -lt 30 -and (Test-Path -LiteralPath ${q(path)}); $n++) { Remove-Item -LiteralPath ${q(path)} -Recurse -Force -ErrorAction SilentlyContinue; if (Test-Path -LiteralPath ${q(path)}) { Start-Sleep -Seconds 1 } }`,
    );
  // i18n-exempt: PowerShell lines.
  lines.push(
    `  Remove-Item -LiteralPath ${q(at.previous)} -Recurse -Force -ErrorAction SilentlyContinue`,
    `  Remove-Item -LiteralPath ${q(at.trial)} -Force -ErrorAction SilentlyContinue`,
    `  if ($held) { Remove-Item -LiteralPath ${q(going)} -Force } else { [System.IO.File]::Move(${q(going)}, ${q(at.back)}) }`,
    "  $done = $true",
    // A throw under 'Stop' ends the script once this block ran, so the task is turned back on here.
    "} finally {",
    `  if (-not $done) { Remove-Item -LiteralPath ${q(at.trial)}, ${q(going)} -Force -ErrorAction SilentlyContinue }`,
    `  if (-not $done -and $paused) { ${restore.commands.map((command) => `try { ${run(command)} } catch {}`).join("; ")} }`,
    "}",
    `if ($done) { ${restore.commands.map((command) => `try { ${run(command)} } catch {}`).join("; ")} }`,
    ...(at.heldStart ? [at.heldStart.keep] : []),
    "if (-not $done) { exit 1 }",
  );
  return lines.join("\n");
}

/**
 * How this computer's service manager starts the background again from
 * outside its run, and how a process outlives that run: none when it cannot
 * be asked from a program of its own, and then no trial is kept.
 *
 * On a Mac a shell in a session of its own outlives the agent's run, as
 * `reloadInBackground`'s does, and `launchctl kickstart -k` starts the
 * agent again. On Linux the service's own stop takes every process it
 * started with it, so the watcher runs as a transient service of the
 * user's own systemd (`systemd-run`), and `systemctl --user restart` starts
 * the service again.
 */
export type TrialWatch = {
  wrap: readonly string[];
  restart: readonly string[];
  /** Has the service manager read an agent's file anew and start it: after its file was put back. */
  reload: (service: Service) => string[][];
  /** Lets an agent go by its label, its file already gone: one the new copy set up under another. */
  unload: (label: string) => string[];
  /**
   * Task Scheduler's (docs/helper.md, "A Windows PC's own copy"): the watcher
   * runs in Windows PowerShell started outside the run's task
   * (`startOutsideTask`), since Windows ends every program a task started
   * with its run, and `pause` keeps the task from starting a copy while it
   * is put back. A null PowerShell is a test's stand-in, watched by the
   * system's own shell.
   */
  windows?: {
    powerShell: string | null;
    pause: (label: string) => string[];
    heldStart: HeldStart;
  };
};

export function trialWatchOf(context: BackgroundContext, service: Service): TrialWatch | null {
  if ("launchctl" in context) {
    const program = context.launchctl.program;
    if (!program) return null;
    const domain = `gui/${context.uid}`;
    return {
      wrap: [],
      restart: [program, "kickstart", "-k", `${domain}/${service.label}`],
      reload: (agent) => [reloadAgentCommand(program, context.uid, agent)],
      unload: (label) => [program, "bootout", `${domain}/${label}`],
    };
  }
  // A Windows PC's own copy: Task Scheduler registers its task anew from the
  // file put back and starts it; only a PC that keeps copies keeps a trial.
  if ("schtasks" in context) {
    const program = context.schtasks.program;
    if (!program || !context.copies) return null;
    return {
      wrap: [],
      restart: [program, "/Run", "/TN", service.label],
      reload: (task) => [
        [program, "/Create", "/TN", task.label, "/XML", task.file, "/F"],
        [program, "/Run", "/TN", task.label],
      ],
      unload: (label) => [program, "/Delete", "/TN", label, "/F"],
      windows: {
        powerShell: context.copies.powerShell,
        pause: (label) => [program, "/Change", "/TN", label, "/DISABLE"],
        heldStart: {
          note: heldTaskFile(context.dataDir),
          keep: heldTaskScript({ label: service.label, dataDir: context.dataDir }),
        },
      },
    };
  }
  const program = context.systemctl.program;
  if (!program) return null;
  // The system's own systemd-run sits beside its systemctl; a stand-in
  // systemctl with none beside it keeps no trial.
  const run = join(dirname(program), "systemd-run");
  if (!existsSync(run)) return null;
  return {
    wrap: [run, "--user", "--collect", "--quiet", "--"],
    restart: [program, "--user", "restart", service.label],
    reload: (unit) => [
      [program, "--user", "daemon-reload"],
      [program, "--user", "restart", unit.label],
    ],
    unload: (label) => [program, "--user", "stop", label],
  };
}

/** A first-copy launcher can recover the same trial if its transient service was lost. */
export function packageTrialWatch(
  dataDir: string,
  watch: TrialWatch,
  systemctl: string,
  restore: TrialRestore,
  recoveryCommands: TrialRestore["commands"],
): { watch: TrialWatch; guard: string; args: string[] } {
  const path = trialPath(dataDir);
  const trial = readTrial(path);
  const claim = claimPath(path, trial);
  const unit = packageWatcherUnit(trial);
  const recovery = watcherScript(
    {
      trial: path,
      claim,
      previous: trial.previous,
      back: wentBackPath(dataDir),
      seconds: 0,
      lostWatcher: true,
    },
    { ...restore, commands: recoveryCommands },
  );
  return {
    watch: { ...watch, wrap: [...watch.wrap.slice(0, -1), `--unit=${unit}`, "--"] },
    // i18n-exempt: a shell launch guard. Recovery must not wait for a restart of its own unit.
    guard: `if [ -e "$1" ] || [ -e "$1.switching" ] || [ -e "$1.going" ]; then if ! "$2" --user --quiet is-active "$3"; then /bin/sh -c "$(printf '%b' "$4")"; exit 1; fi; if [ -e "$1.going" ]; then exit 1; fi; fi; shift 4;`,
    // systemd command arguments are single lines; printf decodes just the shell program.
    args: [claim, systemctl, unit, recovery.replace(/\\/g, "\\\\").replace(/\n/g, "\\n")],
  };
}

/**
 * Leaves the watcher running once the run let the folder go: what an update
 * that kept a trial does last. The watcher itself is never waited for; a
 * wrapped one (`systemd-run`) is waited for until its transient service
 * started, since the run's own service stop takes the wrapper with it.
 */
export async function watchTrial(
  dataDir: string,
  watch: TrialWatch,
  options: {
    seconds?: number;
    restore?: TrialRestore;
    required?: boolean;
    startAfter?: WatcherStart;
  } = {},
): Promise<void> {
  const path = trialPath(dataDir);
  let trial: Trial;
  try {
    trial = readTrial(path);
  } catch (error) {
    if (options.required) throw error;
    return;
  }
  const seconds = options.seconds ?? Math.ceil(UPDATE_RETURN_MS / 1000);
  const restore: TrialRestore = options.restore ?? {
    restore: [{ from: trial.previous, to: trial.app }],
    remove: [],
    commands: [watch.restart],
  };
  const at = {
    trial: path,
    claim: claimPath(path, trial),
    previous: trial.previous,
    back: wentBackPath(dataDir),
    seconds,
    ...(trial.packageInstaller ? { packageInstaller: trial.packageInstaller } : {}),
    ...(options.startAfter ? { startAfter: options.startAfter } : {}),
    ...(watch.windows ? { heldStart: watch.windows.heldStart } : {}),
  };
  const powerShell = watch.windows?.powerShell;
  if (powerShell) {
    const started = await startOutsideTask(powerShell, windowsWatcherScript(at, restore));
    if (!started && options.required) throw new Error("The update watcher did not start.");
    return;
  }
  const script = watcherScript(at, restore);
  const args = ["/bin/sh", "-c", script, "infinitary-update-watch"];
  const [program, ...rest] = [...watch.wrap, ...args] as [string, ...string[]];
  const child = spawn(program, rest, { detached: true, stdio: "ignore", env: hostEnv() });
  if (watch.wrap.length === 0) {
    child.unref();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    child.once("exit", (code) => {
      if (options.required && code !== 0) reject(new Error("The update watcher did not start."));
      else resolve();
    });
    child.once("error", (error) => {
      if (options.required) reject(error);
      else resolve();
    });
  });
}

/**
 * Where an update that rewrites the agent, or keeps a copy under another
 * path, sets aside what it replaces until the new copy reached the home:
 * the trial's previous, which ending the trial takes away whole.
 */
export function setAsidePath(dataDir: string): string {
  return join(dataDir, "app", SET_ASIDE);
}

/**
 * Where a Linux package computer that keeps its own AppImage keeps its
 * package's own unit (`unit`) and record (`installed.json`) for as long as it
 * keeps the copy, so the copy's launcher can put them back when it cannot
 * start Chromium's sandbox (docs/helper.md, "A kept copy that loses its
 * sandbox").
 */
export function packageRoutePath(dataDir: string): string {
  return join(dataDir, "app", PACKAGE_ROUTE);
}

/**
 * Written by that launcher as it puts the package back: this computer's kept
 * copy could not start its sandbox, so its package keeps no copy again.
 */
export function keptCopyRefusedPath(dataDir: string): string {
  return join(dataDir, "app", KEPT_COPY_REFUSED);
}

/**
 * Sets aside what an update is about to replace, inside `previous`: a file
 * copied (an agent's file, the record), or a copy of the app moved, in
 * order. Answers where each goes back. A path that is not there is skipped,
 * so nothing is put back in its place.
 */
export function setAside(
  previous: string,
  items: readonly { path: string; move?: boolean }[],
): RestorePair[] {
  mkdirSync(previous, { recursive: true, mode: 0o700 });
  const pairs: RestorePair[] = [];
  items.forEach(({ path, move }, index) => {
    if (!existsSync(path)) return;
    const from = join(previous, `${index}-${basename(path)}`);
    rmSync(from, { recursive: true, force: true });
    if (move) renameSync(path, from);
    else cpSync(path, from, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    pairs.push({ from, to: path, ...(move ? {} : { copy: true as const }) });
  });
  return pairs;
}

/**
 * The copy a trial still open is for, and where it set aside what it
 * replaced, while nothing has taken its claim: null once the trial ended, a
 * watcher went back, or the record cannot be read.
 */
export function openTrialOf(dataDir: string): { app: string; previous: string } | null {
  const path = trialPath(dataDir);
  try {
    const trial = readTrial(path);
    if (!existsSync(claimPath(path, trial))) return null;
    return { app: trial.app, previous: trial.previous };
  } catch {
    return null;
  }
}

/** Where each of `paths`, set aside in that order by `setAside` as copies, goes back. */
export function savedFiles(previous: string, paths: readonly string[]): RestorePair[] {
  return paths.map((to, index) => ({
    from: join(previous, `${index}-${basename(to)}`),
    to,
    copy: true,
  }));
}

/** Puts back at once what `setAside` set aside, for an update that stopped before its trial began. */
export function putBack(pairs: readonly RestorePair[], previous: string): void {
  for (const { from, to, copy } of pairs) {
    if (!existsSync(from)) continue;
    if (copy) {
      const temp = mkdtempSync(join(dirname(to), ".infinitary-restore-"));
      const staged = join(temp, basename(to));
      try {
        cpSync(from, staged, { verbatimSymlinks: true, preserveTimestamps: true });
        renameSync(staged, to);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    } else {
      rmSync(to, { recursive: true, force: true });
      renameSync(from, to);
    }
  }
  rmSync(previous, { recursive: true, force: true });
}
