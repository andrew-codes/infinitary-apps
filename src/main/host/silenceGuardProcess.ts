import type { HostChildProcess, HostChildSpawner } from "@core/host";
import { utilityProcess } from "electron";
import { stopsWithoutWaiting } from "./stopWithoutWaiting";

/**
 * The guard outside this server, as a utility process (docs/run.md, "When
 * the system pauses it"): macOS pauses one program at a time and leaves the
 * app's helpers running, so this one still looks while the server is paused,
 * where the server's withdrawn permission (./macPauseMark.ts) did not hold.
 * The entry is the built `silenceGuardProcess` (src/core/silence/guardProcess.ts).
 */
export function createSilenceGuardSpawner(entryPath: string): HostChildSpawner {
  return {
    spawn: (): HostChildProcess => {
      const child = stopsWithoutWaiting(
        utilityProcess.fork(entryPath, [], {
          serviceName: "Infinitary Guard",
          stdio: "ignore",
        }),
      );
      let exited = false;
      const exitListeners: ((code: number | null) => void)[] = [];
      child.once("exit", (code) => {
        exited = true;
        for (const listener of exitListeners) listener(code);
      });
      return {
        get pid() {
          return child.pid;
        },
        postMessage: (message) => {
          if (!exited) child.postMessage(message);
        },
        onMessage: (listener) => child.on("message", listener),
        onExit: (listener) => {
          exitListeners.push(listener);
        },
        kill: () => {
          if (!exited) child.kill();
        },
      };
    },
  };
}
