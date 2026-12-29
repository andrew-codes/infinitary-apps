import { type ChildProcess, spawn } from "node:child_process";
import type { ExecEnd } from "../../worker-environments/lib/client.ts";
import type { Start } from "../../worker-environments/lib/files.ts";

/**
 * Starts "inside" commands on this computer, each ended with everything it
 * started, as a driver's exec face ends one.
 */
export const localStart: Start = async (command) => {
  const [program = "", ...args] = command;
  const child = spawn(program, args, { detached: true });
  const ended = new Promise<ExecEnd>((done) =>
    child.once("close", (code, signal) => done({ code, signal })),
  );
  const kill: ChildProcess["kill"] = (signal) => {
    try {
      return process.kill(-(child.pid as number), signal);
    } catch {
      return false;
    }
  };
  return { child: Object.assign(child, { kill }), ended };
};
