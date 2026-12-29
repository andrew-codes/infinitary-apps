import { runEnd } from "./besideRun";
import { type OwnedRun, sameRun } from "./runCommand";
import type { RunStatus } from "./runStatus";

/** One end can be a crash the service manager's next start gets past; a second in a row is a pattern. */
const KEEPS_ENDING = 2;

/**
 * How long a run that welcomed the window lives before it counts as one that lasts. A computer that
 * ends every run may do it just after the welcome, as launchd's next run welcomes the window again.
 */
export const LASTS_MS = 60_000;

/**
 * The runs of the window's own agent that did not last, in a row
 * (docs/run.md, "When the command stops"). Each new run, and each welcome,
 * restarts every wait the window counts, so without this count a run that is
 * ended again and again every ten seconds never reaches a notice that stays
 * (#2940). Before the welcome a crash and a stop signal count. After it only
 * a crash within `LASTS_MS` of the run's start does: the run counts its own
 * stop signals and stays stopped at the third. A quit, an update's end and a
 * run that lasted start the count over.
 */
export class EndedStarts {
  private seen: OwnedRun | null = null;
  private welcomed: OwnedRun | null = null;
  /** The run this window is ending itself, whose end counts for nothing. */
  private outgoing: OwnedRun | null = null;
  private count = 0;
  private lastUnwelcomed = false;

  /** One reading of the records, with the run they name where it is the agent's own. */
  read(
    status: Pick<RunStatus, "running" | "run" | "lastStop">,
    owned: OwnedRun | null,
    now: number,
  ): void {
    // Unreadable says nothing of an end.
    if (status.running === null) return;
    const seen = this.seen;
    if (seen) {
      const welcomed = sameRun(seen, this.welcomed);
      const lasted = welcomed && now - Date.parse(seen.startedAt) >= LASTS_MS;
      if (lasted) this.count = 0;
      if (!(status.running === true && sameRun(status.run, seen))) {
        this.seen = null;
        // A next run may hold the folder already, so how the last one ended is read from its record alone.
        const end = runEnd({ running: false, lastStop: status.lastStop }, seen);
        // macOS stops a run it does not let go on with a signal the run records as a clean stop.
        const counts =
          !lasted && (end?.ending === "crashed" || (end?.ending === "signal" && !welcomed));
        this.count = counts ? this.count + 1 : 0;
        this.lastUnwelcomed = counts && !welcomed;
      }
    }
    if (status.running === true && owned && !sameRun(owned, this.outgoing)) this.seen = owned;
  }

  /** `run`, where it is the agent's own, welcomed the window: what ended before it counts until it lasts. */
  welcome(run: OwnedRun | null): void {
    this.outgoing = null;
    this.welcomed = run;
    this.seen = run;
    if (!run) this.count = 0;
  }

  /** The window is about to end `run` itself: nothing before counts, nor does that end. */
  startOver(run: OwnedRun | null): void {
    this.outgoing = run;
    this.welcomed = null;
    this.seen = null;
    this.count = 0;
  }

  /** Whether the last run ended before it welcomed the window. */
  get endedUnwelcomed(): boolean {
    return this.count > 0 && this.lastUnwelcomed;
  }

  /** Never while a run that welcomed the window still runs: it may only have lost its connection. */
  get keepsEnding(): boolean {
    return this.count >= KEEPS_ENDING && !(this.seen && sameRun(this.seen, this.welcomed));
  }
}
