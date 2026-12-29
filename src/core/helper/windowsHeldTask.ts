import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { powerShellWord } from "../devices/joinCommand";
import { hostEnv } from "../hostEnv";
import { encodedCommand, windowsPowerShell, windowsPowerShellEnv } from "../storage/ownerOnly";
import { folderHolder } from "./lock";
import type { InBackgroundNow } from "./serviceLifecycle";
import { startOutsideTask } from "./windowsCopy";
import { type Schtasks, startRunTask } from "./windowsTask";

/**
 * A start Windows holds back (docs/helper/a-start-windows-holds-back.md,
 * #2404): Task Scheduler can take the start of the work's task, answer
 * success and leave the task Queued with nothing running, for reasons it
 * does not tell. `schtasks /Run` and `/Query` read the same then as on a PC
 * where the work runs, so a start is read from the task's own numeric state
 * and from whether a run holds the work folder.
 *
 * While the task stays Queued a keeper starts the task's own command itself:
 * a hidden Windows PowerShell started outside any task (`startOutsideTask`),
 * so it and the run it starts outlive the window and the run that asked for
 * it. It starts the run again after any end while Windows still holds the
 * task, and a value under this user's `Run` key starts it at their next
 * sign-in, both without an administrator. Once Windows starts the task
 * itself, the keeper takes its note and that value away and ends, and the
 * task's own run waits for the folder (`waitBesideHeldStart`).
 */

/** The keeper's note in the work folder: there while it, not Task Scheduler, starts the work. */
const HELD_TASK_FILE = "held-task.json";

export function heldTaskFile(dataDir: string): string {
  return join(dataDir, HELD_TASK_FILE);
}

/** Whether the keeper starts the work here now. */
export function startsBesideTask(dataDir: string): Promise<boolean> {
  return access(heldTaskFile(dataDir)).then(
    () => true,
    () => false,
  );
}

/** Where Windows reads what starts at this user's sign-in. */
const SIGN_IN_KEY = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";

/** The work's task: its label, and the work folder its run holds. */
export type WorkTask = { label: string; dataDir: string };

/** What this PC's Task Scheduler answers beyond `schtasks.exe`; a stand-in without it holds nothing back. */
export type HeldStarts = {
  /** Whether Task Scheduler keeps the task Queued with no instance of it running. */
  read: (label: string) => Promise<"held" | "clear" | "unknown">;
  /**
   * Leaves a keeper running for the task, once `after` ended where one is
   * named; one already there goes on alone. False where Windows did not start it.
   */
  keep: (task: WorkTask, after?: number) => Promise<boolean>;
  /** Takes the sign-in value away. */
  letGo: (label: string) => Promise<void>;
};

/**
 * How many readings in a row, a second apart, tell a state from one Task
 * Scheduler only passes through: every start is Queued for a moment.
 */
const STEADY_READS = 5;

/** How long a start may take to hold the work folder: Task Scheduler's own, and one a keeper makes after its own readings. */
const START_WAIT_MS = 15_000;
const KEPT_START_WAIT_MS = 30_000;
const START_LOOK_MS = 250;

/**
 * Asks Task Scheduler to start the work's task, and where it holds the start
 * back leaves the keeper to it. `refused` where it did not take the request.
 */
export async function startWorkTask(
  schtasks: Schtasks,
  task: WorkTask,
): Promise<"refused" | "asked" | "held"> {
  if (!(await startRunTask(schtasks, task.label))) return "refused";
  if (folderHolder(task.dataDir) !== null) return "asked";
  if ((await schtasks.held?.read(task.label)) !== "held") return "asked";
  await schtasks.held?.keep(task);
  return "held";
}

/** Starts the work's task and answers once a run holds the work folder, or why none does yet. */
export async function runWorkTask(schtasks: Schtasks, task: WorkTask): Promise<InBackgroundNow> {
  const started = await startWorkTask(schtasks, task);
  // Refused, the work may still run: a run already there holds the folder.
  if (started === "refused") return folderHolder(task.dataDir) === null ? "failed" : "running";
  const wait = schtasks.startWaitMs ?? (started === "held" ? KEPT_START_WAIT_MS : START_WAIT_MS);
  const until = Date.now() + wait;
  while (folderHolder(task.dataDir) === null) {
    if (Date.now() >= until) return started === "held" ? "held" : "starting";
    await delay(START_LOOK_MS);
  }
  return "running";
}

/** The work's state now: a run holding the folder is the only one that says it runs. */
export async function workTaskState(schtasks: Schtasks, task: WorkTask): Promise<InBackgroundNow> {
  if (folderHolder(task.dataDir) !== null) return "running";
  if (!(await schtasks(["/Query", "/TN", task.label])).ok) return "failed";
  return (await schtasks.held?.read(task.label)) === "held" ? "held" : "starting";
}

