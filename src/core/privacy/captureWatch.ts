import { basename } from "node:path";
import { CAPTURE_DEVICES, type CaptureDevice, captureDeviceOf } from "@shared/captureDevices";
import type { CaptureStop } from "@shared/load";
import { inCrewShell } from "../placed/loopbackCaller";
import { ProcessAttribution, type ProcessReading, readProcesses } from "../placed/processResources";
import { type ProcessGroupOwner, processRoots } from "../placed/processRoots";
import type { ShellGroups } from "../placed/shellGroups";
import {
  type PrivacyAnswer,
  type PrivacyLogLine,
  type PrivacyLogRun,
  readPrivacyLogLine,
  systemProcessReader,
  type TaskPlace,
  taskOfProcess,
} from "./privacyLog";

/**
 * Stops a crewmate's program that opens the microphone or the camera on a Mac, or asks macOS for it
 * (docs/macos-privacy.md, "A crewmate's program, the microphone and the
 * camera"). macOS gives a permission to a whole app and holds Infinitary
 * responsible for every program it starts, so the yes a person gave for
 * dictation, calls and cards would let any of them record without a question.
 *
 * The watch hears of an opening from macOS's log, so it acts after the
 * device has opened, never before. macOS logs a program's own question for
 * access the same way as an opening, so a program that asks is stopped too,
 * though it has opened nothing. A request that only asks whether the
 * permission is held (`preflight=yes`, which every browser makes as it
 * starts) is passed over, except the one macOS's camera service makes about
 * a program as its pictures start (`checkedAsItOpens`): macOS logs no other
 * line for that opening once the permission is held.
 */

/** How long a stop stays in the readings, so a home that missed a few still reads it. */
export const CAPTURE_STOP_KEEP_MS = 10 * 60_000;
/** The most stops one reading carries, newest kept (`captureStopSchema`). */
export const CAPTURE_STOPS_MAX = 50;
/**
 * How long a held program waits for macOS's answer, which comes about 10 ms
 * after the request; none by then means macOS is asking a person.
 */
export const ANSWER_WAIT_MS = 500;
/** How long naming a held program's task may take before it is stopped unnamed. */
export const NAMING_LIMIT_MS = 3_000;

/**
 * Chromium's switch for a made-up microphone and camera, bare or with a value
 * (`=device-count=2`), which its audio helper carries too. macOS logs a real request for it all the same, though nothing
 * is taken in, so a crewmate's test of a voice feature would fail. A
 * program that carries the switch on purpose goes on as well.
 */
const MADE_UP_DEVICE_SWITCH = /(?:^|\s)--use-fake-device-for-media-stream(?:=|\s|$)/;

const PROGRAM_NAME_MAX = 200;

/** Names this run of the app, so two runs' stops never share an id. */
const RUN = Date.now().toString(36);

type Opening = {
  device: CaptureDevice;
  check: boolean;
  answer: Promise<PrivacyAnswer>;
  answered: (answer: PrivacyAnswer) => void;
};
type Kept = Omit<CaptureStop, "agoMs"> & { at: number };

export type CaptureWatchOptions = {
  /** The app's process, which macOS names as responsible for the programs it starts. */
  self: number;
  /** The app's own bundle, ending in `/`; its helpers there open the devices for dictation, calls and cards. */
  ownBundle: string | undefined;
  processes: () => Promise<ProcessReading[] | null>;
  /** One program's parent, read alone when `processes` could not be. */
  parentOf: (pid: number) => Promise<number | undefined>;
  /** Browsers the app runs itself, where a site opens a device only on a person's yes (`addOwnBrowser`). */
  ownBrowsers?: () => ReadonlySet<number>;
  /** One program's command line, or undefined when it cannot be read. */
  commandOf: (pid: number) => Promise<string | undefined>;
  taskOf: (pid: number, rows: readonly ProcessReading[]) => Promise<string | undefined>;
  signal?: (pid: number, signal: "SIGSTOP" | "SIGCONT" | "SIGKILL") => void;
  /** Hears that a stop joined the reading, which nobody may be asking for. */
  onStop?: () => void;
  now?: () => number;
  run?: string;
};

export class CaptureWatch {
  private readonly openings = new Map<string, Opening>();
  /** Programs being judged, by device: one opening makes several requests within a few milliseconds. */
  private readonly judging = new Set<string>();
  /** Programs paused (SIGSTOP) and not yet let go or ended. */
  private readonly held = new Set<number>();
  private kept: Kept[] = [];
  private sequence = 0;

  constructor(private readonly options: CaptureWatchOptions) {}

