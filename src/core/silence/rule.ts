/**
 * When a server that stopped refreshing its beat is woken, and when it is
 * ended so its service manager starts it again (docs/run.md, "When the
 * system pauses it"). Pure, so every order of checks can be tried against it.
 *
 * A wake is harmless to a server that runs. An end is not, so it takes every
 * condition at every check of one unbroken stretch: the captain's words are
 * that a restart "should only happen when we're 100% sure the app is indeed
 * bricked".
 */

/** The guard's times, in milliseconds. */
export type SilenceTimes = {
  /** How often a server refreshes its beat. */
  beat: number;
  /** How long after the last beat the guard first looks; it does nothing before. */
  look: number;
  /** How often it looks while the silence lasts. */
  every: number;
  /** How long a silence lasts before a wake. */
  wakeAfter: number;
  /**
   * How long a server must have used no processor time before a wake. Short,
   * since macOS ends a paused program's own waits as they fall due, each
   * moving its processor time once, and a server that runs ticks in every look.
   */
  stillBeforeWake: number;
  /** How long after one wake the next is sent. */
  wakeEvery: number;
  /** How long every condition of an end must hold. */
  endAfter: number;
};

export const SILENCE_TIMES: SilenceTimes = {
  beat: 5_000,
  look: 10_000,
  every: 5_000,
  wakeAfter: 60_000,
  stillBeforeWake: 10_000,
  wakeEvery: 60_000,
  endAfter: 300_000,
};

/** How many wakes must have changed nothing before an end. */
export const WAKES_BEFORE_END = 3;

/** What one look at a silent server read. */
export type SilenceCheck = {
  /** How long since the look before it, on a clock that may count the computer's sleep. */
  gapMs: number;
  /** The processor time the server has used, compared only for equality; null where it could not be told. */
  used: string | null;
  /** Whether a signal or a debugger holds it stopped; null where it could not be told. */
  held: boolean | null;
  /** Whether the guard could write the server's data folder and read it back. */
  folder: boolean;
  /**
   * Whether an end is allowed at all: the service manager starts the server
   * again, its second thread was ticking as it went silent, and the guard
   * ended no server here within the hour.
   */
  mayEnd: boolean;
};

export type SilenceState = {
  /** How long the server has been silent, counting only time the computer was awake. */
  silentMs: number;
  /** How long it has used no processor time. */
  stillMs: number;
  /** How long every condition of an end has held at every look. */
  certainMs: number;
  /** The wakes sent within `certainMs`. */
  certainWakes: number;
  /** The wakes sent in this silence. */
  wakes: number;
  /** How long since the last wake that no processor time followed; null before one. */
  sinceWakeMs: number | null;
  used: string | null;
};

export type SilenceStep = { state: SilenceState; act: "nothing" | "wake" | "end" };

/** A silence as the guard first looks at it, `silentMs` after the last beat. */
export function silenceBegins(silentMs: number): SilenceState {
  return {
    silentMs,
    stillMs: 0,
    certainMs: 0,
    certainWakes: 0,
    wakes: 0,
    sinceWakeMs: null,
    used: null,
  };
}

export function nextSilence(
  before: SilenceState,
  check: SilenceCheck,
  times: SilenceTimes = SILENCE_TIMES,
): SilenceStep {
  // A longer gap is the computer asleep or the guard itself held up, and neither is silence.
  const onTime = check.gapMs <= 2 * times.every;
  const gap = Math.min(check.gapMs, 2 * times.every);
  const silentMs = before.silentMs + gap;
  const still =
    check.held === false &&
    check.used !== null &&
    before.used !== null &&
    check.used === before.used;
  if (!still)
    return {
      state: { ...silenceBegins(silentMs), wakes: before.wakes, used: check.used },
      act: "nothing",
    };
  const certain = onTime && check.folder && check.mayEnd;
  const state: SilenceState = {
    silentMs,
    stillMs: before.stillMs + gap,
    certainMs: certain ? before.certainMs + gap : 0,
    certainWakes: certain ? before.certainWakes : 0,
    wakes: before.wakes,
    sinceWakeMs: before.sinceWakeMs === null ? null : before.sinceWakeMs + gap,
    used: check.used,
  };
  const lastWakeAnswered = state.sinceWakeMs === null || state.sinceWakeMs >= times.wakeEvery;
  if (
    state.certainMs >= times.endAfter &&
    state.certainWakes >= WAKES_BEFORE_END &&
    // The last wake had a whole look to show itself before anything ends.
    state.sinceWakeMs !== null &&
    state.sinceWakeMs >= times.every
  )
    return { state, act: "end" };
  if (silentMs >= times.wakeAfter && state.stillMs >= times.stillBeforeWake && lastWakeAnswered)
    return {
      state: {
        ...state,
        wakes: state.wakes + 1,
        certainWakes: state.certainWakes + (certain ? 1 : 0),
        sinceWakeMs: 0,
      },
      act: "wake",
    };
  return { state, act: "nothing" };
}

/** The times a development run's guard keeps, `speed` times as fast. */
export function silenceTimesAt(speed: number): SilenceTimes {
  return Object.fromEntries(
    Object.entries(SILENCE_TIMES).map(([name, ms]) => [name, Math.max(1, Math.round(ms / speed))]),
  ) as SilenceTimes;
}
