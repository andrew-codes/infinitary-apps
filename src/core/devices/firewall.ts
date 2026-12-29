import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { CONNECTION_PORT } from "@shared/connection";
import type { DeviceFirewall, HomeFirewall, WindowsFirewall } from "@shared/devices";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { encodedCommand, windowsPowerShell, windowsPowerShellEnv } from "../storage/ownerOnly";
import { findOnPath } from "../userBin";
import type { BrowserFirewallLook } from "./pairingAddresses";

/**
 * Whether a Linux home's own firewall may keep its devices out
 * (docs/devices.md, "A home's firewall"): a device dials this
 * computer at the connection's port, and a Linux desktop may turn a
 * firewall on that drops it. A Mac's firewall asks its person instead.
 * A Windows home's is read at the end of this file.
 *
 * It reads only what any user may read, and never asks for a password:
 *
 * - **ufw** (Ubuntu, Omarchy): on when its own settings file says
 *   `ENABLED=yes`. Its rules are root's to read, so while it is on the port
 *   may be closed, and the home says so unless Tailscale's own rules take the
 *   port's traffic in first (`FirewallLook.tailscaleRulesOff`).
 * - **firewalld** (Fedora): running while its service is active, and open
 *   when `firewall-cmd --query-port` finds the port open, asked only where
 *   polkit lets this user read it without a password; with no answer, open
 *   only in Fedora Workstation's own zone, which lets every port from 1025 in.
 * - **NixOS's own firewall**: its rules are files in the Nix store, which
 *   any user may read. With its iptables backend, the `firewall` service
 *   runs the start script its unit names; with its nftables backend, the
 *   `nftables` service loads a rules file holding `table inet nixos-fw`.
 *   It may keep devices out unless a rule there accepts the port on every
 *   interface (`nixosRulesTake`). A start script it cannot read still may,
 *   since the service is on; an nftables service with no NixOS table is
 *   someone else's ruleset, and no warning.
 *
 * Anything it cannot tell is no warning: an unknown firewall is never said
 * to keep devices out.
 */

export type FirewallRun = (
  program: string,
  args: readonly string[],
) => Promise<{ ok: boolean; output: string }>;

export type FirewallLook = {
  /** The connection's port, which a device dials, or the browser door's, which a browser does. */
  port: number;
  /**
   * Whether Tailscale's own packet rules are known to be turned off, given for a
   * port dialed at this computer's Tailscale addresses alone. While they are on
   * they take that traffic in at the head of the chain that ufw's rules and
   * NixOS's iptables rules come last in, so neither is asked about it.
   * firewalld and NixOS's nftables rules sit in tables of their own, which
   * judge it whatever Tailscale's took in.
   */
  tailscaleRulesOff?: () => Promise<boolean>;
  /** Reads a file any user may read; null when it is not there or cannot be read. */
  readFile?: (path: string) => string | null;
  run?: FirewallRun;
  which?: (name: string) => string | undefined;
  exists?: (path: string) => boolean;
};

