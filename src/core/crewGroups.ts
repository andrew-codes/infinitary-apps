import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { hostEnv } from "./hostEnv";
import { hostPlatform } from "./platform";

/**
 * On Linux, where the person's own systemd runs and hands the memory controller
 * to them, each program the app starts for a task runs in a group of its own:
 * a transient scope in that task's slice, inside one crew slice (#480, INF-11789's
 * plan, part 2). The app's own processes, and the first mate's model client, stay
 * in the app's group outside it.
 *
 *   infinitary.slice                 CPUWeight
 *   └ infinitary-crew.slice          CPUWeight, MemoryHigh, MemoryMax, MemorySwapMax
 *     └ infinitary-crew-<task>.slice  one per task, its programs' memory counted together
 *       └ infinitary-task-<task>-<n>.scope   one per program the app started
 *
 * Where systemd-oomd watches the person's session for memory pressure (Ubuntu's
 * default), it watches the crew slice too, at a lower limit (`watchCrewPressure`):
 * otherwise it picks among the app's group and the crew's by what the kernel
 * scanned last, and that is often the app (#759).
 *
 * The crew slice runs at a lower processor weight, Linux's counterpart of the
 * Mac's below-the-UI clamp (`atUtilityQos`), and holds every task program under
 * one memory ceiling: the computer's memory less a reserve for the app and the
 * desktop (`crewCeiling`). At 90% of it the kernel slows the crew's programs
 * rather than stopping one; only once that fails does it stop one, inside the
 * crew. A scope carries `OOMPolicy=continue` where systemd takes it (253 and
 * later; an older one already behaves so), so a stopped program leaves its
 * task's other programs running.
 *
 * Without a user systemd that delegates memory (a container, WSL without
 * systemd, an older system), or when systemd refuses the slice or a scope at
 * startup, nothing here applies and part 1's higher out-of-memory score alone
 * keeps the app running (`asTaskProgram`).
 */

export const CREW_SLICE = "infinitary-crew.slice";
const CREW_PARENT_SLICE = "infinitary.slice";
/** Below the default 100 every other user slice and service runs at. */
export const CREW_CPU_WEIGHT = 20;
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
/** The least kept back for the app and the desktop, and the least share of memory. */
export const RESERVE_FLOOR_BYTES = 1.5 * GIB;
export const RESERVE_SHARE = 0.2;
/** What the desktop and the person's other programs need beside the app's own peak. */
export const DESKTOP_RESERVE_BYTES = 1 * GIB;
/** The share of the ceiling where the kernel starts slowing the crew's programs. */
export const HIGH_SHARE = 0.9;
/**
 * Swap the crew may use, as a share of its ceiling: enough to page out idle task
 * memory, never enough that a runaway fills swap and stalls the computer for
 * minutes before anything is stopped (#759's comment, about 12 minutes).
 */
export const SWAP_SHARE = 1 / 8;
/**
 * The most of memory the app's own share of the reserve may claim, so a
 * ceiling sized from a growing app never comes down far enough to stop every
 * task program rather than one.
 */
export const APP_RESERVE_MAX_SHARE = 0.5;
/** A reserve that grew by less than this leaves the slice as it is. */
export const RESERVE_STEP_BYTES = 64 * MIB;
/**
 * The crew slice's memory pressure limit, as a share of the lowest one
 * systemd-oomd holds the person's session to: 25% under Ubuntu's 50%.
 *
 * Too high, and the session's own limit makes the pick. systemd-oomd acts on a group after 20 seconds
 * above its limit, but skips one whose memory was last scanned over 30 seconds
 * ago, and the kernel stops scanning a runaway once its swap share is full. So
 * the crew has to pass its limit within 10 seconds of that. A crew stalled for
 * just the session's limit passes half of it in 7 seconds and four fifths in
 * 16, the kernel's average being over 10.
 *
 * Too low, and a second task's program is stopped after the runaway is gone:
 * systemd-oomd acts again after 15 seconds, when that average has only come
 * down to about 21% (docs/helper/memory-guard.md).
 */
