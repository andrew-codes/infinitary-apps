import type { HostChildProcess, HostChildSpawner } from "@core/host";
import { utilityProcess } from "electron";
import { stopsWithoutWaiting } from "./stopWithoutWaiting";

/**
 * The process that holds a task browser's connections to this computer's
 * own servers, as a utility process: stopping every process on such a
 * server's port then ends this one, never the app's own
 * (src/core/browser/localDials.ts). The packaged app's run-as-node fuse is
 * off, so Node's own `fork` would start the whole app. The entry is the
 * built `localDialProcess` (src/core/browser/localDialProcess.ts). Its
 * output goes nowhere: nothing a page exchanges reaches a log.
 */
export function createLocalDialProcessSpawner(entryPath: string): HostChildSpawner {
  return {
    spawn: (): HostChildProcess => {
      const child = stopsWithoutWaiting(
        utilityProcess.fork(entryPath, [], {
          serviceName: "Infinitary Local Connections",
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
