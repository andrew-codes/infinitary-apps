import { z } from "zod";
import type { SilenceEvent } from "./record";
import type { SilenceTimes } from "./rule";

/** How the server's service manager starts it again once the guard ended it. */
export type StartsAgain =
  /** By itself, once the process is gone: launchd, systemd, and the work's Task Scheduler entry. */
  | { by: "itself" }
  /** Task Scheduler's entry for the home, which starts an ended run only when asked. */
  | { by: "asked"; schtasks: string; label: string };

/** What the guard is told as it begins (./guardProcess.ts). */
export type GuardOrder = {
  type: "guard";
  pid: number;
  dataDir: string;
  /** The server's start, as its record names it. */
  run: string;
  startsAgain: StartsAgain | null;
  times: SilenceTimes;
  /** A file the guard's own notes go to, since a paused server's log takes none. */
  log: string;
};

export type ToGuard = GuardOrder | { type: "beat"; tick: number } | { type: "told"; id: string };

export type FromGuard = { type: "untold"; events: SilenceEvent[] };

/** Read loosely: the two are built from one version, and only the guard's word has a shape to check. */
export const fromGuardSchema = z.object({ type: z.literal("untold"), events: z.array(z.any()) });
