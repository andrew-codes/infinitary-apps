import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { RESOURCE_READ_TIMEOUT_MS } from "@shared/resourceReadTimeout";
import type { ProcessResources } from "@shared/resources";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { programOutput } from "../programThread";
import { execFailure } from "./execFailure";
import { addProgram, type MemorySize } from "./heldMemory";
import { readProcTable } from "./linuxProcesses";
import { addMacFootprints } from "./macFootprints";
import type { ProcessGroupOwner } from "./processRoots";
import { SharedPass } from "./sharedPass";
import { readWindowsProcesses } from "./windowsProcesses";

const exec = promisify(execFile);

export type ProcessReading = {
  pid: number;
  parent: number;
  /** Its process group; on Windows the leader of the smallest job the app put it in, or 0 in none. */
  group: number;
  /**
   * On Windows, the birth of the program the app made lead that job: the
   * group's own identity, whichever program holds the leader's number now.
   */
  groupStarted?: string;
  /**
   * On Windows, each larger job the app keeps that holds the program too,
   * from the innermost out, by its leader and the birth the app kept for that
   * leader: a job the app makes for a program already in a job is made inside
   * it, as a heavy run's is inside its crewmate shell's, and no program leaves either.
   */
  outerGroups?: { group: number; started: string }[];
  started: string;
  /** Wall-clock birth, at the stamp's whole-second precision or finer; absent when unreadable. */
  bornMs?: number;
  cpuMs?: number;
  residentBytes: number;
  /** On a Mac, the kernel's physical footprint (`addMacFootprints`); absent elsewhere or when refused. */
  footprintBytes?: number;
  /**
   * On a Mac with an Apple chip, the time the graphics chip has spent on it
   * (`ResourceSampler`); absent where the chip does not answer, and from every other reader.
   */
  graphicsMs?: number;
  /** A zombie retains its identity but cannot witness a living payload launch. */
  exited?: boolean;
  stopped?: boolean;
};

/**
 * Whether `ancestor` is above `pid` in the table: it started the program,
 * directly or through programs it started. A parent missing from the table
 * breaks the walk, so the answer is unknown.
 */
export function descendsFrom(
  pid: number,
  ancestor: number,
  byPid: ReadonlyMap<number, ProcessReading>,
): boolean | undefined {
  let current = byPid.get(pid);
  if (!current) return undefined;
  const seen = new Set<number>([pid]);
  while (current.parent > 0 && !seen.has(current.parent)) {
    if (current.parent === ancestor) return true;
    seen.add(current.parent);
    const parent = byPid.get(current.parent);
    if (!parent) return undefined;
    current = parent;
  }
  return false;
}

/** A Mac's lstart stamp counts whole seconds, so a birth reads up to one second early; Windows' is finer. */
const BIRTH_STAMP_PRECISION_MS = 1000;

/** ps TIME is cumulative, unlike %CPU's lifetime average on a Mac. */
function cpuTime(text: string): number {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(text);
  if (!match) return Number.NaN;
  return (
    (Number(match[1] ?? 0) * 86400 +
      Number(match[2] ?? 0) * 3600 +
      Number(match[3]) * 60 +
      Number(match[4])) *
    1000
  );
}

/**
 * V8 keeps a piece cut from a text, from 13 characters up, as a pointer into
 * that text, so one birth stamp kept after a pass would hold the pass's whole
 * listing in memory, about 170 KB on a busy Mac. Written out and read back,
 * it is a text of its own.
 */
function ownText(piece: string): string {
  return Buffer.from(piece).toString();
}