const UFW_SETTINGS = "/etc/ufw/ufw.conf";
const NIXOS_MARK = "/etc/NIXOS";
/** Where NixOS links each unit it generates, read when `systemctl cat` does not answer. */
const NIXOS_UNITS = "/etc/systemd/system";
const NIXOS_TABLE = /^\s*table\s+inet\s+nixos-fw\s*\{/;
/** Fedora Workstation's own zone, which lets every port from 1025 in. */
const OPEN_ZONE = "FedoraWorkstation";
/**
 * What `pkcheck` is asked before firewalld is: whether this user may read its
 * ports. firewalld puts the same question to polkit in the mode that may raise
 * the desktop's password prompt, and under its server policy, which Ubuntu
 * ships, every query raised one. `pkcheck` answers without a prompt unless
 * `--allow-user-interaction` is given.
 */
const FIREWALLD_TELLS = [
  "--action-id",
  "org.fedoraproject.FirewallD1.config.info",
  "--process",
  String(process.pid),
];

/** The firewall that may keep devices out of this Linux computer, or null when none is known to. */
export async function firewallKeepsOut(look: FirewallLook): Promise<DeviceFirewall | null> {
  const readFile = look.readFile ?? readable;
  const run = look.run ?? runProgram;
  const which = look.which ?? ((name: string) => findOnPath(name, hostEnv()));
  const exists = look.exists ?? existsSync;
  const { port, tailscaleRulesOff } = look;
  const tailscaleTakesIn = async () => !!tailscaleRulesOff && !(await tailscaleRulesOff());
  if (/^\s*ENABLED\s*=\s*yes\s*$/im.test(readFile(UFW_SETTINGS) ?? ""))
    return (await tailscaleTakesIn()) ? null : { name: "ufw", port };
  const systemctl = which("systemctl");
  if (!systemctl) return null;
  const active = async (service: string) =>
    (await run(systemctl, ["is-active", "--quiet", service])).ok;
  const firewallCmd = which("firewall-cmd");
  if (firewallCmd && (await active("firewalld.service"))) {
    const pkcheck = which("pkcheck");
    const tells = !pkcheck || (await run(pkcheck, FIREWALLD_TELLS)).ok;
    if (tells && (await run(firewallCmd, [`--query-port=${port}/tcp`])).ok) return null;
    const zone = await run(firewallCmd, ["--get-default-zone"]);
    return zone.ok && zone.output === OPEN_ZONE ? null : { name: "firewalld", port };
  }
  if (!exists(NIXOS_MARK)) return null;
  const starts = async (unit: string) => {
    const cat = await run(systemctl, ["cat", unit]);
    return unitStarts((cat.ok ? cat.output : null) ?? readFile(`${NIXOS_UNITS}/${unit}`) ?? "");
  };
  if (await active("firewall.service")) {
    const [script] = await starts("firewall.service");
    const rules = script ? readFile(script) : null;
    if (rules !== null && nixosRulesTake(rules, port)) return null;
    return (await tailscaleTakesIn()) ? null : { name: "nixos", port };
  }
  if (await active("nftables.service")) {
    const rules = (await starts("nftables.service"))
      .map(readFile)
      .find((text) => text?.split("\n").some((line) => NIXOS_TABLE.test(line)));
    return rules && !nixosRulesTake(rules, port) ? { name: "nixos", port } : null;
  }
  return null;
}

/**
 * The programs a systemd unit's text starts, in order: each `ExecStart`'s
 * path after its prefixes, such as NixOS's `@`. An empty `ExecStart=`
 * clears the ones before it, as systemd reads a drop-in that replaces them.
 */
function unitStarts(unit: string): string[] {
  const paths: string[] = [];
  for (const [, path] of unit.matchAll(/^ExecStart=[-@:+!]*(\S*)/gm)) {
    if (path) paths.push(path);
    else paths.length = 0;
  }
  return paths;
}

/**
 * Whether NixOS's own firewall accepts TCP at `port` on every interface, as
 * nixpkgs writes `networking.firewall.allowedTCPPorts` and its port ranges:
 * in the iptables start script, `ip46tables -A nixos-fw -p tcp --dport 47623
 * -j nixos-fw-accept` (a range as `47000:48000`); in the nftables rules file,
 * `tcp dport { 22, 47000-48000 } accept` inside `table inet nixos-fw`. A line
 * naming an interface (`-i`, `iifname`) lets in only that interface's
 * network, which a device may not dial from, so it is not counted.
 */
export function nixosRulesTake(rules: string, port: number): boolean {
  let depth = 0;
  for (const line of rules.split("\n")) {
    const opens = depth === 0 && NIXOS_TABLE.test(line);
    if (opens || depth > 0) {
      const set = /^\s*tcp dport \{ (\d[\d\s,-]*) \} accept\s*$/.exec(line)?.[1];
      if (set && rulePortsTake(set, port)) return true;
      // A port set opens and closes on its own line, so only the table's and its chains' braces move the depth.
      depth += (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);
      continue;
    }
    const range =
      /^\s*ip46tables -A nixos-fw -p tcp --dport (\d+(?::\d+)?) -j nixos-fw-accept\s*$/.exec(
        line,
      )?.[1];
    if (range && rulePortsTake(range.replace(":", "-"), port)) return true;
  }
  return false;
}

function readable(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function runProgram(
  program: string,
  args: readonly string[],
): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(program, [...args], { env: hostEnv(), timeout: 5_000 }, (error, stdout) =>
      resolve({ ok: !error, output: String(stdout).trim() }),
    );
  });
}

