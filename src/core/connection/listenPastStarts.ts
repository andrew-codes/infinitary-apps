import { setTimeout as pause } from "node:timers/promises";
import { programsStarted } from "../programThread";

/**
 * Milliseconds waited before each further try, after the programs that were
 * starting have started. The first try needs none: of about 2,900 refusals on
 * a Mac and on Linux it cleared all but one. The rest are for a program the
 * system holds up between saying it started and letting go of its last copy.
 */
const PAUSES_MS = [0, 10, 50, 250] as const;

/**
 * Listens with `listen`, again when the port is refused as in use while the
 * programs' thread may be starting a program: until it has started, that
 * program holds a copy of the listener this process just closed there
 * (`programThread.ts`), and paired devices would find no home until pairing
 * next changed. A start on the main thread cannot cause this, since nothing
 * there listens until the start is over.
 *
 * A port something else holds is still refused, about 0.3 seconds later.
 */
export async function listenPastStarts<T>(listen: () => Promise<T>): Promise<T> {
  for (const ms of PAUSES_MS) {
    try {
      return await listen();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
      const started = programsStarted();
      if (!started) throw error;
      await started;
      await pause(ms);
    }
  }
  return listen();
}