export const OOMD_LIMIT_SHARE = 0.5;

export type CrewCeiling = {
  /** Installed memory, or the lower limit of a container or slice above the person's systemd. */
  totalBytes: number;
  reserveBytes: number;
  ceilingBytes: number;
  highBytes: number;
  swapMaxBytes: number;
};

/**
 * The crew's ceiling on a computer with `totalBytes` of memory whose app has
 * measured `appPeakBytes` at most: the computer's memory less a reserve of the
 * larger of 1.5 GiB, a fifth of memory, or the app's peak with room for the
 * desktop beside it, that last share never past half of memory (INF-11789,
 * the captain's "Hold them at a ceiling").
 */
export function crewCeiling(totalBytes: number, appPeakBytes = 0): CrewCeiling {
  const appShare = Math.min(
    appPeakBytes + DESKTOP_RESERVE_BYTES,
    totalBytes * APP_RESERVE_MAX_SHARE,
  );
  const reserveBytes = Math.ceil(
    Math.max(RESERVE_FLOOR_BYTES, totalBytes * RESERVE_SHARE, appShare),
  );
  const ceilingBytes = Math.max(0, Math.floor(totalBytes - reserveBytes));
  return {
    totalBytes,
    reserveBytes,
    ceilingBytes,
    highBytes: Math.floor(ceilingBytes * HIGH_SHARE),
    swapMaxBytes: Math.floor(ceilingBytes * SWAP_SHARE),
  };
}

/** The properties the crew slice carries, as `systemctl set-property` takes them. */
export function crewSliceProperties(ceiling: CrewCeiling): string[] {
  return [
    `CPUWeight=${CREW_CPU_WEIGHT}`,
    `MemoryHigh=${ceiling.highBytes}`,
    `MemoryMax=${ceiling.ceilingBytes}`,
    `MemorySwapMax=${ceiling.swapMaxBytes}`,
  ];
}

/**
 * A task's word in unit names. A dash in a slice's name makes a level of
 * nesting, so only letters, digits and underscores pass as they are; any other
 * owner is named by a digest of it.
 */
export function ownerWord(owner: string): string {
  if (/^[A-Za-z0-9_]{1,64}$/.test(owner)) return owner;
  let hash = 0x811c9dc5;
  for (const char of owner) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return `x${hash.toString(16).padStart(8, "0")}`;
}

export function taskSlice(owner: string): string {
  return `infinitary-crew-${ownerWord(owner)}.slice`;
}

export type CrewGroupsOff =
  | "not-linux"
  | "no-user-systemd"
  | "memory-not-delegated"
  | "no-systemd-run"
  | "slice-refused"
  | "scope-refused";

export type CrewGroups =
  | ({
      kind: "on";
      /** The crew slice's folder in the cgroup file system. */
      crewFolder: string;
      /** The app's own group's folder, whose memory sizes the reserve. */
      appFolder?: string;
      systemdRun: string;
      runtimeDir: string;
      /** Whether systemd takes OOMPolicy on a scope; before version 253 it refuses. */
      oomPolicy: boolean;
    } & CrewCeiling)
  | { kind: "off"; why: CrewGroupsOff };

/** What the detection reads and runs; tests and the lab give their own. */
export type CrewHost = {
  platform: NodeJS.Platform;
  uid: number;
  env: NodeJS.ProcessEnv;
  read: (path: string) => string | undefined;
  exists: (path: string) => boolean;
  run: (
    file: string,
    args: string[],
    env: NodeJS.ProcessEnv,
  ) => Promise<{ ok: boolean; out: string }>;
};

const CGROUP_ROOT = "/sys/fs/cgroup";

const localHost = (): CrewHost => ({
  platform: hostPlatform(),
  uid: process.getuid?.() ?? -1,
  env: hostEnv(),
  read: (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  },
  exists: existsSync,
  run: (file, args, env) =>
    new Promise((resolve) => {
      execFile(file, args, { env, timeout: 10_000, encoding: "utf8" }, (error, stdout) =>
        resolve({ ok: !error, out: stdout }),
      );
    }),
});