/**
 * What Windows' own firewall policy says, as `WINDOWS_FIREWALL_SCRIPT` reads
 * it through `HNetCfg.FwPolicy2`, which any user may read: each network
 * profile in use now, and each enabled incoming TCP rule that names this
 * app's program or no program at all.
 */
export type WindowsFirewallReading = {
  profiles: { bit: number; enabled: boolean; blockAll: boolean; defaultBlock: boolean }[];
  rules: { app: boolean; ports: string; allow: boolean; profiles: number }[];
};

const PROFILE_NAMES: readonly [number, "domain" | "private" | "public"][] = [
  [1, "domain"],
  [2, "private"],
  [4, "public"],
];

/** Whether a rule's local ports, such as `*`, `47623` or `47000-48000,5000`, take `port`. */
export function rulePortsTake(ports: string, port: number): boolean {
  return ports
    .split(",")
    .map((part) => part.trim())
    .some((part) => {
      if (part === "*" || part === "") return true;
      const range = /^(\d+)-(\d+)$/.exec(part);
      if (range) return Number(range[1]) <= port && port <= Number(range[2]);
      return /^\d+$/.test(part) && Number(part) === port;
    });
}

/**
 * Whether Windows Defender Firewall keeps devices out of this Windows home
 * (docs/devices.md, "A home's firewall"), from a reading of its policy. A
 * profile in use keeps them out while it is on and blocks every incoming
 * connection, while a rule blocks this app or the port - which wins over any
 * rule that allows it - or while nothing allows it and the profile blocks
 * what no rule allows, as it does unless someone changed it. Windows asks
 * the person when this app first listens, and writes a rule from their
 * answer: allowing where they let it in, blocking where they did not.
 */
export function windowsFirewallFrom(
  reading: WindowsFirewallReading,
  port: number,
  program: string,
): WindowsFirewall | null {
  const keepOut: ("domain" | "private" | "public")[] = [];
  let blockRule = false;
  let blockAll = false;
  for (const profile of reading.profiles) {
    if (!profile.enabled) continue;
    const name = PROFILE_NAMES.find(([bit]) => bit === profile.bit)?.[1];
    if (!name) continue;
    const rules = reading.rules.filter(
      (rule) => (rule.profiles & profile.bit) !== 0 && rulePortsTake(rule.ports, port),
    );
    const blocked = rules.some((rule) => !rule.allow);
    if (profile.blockAll || blocked || (profile.defaultBlock && !rules.some((rule) => rule.allow)))
      keepOut.push(name);
    blockAll ||= profile.blockAll;
    blockRule ||= rules.some((rule) => !rule.allow && rule.app);
  }
  if (keepOut.length === 0) return null;
  return { name: "windows", port, program, profiles: keepOut, blockRule, blockAll };
}