  /** What the computer's load reading carries: the stops of the last ten minutes. */
  reading(): CaptureStop[] {
    const now = this.now();
    this.kept = this.kept.filter((stop) => now - stop.at <= CAPTURE_STOP_KEEP_MS);
    return this.kept
      .slice(-CAPTURE_STOPS_MAX)
      .map(({ at, ...stop }) => ({ ...stop, agoMs: Math.max(0, now - at) }));
  }

  heard(text: string): void {
    const line = readPrivacyLogLine(text);
    if (line) void this.read(line);
  }

  /** Ends every program still paused, which nothing would ever let go once the app is gone. */
  stop(): void {
    this.openings.clear();
    for (const pid of this.held) this.send(pid, "SIGKILL");
  }

  /** The log reader ended: no open request's later lines will be heard. */
  unheard(): void {
    this.openings.clear();
  }

  private async read(line: PrivacyLogLine): Promise<void> {
    if (line.kind === "prompting") return;
    if (line.kind === "context") {
      const device = captureDeviceOf(line.service);
      if (!device || (line.preflight && !CAPTURE_DEVICES[device].checkedAsItOpens)) return;
      let answered: Opening["answered"] = () => {};
      const answer = new Promise<PrivacyAnswer>((done) => {
        answered = done;
      });
      this.openings.set(line.request, { device, check: line.preflight, answer, answered });
      return;
    }
    const opening = this.openings.get(line.request);
    if (!opening) return;
    if (line.kind === "result") {
      opening.answered(line.answer);
      this.openings.delete(line.request);
      return;
    }
    if (!startedHere(line, this.options) || (opening.check && line.asksItself)) {
      this.openings.delete(line.request);
      return;
    }
    const judged = `${line.accessing} ${opening.device}`;
    if (this.judging.has(judged)) return;
    this.judging.add(judged);
    try {
      await this.opened(line.accessing, line.program, opening);
    } finally {
      this.judging.delete(judged);
    }
    // One pause covers every device a program opens, so the last one judged lets it go.
    const judging = [...this.judging].some((other) => other.startsWith(`${line.accessing} `));
    if (!judging && this.held.has(line.accessing)) this.send(line.accessing, "SIGCONT");
  }

  /**
   * The program is held (SIGSTOP) before anything is read, so it takes in no
   * more sound or pictures while its task is found, which needs it alive. A program from
   * the app's own bundle is read first instead, so dictation and a card's camera never pause.
   * One still held when this returns goes on.
   */
  private async opened(pid: number, path: string | undefined, opening: Opening): Promise<void> {
    const { ownBundle } = this.options;
    const bundled = Boolean(ownBundle && path?.startsWith(ownBundle));
    if (!bundled && !this.send(pid, "SIGSTOP")) return;
    const rows = await this.options.processes().catch(() => null);
    const row = rows?.find((each) => each.pid === pid);
    const above = await this.above(pid, rows);
    const naming = this.options.taskOf(pid, rows ?? []).catch(() => undefined);
    // The app's own helper is its direct child and no task's; a crewmate may run the same file.
    if (bundled && (!above.length || (above[0] === this.options.self && !(await naming)))) return;
    if (bundled && !this.send(pid, "SIGSTOP")) return;
    if (rows && (!row || row.exited)) {
      this.held.delete(pid);
      return;
    }
    const browsers = this.options.ownBrowsers?.();
    if (browsers && [pid, ...above].some((each) => browsers.has(each))) return;
    const command = await this.options.commandOf(pid).catch(() => undefined);
    if (command && MADE_UP_DEVICE_SWITCH.test(command)) return;
    if ((await within(opening.answer, ANSWER_WAIT_MS)) === "refused") return;
    const taskId = await within(naming, NAMING_LIMIT_MS);
    this.send(pid, "SIGKILL");
    this.keep(opening.device, basename(path ?? "").slice(0, PROGRAM_NAME_MAX), taskId);
  }

  /** The programs above one, nearest first, up to the app: from the table, or read one at a time without it. */
  private async above(pid: number, rows: readonly ProcessReading[] | null): Promise<number[]> {
    const parents = rows && new Map(rows.map((row) => [row.pid, row.parent]));
    const above: number[] = [];
    for (let at = pid; at > 1 && at !== this.options.self; ) {
      const parent = parents
        ? parents.get(at)
        : await this.options.parentOf(at).catch(() => undefined);
      if (parent === undefined || above.includes(parent)) break;
      above.push(parent);
      at = parent;
    }
    return above;
  }

