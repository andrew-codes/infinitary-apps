import { readdir, readFile } from "node:fs/promises";
import koffi from "koffi";
import {
  endWindowsRun,
  readWindowsRun,
  resumeWindowsRun,
  windowsBirthOf,
} from "../placed/windowsProcesses";
import { hostPlatform } from "../platform";

/**
 * One server as the guard reads and signals it (docs/run.md, "When the
 * system pauses it"), always the process born when the guard began: every
 * reading, wake and end first checks that birth, so a later program under
 * the same number is never touched.
 */
export type ServerProcess = {
  /** `gone` once the process ended; null where the system would not say. */
  read: () => Promise<ServerReading | "gone" | null>;
  /** Lets the system run it again, changing nothing in a server that runs. */
  wake: () => Promise<void>;
  /** Ends it at once, with no word from it. False where it was not signalled. */
  kill: () => Promise<boolean>;
};

export type ServerReading = {
  /** Its processor time at the system's full precision, compared only for equality. */
  used: string;
  /** Whether a signal or a debugger holds it stopped, as a person does. */
  held: boolean;
};

/** The server under `pid` now, or null where its birth cannot be read. */
export async function serverProcess(pid: number): Promise<ServerProcess | null> {
  const platform = hostPlatform();
  if (platform === "win32") return windowsServer(pid);
  const read =
    platform === "darwin" ? macReader(pid) : platform === "linux" ? linuxReader(pid) : null;
  const birth = await read?.();
  if (!read || !birth || birth === "gone") return null;
  const same = async () => {
    const now = await read();
    return now !== null && now !== "gone" && now.birth === birth.birth;
  };
  const signal = async (name: NodeJS.Signals): Promise<boolean> => {
    if (!(await same())) return false;
    try {
      return process.kill(pid, name);
    } catch {
      return false;
    }
  };
  return {
    read: async () => {
      const now = await read();
      if (now === null || now === "gone") return now;
      return now.birth === birth.birth ? { used: now.used, held: now.held } : "gone";
    },
    // This lifts no pause on Linux, which freezes only a whole control group: the app's service
    // keeps the guard in the server's own, frozen with it.
    wake: async () => {
      await signal("SIGCONT");
    },
    kill: () => signal("SIGKILL"),
  };
}

type PosixReading = ServerReading & { birth: string };
type PosixReader = () => Promise<PosixReading | "gone" | null>;

/** `PROC_PIDTBSDINFO` and `struct proc_bsdinfo`'s size and offsets (sys/proc_info.h). */
const PIDTBSDINFO = 3;
const BSDINFO_BYTES = 136;
const BSDINFO = { flags: 0, status: 4, startSeconds: 120, startMicroseconds: 128 } as const;
/** `PROC_FLAG_TRACED`, and `SSTOP`, the state only a stop signal sets: a paused server keeps `SRUN`. */
const FLAG_TRACED = 0x2;
const STATUS_STOPPED = 4;
/** `struct rusage_info_v0`: its user and system time after a 16-byte identifier, with room for later versions. */
const RUSAGE_BYTES = 512;
const RUSAGE = { user: 16, system: 24 } as const;

function macReader(pid: number): PosixReader {
  const lib = koffi.load("/usr/lib/libSystem.B.dylib");
  // i18n-exempt: a native function signature, never shown to a person.
  const pidInfo = lib.func(
    "int proc_pidinfo(int pid, int flavor, uint64_t arg, _Out_ void *buffer, int size)",
  ) as (pid: number, flavor: number, arg: number, buffer: Buffer, size: number) => number;
  // i18n-exempt: a native function signature, never shown to a person.
  const usage = lib.func("int proc_pid_rusage(int pid, int flavor, _Out_ void *buffer)") as (
    pid: number,
    flavor: number,
    buffer: Buffer,
  ) => number;
  return async () => {
    if (ended(pid)) return "gone";
    const info = Buffer.alloc(BSDINFO_BYTES);
    const times = Buffer.alloc(RUSAGE_BYTES);
    if (pidInfo(pid, PIDTBSDINFO, 0, info, BSDINFO_BYTES) !== BSDINFO_BYTES) return null;
    if (usage(pid, 0, times) !== 0) return null;
    return {
      birth: `${info.readBigUInt64LE(BSDINFO.startSeconds)}.${info.readBigUInt64LE(BSDINFO.startMicroseconds)}`,
      used: `${times.readBigUInt64LE(RUSAGE.user)}+${times.readBigUInt64LE(RUSAGE.system)}`,
      held:
        info.readUInt32LE(BSDINFO.status) === STATUS_STOPPED ||
        (info.readUInt32LE(BSDINFO.flags) & FLAG_TRACED) !== 0,
    };
  };
}

function linuxReader(pid: number): PosixReader {
  return async () => {
    try {
      if (ended(pid)) return "gone";
      const stat = await readFile(`/proc/${pid}/stat`, "utf8");
      // The name may hold spaces and brackets, so the fields count from its last bracket.
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const [state, birth] = [fields[0], fields[19]];
      if (!state || !birth) return null;
      if (state === "Z" || state === "X") return "gone";
      const status = await readFile(`/proc/${pid}/status`, "utf8");
      const tracer = /^TracerPid:\s*(\d+)$/m.exec(status)?.[1];
      if (tracer === undefined) return null;
      const threads = (await readdir(`/proc/${pid}/task`)).sort();
      const ran = await Promise.all(
        threads.map(async (thread) => {
          // Nanoseconds the thread has run; `stat` counts whole clock ticks only.
          const schedstat = await readFile(`/proc/${pid}/task/${thread}/schedstat`, "utf8");
          return `${thread}:${schedstat.split(" ")[0]}`;
        }),
      );
      return { birth, used: ran.join(" "), held: /[Tt]/.test(state) || tracer !== "0" };
    } catch {
      return ended(pid) ? "gone" : null;
    }
  };
}

function windowsServer(pid: number): ServerProcess | null {
  const birth = windowsBirthOf(pid);
  if (!birth) return null;
  return {
    read: async () => {
      const now = readWindowsRun(pid, birth);
      if (now === "ended" || now === "other" || (now === null && ended(pid))) return "gone";
      if (now === null) return null;
      return { used: String(now.cycles), held: now.debugged };
    },
    wake: async () => {
      resumeWindowsRun(pid, birth);
    },
    kill: async () => endWindowsRun(pid, birth) === "ended",
  };
}

function ended(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}
