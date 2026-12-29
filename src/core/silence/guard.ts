import type { SilenceEvent, SilenceRecordFile } from "./record";
import {
  nextSilence,
  type SilenceCheck,
  type SilenceState,
  type SilenceTimes,
  silenceBegins,
} from "./rule";
import type { ServerProcess } from "./serverProcess";
import type { StartAgain } from "./taskStart";

/** What the guard reaches, each a seam for its test. */
export type GuardPorts = {
  server: ServerProcess;
  record: Pick<
    SilenceRecordFile,
    "untold" | "mayRestart" | "woken" | "restarting" | "notRestarted" | "told"
  >;
  /** Whether the server's data folder takes a file and gives it back. */
  folder: () => Promise<boolean>;
  /**
   * How the service manager starts the server again once it is gone; null
   * where nothing would start it, and then it is only woken.
   */
  startsAgain: StartAgain | null;
  /** Tells the server what Activity has not been told. */
  tell: (events: readonly SilenceEvent[]) => void;
  /** Ends the guard: its server is gone. */
  done: () => void;
  /** Milliseconds that only go forward. */
  clock: () => number;
  /** The time of day, for the hour between restarts. */
  now: () => number;
  /** Settles once the line is kept. */
  log: (line: string) => Promise<void>;
};

/** Beats a server's second thread may stand still for and still count as ticking, since the two clocks drift. */
const TICK_SLACK_BEATS = 2;

/**
 * The guard outside a server (docs/run.md, "When the system pauses it"): it
 * hears the server's beats, and at rest only moves one timer. A silent
 * server is looked at until it answers, is gone, or is ended.
 */
export class SilenceGuard {
  private timer: NodeJS.Timeout | undefined;
  private lastBeatAt: number;
  private beats = 0;
  private lastLookAt = 0;
  private silence: SilenceState | null = null;
  private tick: number | null = null;
  private beatsWithoutTick = Number.POSITIVE_INFINITY;
  private restReading: string | null = null;
  /** Whether this computer's processor time reading was seen to move while the server ran. */
  private proven = false;
  private ending = false;
  private stopped = false;

  constructor(
    private readonly ports: GuardPorts,
    private readonly times: SilenceTimes,
  ) {
    this.lastBeatAt = ports.clock();
    if (ports.record.untold.length) ports.tell(ports.record.untold);
  }

  /** The server's main thread ran, and its second thread had ticked `tick` times. */
  beat(tick: number): void {
    if (this.stopped) return;
    this.beatsWithoutTick =
      this.tick === null
        ? Number.POSITIVE_INFINITY
        : tick === this.tick
          ? this.beatsWithoutTick + 1
          : 0;
    this.tick = tick;
    this.beats += 1;
    if (!this.proven) void this.prove();
    this.lastBeatAt = this.ports.clock();
    const silence = this.silence;
    this.silence = null;
    if (silence?.wakes) {
      void this.ports.log(
        `the server answers again after ${Math.round(silence.silentMs / 1_000)} s`,
      );
      if (this.ports.record.woken(silence.silentMs)) this.ports.tell(this.ports.record.untold);
    }
    this.lookIn(this.times.look);
  }

  told(id: string): void {
    this.ports.record.told(id);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async prove(): Promise<void> {
    const reading = await this.ports.server.read();
    const used = reading === null || reading === "gone" ? null : reading.used;
    this.proven ||= used !== null && this.restReading !== null && used !== this.restReading;
    this.restReading = used;
  }

  private lookIn(ms: number): void {
    clearTimeout(this.timer);
    if (!this.stopped) this.timer = setTimeout(() => void this.look(), ms);
  }

  private async look(): Promise<void> {
    if (this.ending || this.stopped) return;
    const { server, record, folder, startsAgain, clock, now, log } = this.ports;
    const beats = this.beats;
    const [reading, folderTakes] = await Promise.all([server.read(), folder()]);
    // It answered while it was looked at, and its beat set the next look.
    if (beats !== this.beats || this.stopped) return;
    if (reading === "gone") {
      this.stop();
      this.ports.done();
      return;
    }
    const at = clock();
    const silence = this.silence ?? silenceBegins(Math.min(at - this.lastBeatAt, this.times.look));
    const first = this.silence === null;
    // The time up to the first look is already in `silenceBegins`.
    const gapMs = first ? 0 : at - this.lastLookAt;
    this.lastLookAt = at;
    const check: SilenceCheck = {
      gapMs,
      // Never seen to move, a reading that stands still says nothing.
      used: this.proven && reading ? reading.used : null,
      held: reading ? reading.held : null,
      folder: folderTakes,
      mayEnd:
        startsAgain !== null &&
        this.beatsWithoutTick <= TICK_SLACK_BEATS &&
        record.mayRestart(now()),
    };
    const next = nextSilence(silence, check, this.times);
    this.silence = next.state;
    if (next.act === "wake") {
      void log(`the server used no processor time and is woken (${next.state.wakes})`);
      await server.wake();
    }
    if (next.act === "end" && startsAgain) {
      this.ending = true;
      const ended = await this.end(next.state, startsAgain).catch(() => false);
      this.ending = false;
      if (ended) return;
      // Whatever stopped the end, every condition has to hold again from the start.
      if (this.silence) this.silence = { ...this.silence, certainMs: 0, certainWakes: 0 };
      this.lastLookAt = clock();
    }
    if (this.silence && beats === this.beats) this.lookIn(this.times.every);
  }

  /** Ends the server its service manager starts again. False where it was left alone after all. */
  private async end(state: SilenceState, startsAgain: StartAgain): Promise<boolean> {
    const { server, record, now, log } = this.ports;
    const restartedAt = now();
    const id = record.restarting(state.silentMs, restartedAt);
    if (id === null) return false;
    const leave = async (why: string) => {
      await startsAgain.withdraw();
      record.notRestarted(id, restartedAt);
      void log(`the server is left as it is: ${why}`);
      return false;
    };
    if (!(await startsAgain.ready())) return leave("nothing would start it again");
    // Kept before the end, since the guard can go with its server, and before the last look, so
    // nothing waits between the two.
    await log(
      `the server ran nothing for ${Math.round(state.certainMs / 1_000)} s and is ended, unless one last look finds it running`,
    );
    // Nothing may wake or ask the server from here on: another wake could bring it back just as it
    // is ended, and only a server that runs again could answer a request to stop.
    const last = await server.read();
    const stillPaused = last !== null && last !== "gone" && !last.held && last.used === state.used;
    if (this.silence === null || !stillPaused) return leave("it runs");
    if (!(await server.kill())) return leave("the system would not end it");
    return true;
  }
}
