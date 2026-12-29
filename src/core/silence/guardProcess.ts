import { appendFile } from "node:fs/promises";
import { SilenceGuard } from "./guard";
import type { FromGuard, GuardOrder, ToGuard } from "./messages";
import { folderAnswers, SilenceRecordFile } from "./record";
import { serverProcess } from "./serverProcess";
import { STARTS_ITSELF, startsByTask } from "./taskStart";

/**
 * The guard's own process (docs/run.md, "When the system pauses it"), which
 * a system that pauses the server whole leaves running. The same file runs
 * under Electron's `utilityProcess` in the app and under a plain `fork` in
 * tests, and it ends with the server, whichever way that goes.
 */

let guard: SilenceGuard | undefined;
/** What came while the guard was still beginning, in order. */
let early: ToGuard[] | undefined;

const send = connect((message) => {
  if (message.type === "guard") {
    if (guard || early) return;
    early = [];
    void begin(message).then((begun) => {
      guard = begun;
      for (const waiting of early?.splice(0) ?? []) pass(waiting);
    });
  } else if (guard) pass(message);
  else early?.push(message);
});

function pass(message: ToGuard): void {
  if (message.type === "beat") guard?.beat(message.tick);
  else if (message.type === "told") guard?.told(message.id);
}

async function begin(order: GuardOrder): Promise<SilenceGuard | undefined> {
  let logged: Promise<void> = Promise.resolve();
  const log = (line: string): Promise<void> => {
    const at = new Date().toISOString();
    logged = logged
      .then(() => appendFile(order.log, `${at} [guard] ${line}\n`, { mode: 0o600 }))
      // A folder that takes no line is one of the reasons a server is never ended.
      .catch(() => {});
    return logged;
  };
  const server = await serverProcess(order.pid);
  if (!server) {
    void log("the system would not say which process the server is, so nothing guards it");
    return undefined;
  }
  return new SilenceGuard(
    {
      server,
      record: await SilenceRecordFile.open(order.dataDir, order.run),
      folder: () => folderAnswers(order.dataDir),
      startsAgain:
        order.startsAgain?.by === "asked"
          ? startsByTask(order.pid, order.startsAgain.schtasks, order.startsAgain.label)
          : order.startsAgain && STARTS_ITSELF,
      tell: (events) => send({ type: "untold", events: [...events] }),
      done: () => void logged.then(() => process.exit(0)),
      clock: () => performance.now(),
      now: Date.now,
      log,
    },
    order.times,
  );
}

function connect(heard: (message: ToGuard) => void): (message: FromGuard) => void {
  const electronPort = (
    process as unknown as {
      parentPort?: {
        postMessage: (message: unknown) => void;
        on: (event: "message", listener: (event: { data: unknown }) => void) => void;
      };
    }
  ).parentPort;
  if (electronPort) {
    electronPort.on("message", (event) => heard(event.data as ToGuard));
    return (message) => electronPort.postMessage(message);
  }
  process.on("message", (message) => heard(message as ToGuard));
  process.on("disconnect", () => process.exit(0));
  return (message) => {
    process.send?.(message);
  };
}