  /** False when the program is already gone. */
  private send(pid: number, signal: "SIGSTOP" | "SIGCONT" | "SIGKILL"): boolean {
    if (pid <= 1) return false;
    if (signal === "SIGSTOP") this.held.add(pid);
    else this.held.delete(pid);
    try {
      (this.options.signal ?? process.kill)(pid, signal);
      return true;
    } catch {
      this.held.delete(pid);
      return false;
    }
  }

  /**
   * A program started again in a loop is stopped every time and told of
   * once, until ten minutes pass.
   */
  private keep(device: CaptureDevice, program: string, taskId: string | undefined): void {
    const again = this.reading().some(
      (stop) => stop.taskId === taskId && stop.device === device && stop.program === program,
    );
    if (again) return;
    this.sequence += 1;
    this.kept.push({
      id: `${this.options.run ?? RUN}-${this.sequence}`,
      ...(taskId ? { taskId } : {}),
      device,
      program,
      at: this.now(),
    });
    this.options.onStop?.();
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}

/** What `answer` settles to, or undefined once `ms` pass. */
async function within<T>(answer: Promise<T>, ms: number): Promise<T | undefined> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((done) => {
    limit = setTimeout(() => done(undefined), ms);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(limit);
  }
}

/**
 * Whether the app started the program. Once the background app that did has
 * ended, as at an update, macOS holds the program responsible for itself and
 * still names the app's file as what started it.
 */
export function startedHere(
  line: Extract<PrivacyLogLine, { kind: "attribution" }>,
  { self, ownBundle }: { self: number; ownBundle: string | undefined },
): boolean {
  if (line.accessing === self) return false;
  if (line.responsible === self) return true;
  return Boolean(
    ownBundle &&
      line.responsible === line.accessing &&
      line.startedBy?.startsWith(ownBundle) &&
      !line.program?.startsWith(ownBundle),
  );
}

/** `/Applications/Infinitary.app/` for a program inside that app, or undefined for one in no app. */
export function bundleOf(program: string): string | undefined {
  return /^.*?\.app\//.exec(program)?.[0];
}

/**
 * The microphone and camera watch of one computer, the same on the home and on a Mac
 * that runs work for it: the log it hears, and how a program's task is found.
 */
export function startCaptureWatch(options: {
  log: PrivacyLogRun;
  shellGroups: Pick<ShellGroups, "of">;
  places: () => readonly TaskPlace[];
  onStop?: () => void;
  execPath?: string;
}): { reading: () => CaptureStop[]; stop: () => void } {
  const watch = new CaptureWatch({
    self: process.pid,
    ownBundle: bundleOf(options.execPath ?? process.execPath),
    processes: readProcesses,
    parentOf: systemProcessReader.parent,
    commandOf: systemProcessReader.command,
    ownBrowsers: () => processRoots.readOwnBrowsers(),
    ...(options.onStop ? { onStop: options.onStop } : {}),
    taskOf: (pid, rows) => taskOfProgram(pid, rows, options),
  });
  const running = options.log({ line: (text) => watch.heard(text), ended: () => watch.unheard() });
  return {
    reading: () => watch.reading(),
    stop: () => {
      running.stop();
      watch.stop();
    },
  };
}

/** A program's task, by what the app started, else by the folder it or a program above it works in. */
export async function taskOfProgram(
  pid: number,
  rows: readonly ProcessReading[],
  options: { shellGroups: Pick<ShellGroups, "of">; places: () => readonly TaskPlace[] },
): Promise<string | undefined> {
  return (
    ownerIn(pid, rows, processRoots.read(), processRoots.readGroups(), options.shellGroups) ??
    (await taskOfProcess(pid, {
      reader: systemProcessReader,
      self: process.pid,
      places: options.places(),
    }))
  );
}

/**
 * The task a program was started for, by what the app itself started: the
 * program or one above it, its declared group, or the crewmate shell whose
 * group it is still in after that shell ended. No working folder is needed,
 * so a program that moved elsewhere is still named.
 */
export function ownerIn(
  pid: number,
  rows: readonly ProcessReading[],
  roots: ReadonlyMap<number, string>,
  groups: ReadonlyMap<number, ProcessGroupOwner>,
  shells: Pick<ShellGroups, "of">,
): string | undefined {
  const owner = new ProcessAttribution().owners([...rows], roots, groups).get(pid);
  if (owner) return owner;
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const row = byPid.get(pid);
  const inShell = row && inCrewShell(row, byPid, (group) => shells.of(group));
  return inShell ? shells.of(row.group)?.owner : undefined;
}
