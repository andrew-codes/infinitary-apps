import type { HostChildProcess, HostChildSpawner } from "@core/host";
import { hostEnv } from "@core/hostEnv";
import { utilityProcess } from "electron";
import { stopsWithoutWaiting } from "./stopWithoutWaiting";

/**
 * The process that reads the graphics chip's use, as a utility process: a
 * fault in the driver reads ends it and leaves the app running. The entry is
 * the built `graphicsProcess` (src/core/placed/graphicsProcess.ts).
 */
export function createGraphicsProcessSpawner(entryPath: string): HostChildSpawner {
  return {
    spawn: (): HostChildProcess => {
      const child = stopsWithoutWaiting(
        utilityProcess.fork(entryPath, [], {
          // i18n-exempt: System process name, not app interface text.
          serviceName: "Infinitary Graphics Use",
          stdio: "ignore",
          env: hostEnv(),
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