let current: CrewGroups = { kind: "off", why: "not-linux" };
let starting: Promise<CrewGroups> | undefined;

/** The groups as the last start found them; off until one has finished. */
export function crewGroups(): CrewGroups {
  return current;
}

/** The crew's memory ceiling where the groups are on, which the heavy-run line keeps to. */
export function crewCeilingBytes(): number | undefined {
  return current.kind === "on" ? current.ceilingBytes : undefined;
}

/**
 * Finds whether this computer can hold task programs in groups, and sets the
 * crew slice's ceiling. Launches before it finishes, and every launch when it
 * finds no way, start as part 1 alone starts them. One start per process.
 */
export function startCrewGroups(host: CrewHost = localHost()): Promise<CrewGroups> {
  starting ??= detect(host).then((found) => {
    current = found;
    console.info(
      found.kind === "on"
        ? `[crew-groups] on: ceiling ${Math.round(found.ceilingBytes / MIB)} MiB of ${Math.round(found.totalBytes / MIB)} MiB`
        : `[crew-groups] off: ${found.why}`,
    );
    return found;
  });
  return starting;
}

/** Tests only: forget what a start found. */
export function resetCrewGroups(groups: CrewGroups = { kind: "off", why: "not-linux" }): void {
  current = groups;
  starting = undefined;
  appMost = 0;
}

const numberIn = (text: string | undefined): number | undefined => {
  const value = Number(text?.trim());
  return text !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
};

/** `/proc/self/cgroup`'s unified line, `0::<path>`. */
function ownCgroup(host: CrewHost): string | undefined {
  return host
    .read("/proc/self/cgroup")
    ?.split("\n")
    .find((line) => line.startsWith("0::"))
    ?.slice(3)
    .trim();
}

/**
 * The memory the groups below `cgroup` can have: installed memory, or the
 * lowest limit set on the way down to it, such as a container's.
 */
function memoryAbove(host: CrewHost, cgroup: string): number | undefined {
  const kib = host.read("/proc/meminfo")?.match(/^MemTotal:\s+(\d+) kB/m)?.[1];
  let total = kib ? Number(kib) * 1024 : undefined;
  const parts = cgroup.split("/").filter(Boolean);
  for (let depth = 0; depth <= parts.length; depth++) {
    const limit = numberIn(host.read(join(CGROUP_ROOT, ...parts.slice(0, depth), "memory.max")));
    if (limit !== undefined) total = total === undefined ? limit : Math.min(total, limit);
  }
  return total;
}

function findSystemdRun(host: CrewHost): string | undefined {
  const dirs = ["/usr/bin", "/bin", ...(host.env.PATH ?? "").split(delimiter).filter(Boolean)];
  return dirs.map((dir) => join(dir, "systemd-run")).find((path) => host.exists(path));
}

