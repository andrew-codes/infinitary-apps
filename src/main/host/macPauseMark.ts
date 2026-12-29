import { hostPlatform } from "@core/platform";

/** The two calls about this process's own pause mark. */
export type MacPauseCalls = {
  /** What macOS may do to the process as memory runs out: 0 for nothing, undefined when it did not read. */
  mark: () => number | undefined;
  /** Withdraws the permission; 0 when macOS took it. */
  withdraw: () => number;
};

/** `PROC_PIDTBSDINFO` (sys/proc_info.h), answered as a `struct proc_bsdinfo` of 136 bytes. */
const PROC_PIDTBSDINFO = 3;
const BSD_INFO_BYTES = 136;
/** `PROC_FLAG_PC_MASK`: throttled (0x200), suspended (0x400) or ended (0x600). */
const PAUSE_MASK = 0x600;
/** `PROC_SETPC_NONE` (libproc.h). */
const PROC_SETPC_NONE = 0;

async function bind(): Promise<MacPauseCalls> {
  const { default: koffi } = await import("koffi");
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  const info = system.func(
    // i18n-exempt: a C declaration koffi binds, read by no one
    "int proc_pidinfo(int pid, int flavor, uint64_t arg, void *buffer, int size)",
  );
  // i18n-exempt: a C declaration koffi binds, read by no one
  const set = system.func("int proc_setpcontrol(int control)");
  return {
    mark: () => {
      const answer = Buffer.alloc(BSD_INFO_BYTES);
      const length: number = info(process.pid, PROC_PIDTBSDINFO, 0, answer, BSD_INFO_BYTES);
      // `pbi_flags` is the struct's first field.
      return length === BSD_INFO_BYTES ? answer.readUInt32LE(0) & PAUSE_MASK : undefined;
    },
    withdraw: () => set(PROC_SETPC_NONE),
  };
}

const shown = (mark: number | undefined) =>
  mark === undefined ? "unread" : `0x${mark.toString(16)}`;

/**
 * Withdraws macOS's permission to pause this process and reads the mark back,
 * answering the log's line. It never throws: a server that could not withdraw
 * it runs on as before.
 */
export async function withdrawPausePermission(
  calls: () => Promise<MacPauseCalls> = bind,
): Promise<string> {
  try {
    const { mark, withdraw } = await calls();
    const before = mark();
    const answered = withdraw();
    const after = mark();
    // i18n-exempt: part of a log line
    const read = `mark ${shown(before)} before, ${shown(after)} after`;
    if (after === 0)
      return `[pause] macOS may not pause this server when memory runs out (${read})`;
    return after === undefined
      ? `[pause] could not read whether macOS may pause this server (${read}, the call answered ${answered})`
      : `[pause] macOS may still pause this server when memory runs out (${read}, the call answered ${answered})`;
  } catch (error) {
    return `[pause] could not ask macOS not to pause this server: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * Keeps macOS from pausing this server whole (docs/run.md, "Never paused by
 * macOS"). An Electron app carries, before any of our code runs, a mark that
 * lets macOS suspend it when memory and swap run out, and macOS itself never
 * resumes it. Withdrawn once Electron is `ready`, so nothing it does as it
 * starts can put the mark back. Only a server calls this: a window keeps the
 * mark, as other Mac apps do.
 */
export function keepServerUnpaused(ready: Promise<unknown>): void {
  if (hostPlatform() !== "darwin") return;
  void ready.then(() => withdrawPausePermission()).then((line) => console.info(line));
}
