import { startServerGuard } from "../../src/core/silence/serverSide";
import { forkChildProcess } from "../../src/core/sql/forkChildProcess";

/**
 * A server with the app's own guard outside it, for a test to pause
 * (src/core/silence/guardProcess.integration.test.ts): it answers each
 * message by running it, and says each line its guard has for Activity. One
 * given a program for Task Scheduler's is started again only by asking that.
 */
const START_LABEL = "Infinitary guard's test";
const [, , guardEntry = "", dataDir = "", speed = "1", run = "", schtasks] = process.argv;
const guard = startServerGuard({
  host: { spawner: forkChildProcess(guardEntry), speed: Number(speed) },
  dataDir,
  run,
  startsAgain: schtasks ? { by: "asked", schtasks, label: START_LABEL } : { by: "itself" },
  log: `${dataDir}/guard.log`,
});
guard.tells(({ outcome, silentMs }) => process.send?.({ outcome, silentMs }) ?? false);
process.on("message", (source) => {
  // biome-ignore lint/security/noGlobalEval: the test's own text, run in a program it made for that.
  const answer = globalThis.eval(String(source));
  process.send?.({ answer });
});
// A real server's main thread is never without work of its own.
setInterval(() => {}, 100);
process.send?.({ answer: "ready" });