async function detect(host: CrewHost): Promise<CrewGroups> {
  if (host.platform !== "linux") return { kind: "off", why: "not-linux" };
  const runtimeDir = host.env.XDG_RUNTIME_DIR || `/run/user/${host.uid}`;
  // A service or a desktop launch has these; a launch from elsewhere may not.
  const env = { ...host.env, XDG_RUNTIME_DIR: runtimeDir };
  const manager = await host.run(
    "systemctl",
    ["--user", "show", "--property=ControlGroup", "--value"],
    env,
  );
  const managerGroup = manager.ok ? manager.out.trim() : "";
  if (!managerGroup.startsWith("/")) return { kind: "off", why: "no-user-systemd" };
  const delegated = host.read(join(CGROUP_ROOT, managerGroup, "cgroup.subtree_control"));
  if (!delegated?.split(/\s+/).includes("memory"))
    return { kind: "off", why: "memory-not-delegated" };
  const systemdRun = findSystemdRun(host);
  if (!systemdRun) return { kind: "off", why: "no-systemd-run" };
  const totalBytes = memoryAbove(host, managerGroup);
  if (totalBytes === undefined) return { kind: "off", why: "memory-not-delegated" };
  const app = ownCgroup(host);
  const appFolder = app ? join(CGROUP_ROOT, app) : undefined;
  const ceiling = crewCeiling(totalBytes, appMemory(host, appFolder));
  const set = await host.run(
    "systemctl",
    ["--user", "set-property", "--runtime", CREW_SLICE, ...crewSliceProperties(ceiling)],
    env,
  );
  // Processor weight divides time only among siblings, and the crew slice is
  // its parent's only child: the parent carries the weight beside the app's
  // and the desktop's slices.
  const parent = await host.run(
    "systemctl",
    ["--user", "set-property", "--runtime", CREW_PARENT_SLICE, `CPUWeight=${CREW_CPU_WEIGHT}`],
    env,
  );
  if (!set.ok || !parent.ok) return { kind: "off", why: "slice-refused" };
  // One scope started and ended proves every later start can make one. A
  // systemd before 253 refuses OOMPolicy on a scope, and never stops a
  // scope's other programs after one is stopped, so its scopes start without it.
  let oomPolicy = true;
  let probe = await host.run(
    systemdRun,
    [...scopeArgs(CREW_SLICE, "infinitary-probe", true), "true"],
    env,
  );
  if (!probe.ok) {
    oomPolicy = false;
    probe = await host.run(
      systemdRun,
      [...scopeArgs(CREW_SLICE, "infinitary-probe", false), "true"],
      env,
    );
  }
  if (!probe.ok) return { kind: "off", why: "scope-refused" };
  await watchCrewPressure(host, env, managerGroup);
  return {
    kind: "on",
    crewFolder: join(CGROUP_ROOT, managerGroup, CREW_PARENT_SLICE, CREW_SLICE),
    ...(appFolder ? { appFolder } : {}),
    systemdRun,
    runtimeDir,
    oomPolicy,
    ...ceiling,
  };
}

/** What systemd-oomd holds a group to that is watched with no limit of its own, in percent. */
const OOMD_DEFAULT_LIMIT = 60;

/**
 * The lowest memory pressure limit, in percent, systemd-oomd is asked to hold
 * any of the units `systemctl show` answered for to; undefined where none is
 * watched. systemd prints a limit as a share of 2^32, and 0 where none is set.
 */
export function oomdPressureLimit(shown: string): number | undefined {
  const limits = shown.split(/\n\s*\n/).flatMap((unit) => {
    if (!/^ManagedOOMMemoryPressure=kill$/m.test(unit)) return [];
    const set = Number(unit.match(/^ManagedOOMMemoryPressureLimit=(\d+)$/m)?.[1] ?? 0);
    return [set > 0 ? (set / 2 ** 32) * 100 : OOMD_DEFAULT_LIMIT];
  });
  return limits.length > 0 ? Math.min(...limits) : undefined;
}

/**
 * Has systemd-oomd watch the crew slice itself wherever it watches the session
 * around it. Where it watches nothing there the slice stays unwatched, so the
 * app never brings a stop to a computer that had none. A call of its own,
 * whose refusal leaves the ceiling and the groups on; before systemd 250 a
 * person's systemd takes the setting and never tells systemd-oomd.
 *
 * The units are asked rather than `oomctl`: a systemd-oomd that started before
 * its bus policy loaded, as on a fresh install, never answers it, and each call
 * then waits 25 seconds.
 */
async function watchCrewPressure(
  host: CrewHost,
  env: NodeJS.ProcessEnv,
  managerGroup: string,
): Promise<void> {
  const units = ["-.slice", ...managerGroup.split("/").filter(Boolean)];
  const shown = await host.run(
    "systemctl",
    ["show", "--property=ManagedOOMMemoryPressure,ManagedOOMMemoryPressureLimit", "--", ...units],
    env,
  );
  const limit = shown.ok ? oomdPressureLimit(shown.out) : undefined;
  if (limit === undefined) return;
  // Never 0, which systemd reads as no limit of its own.
  const crewLimit = Math.max(1, Math.floor(limit * OOMD_LIMIT_SHARE));
  await host.run(
    "systemctl",
    [
      "--user",
      "set-property",
      "--runtime",
      CREW_SLICE,
      "ManagedOOMMemoryPressure=kill",
      `ManagedOOMMemoryPressureLimit=${crewLimit}%`,
    ],
    env,
  );
}