/** One list from PowerShell's JSON, which writes a list of one as the item and none as nothing. */
function listOf(value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function readWindowsFirewall(output: string): WindowsFirewallReading | null {
  let said: unknown;
  try {
    said = JSON.parse(output.trim());
  } catch {
    return null;
  }
  if (!said || typeof said !== "object") return null;
  const { profiles, rules } = said as { profiles?: unknown; rules?: unknown };
  const profileList = listOf(profiles).filter(
    (each): each is WindowsFirewallReading["profiles"][number] =>
      !!each &&
      typeof (each as { bit?: unknown }).bit === "number" &&
      typeof (each as { enabled?: unknown }).enabled === "boolean" &&
      typeof (each as { blockAll?: unknown }).blockAll === "boolean" &&
      typeof (each as { defaultBlock?: unknown }).defaultBlock === "boolean",
  );
  const ruleList = listOf(rules).filter(
    (each): each is WindowsFirewallReading["rules"][number] =>
      !!each &&
      typeof (each as { app?: unknown }).app === "boolean" &&
      typeof (each as { ports?: unknown }).ports === "string" &&
      typeof (each as { allow?: unknown }).allow === "boolean" &&
      typeof (each as { profiles?: unknown }).profiles === "number",
  );
  return { profiles: profileList, rules: ruleList };
}

/**
 * Reads Windows' firewall policy as any user may: the profiles in use, and
 * the enabled incoming TCP rules that name this app's program or none. A
 * rule for a service, or for another program, never lets this app in.
 */
export const WINDOWS_FIREWALL_SCRIPT = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}
$program = ($env:INFINITARY_FIREWALL_PROGRAM).ToLowerInvariant()
$policy = New-Object -ComObject HNetCfg.FwPolicy2
$current = $policy.CurrentProfileTypes
$profiles = @()
foreach ($bit in 1, 2, 4) {
  if (($current -band $bit) -eq 0) { continue }
  $profiles += [pscustomobject]@{
    bit = $bit
    enabled = [bool]$policy.FirewallEnabled($bit)
    blockAll = [bool]$policy.BlockAllInboundTraffic($bit)
    defaultBlock = ($policy.DefaultInboundAction($bit) -eq 0)
  }
}
$rules = @()
foreach ($rule in $policy.Rules) {
  if ($rule.Direction -ne 1 -or -not $rule.Enabled) { continue }
  if ($rule.Protocol -ne 6 -and $rule.Protocol -ne 256) { continue }
  if ($rule.serviceName) { continue }
  $app = [string]$rule.ApplicationName
  if ($app -and [Environment]::ExpandEnvironmentVariables($app).ToLowerInvariant() -ne $program) { continue }
  $rules += [pscustomobject]@{
    app = [bool]$app
    ports = [string]$rule.LocalPorts
    allow = ($rule.Action -eq 1)
    profiles = [int]$rule.Profiles
  }
}
ConvertTo-Json -Compress -Depth 4 -InputObject ([pscustomobject]@{ profiles = $profiles; rules = $rules })
`;

/**
 * Whether Windows Defender Firewall may keep devices out of this Windows
 * home, read through Windows' own PowerShell; null when it does not, or when
 * the reading failed: a firewall it cannot read is never said to keep
 * devices out.
 */
export async function windowsFirewallKeepsOut(
  port: number,
  program: string,
  run: FirewallRun = runProgramWith({ INFINITARY_FIREWALL_PROGRAM: program }),
): Promise<WindowsFirewall | null> {
  const ran = await run(windowsPowerShell(), [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-EncodedCommand",
    encodedCommand(WINDOWS_FIREWALL_SCRIPT),
  ]);
  const reading = ran.ok ? readWindowsFirewall(ran.output) : null;
  return reading ? windowsFirewallFrom(reading, port, program) : null;
}

function runProgramWith(env: NodeJS.ProcessEnv): FirewallRun {
  return (program, args) =>
    new Promise((resolve) => {
      execFile(
        program,
        [...args],
        {
          env: { ...windowsPowerShellEnv(hostEnv(), program), ...env },
          timeout: 20_000,
          windowsHide: true,
        },
        (error, stdout) => resolve({ ok: !error, output: String(stdout).trim() }),
      );
    });
}

/**
 * This computer's own look at its firewall at the connection's port: a
 * Linux computer's or a Windows PC's; none on a Mac, whose firewall asks its
 * person instead.
 */
export function ownFirewallLook(): (() => Promise<HomeFirewall | null>) | undefined {
  const platform = hostPlatform();
  if (platform === "linux") return () => firewallKeepsOut({ port: CONNECTION_PORT });
  if (platform === "win32") return () => windowsFirewallKeepsOut(CONNECTION_PORT, process.execPath);
  return undefined;
}

/**
 * A Linux computer's own look at its firewall at the browser door's port
 * (docs/browser-door.md), beside `ownFirewallLook`. None on a Mac, which
 * asks its person, nor on a Windows PC, whose one line to run
 * (`windowsFirewallWay`) opens the connection's port alone.
 */
export function ownBrowserFirewallLook(): BrowserFirewallLook | undefined {
  if (hostPlatform() !== "linux") return undefined;
  return (port, tailscaleRulesOff) => firewallKeepsOut({ port, tailscaleRulesOff });
}