/** How often a task's run that waits for the folder looks whether it was let go. */
const BESIDE_LOOK_MS = 1_000;

/**
 * The task's own run, once Windows starts it while another run holds the
 * folder, as one the keeper started does: it waits for that run's end and
 * then ends itself, so the task's repeat starts the work within a minute.
 * Ended at once instead, it would be started and ended every minute for as
 * long as the other run goes. The keeper's note decides nothing here: the
 * keeper may take it away before this run gets to look.
 */
export async function waitBesideHeldStart(
  dataDir: string,
  stop: Promise<unknown>,
  sleep: (ms: number) => Promise<unknown> = delay,
): Promise<void> {
  const another = () => {
    const holder = folderHolder(dataDir);
    return holder !== null && holder !== process.pid;
  };
  let stopped = false;
  void stop.then(() => {
    stopped = true;
  });
  while (!stopped && another()) await sleep(BESIDE_LOOK_MS);
}

/** This PC's own, through Windows PowerShell and Task Scheduler's scripting interface. */
export function windowsHeldStarts(env: NodeJS.ProcessEnv): HeldStarts {
  const powershell = windowsPowerShell(env);
  return {
    read: (label) =>
      new Promise((resolve) => {
        execFile(
          powershell,
          [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            encodedCommand(heldReadScript(label)),
          ],
          {
            env: windowsPowerShellEnv(hostEnv(), powershell),
            timeout: 30_000,
            windowsHide: true,
          },
          (error, stdout) => {
            const answer = String(stdout).trim();
            resolve(!error && (answer === "held" || answer === "clear") ? answer : "unknown");
          },
        );
      }),
    keep: (task, after) => startOutsideTask(powershell, heldTaskScript(task, after)),
    letGo: (label) =>
      new Promise((resolve) => {
        execFile(
          join(env.SystemRoot?.trim() || "C:\\Windows", "System32", "reg.exe"),
          ["delete", `HKCU\\${SIGN_IN_KEY}`, "/v", label, "/f"],
          { env: hostEnv(), timeout: 15_000, windowsHide: true },
          // Nothing there is what a PC whose starts were never held back answers.
          () => resolve(),
        );
      }),
  };
}

/**
 * `Look`: the task's state as one word, and the task itself in `$script:task`.
 * Only the task's own not-found answer (0x80070002) is `gone`.
 */
// i18n-exempt: a PowerShell script Windows runs, never shown to a person
const LOOK = [
  "function Look {",
  "  try {",
  "    $service = New-Object -ComObject Schedule.Service",
  "    $service.Connect()",
  "    $root = $service.GetFolder('\\')",
  "  } catch { return 'unknown' }",
  "  try { $script:task = $root.GetTask($label) } catch {",
  "    $e = $_.Exception",
  "    while ($e) { if ($e.HResult -eq -2147024894) { return 'gone' }; $e = $e.InnerException }",
  "    return 'unknown'",
  "  }",
  "  try {",
  "    if (-not $script:task.Enabled) { return 'off' }",
  "    $state = [int]$script:task.State",
  "    if ($state -eq 2 -and $script:task.GetInstances(0).Count -eq 0) { return 'queued' }",
  "    if ($state -eq 4) { return 'running' }",
  "    'ready'",
  "  } catch { 'unknown' }",
  "}",
];

function heldReadScript(label: string): string {
  // i18n-exempt: a PowerShell script Windows runs, never shown to a person
  return [
    "$ErrorActionPreference = 'Stop'",
    `$label = ${powerShellWord(label)}`,
    ...LOOK,
    `for ($n = 1; $n -le ${STEADY_READS}; $n++) {`,
    "  $state = Look",
    "  if ($state -eq 'unknown') { 'unknown'; exit 0 }",
    "  if ($state -ne 'queued') { 'clear'; exit 0 }",
    `  if ($n -lt ${STEADY_READS}) { Start-Sleep -Seconds 1 }`,
    "}",
    "'held'",
  ].join("\n");
}

/**
 * The keeper, one at a time for a label by its named mutex. It asks Task
 * Scheduler for the start first and starts the task's own command only while
 * the task stays Queued, never the same program twice in a minute, as the
 * task's own repeat; an update's other copy starts at once. The sign-in value
 * is written through .NET, which makes a `Run` key the account has not yet.
 * It ends once Task Scheduler runs the task itself, the task is turned off or
 * gone, or, where nothing was held back, three minutes passed. A run is the
 * folder's holder only when it started before it wrote the lock, so a process
 * number used again is not taken for it. An Infinitary opened as an
 * administrator starts nothing here, since the run would keep those rights:
 * its keeper leaves the mutex to one that can start the work, asks Task
 * Scheduler alone, and where the task stays Queued with no run notes that the
 * start is held, which an update's watcher reads, and ends.
 */
