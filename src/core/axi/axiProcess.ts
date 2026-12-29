import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { type CommandThread, commandThreads } from "./commandThreads";
import type { AxiChildMessage, AxiParentMessage } from "./protocol";

/**
 * The command process's entry (docs/axi-commands.md, "The command process"):
 * one process for every `infinitary-<tool>-axi` command, each in a thread of
 * its own. axi-sdk-js writes `process.exitCode` and reads `process.argv`,
 * which each thread has to itself, so its dispatcher runs in one and never in
 * the app's own process.
 *
 * The same file runs under Electron's `utilityProcess` in the app (reached
 * through `HostCapabilities.axiProcess`) and under a plain `fork` in tests,
 * so it speaks to whichever parent port it was given; and it is its threads'
 * entry too, since a build names one file for the process. The commands load
 * in the threads alone, so the process itself stays small.
 */

function appPort(): Parameters<typeof commandThreads>[0] {
  const electronPort = (
    process as unknown as {
      parentPort?: {
        postMessage: (message: unknown) => void;
        on: (event: "message", listener: (event: { data: unknown }) => void) => void;
      };
    }
  ).parentPort;
  if (electronPort) {
    return {
      send: (message) => electronPort.postMessage(message),
      listen: (listener) =>
        electronPort.on("message", (event) => listener(event.data as AxiParentMessage)),
    };
  }
  if (process.send) {
    const send = process.send.bind(process);
    return {
      send: (message) => {
        send(message);
      },
      listen: (listener) =>
        process.on("message", (message) => listener(message as AxiParentMessage)),
    };
  }
  throw new Error("the command process has no parent to answer");
}

function commandThread(): CommandThread {
  const thread = new Worker(new URL(import.meta.url), {
    // Loading the commands makes a lot that is soon garbage. A larger young
    // heap only lets more of it stand, which the process keeps after the thread.
    resourceLimits: { maxYoungGenerationSizeMb: 2 },
  });
  // An unheard failure would end the process and every other command with it;
  // the thread's end answers for the command it was running.
  thread.on("error", () => {});
  return {
    postMessage: (message) => thread.postMessage(message),
    onMessage: (listener) => thread.on("message", listener),
    onEnd: (listener) => thread.once("exit", listener),
    end: () => void thread.terminate(),
  };
}

if (isMainThread) commandThreads(appPort(), commandThread);
else if (parentPort) {
  const port = parentPort;
  const { runCommands } = await import("./runCommands");
  runCommands({
    send: (message: AxiChildMessage) => port.postMessage(message),
    listen: (listener) => port.on("message", listener),
  });
}
