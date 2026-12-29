import { randomUUID } from "node:crypto";
import { access, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { powerShellWord } from "../devices/joinCommand";
import { startOutsideTask } from "../helper/windowsCopy";
import { windowsPowerShell } from "../storage/ownerOnly";

/** How a server is started again once the guard ended it. */
export type StartAgain = {
  /** Makes sure of the start before the end; false where it cannot. */
  ready: () => Promise<boolean>;
  /** Takes it back: the server was left alone after all. */
  withdraw: () => Promise<void>;
};

/** launchd, systemd and the work's Task Scheduler entry start an ended server by themselves. */
export const STARTS_ITSELF: StartAgain = { ready: async () => true, withdraw: async () => {} };

/** How long the helper may take to say it holds the server; past it the server is not ended. */
const READY_MS = 60_000;
/** How long the helper then waits for the server to be gone; past it, it starts nothing. */
const WAITS_MS = 60_000;

/**
 * Has Task Scheduler start the home's entry once the server under `pid` is
 * gone, which it never does by itself. Windows ends every program of the
 * entry with the server, the guard included, so the helper that asks runs
 * outside it (`startOutsideTask`). One file carries both words: the helper
 * renames it once it holds the server, and starts nothing where the guard
 * took it away.
 */
export function startsByTask(pid: number, schtasks: string, label: string): StartAgain {
  let asked = "";
  const held = () => `${asked}.held`;
  const withdraw = async () => {
    if (!asked) return;
    // In this order, since the helper only ever renames the first to the second.
    for (const file of [asked, held()]) await rm(file, { force: true }).catch(() => {});
  };
  return {
    withdraw,
    ready: async () => {
      await withdraw();
      asked = join(tmpdir(), `infinitary-start-again-${randomUUID()}`);
      try {
        await writeFile(asked, "");
      } catch {
        return false;
      }
      const until = performance.now() + READY_MS;
      const script = onceGoneScript({ pid, asked, held: held(), schtasks, label });
      if (await startOutsideTask(windowsPowerShell(process.env), script))
        while (performance.now() < until) {
          if (await there(held())) return true;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      await withdraw();
      return false;
    },
  };
}

async function there(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

/**
 * Holds the process itself, by handle, before it says so, so a later one
 * under its number is not waited on. It asks more than once, since an entry
 * whose last programs are still ending ignores the start, and so does one
 * that already runs.
 */
function onceGoneScript(at: {
  pid: number;
  asked: string;
  held: string;
  schtasks: string;
  label: string;
}): string {
  const q = powerShellWord;
  // i18n-exempt: a PowerShell script Windows runs, never shown to a person
  return [
    "$ErrorActionPreference = 'Stop'",
    `$server = [System.Diagnostics.Process]::GetProcessById(${at.pid})`,
    "[void]$server.Handle",
    `[System.IO.File]::Move(${q(at.asked)}, ${q(at.held)})`,
    `$gone = $server.WaitForExit(${WAITS_MS})`,
    `$wanted = Test-Path -LiteralPath ${q(at.held)}`,
    `Remove-Item -LiteralPath ${q(at.held)} -Force -ErrorAction SilentlyContinue`,
    "if (-not ($gone -and $wanted)) { exit }",
    "$ErrorActionPreference = 'Continue'",
    "for ($n = 0; $n -lt 3; $n++) {",
    `  & ${q(at.schtasks)} /Run /TN ${q(at.label)} *> $null`,
    "  Start-Sleep -Seconds 3",
    "}",
  ].join("\n");
}
