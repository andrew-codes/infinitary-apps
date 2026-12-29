/**
 * The signals a fault in this process's own running code raises. Chromium's
 * fatal checks stop on a trap instruction, which the system delivers as
 * SIGTRAP to that very instruction. A handler that returns runs the same
 * instruction again. Node installs a handler for every signal JavaScript
 * listens for, and that handler only queues the listener for the event loop,
 * which never runs again: one listener turns the crash Chromium meant into a
 * frozen app at full processor use (INF-5226). A worker thread out of memory
 * aborts (SIGABRT, on Linux also named SIGIOT), and a system call the
 * sandbox refuses raises SIGSYS. signal-exit, which proper-lockfile loads
 * for Pi's sign-in store, listens for all four.
 */
const FAULT_SIGNALS: readonly (string | symbol)[] = ["SIGTRAP", "SIGABRT", "SIGIOT", "SIGSYS"];

/**
 * Keeps a fault fatal for the rest of the process: takes away every
 * listener for its signals now, and lets no later one attach. Taking a later
 * one away again would not do: on Linux the crash file is written by a
 * handler of Electron's own for these signals, which Node replaces as a
 * listener attaches and, as the last one goes, swaps for the system's
 * default, so the app would end with no crash file (docs/crash-file.md).
 * `once` and `prependOnceListener` attach through these three.
 */
export function keepFaultSignalsFatal(): void {
  for (const signal of FAULT_SIGNALS) process.removeAllListeners(signal);
  for (const name of ["on", "addListener", "prependListener"] as const) {
    const attach: (...args: never[]) => NodeJS.Process = process[name];
    Object.assign(process, {
      [name]: (...args: [event: string | symbol, listener: () => void]) =>
        FAULT_SIGNALS.includes(args[0]) ? process : Reflect.apply(attach, process, args),
    });
  }
}