/** Metadata only: never ask ps for arguments, environment, paths or usernames. */
export function processesFromPs(text: string): ProcessReading[] | null {
  const rows: ProcessReading[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (!match) return null;
    const birth = match[6] ?? "";
    const state = /\s+([A-Za-z+<>-]+)$/.exec(birth);
    const started = ownText(state ? birth.slice(0, state.index) : birth);
    const row = {
      pid: Number(match[1]),
      parent: Number(match[2]),
      group: Number(match[3]),
      cpuMs: cpuTime(match[4] ?? ""),
      residentBytes: Number(match[5]) * 1024,
      started,
      bornMs: Date.parse(started),
      ...(state?.[1]?.includes("Z") || state?.[1]?.includes("X") ? { exited: true } : {}),
      ...(state?.[1]?.includes("T") || state?.[1]?.includes("t") ? { stopped: true } : {}),
    };
    if (
      !Number.isSafeInteger(row.pid) ||
      row.pid <= 0 ||
      !Number.isSafeInteger(row.residentBytes) ||
      !Number.isFinite(row.cpuMs)
    )
      return null;
    rows.push(Number.isFinite(row.bornMs) ? row : { ...row, bornMs: undefined });
  }
  return rows.length ? rows : null;
}

/** Receipt birth stamps use UTC, independent of the payload shell's timezone.
 * Keep the existing whole-table birth format unchanged for saved group identities. */
export async function readReceiptProcess(pid: number): Promise<ProcessReading | undefined> {
  if (hostPlatform() !== "darwin") return undefined;
  try {
    const listed = await programOutput(
      {
        file: "/bin/ps",
        args: ["-p", String(pid), "-o", "pid=,ppid=,pgid=,time=,rss=,lstart=,stat="],
        env: hostEnv({ LC_ALL: "C", TZ: "UTC" }),
        maxBuffer: 1024 * 1024,
      },
      RESOURCE_READ_TIMEOUT_MS,
    );
    return processesFromPs(listed)?.find((row) => row.pid === pid);
  } catch {
    return undefined;
  }
}

const linuxConfig = new Map<string, Promise<number | undefined>>();

/**
 * A positive whole number of the host's configuration, read once it reads;
 * a failed read is asked again at the next pass, since PAGESIZE decides
 * whether the table can be read at all.
 */
function linuxConfigValue(name: "CLK_TCK" | "PAGESIZE"): Promise<number | undefined> {
  let value = linuxConfig.get(name);
  if (!value) {
    value = exec("getconf", [name], {
      env: hostEnv(),
      encoding: "utf8",
      timeout: RESOURCE_READ_TIMEOUT_MS,
    })
      .then(({ stdout }) => {
        const number = Number(stdout.trim());
        return Number.isSafeInteger(number) && number > 0 ? number : undefined;
      })
      .catch(() => undefined)
      .then((number) => {
        if (number === undefined) linuxConfig.delete(name);
        return number;
      });
    linuxConfig.set(name, value);
  }
  return value;
}

/** /proc/PID/stat uses the host's clock ticks, not ps's whole-second Linux TIME. */
export function linuxProcessTime(
  text: string,
  ticks: number,
): { cpuMs: number; started: string } | undefined {
  const end = text.lastIndexOf(")");
  if (end < 0 || !Number.isFinite(ticks) || ticks <= 0) return undefined;
  const fields = text
    .slice(end + 1)
    .trim()
    .split(/\s+/);
  const user = Number(fields[11]);
  const system = Number(fields[12]);
  const born = fields[19];
  if (
    !Number.isSafeInteger(user) ||
    user < 0 ||
    !Number.isSafeInteger(system) ||
    system < 0 ||
    !born ||
    !/^\d+$/.test(born)
  )
    return undefined;
  return { cpuMs: ((user + system) * 1000) / ticks, started: `linux:${born}` };
}

/**
 * One program's row from its /proc/PID/stat and /proc/PID/statm, with the
 * meanings `ps -axo pid,ppid,pgid,time,rss,lstart,stat` gives: resident pages
 * from statm, as ps reads them (stat's own count can read lower on a recent
 * kernel), at the host's page size; and its birth as the boot-relative tick (`linux:<tick>`),
 * placed on the wall clock through `bootMs`. Without the host's clock ticks
 * its processor time and wall-clock birth are unknown; a stat it cannot parse
 * leaves the program out.
 */