let appMost = 0;

/**
 * The most anonymous memory the app's own group held at any read so far.
 * Page cache from git and file reads in that group stays out: the kernel
 * reclaims it, yet `memory.peak` keeps it, which would lower the ceiling for good.
 */
function appMemory(host: CrewHost, appFolder: string | undefined): number {
  const anon = appFolder
    ? host.read(join(appFolder, "memory.stat"))?.match(/^anon (\d+)$/m)?.[1]
    : undefined;
  appMost = Math.max(appMost, anon ? Number(anon) : 0);
  return appMost;
}

/**
 * Sizes the reserve again from the app's most memory so far: when the app has grown
 * past what the reserve allowed for, the crew's ceiling comes down. Never
 * raises it. Answers the ceiling now in force.
 */
export async function refreshCrewCeiling(
  host: CrewHost = localHost(),
): Promise<number | undefined> {
  const groups = current;
  if (groups.kind !== "on") return undefined;
  const next = crewCeiling(groups.totalBytes, appMemory(host, groups.appFolder));
  if (next.reserveBytes < groups.reserveBytes + RESERVE_STEP_BYTES) return groups.ceilingBytes;
  const set = await host.run(
    "systemctl",
    ["--user", "set-property", "--runtime", CREW_SLICE, ...crewSliceProperties(next)],
    { ...host.env, XDG_RUNTIME_DIR: groups.runtimeDir },
  );
  if (set.ok && current === groups) current = { ...groups, ...next };
  return crewCeilingBytes();
}

function scopeArgs(slice: string, unit: string, oomPolicy: boolean): string[] {
  return [
    "--user",
    "--scope",
    "--quiet",
    "--collect",
    `--slice=${slice}`,
    `--unit=${unit}`,
    // A program the kernel stops leaves the rest of its scope running.
    ...(oomPolicy ? ["--property=OOMPolicy=continue"] : []),
    "--",
  ];
}

/** A program the app started in a task's group, for naming it when the system holds or stops it. */
export type CrewProgram = { owner: string; program: string; unit: string; started: number };

const MAX_LAUNCHED = 512;
const launched = new Map<string, CrewProgram>();

/** The programs started in groups, newest last, which the memory watch reads. */
export function crewPrograms(): CrewProgram[] {
  return [...launched.values()];
}

/** The memory watch forgets a program once its scope is gone and was read. */
export function forgetCrewProgram(unit: string): void {
  launched.delete(unit);
}

/**
 * The words that start `file args` in the task's group, or undefined where the
 * groups are off. `systemd-run` makes the scope, moves itself into it and execs
 * the program in its place. `runtimeDir` is where `systemd-run` reaches the
 * person's systemd, for a caller whose environment lacks `XDG_RUNTIME_DIR`.
 */
export function inTaskGroup(
  owner: string,
  program: string,
  file: string,
  args: readonly string[],
): { args: string[]; runtimeDir: string } | undefined {
  const groups = current;
  if (groups.kind !== "on") return undefined;
  const unit = `infinitary-task-${ownerWord(owner)}-${randomBytes(4).toString("hex")}`;
  if (launched.size >= MAX_LAUNCHED) {
    const oldest = launched.keys().next().value;
    if (oldest !== undefined) launched.delete(oldest);
  }
  launched.set(unit, { owner, program: program.slice(0, 200), unit, started: Date.now() });
  return {
    args: [
      groups.systemdRun,
      ...scopeArgs(taskSlice(owner), unit, groups.oomPolicy),
      file,
      ...args,
    ],
    runtimeDir: groups.runtimeDir,
  };
}

/** Where a task's slice and a program's scope sit in the cgroup file system. */
export function taskFolder(crewFolder: string, owner: string): string {
  return join(crewFolder, taskSlice(owner));
}

export function scopeFolder(crewFolder: string, program: CrewProgram): string {
  return join(taskFolder(crewFolder, program.owner), `${program.unit}.scope`);
}