export function heldTaskScript(task: WorkTask, after?: number): string {
  // i18n-exempt: a PowerShell script Windows runs, never shown to a person
  return [
    "$ErrorActionPreference = 'Stop'",
    `$label = ${powerShellWord(task.label)}`,
    `$folder = ${powerShellWord(task.dataDir)}`,
    `$note = ${powerShellWord(heldTaskFile(task.dataDir))}`,
    `$signIn = ${powerShellWord(`HKEY_CURRENT_USER\\${SIGN_IN_KEY}`)}`,
    ...LOOK,
    "function Holder {",
    "  try {",
    "    $lock = Get-Item -LiteralPath (Join-Path $folder 'running.lock') -Force",
    "    $run = Get-Process -Id ([int](Get-Content -LiteralPath $lock.FullName -TotalCount 1))",
    "    if ($run.StartTime -le $lock.LastWriteTime.AddSeconds(2)) { return $run }",
    "  } catch {}",
    "}",
    "function Raised {",
    "  $me = [Security.Principal.WindowsIdentity]::GetCurrent()",
    "  if ($me.User.Value.EndsWith('-500')) { return $false }",
    "  if (-not (New-Object Security.Principal.WindowsPrincipal $me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { return $false }",
    "  (Get-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System').EnableLUA -ne 0",
    "}",
    'function Write-Note($start) { [IO.File]::WriteAllText($note, \'{"version":1,"start":"\' + $start + \'"}\') }',
    "function Clear-Note {",
    "  Remove-Item -LiteralPath $note -Force -ErrorAction SilentlyContinue",
    "  Remove-ItemProperty -LiteralPath ('Registry::' + $signIn) -Name $label -ErrorAction SilentlyContinue",
    "}",
    "function Keep {",
    ...(after === undefined
      ? []
      : [
          `  $old = Get-Process -Id ${after} -ErrorAction SilentlyContinue`,
          "  if ($old) { [void]$old.WaitForExit(60000) }",
        ]),
    "  $raised = $(try { Raised } catch { $true })",
    "  if (-not $raised) {",
    "    $one = New-Object Threading.Mutex $false, ('Local\\' + $label + '.held')",
    "    try { if (-not $one.WaitOne(10000)) { return } } catch [Threading.AbandonedMutexException] {}",
    "  }",
    "  $begun = Get-Date",
    "  $asked = $started = [DateTime]::MinValue",
    "  $mine = $null; $path = ''; $last = ''; $same = 0",
    "  while ($true) {",
    "    $state = Look",
    "    if ($state -eq $last) { $same++ } else { $last = $state; $same = 1 }",
    "    $now = Get-Date",
    "    $held = Test-Path -LiteralPath $note",
    "    if (($state -eq 'gone' -or $state -eq 'off') -and $same -ge 2) { Clear-Note; return }",
    `    if ($state -eq 'running' -and $same -ge ${STEADY_READS}) { Clear-Note; return }`,
    "    if (($raised -or -not $held) -and $state -ne 'queued' -and ($now - $begun).TotalSeconds -gt 180) { return }",
    "    $run = Holder",
    "    if (-not $run -and $mine -and -not $mine.HasExited) { $run = $mine }",
    `    if ($raised -and ($run -or ($state -eq 'queued' -and $same -ge ${STEADY_READS}))) {`,
    "      if (-not $run -and -not $held) { Write-Note 'held' }",
    "      return",
    "    }",
    "    if ($run) {",
    "      if ($held -and $state -eq 'queued') { [void]$run.WaitForExit(60000) } else { Start-Sleep -Seconds 1 }",
    "      continue",
    "    }",
    "    $action = $(if ($state -eq 'queued') { try { $script:task.Definition.Actions.Item(1) } catch {} })",
    `    if ($action -and $same -ge ${STEADY_READS} -and (($now - $started).TotalSeconds -ge 60 -or $action.Path -ne $path)) {`,
    "      $started = $now; $path = $action.Path",
    "      try {",
    "        $mine = Start-Process -FilePath $action.Path -ArgumentList $action.Arguments -PassThru",
    "        Write-Note 'started'",
    "        [Microsoft.Win32.Registry]::SetValue($signIn, $label, ('\"' + $action.Path + '\" ' + $action.Arguments))",
    "      } catch { if (-not $mine -or $mine.HasExited) { Write-Note 'held' } }",
    "    } elseif ($state -eq 'ready' -and ($now - $asked).TotalSeconds -ge 60) {",
    "      $asked = $now",
    "      try { [void]$script:task.Run($null) } catch {}",
    "    }",
    "    Start-Sleep -Seconds 1",
    "  }",
    "}",
    "Keep",
  ].join("\n");
}