export function linuxProcess(
  pid: number,
  stat: string,
  statm: string,
  pageSize: number,
  ticks: number | undefined,
  bootMs: number | undefined,
): ProcessReading | undefined {
  const end = stat.lastIndexOf(")");
  if (end < 0) return undefined;
  const fields = stat
    .slice(end + 1)
    .trim()
    .split(/\s+/);
  const state = fields[0] ?? "";
  const parent = Number(fields[1]);
  const group = Number(fields[2]);
  const born = fields[19];
  const pages = Number(statm.trim().split(/\s+/)[1]);
  if (
    !Number.isSafeInteger(pid) ||
    pid <= 0 ||
    !Number.isSafeInteger(parent) ||
    parent < 0 ||
    !Number.isSafeInteger(group) ||
    group < 0 ||
    !born ||
    !/^\d+$/.test(born) ||
    !Number.isSafeInteger(pages) ||
    pages < 0
  )
    return undefined;
  const time = ticks === undefined ? undefined : linuxProcessTime(stat, ticks);
  return {
    pid,
    parent,
    group,
    started: `linux:${born}`,
    residentBytes: pages * pageSize,
    ...(time
      ? {
          cpuMs: time.cpuMs,
          ...(bootMs === undefined || ticks === undefined
            ? {}
            : { bornMs: bootMs + (Number(born) * 1000) / ticks }),
        }
      : {}),
    ...(state.includes("Z") || state.includes("X") ? { exited: true } : {}),
    ...(state.includes("T") || state.includes("t") ? { stopped: true } : {}),
  };
}

/**
 * One reading of the process table: its rows, or null when it could not be
 * read, and when it began and ended. A process window is measured between
 * passes from these, not from when a caller asked or heard back, since a
 * shared pass may begin after the caller asked (`SharedPass`).
 */
export type ProcessPass = {
  rows: ProcessReading[] | null;
  /** Monotonic, on `performance.now()`'s scale. */
  began: number;
  ended: number;
  /** Wall clock when it began, which process births compare against. */
  beganWall: number;
  /** Linux only: each readable program's working folder, read in the same pass. */
  folders?: Map<number, string>;
  /** Linux only: each program's name as `stat` lists it, cut at 15 characters. */
  names?: Map<number, string>;
  /** Why `rows` is null, such as `ps timed out at its 5000 ms limit`. */
  failed?: string;
};

/** The program's name from its /proc/PID/stat: the text between the first `(` and the last `)`. */
export function linuxProcessName(stat: string): string | undefined {
  const start = stat.indexOf("(");
  const end = stat.lastIndexOf(")");
  return start >= 0 && end > start ? stat.slice(start + 1, end) : undefined;
}

async function linuxPass(): Promise<ProcessPass> {
  const pageSize = await linuxConfigValue("PAGESIZE");
  const ticks = await linuxConfigValue("CLK_TCK");
  const asked = performance.now();
  const askedWall = Date.now();
  const table = pageSize === undefined ? undefined : await readProcTable(RESOURCE_READ_TIMEOUT_MS);
  if (!table || pageSize === undefined)
    return {
      rows: null,
      began: asked,
      ended: performance.now(),
      beganWall: askedWall,
      failed:
        // i18n-exempt: a reading's cause, printed only by this repository's test runs
        pageSize === undefined ? "getconf PAGESIZE gave no page size" : "/proc could not be read",
    };
  // Linux birth ticks count from boot; /proc/uptime, read as the pass began, places boot on the wall clock.
  const uptime = Number(table.uptime?.split(/\s+/)[0]);
  const bootMs =
    table.uptime !== undefined && Number.isFinite(uptime) && uptime >= 0
      ? table.beganWall - uptime * 1000
      : undefined;
  const rows: ProcessReading[] = [];
  const folders = new Map<number, string>();
  const names = new Map<number, string>();
  for (const [name, stat, statm, cwd] of table.entries) {
    const row = linuxProcess(Number(name), stat, statm, pageSize, ticks, bootMs);
    if (!row) continue;
    rows.push(row);
    if (cwd) folders.set(row.pid, cwd.replace(/ \(deleted\)$/, ""));
    const program = linuxProcessName(stat);
    if (program) names.set(row.pid, program);
  }
  return {
    rows: rows.length ? rows : null,
    // i18n-exempt: a reading's cause, printed only by this repository's test runs
    ...(rows.length ? {} : { failed: "/proc listed no program it could read" }),
    began: table.began,
    ended: table.ended,
    beganWall: table.beganWall,
    folders,
    names,
  };
}

async function psPass(): Promise<{ rows: ProcessReading[] | null; failed?: string }> {
  const began = performance.now();
  try {
    const listed = await programOutput(
      {
        file: "/bin/ps",
        args: ["-axo", "pid=,ppid=,pgid=,time=,rss=,lstart=,stat="],
        env: hostEnv({ LC_ALL: "C" }),
        // Metadata for large process tables; an oversized table stays unknown.
        maxBuffer: 16 * 1024 * 1024,
      },
      RESOURCE_READ_TIMEOUT_MS,
    );
    const rows = processesFromPs(listed);
    // i18n-exempt: a reading's cause, printed only by this repository's test runs
    if (!rows) return { rows, failed: "ps listed a table it could not read" };
    addMacFootprints(rows);
    return { rows };
  } catch (caught) {
    return {
      rows: null,
      // i18n-exempt: a reading's cause, printed only by this repository's test runs
      failed: `ps ${execFailure(caught, RESOURCE_READ_TIMEOUT_MS, performance.now() - began)}`,
    };
  }
}

async function onePass(): Promise<ProcessPass> {
  const platform = hostPlatform();
  if (platform === "linux") return linuxPass();
  const began = performance.now();
  const beganWall = Date.now();
  if (platform === "darwin") {
    const read = await psPass();
    return { ...read, began, ended: performance.now(), beganWall };
  }
  // Windows lists its programs itself; each one's group is the job the app put it in.
  const rows = platform === "win32" ? readWindowsProcesses() : null;
  return {
    rows,
    began,
    ended: performance.now(),
    beganWall,
    // i18n-exempt: a reading's cause, printed only by this repository's test runs
    ...(rows ? {} : { failed: "the system's process list could not be read" }),
  };
}

const passes = new SharedPass<ProcessPass>(onePass, (pass) => ({
  ...pass,
  rows: pass.rows?.map((row) => ({ ...row })) ?? null,
  ...(pass.folders ? { folders: new Map(pass.folders) } : {}),
  ...(pass.names ? { names: new Map(pass.names) } : {}),
}));

/**
 * The process table, shared: a caller receives the next pass that begins
 * after it asked, with every other caller that asked before that pass began.
 */
export function readProcessPass(): Promise<ProcessPass> {
  return passes.read();
}

export async function readProcesses(): Promise<ProcessReading[] | null> {
  return (await readProcessPass()).rows;
}

/** The task whose declared run (`ProcessRoots.addGroup`) the program is in, unless the group's number was reused. */
export function declaredGroupOwner(
  row: ProcessReading,
  byPid: ReadonlyMap<number, ProcessReading>,
  groups: ReadonlyMap<number, ProcessGroupOwner>,
): string | undefined {
  const group = groups.get(row.group);
  const leader = byPid.get(row.group);
  return group && (!leader || leader.group !== row.group || leader.started === group.started)
    ? group.owner
    : undefined;
}

/**
 * Task attribution survives reparenting, but never a changed process birth stamp.
 * A registered root or group decides first; a program outside every such tree
 * belongs to the task whose folder it, or the nearest program above it, works in
 * (`folders`, process number to task, from `folderOwners`).
 */
export class ProcessAttribution {
  private previous = new Map<number, { started: string; owner: string }>();

  owners(
    rows: ProcessReading[],
    roots: ReadonlyMap<number, string>,
    groups: ReadonlyMap<number, ProcessGroupOwner> = new Map(),
    folders: ReadonlyMap<number, string> = new Map(),
  ): Map<number, string> {
    const byPid = new Map(rows.map((row) => [row.pid, row]));
    const owners = new Map<number, string>();
    const ownerOf = (row: ProcessReading): string | undefined => {
      const seen = new Set<number>();
      let current: ProcessReading | undefined = row;
      while (current && !seen.has(current.pid)) {
        seen.add(current.pid);
        const explicit = roots.get(current.pid);
        if (explicit) return explicit;
        const held = this.previous.get(current.pid);
        if (held?.started === current.started) return held.owner;
        current = byPid.get(current.parent);
      }
      const declared = declaredGroupOwner(row, byPid, groups);
      if (declared) return declared;
      // A shell may have exited before this read; its living group members
      // still name the explicit root's group. No unregistered group is guessed.
      const groupRoot = roots.get(row.group);
      if (groupRoot) return groupRoot;
      // A program its task's shell left behind is reparented out of the tree
      // but still works in the task's folder.
      seen.clear();
      for (
        let at: ProcessReading | undefined = row;
        at && at.pid > 1 && !seen.has(at.pid);
        at = byPid.get(at.parent)
      ) {
        seen.add(at.pid);
        const owner = folders.get(at.pid);
        if (owner) return owner;
      }
      return undefined;
    };
    for (const row of rows) {
      const owner = ownerOf(row);
      if (owner && owner !== "firstmate") owners.set(row.pid, owner);
    }
    this.previous = new Map(
      rows.flatMap((row) => {
        const owner = owners.get(row.pid);
        return owner ? [[row.pid, { started: row.started, owner }] as const] : [];
      }),
    );
    return owners;
  }
}

/** New, or reborn under a reused number, since the first reading. */
function bornInWindow(row: ProcessReading, firstAt: number | undefined): boolean {
  return (
    firstAt !== undefined &&
    row.bornMs !== undefined &&
    row.bornMs + BIRTH_STAMP_PRECISION_MS > firstAt
  );
}

/**
 * Every process contributes once (`addProgram`); neither memory figure is unique physical memory.
 * A process born at or after the first reading (`firstAt`, wall-clock ms) did all its
 * work inside the window, so its whole processor time counts. One missing from the first
 * reading that was born earlier, or with no readable birth, leaves its task's use unknown.
 * Graphics use is counted the same way, as a share of the chip.
 */
export function processResources(
  first: ProcessReading[],
  last: ProcessReading[],
  owners: ReadonlyMap<number, string>,
  elapsedMs: number,
  firstAt?: number,
): ProcessResources {
  const before = new Map(first.map((row) => [row.pid, row]));
  type Group = MemorySize & {
    processCount: number;
    cpuCores?: number;
    graphicsFraction?: number;
  };
  const groups = new Map<string, Group>();
  const unknown = new Set<string>();
  const graphicsUnknown = new Set<string>();
  /** What a program spent in the window; undefined when it cannot be known. */
  const spent = (row: ProcessReading, key: "cpuMs" | "graphicsMs"): number | undefined => {
    const now = row[key];
    const previous = before.get(row.pid);
    if (now === undefined || elapsedMs <= 0) return undefined;
    if (previous?.started !== row.started) return bornInWindow(row, firstAt) ? now : undefined;
    const then = previous[key];
    return then === undefined ? undefined : now - then;
  };
  for (const row of last) {
    const owner = owners.get(row.pid) ?? "";
    const group = groups.get(owner) ?? { processCount: 0, residentBytes: 0, cpuCores: 0 };
    group.processCount++;
    addProgram(group, row);
    const cpu = spent(row, "cpuMs");
    if (cpu === undefined || cpu < 0) unknown.add(owner);
    else group.cpuCores = (group.cpuCores ?? 0) + cpu / elapsedMs;
    const graphics = spent(row, "graphicsMs");
    if (graphics === undefined) graphicsUnknown.add(owner);
    // The driver forgets a connection's time once its program closes it, so a total can fall.
    else group.graphicsFraction = (group.graphicsFraction ?? 0) + Math.max(0, graphics) / elapsedMs;
    groups.set(owner, group);
  }
  for (const owner of unknown) {
    const group = groups.get(owner);
    if (group) delete group.cpuCores;
  }
  for (const owner of graphicsUnknown) delete groups.get(owner)?.graphicsFraction;
  // Work the chip overlaps, or finishes just inside the window, can add up past the whole of it.
  for (const group of groups.values())
    if (group.graphicsFraction !== undefined)
      group.graphicsFraction = Math.min(1, group.graphicsFraction);
  return {
    status: "sampled",
    processCount: last.length,
    tasks: [...groups].flatMap(([taskId, group]) => (taskId ? [{ taskId, ...group }] : [])),
    other: groups.get("") ?? { processCount: 0, residentBytes: 0, cpuCores: 0 },
  };
}
